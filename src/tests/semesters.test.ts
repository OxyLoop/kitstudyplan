import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AVAILABILITY_ORDER, availability, availabilityCounts, availabilityLabel } from '../lib/availability'
import { buildDataset, dataUrl } from '../lib/data'
import { DATA_FILES, DataIncompatibleError, datasetProblems, loadValidated, type DataFile } from '../lib/dataCheck'
import { defaultFilters, matches, sanitizeFilters, searchText } from '../lib/filters'
import {
  EMPTY_STATE,
  LEGACY_STORAGE_KEY,
  STORAGE_KEY,
  addExternal,
  addToPlan,
  applyImport,
  combinedPlan,
  combinedSummary,
  ectsSummary,
  exportAllPlans,
  exportFilename,
  exportSemesterPlan,
  ImportError,
  parseImport,
  planOf,
  removeFromPlan,
  sanitizeExternal,
  sanitizeState,
  scheduleItems,
  scheduleStatus,
  semesterSummary,
  semestersWithModule,
  updateSemester,
  type AppState,
  type PlanEntry,
} from '../lib/planner'
import { runChecks } from '../lib/rules'
import { DEFAULT_SEMESTER, SEMESTERS, parseSemester, semesterById, semesterOrder } from '../lib/semesters'
import { BACKUP_KEY, MIGRATION_KEY, UNREADABLE_SUFFIX, legacyBackup, loadPersisted, persist, type KV } from '../lib/storage'
import { BASE_EVENTS, buildTimetable, effectiveEvents, eventsForSemester } from '../lib/timetable'
import { moduleSummary } from '../lib/summary'

const dir = join(__dirname, '../../public/data')
const load = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf-8'))
const data = buildDataset({
  meta: load('handbook.json'),
  modules: load('modules.json'),
  components: load('module-components.json'),
  structure: load('program-structure.json'),
  regulations: load('regulations.json'),
  report: load('extraction-report.json'),
})
const known = new Set(data.modules.map((m) => m.id))
const mod = (id: string) => data.moduleById.get(id)!
const WS = semesterById('WS2026')
const SS = semesterById('SS2027')
const entry = (moduleId: string, category: PlanEntry['category'], addedAt = 0, times: PlanEntry['times'] = []): PlanEntry => ({
  moduleId, category, note: '', times, addedAt,
})
const status = (id: string, s = SS) => availability(mod(id), s).status
const byRecurrence = (r: string) => data.modules.filter((m) => m.recurrence.normalized === r)

/** In-memory localStorage stand-in. */
class MemKV implements KV {
  map = new Map<string, string>()
  failWrites = false
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null
  }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new Error('QuotaExceeded')
    this.map.set(k, v)
  }
}

/** A plan as the first release (v1) stored it. */
const V1 = {
  version: 1,
  plan: [entry('M-INFO-105623', 'CS', 1, [{ id: 't1', day: 'Mon', start: '10:00', end: '11:30' }]), entry('M-MATH-102919', 'MATH', 2)],
  externals: [
    {
      id: 'ext-1', title: 'German A2', courseNumber: '1', ects: 4, category: 'IQ', provider: 'SPZ', room: '', startDate: '2026-11-03',
      registration: 'accepted', recognition: 'pending', completed: false, times: [{ id: 'g1', day: 'Tue', start: '15:45', end: '17:15' }], note: '', addedAt: 3,
    },
  ],
  planNotes: 'my winter notes',
  saved: ['M-BGU-100340'],
  compare: ['M-INFO-105623'],
  settings: { preferredLanguage: 'EN', seeProfile: 'Process Engineering', eeFocus: null, specialization: 'CS', targetEcts: 30, semester: 'WS 2026/27' },
  timetable: { hidden: ['x'], groupChoice: {}, imported: [], acceptedImports: [] },
}

// --------------------------------------------------------------------------------------------------

describe('semester model', () => {
  it('defines WS 2026/27 before SS 2027 and parses common spellings', () => {
    expect(SEMESTERS.map((s) => s.id)).toEqual(['WS2026', 'SS2027'])
    expect(DEFAULT_SEMESTER).toBe('WS2026')
    expect(semesterOrder('WS 2026/27')).toBeLessThan(semesterOrder('SS 2027'))
    expect(semesterOrder('SS 2026')).toBeLessThan(semesterOrder('WS 2026/27'))
    for (const v of ['SS2027', 'SS 2027', 'Summer Semester 2027', 'SS 27']) expect(parseSemester(v)).toBe('SS2027')
    for (const v of ['WS2026', 'WS 2026/27', 'Winter Semester 2026/27']) expect(parseSemester(v)).toBe('WS2026')
    expect(parseSemester('WS 2030/31')).toBeNull()
    expect(parseSemester(42)).toBeNull()
  })
})

describe('summer availability classification', () => {
  it('never confirms SS 2027 from recurrence alone', () => {
    for (const m of data.modules) {
      const a = availability(m, SS)
      if (a.status === 'confirmed') expect(a.listings.length + a.confirmingNotes.length).toBeGreaterThan(0)
    }
  })

  it('has no SS 2027 course tables; only explicit handbook statements confirm SS 2027', () => {
    expect(data.modules.every((m) => !m.offering.courseListings.some((l) => l.semester === 'SS 2027'))).toBe(true)
    const confirmed = data.modules.filter((m) => availability(m, SS).status === 'confirmed')
    expect(confirmed.map((m) => m.id)).toEqual(['M-BGU-107916'])
    const a = availability(mod('M-BGU-107916'), SS)
    expect(a.confirmingNotes.length).toBeGreaterThan(0)
    for (const n of a.confirmingNotes) expect(n.page).toBeGreaterThan(66)
  })

  it('classifies a regular summer module as "Regular summer offering", not confirmed', () => {
    expect(mod('M-BGU-100340').recurrence.raw).toBe('Each summer term')
    expect(status('M-BGU-100340')).toBe('regular')
    expect(availabilityLabel('regular', SS)).toBe('Regular summer offering')
    // M-BGU-100340 spans two terms and has a WS 2026/27 course listing, so it is confirmed for winter
    expect(status('M-BGU-100340', WS)).toBe('confirmed')
    const summerOnly = byRecurrence('ST').find((m) => !availability(m, WS).listings.length && !availability(m, WS).confirmingNotes.length)!
    expect(availability(summerOnly, WS).status).toBe('other-term')
    expect(availabilityLabel('other-term', WS)).toBe('Normally offered in summer')
  })

  it('classifies "Each term" modules as offered in both semesters unless a listing confirms them', () => {
    const both = byRecurrence('WT+ST')
    expect(both.length).toBeGreaterThan(0)
    for (const m of both) {
      expect(['both', 'confirmed']).toContain(availability(m, SS).status)
      expect(['both', 'confirmed']).toContain(availability(m, WS).status)
    }
  })

  it('treats winter-only modules as "Normally offered in winter" for SS 2027', () => {
    const winter = byRecurrence('WT').filter((m) => !availability(m, SS).confirmingNotes.length)
    expect(winter.length).toBeGreaterThan(0)
    for (const m of winter) expect(availability(m, SS).status).toBe('other-term')
    expect(availabilityLabel('other-term', SS)).toBe('Normally offered in winter')
  })

  it('keeps irregular and annotation-only modules uncertain', () => {
    for (const m of [...byRecurrence('IRREGULAR'), ...byRecurrence('SEE_NOTES')])
      if (!availability(m, SS).confirmingNotes.length) expect(availability(m, SS).status).toBe('uncertain')
    for (const m of byRecurrence('UNKNOWN')) if (!availability(m, SS).confirmingNotes.length) expect(availability(m, SS).status).toBe('unspecified')
  })

  it('preserves contradicting evidence as warnings with page references', () => {
    const usage = availability(mod('M-ETIT-100443'), SS).warnings.find((w) => w.code === 'usage-ends')
    expect(usage?.page).toBeGreaterThan(0)
    expect(usage?.text).toMatch(/2027-03-31/)
    const last = availability(mod('M-WIWI-101498'), SS).warnings.find((w) => w.code === 'last-offered')
    expect(last?.quote).toBeTruthy()
    // the same note is the last chance in WS 2026/27
    expect(availability(mod('M-WIWI-101498'), WS).warnings.some((w) => w.code === 'last-chance')).toBe(true)
  })

  it('shows the previous summer listing as context only', () => {
    const m = data.modules.find((x) => x.offering.courseListings.some((l) => l.semester === 'SS 2026'))!
    const a = availability(m, SS)
    if (a.status !== 'confirmed') expect(a.previous?.label).toBe('SS 2026')
  })

  it('counts every module exactly once per semester', () => {
    for (const s of SEMESTERS) {
      const c = availabilityCounts(data.modules, s)
      expect(AVAILABILITY_ORDER.reduce((a, k) => a + c[k], 0)).toBe(data.modules.length)
    }
    expect(availabilityCounts(data.modules, WS).confirmed).toBe(164)
  })

  it('names the selected semester in module summaries', () => {
    const s = moduleSummary(mod('M-BGU-100340'), data, SS)
    expect(JSON.stringify(s.lines)).toMatch(/SS 2027/)
  })
})

describe('semester-aware Explorer filters', () => {
  const index = new Map(data.modules.map((m) => [m.id, searchText(m)]))
  const run = (semester = SS, f = { ...defaultFilters('ANY'), programOnly: false }) => data.modules.filter((m) => matches(m, f, { saved: [], index, semester }))

  it('default "expected" filter keeps confirmed, regular and both-semester modules of the selected semester', () => {
    const ss = run(SS)
    expect(ss.length).toBeGreaterThan(50)
    for (const m of ss) expect(['confirmed', 'regular', 'both']).toContain(availability(m, SS).status)
    const summerOnly = byRecurrence('ST').find((m) => availability(m, WS).status === 'other-term')!
    expect(ss.some((m) => m.id === summerOnly.id)).toBe(true) // summer module
    expect(run(WS).some((m) => m.id === summerOnly.id)).toBe(false) // not in winter
  })

  it('"confirmed" shows only explicit evidence, "possible" excludes only the other term, "any" shows all', () => {
    const base = { ...defaultFilters('ANY'), programOnly: false }
    expect(run(SS, { ...base, semester: 'confirmed' }).map((m) => m.id)).toEqual(['M-BGU-107916'])
    for (const m of run(SS, { ...base, semester: 'possible' })) expect(availability(m, SS).status).not.toBe('other-term')
    expect(run(SS, { ...base, semester: 'any' })).toHaveLength(375)
  })

  it('migrates old saved filter values', () => {
    const def = defaultFilters()
    expect(sanitizeFilters({ semester: 'ws' }, def).semester).toBe('expected')
    expect(sanitizeFilters({ semester: 'scheduled' }, def).semester).toBe('confirmed')
    expect(sanitizeFilters({ semester: 'nonsense', q: 5 }, def)).toEqual(def)
  })
})

describe('independent semester plans', () => {
  it('adds to the selected semester only', () => {
    let s = addToPlan(EMPTY_STATE, mod('M-INFO-105623'))
    expect(planOf(s, 'WS2026').plan).toHaveLength(1)
    expect(planOf(s, 'SS2027').plan).toHaveLength(0)
    s = addToPlan({ ...s, activeSemester: 'SS2027' }, mod('M-BGU-100340'))
    expect(planOf(s, 'SS2027').plan.map((e) => e.moduleId)).toEqual(['M-BGU-100340'])
    expect(planOf(s, 'WS2026').plan.map((e) => e.moduleId)).toEqual(['M-INFO-105623'])
  })

  it('switching semesters never removes anything', () => {
    const s = addToPlan(addToPlan(EMPTY_STATE, mod('M-INFO-105623'), 'WS2026'), mod('M-BGU-100340'), 'SS2027')
    const switched = { ...s, activeSemester: 'SS2027' as const }
    expect(switched.semesters).toBe(s.semesters)
  })

  it('removing from one semester leaves the other untouched', () => {
    let s = addToPlan(addToPlan(EMPTY_STATE, mod('M-INFO-105623'), 'WS2026'), mod('M-INFO-105623'), 'SS2027')
    expect(semestersWithModule(s, 'M-INFO-105623')).toEqual(['WS2026', 'SS2027'])
    s = removeFromPlan(s, 'M-INFO-105623', 'SS2027')
    expect(semestersWithModule(s, 'M-INFO-105623')).toEqual(['WS2026'])
  })

  it('keeps notes, target ECTS, externals and timetable per semester', () => {
    const x = sanitizeExternal({ id: 'ext-a', title: 'Course A', ects: 3 })!
    let s = addExternal(EMPTY_STATE, x, 'SS2027')
    s = updateSemester(s, 'SS2027', (p) => ({ ...p, planNotes: 'summer', targetEcts: 25 }))
    s = updateSemester(s, 'WS2026', (p) => ({ ...p, planNotes: 'winter', targetEcts: 30 }))
    expect(planOf(s, 'SS2027')).toMatchObject({ planNotes: 'summer', targetEcts: 25, externals: [x] })
    expect(planOf(s, 'WS2026')).toMatchObject({ planNotes: 'winter', targetEcts: 30, externals: [] })
  })

  it('keeps SEE profile and specialization global', () => {
    const s = { ...EMPTY_STATE, settings: { ...EMPTY_STATE.settings, seeProfile: 'Process Engineering', specialization: 'CS' as const } }
    const r = addToPlan(s, mod('M-BGU-100340'), 'SS2027')
    expect(r.settings).toEqual(s.settings)
  })
})

describe('per-semester and combined ECTS', () => {
  const both = addToPlan(
    addToPlan(
      addToPlan(EMPTY_STATE, mod('M-INFO-105623'), 'WS2026', 1), // 6 ECTS
      mod('M-BGU-100340'), 'SS2027', 2, // 6 ECTS
    ),
    mod('M-INFO-105623'), 'SS2027', 3, // duplicate
  )

  it('sums each semester separately', () => {
    expect(semesterSummary(both, 'WS2026', data.moduleById).total).toBe(6)
    expect(semesterSummary(both, 'SS2027', data.moduleById).total).toBe(12)
  })

  it('counts a module planned in two semesters only once in the combined plan', () => {
    const c = combinedPlan(both)
    expect(c.plan.map((e) => e.moduleId)).toEqual(['M-INFO-105623', 'M-BGU-100340'])
    expect(c.origin.get('M-INFO-105623')).toBe('WS2026')
    expect(c.duplicates).toEqual([{ id: 'M-INFO-105623', kind: 'module', semesters: ['WS2026', 'SS2027'] }])
    expect(combinedSummary(both, data.moduleById).total).toBe(12)
  })

  it('reports the duplicate as a conflict and in the degree checks', () => {
    const checks = runChecks({ ...both, activeSemester: 'SS2027' }, data)
    expect(checks.find((c) => c.id === 'dup-M-INFO-105623')?.status).toBe('conflict')
    expect(checks.find((c) => c.id === 'duplicates')?.status).toBe('conflict')
    expect(runChecks(addToPlan(EMPTY_STATE, mod('M-INFO-105623')), data).find((c) => c.id === 'duplicates')?.status).not.toBe('conflict')
  })

  it('keeps planned credits separate from completed credits', () => {
    expect(combinedSummary(both, data.moduleById).completed).toBe(0)
  })

  it('orders the combined plan by semester first (80-ECTS rule)', () => {
    const s = addToPlan(addToPlan(EMPTY_STATE, mod('M-BGU-100340'), 'SS2027', 1), mod('M-INFO-105623'), 'WS2026', 999)
    const c = combinedPlan(s)
    expect(c.plan.map((e) => e.moduleId)).toEqual(['M-INFO-105623', 'M-BGU-100340'])
    expect(c.plan[0].addedAt).toBeLessThan(c.plan[1].addedAt)
  })

  it('evaluates subject maxima across all semesters', () => {
    const math8 = data.modules.filter((m) => m.credits.value === 8 && m.eligibility.some((e) => e.subject === 'MATH')).slice(0, 5)
    let s: AppState = EMPTY_STATE
    math8.forEach((m, i) => (s = updateSemester(s, i < 3 ? 'WS2026' : 'SS2027', (p) => ({ ...p, plan: [...p.plan, entry(m.id, 'MATH', i)] }))))
    expect(ectsSummary(planOf(s, 'WS2026').plan, data.moduleById).bySubject.MATH).toBe(24)
    expect(combinedSummary(s, data.moduleById).bySubject.MATH).toBe(40)
    expect(runChecks(s, data).find((c) => c.id === 'max-MATH')?.status).toBe('conflict')
  })

  it('flags winter-only modules in the summer plan but not regular summer modules', () => {
    const winter = byRecurrence('WT').find((m) => !availability(m, SS).confirmingNotes.length)!
    const s = { ...addToPlan(addToPlan(EMPTY_STATE, winter, 'SS2027'), mod('M-BGU-100340'), 'SS2027'), activeSemester: 'SS2027' as const }
    const checks = runChecks(s, data)
    expect(checks.find((c) => c.id === `term-${winter.id}`)?.status).toBe('conflict')
    expect(checks.find((c) => c.id === 'term-M-BGU-100340')).toBeUndefined()
  })
})

describe('semester-scoped schedules', () => {
  it('detects conflicts within one semester only', () => {
    const mon = (id: string) => [{ id, day: 'Mon' as const, start: '10:00', end: '11:30' }]
    let s = updateSemester(EMPTY_STATE, 'WS2026', (p) => ({ ...p, plan: [entry('M-INFO-105623', 'CS', 0, mon('a'))] }))
    s = updateSemester(s, 'SS2027', (p) => ({ ...p, plan: [entry('M-BGU-100340', 'SEE', 0, mon('b'))] }))
    for (const id of ['WS2026', 'SS2027'] as const) expect(scheduleStatus(scheduleItems(planOf(s, id).plan)).kind).toBe('clear')
  })

  it('never shows verified winter campus events in the summer timetable', () => {
    expect(BASE_EVENTS.length).toBeGreaterThan(0)
    expect(eventsForSemester('SS 2027')).toHaveLength(0)
    const ev = BASE_EVENTS.find((e) => e.moduleIds.length && e.appointments.length)!
    const plan = [entry(ev.moduleIds[0], null)]
    const winter = buildTimetable({ plan, externals: [] }, data.moduleById, undefined, WS.label)
    const summer = buildTimetable({ plan, externals: [] }, data.moduleById, undefined, SS.label)
    expect(winter.items.some((i) => i.source !== 'manual')).toBe(true)
    expect(summer.items).toHaveLength(0)
    expect(summer.unverified).toEqual([ev.moduleIds[0]])
  })

  it('ignores imported events of another semester', () => {
    const imported = { ...BASE_EVENTS[0], eventNumber: 'X-1', semester: 'WS 2026/27', moduleIds: ['M-BGU-100340'] }
    const ev = effectiveEvents({ hidden: [], groupChoice: {}, imported: [imported], acceptedImports: [] }, [], SS.label)
    expect(ev.byNumber.size).toBe(0)
  })
})

describe('v1 → v2 migration', () => {
  const seed = (v: unknown) => {
    const kv = new MemKV()
    kv.setItem(LEGACY_STORAGE_KEY, typeof v === 'string' ? v : JSON.stringify(v))
    return kv
  }

  it('moves an existing plan into WS 2026/27 and leaves SS 2027 empty', () => {
    const kv = seed(V1)
    const r = loadPersisted(kv, known, () => new Date('2026-12-01T10:00:00Z'))
    expect(r.status).toBe('migrated')
    const ws = planOf(r.state, 'WS2026')
    expect(ws.plan.map((e) => e.moduleId)).toEqual(['M-INFO-105623', 'M-MATH-102919'])
    expect(ws.plan[0].times).toEqual(V1.plan[0].times)
    expect(ws.externals.map((x) => x.id)).toEqual(['ext-1'])
    expect(ws.planNotes).toBe('my winter notes')
    expect(ws.targetEcts).toBe(30)
    expect(ws.timetable.hidden).toEqual(['x'])
    expect(planOf(r.state, 'SS2027')).toEqual({ plan: [], externals: [], timetable: { hidden: [], groupChoice: {}, imported: [], acceptedImports: [] }, planNotes: '', targetEcts: null })
    expect(r.state.activeSemester).toBe('WS2026')
    expect(r.state.saved).toEqual(['M-BGU-100340'])
    expect(r.state.compare).toEqual(['M-INFO-105623'])
    expect(r.state.settings).toMatchObject({ seeProfile: 'Process Engineering', specialization: 'CS' })
  })

  it('keeps the v1 data untouched and a recoverable backup', () => {
    const kv = seed(V1)
    const raw = kv.getItem(LEGACY_STORAGE_KEY)
    const r = loadPersisted(kv, known)
    expect(kv.getItem(LEGACY_STORAGE_KEY)).toBe(raw)
    expect(kv.getItem(BACKUP_KEY)).toBe(raw)
    expect(legacyBackup(kv)).toBe(raw)
    expect(JSON.parse(kv.getItem(MIGRATION_KEY)!)).toMatchObject({ from: 1, to: 2, verified: true, counts: { modules: 2, externals: 1, saved: 1, timeSlots: 2 } })
    expect(r.migration?.verified).toBe(true)
    expect(JSON.parse(kv.getItem(STORAGE_KEY)!).version).toBe(2)
  })

  it('is idempotent', () => {
    const kv = seed(V1)
    const first = loadPersisted(kv, known)
    const v2 = kv.getItem(STORAGE_KEY)
    const second = loadPersisted(kv, known)
    expect(second.status).toBe('v2')
    expect(second.state).toEqual(first.state)
    expect(kv.getItem(STORAGE_KEY)).toBe(v2)
    // later edits are not overwritten by v1 data
    persist(kv, addToPlan(second.state, mod('M-BGU-100340'), 'SS2027'))
    expect(planOf(loadPersisted(kv, known).state, 'SS2027').plan).toHaveLength(1)
  })

  it('does not overwrite an existing backup', () => {
    const kv = seed(V1)
    kv.setItem(BACKUP_KEY, 'older backup')
    loadPersisted(kv, known)
    expect(kv.getItem(BACKUP_KEY)).toBe('older backup')
  })

  it('survives malformed v1 data without losing it', () => {
    const kv = seed('{not json')
    const r = loadPersisted(kv, known)
    expect(r.status).toBe('recovered')
    expect(r.state).toEqual(EMPTY_STATE)
    expect(kv.getItem(LEGACY_STORAGE_KEY)).toBe('{not json')
    expect(kv.getItem(BACKUP_KEY)).toBe('{not json')
    expect(r.messages.length).toBeGreaterThan(0)
  })

  it('sanitizes partially broken v1 data', () => {
    const r = loadPersisted(seed({ plan: [entry('M-INFO-105623', 'CS'), { moduleId: 7 }, entry('M-FAKE-1', null)], settings: 'x', saved: 'y' }), known)
    expect(r.status).toBe('migrated')
    expect(planOf(r.state, 'WS2026').plan.map((e) => e.moduleId)).toEqual(['M-INFO-105623'])
    expect(r.state.saved).toEqual([])
  })

  it('keeps unreadable v2 data and falls back to v1', () => {
    const kv = seed(V1)
    kv.setItem(STORAGE_KEY, '{"broken')
    const r = loadPersisted(kv, known)
    expect(kv.getItem(STORAGE_KEY + UNREADABLE_SUFFIX)).toBe('{"broken')
    expect(planOf(r.state, 'WS2026').plan).toHaveLength(2)
  })

  it('reports an unverified migration when storage cannot be written', () => {
    const kv = seed(V1)
    kv.failWrites = true
    const r = loadPersisted(kv, known)
    expect(r.status).toBe('migration-unverified')
    expect(planOf(r.state, 'WS2026').plan).toHaveLength(2) // still usable in memory
    expect(kv.getItem(LEGACY_STORAGE_KEY)).not.toBeNull()
  })

  it('starts empty without any stored data', () => {
    const r = loadPersisted(new MemKV(), known)
    expect(r.status).toBe('empty')
    expect(r.state).toEqual(EMPTY_STATE)
  })

  it('round-trips v2 state through storage', () => {
    const kv = new MemKV()
    const s = addToPlan(addToPlan(EMPTY_STATE, mod('M-INFO-105623'), 'WS2026', 1), mod('M-BGU-100340'), 'SS2027', 2)
    persist(kv, { ...s, activeSemester: 'SS2027' })
    const r = loadPersisted(kv, known)
    expect(r.state).toEqual({ ...s, activeSemester: 'SS2027' })
  })
})

describe('import and export', () => {
  const two = updateSemester(
    addToPlan(addToPlan(EMPTY_STATE, mod('M-INFO-105623'), 'WS2026', 1), mod('M-BGU-100340'), 'SS2027', 2),
    'SS2027',
    (p) => ({ ...p, planNotes: 'summer notes' }),
  )
  const imp = (raw: unknown, active: AppState['activeSemester'] = 'WS2026') => parseImport(JSON.parse(JSON.stringify(raw)), known, active)

  it('uses semester-specific filenames', () => {
    expect(exportFilename('semester', 'WS2026')).toBe('cds-plan-ws2026-27.json')
    expect(exportFilename('semester', 'SS2027')).toBe('cds-plan-ss2027.json')
    expect(exportFilename('all')).toBe('cds-plan-all-semesters.json')
  })

  it('exports and re-imports a single semester into that semester only', () => {
    const file = JSON.parse(exportSemesterPlan(two, 'SS2027'))
    expect(file).toMatchObject({ format: 'cds-study-planner/semester-plan', semester: 'SS2027', exportedFor: 'SS 2027', planNotes: 'summer notes' })
    const p = imp(file)
    expect(p).toMatchObject({ kind: 'semester', semester: 'SS2027', semesterSource: 'file' })
    const other = addToPlan(EMPTY_STATE, mod('M-MATH-102919'), 'WS2026')
    const r = applyImport(other, p, 'replace')
    expect(planOf(r.state, 'SS2027').plan.map((e) => e.moduleId)).toEqual(['M-BGU-100340'])
    expect(planOf(r.state, 'WS2026')).toEqual(planOf(other, 'WS2026')) // unrelated semester untouched
  })

  it('exports and re-imports all semesters', () => {
    const p = imp(JSON.parse(exportAllPlans(two)))
    expect(p.kind).toBe('all')
    const r = applyImport({ ...EMPTY_STATE, activeSemester: 'SS2027' }, p, 'replace')
    expect(r.state).toEqual({ ...two, activeSemester: 'SS2027' })
  })

  it('merges without overwriting existing entries or other semesters', () => {
    const current = updateSemester(EMPTY_STATE, 'WS2026', (p) => ({ ...p, plan: [entry('M-INFO-105623', 'MATH', 5)], planNotes: 'keep' }))
    const r = applyImport(current, imp(JSON.parse(exportAllPlans(two))), 'merge')
    expect(planOf(r.state, 'WS2026').plan).toEqual(current.semesters.WS2026.plan) // category stays MATH
    expect(planOf(r.state, 'WS2026').planNotes).toBe('keep')
    expect(planOf(r.state, 'SS2027').plan.map((e) => e.moduleId)).toEqual(['M-BGU-100340'])
    expect(r.added).toEqual(['M-BGU-100340'])
    expect(applyImport(r.state, imp(JSON.parse(exportAllPlans(two))), 'merge').added).toEqual([])
  })

  it('imports a first-release (v1) file into WS 2026/27 and restores its settings on replace', () => {
    const p = imp({ app: 'CDS Study Planner', exportedFor: 'WS 2026/27', ...V1 }, 'SS2027')
    expect(p).toMatchObject({ kind: 'semester', semester: 'WS2026', semesterSource: 'legacy-file' })
    const current = addToPlan(EMPTY_STATE, mod('M-BGU-100340'), 'SS2027')
    const r = applyImport(current, p, 'replace')
    expect(planOf(r.state, 'WS2026').plan).toHaveLength(2)
    expect(planOf(r.state, 'WS2026').targetEcts).toBe(30)
    expect(planOf(r.state, 'SS2027')).toEqual(planOf(current, 'SS2027'))
    expect(r.state.settings.specialization).toBe('CS')
    expect(r.state.saved).toEqual(['M-BGU-100340'])
  })

  it('imports a partial v1 file (e.g. external courses) into the active semester', () => {
    const p = imp({ externals: [V1.externals[0]] }, 'SS2027')
    expect(p).toMatchObject({ kind: 'semester', semester: 'SS2027', semesterSource: 'active', legacy: null })
    const r = applyImport(two, p, 'merge')
    expect(planOf(r.state, 'SS2027').externals.map((x) => x.id)).toEqual(['ext-1'])
    expect(planOf(r.state, 'SS2027').plan).toEqual(planOf(two, 'SS2027').plan)
    expect(r.state.settings).toEqual(two.settings)
  })

  it('treats files marked mode "merge" as merge-only', () => {
    expect(imp({ mode: 'merge', externals: [V1.externals[0]] }).mergeOnly).toBe(true)
  })

  it('rejects invalid files before changing anything', () => {
    const bad = [null, [], 'text', { foo: 1 }, { format: 'something-else', plan: [] }, { format: 'cds-study-planner/semester-plan', semester: 'WS 2031/32', plan: [] }, { exportedFor: 'SS 2031', plan: [] }, { format: 'cds-study-planner/all-plans', semesters: { XX: {} } }]
    for (const b of bad) expect(() => parseImport(b, known, 'WS2026'), JSON.stringify(b)).toThrow(ImportError)
  })

  it('drops unknown modules and malformed entries on import', () => {
    const p = imp({ format: 'cds-study-planner/semester-plan', semester: 'SS2027', plan: [entry('M-FAKE-1', null), entry('M-BGU-100340', 'SEE'), { moduleId: 1 }] })
    expect(p.kind === 'semester' && p.plan.plan.map((e) => e.moduleId)).toEqual(['M-BGU-100340'])
  })

  it('migrates old stored state shapes via sanitizeState', () => {
    const s = sanitizeState(V1, known)
    expect(s.version).toBe(2)
    expect(planOf(s, 'WS2026').plan).toHaveLength(2)
    expect('targetEcts' in s.settings).toBe(false)
  })
})

describe('stale data from a previous release', () => {
  const current = Object.fromEntries(DATA_FILES.map((f) => [f, load(f)])) as Record<DataFile, unknown>
  // shape of public/data/modules.json before Phase 1, as a browser cache could still serve it
  const oldModules = (current['modules.json'] as Record<string, unknown>[]).map((m) => ({
    ...m,
    offering: { recurrence: (m.recurrence as { normalized: string }).normalized, structureTerms: [], scheduledWS2026: true, scheduledCoursesWS2026: [] },
  }))
  const stale = { ...current, 'modules.json': oldModules }

  it('accepts the current dataset', () => {
    expect(datasetProblems(current)).toEqual([])
  })

  it('detects old-format module data instead of silently reclassifying availability', () => {
    const p = datasetProblems(stale)
    expect(p).toHaveLength(1)
    expect(p[0]).toMatch(/offering\.courseListings missing in 375 module/)
  })

  it('detects missing and malformed files', () => {
    expect(datasetProblems({ ...current, 'regulations.json': undefined })[0]).toMatch(/missing: regulations\.json/)
    expect(datasetProblems({ ...current, 'modules.json': { not: 'a list' } })[0]).toMatch(/modules\.json/)
    expect(datasetProblems({ ...current, 'program-structure.json': [] })[0]).toMatch(/program-structure/)
  })

  it('re-fetches bypassing the cache when the first response is stale (returning visitor)', async () => {
    const calls: string[] = []
    const r = await loadValidated(async (f, mode) => {
      calls.push(`${mode}:${f}`)
      return mode === 'default' ? stale[f] : current[f]
    })
    expect(r.reloaded).toBe(true)
    expect(r.files['modules.json']).toBe(current['modules.json'])
    expect(calls.filter((c) => c.startsWith('reload:'))).toHaveLength(DATA_FILES.length)
  })

  it('uses the first response directly when it is compatible (fresh visitor)', async () => {
    const modes = new Set<string>()
    const r = await loadValidated(async (f, mode) => (modes.add(mode), current[f]))
    expect(r.reloaded).toBe(false)
    expect([...modes]).toEqual(['default'])
  })

  it('reports a recoverable error when the data stays incompatible', async () => {
    await expect(loadValidated(async (f) => stale[f])).rejects.toBeInstanceOf(DataIncompatibleError)
  })

  it('versions data URLs with a content hash generated from public/data at build time', () => {
    const dir = join(__dirname, '../../public/data')
    const h = createHash('sha256')
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) h.update(f).update(readFileSync(join(dir, f)))
    expect(import.meta.env.VITE_DATA_VERSION).toBe(h.digest('hex').slice(0, 12))
  })

  it('requests every academic data file with the versioned URL', () => {
    for (const f of [...DATA_FILES, 'handbook-pages.json']) expect(dataUrl(f)).toBe(`/data/${f}?v=${import.meta.env.VITE_DATA_VERSION}`)
  })
})
