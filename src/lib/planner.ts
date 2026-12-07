import { SUBJECT_ORDER } from './domain'
import { DEFAULT_SEMESTER, SEMESTERS, SEMESTER_IDS, isSemesterId, parseSemester, semesterById, type SemesterId } from './semesters'
import type { CampusEvent } from './timetable'
import type { Module, SpecType, Subject } from './types'

// ------------------------------------------------------------------ state shapes

export type Day = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat'
export const DAYS: Day[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export interface TimeSlot {
  id: string
  day: Day
  start: string // HH:MM, entered manually by the student
  end: string
  label?: string
}

export interface PlanEntry {
  moduleId: string
  /** The single subject this module's credits are accounted to (null = not yet assigned). */
  category: Subject | null
  note: string
  times: TimeSlot[]
  addedAt: number
}

export type RegistrationStatus = 'planned' | 'applied' | 'waitlisted' | 'accepted' | 'rejected'
export type RecognitionStatus = 'pending' | 'confirmed' | 'rejected'

export const REGISTRATION_LABEL: Record<RegistrationStatus, string> = {
  planned: 'Planned',
  applied: 'Applied',
  waitlisted: 'Waitlisted',
  accepted: 'Accepted',
  rejected: 'Rejected',
}
export const RECOGNITION_LABEL: Record<RecognitionStatus, string> = {
  pending: 'Credit recognition pending verification',
  confirmed: 'Credit recognition confirmed',
  rejected: 'Credit recognition rejected',
}

/**
 * A course entered manually by the student that is not part of the Module Handbook
 * (e.g. a Language Center course). Nothing about it is handbook data.
 */
export interface ExternalCourse {
  id: string // "ext-<course number or timestamp>"
  title: string
  courseNumber: string
  ects: number
  /** Subject the student intends to count it towards (one only). */
  category: Subject | null
  provider: string
  room: string
  startDate: string // YYYY-MM-DD
  times: TimeSlot[]
  registration: RegistrationStatus
  recognition: RecognitionStatus
  /** Always false while planning: planned credits are never completed credits. */
  completed: boolean
  note: string
  addedAt: number
}

export interface TimetablePrefs {
  /** Owner IDs (module or external course) hidden in the calendar. */
  hidden: string[]
  /** Selected alternative group per event number. */
  groupChoice: Record<string, string>
  /** Events imported by the student from an exported calendar file (.ics). */
  imported: CampusEvent[]
  /** Event numbers whose import was accepted although a manually verified record exists. */
  acceptedImports: string[]
}

export const EMPTY_TIMETABLE: TimetablePrefs = { hidden: [], groupChoice: {}, imported: [], acceptedImports: [] }

/** Global preferences (shared by all semesters). */
export interface Settings {
  preferredLanguage: 'EN' | 'ANY'
  seeProfile: string | null
  eeFocus: string | null
  specialization: SpecType | null
}

/** Everything that belongs to one planning semester. */
export interface SemesterPlan {
  plan: PlanEntry[]
  externals: ExternalCourse[]
  timetable: TimetablePrefs
  planNotes: string
  targetEcts: number | null
}

export interface AppState {
  version: 2
  /** The semester shown and planned in the UI. */
  activeSemester: SemesterId
  /** One independent plan per semester (every id in SEMESTERS is present). */
  semesters: Record<SemesterId, SemesterPlan>
  saved: string[]
  compare: string[]
  settings: Settings
}

export const DEFAULT_SETTINGS: Settings = {
  preferredLanguage: 'EN',
  seeProfile: null,
  eeFocus: null,
  specialization: null,
}

export const EMPTY_SEMESTER_PLAN: SemesterPlan = { plan: [], externals: [], timetable: EMPTY_TIMETABLE, planNotes: '', targetEcts: null }

export const emptySemesters = (): Record<SemesterId, SemesterPlan> =>
  Object.fromEntries(SEMESTER_IDS.map((id) => [id, EMPTY_SEMESTER_PLAN])) as Record<SemesterId, SemesterPlan>

export const EMPTY_STATE: AppState = {
  version: 2,
  activeSemester: DEFAULT_SEMESTER,
  semesters: emptySemesters(),
  saved: [],
  compare: [],
  settings: DEFAULT_SETTINGS,
}

export const MAX_COMPARE = 3

export const planOf = (s: AppState, id: SemesterId = s.activeSemester): SemesterPlan => s.semesters[id] ?? EMPTY_SEMESTER_PLAN
export const activePlan = (s: AppState): SemesterPlan => planOf(s)

/** Immutable update of one semester's plan. */
export function updateSemester(s: AppState, id: SemesterId, fn: (p: SemesterPlan) => SemesterPlan): AppState {
  return { ...s, semesters: { ...s.semesters, [id]: fn(planOf(s, id)) } }
}

// ------------------------------------------------------------------ assignment options

export interface AssignmentOption {
  subject: Subject
  valid: boolean
  reason?: string
}

/**
 * Subjects a module may be accounted to, given the student's settings.
 * Derived only from the handbook's program structure listings.
 */
export function assignmentOptions(m: Module, s: Settings): AssignmentOption[] {
  const out: AssignmentOption[] = []
  for (const subject of SUBJECT_ORDER) {
    const el = m.eligibility.filter((e) => e.subject === subject)
    if (!el.length) continue
    if (subject === 'SEE') {
      if (!s.seeProfile) {
        out.push({ subject, valid: true, reason: `Eligible in SEE profile(s): ${unique(el.map((e) => e.profile)).join(', ')}` })
      } else {
        const match = el.filter((e) => e.profile === s.seeProfile)
        if (!match.length) {
          out.push({ subject, valid: false, reason: `Only eligible in SEE profile(s) ${unique(el.map((e) => e.profile)).join(', ')} — your profile is ${s.seeProfile}` })
        } else if (s.seeProfile === 'Electrical Engineering and Information Technology' && s.eeFocus && !match.some((e) => e.focus === s.eeFocus)) {
          out.push({ subject, valid: false, reason: `Not listed in your focus (${s.eeFocus})` })
        } else out.push({ subject, valid: true })
      }
      continue
    }
    if (subject === 'SPEC') {
      if (!s.specialization) {
        out.push({ subject, valid: true, reason: `Eligible in: ${unique(el.map(specLabel)).join(', ')}` })
        continue
      }
      const match = el.filter((e) => e.specialization === s.specialization && (s.specialization !== 'SEE' || !s.seeProfile || e.profile === s.seeProfile))
      if (!match.length) {
        out.push({ subject, valid: false, reason: `Not listed in your specialization (eligible in: ${unique(el.map(specLabel)).join(', ')})` })
      } else if (s.specialization === 'SEE' && s.seeProfile === 'Electrical Engineering and Information Technology' && s.eeFocus && !match.some((e) => e.focus === s.eeFocus)) {
        out.push({ subject, valid: false, reason: `Not listed in your focus (${s.eeFocus})` })
      } else out.push({ subject, valid: true })
      continue
    }
    out.push({ subject, valid: true })
  }
  return out
}

function specLabel(e: { specialization: SpecType | null; profile: string | null }) {
  if (e.specialization === 'SEE') return `SEE · ${e.profile}`
  return e.specialization === 'MATH' ? 'Mathematics' : 'Computer Science'
}

function unique<T>(xs: (T | null)[]): T[] {
  return [...new Set(xs.filter((x): x is T => x !== null))]
}

/** Auto-assign only when exactly one valid subject exists; otherwise the student decides. */
export function defaultCategory(m: Module, s: Settings): Subject | null {
  const valid = assignmentOptions(m, s).filter((o) => o.valid)
  return valid.length === 1 ? valid[0].subject : null
}

// ------------------------------------------------------------------ plan operations

/** Adds a module to one semester's plan (default: the active semester). Duplicates within a semester are prevented. */
export function addToPlan(state: AppState, m: Module, semester: SemesterId = state.activeSemester, now = Date.now()): AppState {
  if (planOf(state, semester).plan.some((e) => e.moduleId === m.id)) return state // duplicate selection prevented
  const entry: PlanEntry = { moduleId: m.id, category: defaultCategory(m, state.settings), note: '', times: [], addedAt: now }
  return updateSemester(state, semester, (p) => ({ ...p, plan: [...p.plan, entry] }))
}

export function removeFromPlan(state: AppState, id: string, semester: SemesterId = state.activeSemester): AppState {
  return updateSemester(state, semester, (p) => ({ ...p, plan: p.plan.filter((e) => e.moduleId !== id) }))
}

export function addExternal(state: AppState, x: ExternalCourse, semester: SemesterId = state.activeSemester): AppState {
  if (planOf(state, semester).externals.some((y) => y.id === x.id)) return state
  return updateSemester(state, semester, (p) => ({ ...p, externals: [...p.externals, x] }))
}

export function toggleList(list: string[], id: string, max?: number): string[] {
  if (list.includes(id)) return list.filter((x) => x !== id)
  if (max !== undefined && list.length >= max) return list
  return [...list, id]
}

/** Semesters (in order) whose plan contains this module. */
export function semestersWithModule(state: AppState, moduleId: string): SemesterId[] {
  return SEMESTER_IDS.filter((id) => planOf(state, id).plan.some((e) => e.moduleId === moduleId))
}

// ------------------------------------------------------------------ ECTS accounting

export interface EctsSummary {
  /** Planned ECTS (handbook modules + external courses not rejected). */
  total: number
  /** Planned ECTS per assigned subject; each item is counted exactly once. */
  bySubject: Record<Subject, number>
  /** Part of bySubject that comes from external courses whose recognition is not confirmed. */
  unverifiedBySubject: Record<Subject, number>
  unassigned: number
  /** External ECTS whose credit recognition is still pending (included in total). */
  pendingRecognition: number
  /** ECTS from external courses (included in total). */
  externalTotal: number
  /** Completed ECTS. The planner never marks anything completed, so this stays 0. */
  completed: number
  unknownCredits: string[] // module IDs whose credits are not a single number
}

const zeroSubjects = () => Object.fromEntries(SUBJECT_ORDER.map((s) => [s, 0])) as Record<Subject, number>

/** Counts planned credits; external courses only count if their registration was not rejected. */
export function externalCounts(x: ExternalCourse): boolean {
  return x.registration !== 'rejected' && Number.isFinite(x.ects) && x.ects > 0
}

/** Each planned module or external course is counted exactly once, in its assigned subject. */
export function ectsSummary(plan: PlanEntry[], byId: Map<string, Module>, externals: ExternalCourse[] = []): EctsSummary {
  const bySubject = zeroSubjects()
  const unverifiedBySubject = zeroSubjects()
  let total = 0
  let unassigned = 0
  let pendingRecognition = 0
  let externalTotal = 0
  const unknownCredits: string[] = []
  for (const e of plan) {
    const m = byId.get(e.moduleId)
    if (!m) continue
    const v = m.credits.value
    if (v === null) {
      unknownCredits.push(m.id)
      continue
    }
    total += v
    if (e.category) bySubject[e.category] += v
    else unassigned += v
  }
  for (const x of externals) {
    if (!externalCounts(x)) continue
    total += x.ects
    externalTotal += x.ects
    if (x.recognition === 'pending') pendingRecognition += x.ects
    if (x.category) {
      bySubject[x.category] += x.ects
      if (x.recognition !== 'confirmed') unverifiedBySubject[x.category] += x.ects
    } else unassigned += x.ects
  }
  return { total, bySubject, unverifiedBySubject, unassigned, pendingRecognition, externalTotal, completed: 0, unknownCredits }
}

export const semesterSummary = (state: AppState, id: SemesterId, byId: Map<string, Module>) =>
  ectsSummary(planOf(state, id).plan, byId, planOf(state, id).externals)

// ------------------------------------------------------------------ combined degree plan

export interface Duplicate {
  id: string // module ID or external course ID
  kind: 'module' | 'external'
  /** All semesters it is planned in (in order); it is counted only in the first one. */
  semesters: SemesterId[]
}

export interface CombinedPlan {
  /** Every planned module once (first semester wins), in semester order. */
  plan: PlanEntry[]
  externals: ExternalCourse[]
  /** Semester each counted item comes from. */
  origin: Map<string, SemesterId>
  duplicates: Duplicate[]
}

/** Gap between semesters in the combined ordering (larger than any Date.now() value). */
const SEMESTER_ORDER_STEP = 1e14

/**
 * All semester plans merged for degree accounting. A module (or external course) planned in more than
 * one semester counts once — in the earliest semester — and is reported as a duplicate.
 * `addedAt` is rebased so that the combined order is semester order first, then the order of adding
 * (used by the 80-ECTS rule as a proxy for examination order).
 */
export function combinedPlan(state: AppState): CombinedPlan {
  const plan: PlanEntry[] = []
  const externals: ExternalCourse[] = []
  const origin = new Map<string, SemesterId>()
  const seen = new Map<string, Duplicate>()
  SEMESTERS.forEach((sem, i) => {
    const p = planOf(state, sem.id)
    for (const e of [...p.plan].sort((a, b) => a.addedAt - b.addedAt)) {
      const d = seen.get(e.moduleId)
      if (d) {
        d.semesters.push(sem.id)
        continue
      }
      seen.set(e.moduleId, { id: e.moduleId, kind: 'module', semesters: [sem.id] })
      origin.set(e.moduleId, sem.id)
      plan.push({ ...e, addedAt: i * SEMESTER_ORDER_STEP + e.addedAt })
    }
    for (const x of [...p.externals].sort((a, b) => a.addedAt - b.addedAt)) {
      const d = seen.get(x.id)
      if (d) {
        d.semesters.push(sem.id)
        continue
      }
      seen.set(x.id, { id: x.id, kind: 'external', semesters: [sem.id] })
      origin.set(x.id, sem.id)
      externals.push({ ...x, addedAt: i * SEMESTER_ORDER_STEP + x.addedAt })
    }
  })
  return { plan, externals, origin, duplicates: [...seen.values()].filter((d) => d.semesters.length > 1) }
}

export function combinedSummary(state: AppState, byId: Map<string, Module>): EctsSummary {
  const c = combinedPlan(state)
  return ectsSummary(c.plan, byId, c.externals)
}

// ------------------------------------------------------------------ schedule

export const toMinutes = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t)
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
}

export function slotValid(s: TimeSlot): boolean {
  const a = toMinutes(s.start)
  const b = toMinutes(s.end)
  return !Number.isNaN(a) && !Number.isNaN(b) && b > a
}

export interface Conflict {
  a: { moduleId: string; slot: TimeSlot }
  b: { moduleId: string; slot: TimeSlot }
}

/** Anything with manually entered times: a plan entry, or an external course mapped via scheduleItems(). */
export type Scheduled = Pick<PlanEntry, 'moduleId' | 'times'>

/** Schedule items of ONE semester's plan (conflicts are only ever checked within a semester). */
export function scheduleItems(plan: PlanEntry[], externals: ExternalCourse[] = []): Scheduled[] {
  return [...plan, ...externals.filter((x) => x.registration !== 'rejected').map((x) => ({ moduleId: x.id, times: x.times }))]
}

/** Overlaps between manually entered time slots only. Touching slots (10:00–11:30 / 11:30–13:00) do not conflict. */
export function findConflicts(plan: Scheduled[]): Conflict[] {
  const slots = plan.flatMap((e) => e.times.filter(slotValid).map((slot) => ({ moduleId: e.moduleId, slot })))
  const out: Conflict[] = []
  for (let i = 0; i < slots.length; i++)
    for (let j = i + 1; j < slots.length; j++) {
      const x = slots[i]
      const y = slots[j]
      if (x.slot.day !== y.slot.day) continue
      if (toMinutes(x.slot.start) < toMinutes(y.slot.end) && toMinutes(y.slot.start) < toMinutes(x.slot.end))
        out.push({ a: x, b: y })
    }
  return out
}

export type ScheduleStatus =
  | { kind: 'empty' }
  | { kind: 'conflicts'; conflicts: Conflict[]; unverified: string[] }
  | { kind: 'unverified'; unverified: string[] }
  | { kind: 'clear' }

export function scheduleStatus(plan: Scheduled[]): ScheduleStatus {
  if (!plan.length) return { kind: 'empty' }
  const conflicts = findConflicts(plan)
  const unverified = plan.filter((e) => !e.times.some(slotValid)).map((e) => e.moduleId)
  if (conflicts.length) return { kind: 'conflicts', conflicts, unverified }
  if (unverified.length) return { kind: 'unverified', unverified }
  return { kind: 'clear' }
}

// ------------------------------------------------------------------ sanitising (storage + import)

/** Current storage key. */
export const STORAGE_KEY = 'cds-study-planner/v2'
/** Single-semester (WS 2026/27) storage of the first release. Never deleted: it stays as the original backup. */
export const LEGACY_STORAGE_KEY = 'cds-study-planner/v1'

function sanitizeTimes(xs: unknown, owner: string): TimeSlot[] {
  if (!Array.isArray(xs)) return []
  return xs
    .filter((t) => t && typeof t.start === 'string' && typeof t.end === 'string')
    .map((t, i) => ({
      id: typeof t.id === 'string' ? t.id : `t${i}-${owner}`,
      day: (DAYS.includes(t.day) ? t.day : 'Mon') as Day,
      start: t.start,
      end: t.end,
      label: typeof t.label === 'string' ? t.label : undefined,
    }))
}

const REG: RegistrationStatus[] = ['planned', 'applied', 'waitlisted', 'accepted', 'rejected']
const REC: RecognitionStatus[] = ['pending', 'confirmed', 'rejected']
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

export function sanitizeExternal(raw: unknown): ExternalCourse | null {
  const x = obj(raw) as Partial<ExternalCourse>
  const title = str(x.title).trim()
  const ects = Number(x.ects)
  if (!title || !Number.isFinite(ects) || ects < 0) return null
  const id = str(x.id) || `ext-${str(x.courseNumber) || title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  return {
    id: id.startsWith('ext-') ? id : `ext-${id}`,
    title,
    courseNumber: str(x.courseNumber),
    ects,
    category: SUBJECT_ORDER.includes(x.category as Subject) ? (x.category as Subject) : null,
    provider: str(x.provider),
    room: str(x.room),
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(str(x.startDate)) ? str(x.startDate) : '',
    times: sanitizeTimes(x.times, id),
    registration: REG.includes(x.registration as RegistrationStatus) ? (x.registration as RegistrationStatus) : 'planned',
    recognition: REC.includes(x.recognition as RecognitionStatus) ? (x.recognition as RecognitionStatus) : 'pending',
    completed: false, // the planner never records completed credits
    note: str(x.note),
    addedAt: typeof x.addedAt === 'number' ? x.addedAt : 0,
  }
}

function sanitizeTimetable(raw: unknown): TimetablePrefs {
  const t = obj(raw) as Partial<TimetablePrefs>
  const strings = (xs: unknown) => (Array.isArray(xs) ? xs.filter((x): x is string => typeof x === 'string') : [])
  const groupChoice: Record<string, string> = {}
  if (t.groupChoice && typeof t.groupChoice === 'object')
    for (const [k, v] of Object.entries(t.groupChoice)) if (typeof v === 'string') groupChoice[k] = v
  const imported = Array.isArray(t.imported)
    ? t.imported.filter((e): e is CampusEvent => !!e && typeof e.eventNumber === 'string' && Array.isArray(e.appointments))
    : []
  return { hidden: strings(t.hidden), groupChoice, imported, acceptedImports: strings(t.acceptedImports) }
}

const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/** One semester's plan from untrusted data (stored state, a semester export or a v1 file). */
export function sanitizeSemesterPlan(raw: unknown, knownIds?: Set<string>): SemesterPlan {
  const r = obj(raw)
  const seen = new Set<string>()
  const plan: PlanEntry[] = []
  for (const e of Array.isArray(r.plan) ? r.plan : []) {
    if (!e || typeof e.moduleId !== 'string' || seen.has(e.moduleId)) continue
    if (knownIds && !knownIds.has(e.moduleId)) continue
    seen.add(e.moduleId)
    plan.push({
      moduleId: e.moduleId,
      category: SUBJECT_ORDER.includes(e.category as Subject) ? (e.category as Subject) : null,
      note: typeof e.note === 'string' ? e.note : '',
      times: sanitizeTimes(e.times, e.moduleId),
      addedAt: typeof e.addedAt === 'number' ? e.addedAt : 0,
    })
  }
  const externals: ExternalCourse[] = []
  for (const x of Array.isArray(r.externals) ? r.externals : []) {
    const c = sanitizeExternal(x)
    if (c && !externals.some((y) => y.id === c.id)) externals.push(c)
  }
  return {
    plan,
    externals,
    timetable: sanitizeTimetable(r.timetable),
    planNotes: typeof r.planNotes === 'string' ? r.planNotes : '',
    targetEcts: positive(r.targetEcts),
  }
}

function sanitizeSettings(raw: unknown): Settings {
  const s = obj(raw)
  return {
    preferredLanguage: s.preferredLanguage === 'ANY' ? 'ANY' : 'EN',
    seeProfile: typeof s.seeProfile === 'string' ? s.seeProfile : null,
    eeFocus: typeof s.eeFocus === 'string' ? s.eeFocus : null,
    specialization: s.specialization === 'MATH' || s.specialization === 'CS' || s.specialization === 'SEE' ? s.specialization : null,
  }
}

/** True for multi-semester (v2) data. Everything else is treated as single-semester v1 data. */
export function isMultiSemester(raw: unknown): boolean {
  const r = obj(raw)
  return r.version === 2 || (!!r.semesters && typeof r.semesters === 'object' && !Array.isArray(r.semesters))
}

/** The semester a v1 file was made for (its "exportedFor"), if it names a known one. */
export function legacySemester(raw: unknown): SemesterId | null {
  return parseSemester(obj(raw).exportedFor)
}

/**
 * Sanitises stored or imported state. Multi-semester (v2) data is checked semester by semester;
 * single-semester (v1) data is migrated: its plan, external courses, times, notes, timetable choices
 * and target ECTS become the WS 2026/27 plan, every other semester starts empty, and the settings,
 * saved modules and comparison are kept. Never throws.
 */
export function sanitizeState(raw: unknown, knownIds?: Set<string>): AppState {
  const r = obj(raw)
  const ids = (xs: unknown) =>
    Array.isArray(xs) ? [...new Set(xs.filter((x): x is string => typeof x === 'string' && (!knownIds || knownIds.has(x))))] : []
  const semesters = emptySemesters()
  let activeSemester: SemesterId = DEFAULT_SEMESTER
  if (isMultiSemester(r)) {
    const src = obj(r.semesters)
    for (const id of SEMESTER_IDS) if (id in src) semesters[id] = sanitizeSemesterPlan(src[id], knownIds)
    if (isSemesterId(r.activeSemester)) activeSemester = r.activeSemester
  } else {
    // v1: the only plan was the WS 2026/27 plan; its target ECTS lived in the settings
    const target = legacySemester(r) ?? DEFAULT_SEMESTER
    semesters[target] = sanitizeSemesterPlan({ ...r, targetEcts: obj(r.settings).targetEcts }, knownIds)
    activeSemester = target
  }
  return {
    version: 2,
    activeSemester,
    semesters,
    saved: ids(r.saved),
    compare: ids(r.compare).slice(0, MAX_COMPARE),
    settings: sanitizeSettings(r.settings),
  }
}

// ------------------------------------------------------------------ merge

/** Adds entries of `incoming` that are not in `current` yet; existing entries stay untouched. */
export function mergeSemesterPlan(current: SemesterPlan, incoming: SemesterPlan): { plan: SemesterPlan; added: string[] } {
  const added: string[] = []
  const plan = [...current.plan]
  for (const e of incoming.plan)
    if (!plan.some((p) => p.moduleId === e.moduleId)) {
      plan.push(e)
      added.push(e.moduleId)
    }
  const externals = [...current.externals]
  for (const x of incoming.externals)
    if (!externals.some((y) => y.id === x.id)) {
      externals.push(x)
      added.push(x.title)
    }
  return { plan: { ...current, plan, externals }, added }
}

/**
 * Additive import of every semester in `incoming`. Existing entries, notes, saved modules,
 * comparison and settings are left untouched; semesters without new entries are unchanged.
 */
export function mergeState(current: AppState, incoming: AppState): { state: AppState; added: string[]; addedBySemester: Partial<Record<SemesterId, string[]>> } {
  let state = current
  const added: string[] = []
  const addedBySemester: Partial<Record<SemesterId, string[]>> = {}
  for (const id of SEMESTER_IDS) {
    const r = mergeSemesterPlan(planOf(state, id), planOf(incoming, id))
    if (!r.added.length) continue
    state = updateSemester(state, id, () => r.plan)
    added.push(...r.added)
    addedBySemester[id] = r.added
  }
  return { state, added, addedBySemester }
}

// ------------------------------------------------------------------ export

const APP = 'CDS Study Planner'
export const FORMAT_SEMESTER = 'cds-study-planner/semester-plan'
export const FORMAT_ALL = 'cds-study-planner/all-plans'

export function exportSemesterPlan(state: AppState, id: SemesterId = state.activeSemester): string {
  const s = semesterById(id)
  const p = planOf(state, id)
  return JSON.stringify(
    { app: APP, format: FORMAT_SEMESTER, version: 2, semester: s.id, exportedFor: s.label, handbookDate: '2026-10-20', ...p },
    null,
    2,
  )
}

export function exportAllPlans(state: AppState): string {
  return JSON.stringify({ app: APP, format: FORMAT_ALL, handbookDate: '2026-10-20', ...state }, null, 2)
}

/** Kept for compatibility: exports the whole state (all semesters). */
export const exportPlan = exportAllPlans

export function exportFilename(kind: 'semester' | 'all', id?: SemesterId): string {
  return kind === 'all' ? 'cds-plan-all-semesters.json' : `cds-plan-${semesterById(id ?? DEFAULT_SEMESTER).fileSlug}.json`
}

// ------------------------------------------------------------------ import

export type ImportPlan =
  | { kind: 'all'; state: AppState; mergeOnly: boolean }
  | {
      kind: 'semester'
      semester: SemesterId
      /** How the target semester was determined. */
      semesterSource: 'file' | 'legacy-file' | 'active'
      plan: SemesterPlan
      /** A v1 file carries saved modules, comparison and settings; a replacing import restores them as before. */
      legacy: { saved: string[]; compare: string[]; settings: Settings } | null
      mergeOnly: boolean
    }

export class ImportError extends Error {}

/**
 * Validates an imported file before anything is changed. Recognises
 *   - all-plans exports (v2)          → kind "all"
 *   - semester-plan exports (v2)      → kind "semester", semester from the file
 *   - v1 exports / partial v1 files   → kind "semester", semester from "exportedFor" or the active semester
 * Throws ImportError for anything else.
 */
export function parseImport(raw: unknown, knownIds: Set<string>, active: SemesterId): ImportPlan {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ImportError('The file does not contain a plan object.')
  const r = raw as Record<string, unknown>
  const mergeOnly = r.mode === 'merge'
  if (r.format === FORMAT_ALL || (r.format === undefined && isMultiSemester(r))) {
    if (!r.semesters || typeof r.semesters !== 'object') throw new ImportError('The file has no "semesters" section.')
    const unknown = Object.keys(r.semesters as object).filter((k) => !isSemesterId(k))
    if (unknown.length && unknown.length === Object.keys(r.semesters as object).length)
      throw new ImportError(`Unknown semester(s): ${unknown.join(', ')}.`)
    return { kind: 'all', state: sanitizeState(r, knownIds), mergeOnly }
  }
  if (r.format === FORMAT_SEMESTER) {
    const sem = parseSemester(r.semester) ?? parseSemester(r.exportedFor)
    if (!sem) throw new ImportError(`Unknown semester "${String(r.semester ?? r.exportedFor ?? '')}".`)
    if (!Array.isArray(r.plan) && !Array.isArray(r.externals)) throw new ImportError('No "plan" or "externals" found.')
    return { kind: 'semester', semester: sem, semesterSource: 'file', plan: sanitizeSemesterPlan(r, knownIds), legacy: null, mergeOnly }
  }
  if (r.format !== undefined) throw new ImportError(`Unsupported file format "${String(r.format)}".`)
  // v1 (first release) export, or a partial file such as an external-course file
  if (!Array.isArray(r.plan) && !Array.isArray(r.externals)) throw new ImportError('No "plan" or "externals" found.')
  if (r.exportedFor !== undefined && !legacySemester(r)) throw new ImportError(`Unknown semester "${String(r.exportedFor)}".`)
  const fromFile = legacySemester(r)
  const s = sanitizeState(r, knownIds)
  const sem = fromFile ?? active
  const plan = sanitizeSemesterPlan({ ...r, targetEcts: obj(r.settings).targetEcts }, knownIds)
  const isFullState = 'settings' in r || 'saved' in r
  return {
    kind: 'semester',
    semester: sem,
    semesterSource: fromFile ? 'legacy-file' : 'active',
    plan,
    legacy: isFullState ? { saved: s.saved, compare: s.compare, settings: s.settings } : null,
    mergeOnly,
  }
}

export interface ImportResult {
  state: AppState
  /** Human-readable summary of what changed. */
  message: string
  added: string[]
}

/**
 * Applies a validated import.
 *   merge   – adds missing entries only, in the semester(s) the file is for; nothing is overwritten
 *   replace – semester file: replaces only that semester's plan (a v1 file also restores its saved
 *             modules, comparison and settings, as the first release did); all-plans file: replaces
 *             every semester, saved modules, comparison and settings
 */
export function applyImport(current: AppState, imp: ImportPlan, mode: 'replace' | 'merge'): ImportResult {
  if (imp.kind === 'all') {
    if (mode === 'merge') {
      const r = mergeState(current, imp.state)
      const parts = Object.entries(r.addedBySemester).map(([id, xs]) => `${semesterById(id as SemesterId).label}: ${xs!.join(', ')}`)
      return { state: r.state, added: r.added, message: parts.length ? `Added ${parts.join(' · ')}. Existing entries unchanged.` : 'Nothing new to add — everything in the file is already in your plans.' }
    }
    const counts = SEMESTER_IDS.map((id) => `${semesterById(id).label}: ${planOf(imp.state, id).plan.length} module(s), ${planOf(imp.state, id).externals.length} external`)
    return { state: { ...imp.state, activeSemester: current.activeSemester }, added: [], message: `Replaced all plans (${counts.join(' · ')}).` }
  }
  const label = semesterById(imp.semester).label
  if (mode === 'merge') {
    const r = mergeSemesterPlan(planOf(current, imp.semester), imp.plan)
    return {
      state: r.added.length ? updateSemester(current, imp.semester, () => r.plan) : current,
      added: r.added,
      message: r.added.length ? `Added to ${label}: ${r.added.join(', ')}. Existing entries unchanged.` : `Nothing new to add — everything in the file is already in your ${label} plan.`,
    }
  }
  let state = updateSemester(current, imp.semester, () => imp.plan)
  if (imp.legacy) state = { ...state, saved: imp.legacy.saved, compare: imp.legacy.compare, settings: imp.legacy.settings }
  return {
    state,
    added: [],
    message: `Replaced the ${label} plan: ${imp.plan.plan.length} module(s), ${imp.plan.externals.length} external course(s).${imp.legacy ? ' Saved modules and settings restored from the file.' : ''} Other semesters unchanged.`,
  }
}
