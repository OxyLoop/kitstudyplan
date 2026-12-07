import { availability, EXPECTED } from './availability'
import { languageClass, offerPattern, subjectsOf, isMandatorySomewhere, isResearchProject, type LangClass, type OfferPattern } from './domain'
import { DEFAULT_SEMESTER, semesterById, type Semester } from './semesters'
import type { Module, SpecType, Subject } from './types'

/**
 * Availability in the active semester:
 *  expected  – confirmed, regular or both-semester offering (default)
 *  possible  – expected, plus irregular/uncertain and unspecified offerings
 *  confirmed – explicit semester-specific evidence only
 *  any       – every module, regardless of semester
 */
export type SemesterFilter = 'expected' | 'possible' | 'confirmed' | 'any'
export const SEMESTER_FILTERS: SemesterFilter[] = ['expected', 'possible', 'confirmed', 'any']

export interface Filters {
  q: string
  semester: SemesterFilter
  patterns: OfferPattern[]
  language: 'english-taught' | LangClass | 'any'
  programOnly: boolean
  subjects: Subject[]
  seeProfile: string
  specialization: SpecType | ''
  credits: string // '' = any
  reqType: 'any' | 'mandatory' | 'elective' | 'rosp'
  activity: string[] // includes 'none' for modules without course listing
  savedOnly: boolean
  sort: 'name' | 'ects-asc' | 'ects-desc' | 'id'
}

export const ALL_PATTERNS: OfferPattern[] = ['WT', 'WT+ST', 'ST', 'OTHER']
export const PATTERN_LABEL: Record<OfferPattern, string> = {
  WT: 'Each winter term',
  'WT+ST': 'Winter and summer (each term)',
  ST: 'Summer only',
  OTHER: 'Irregular / unknown',
}

/** Default view: expected in the active semester, English-taught, modules usable in the CDS program. */
export function defaultFilters(preferredLanguage: 'EN' | 'ANY' = 'EN'): Filters {
  return {
    q: '',
    semester: 'expected',
    patterns: [...ALL_PATTERNS],
    language: preferredLanguage === 'EN' ? 'english-taught' : 'any',
    programOnly: true,
    subjects: [],
    seeProfile: '',
    specialization: '',
    credits: '',
    reqType: 'any',
    activity: [],
    savedOnly: false,
    sort: 'name',
  }
}

const PROGRAM_SUBJECTS: Subject[] = ['MATH', 'CS', 'SEE', 'SPEC', 'HPC_RDM', 'IQ']

export function normalize(s: string) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

export function searchText(m: Module): string {
  return normalize(
    [m.name, m.id, m.code ?? '', m.coordinators ?? '', m.organisation ?? '', ...m.components.map((c) => `${c.id} ${c.name}`)].join(' '),
  )
}

export function matchesSemester(m: Module, f: SemesterFilter, s: Semester): boolean {
  if (f === 'any') return true
  const a = availability(m, s).status
  if (f === 'confirmed') return a === 'confirmed'
  if (f === 'expected') return EXPECTED.includes(a)
  return a !== 'other-term' // possible
}

export function matches(m: Module, f: Filters, ctx: { saved: string[]; index: Map<string, string>; semester?: Semester }): boolean {
  if (f.q.trim()) {
    const hay = ctx.index.get(m.id) ?? searchText(m)
    const terms = normalize(f.q).split(/\s+/).filter(Boolean)
    if (!terms.every((t) => hay.includes(t))) return false
  }
  if (!matchesSemester(m, f.semester, ctx.semester ?? semesterById(DEFAULT_SEMESTER))) return false
  if (f.patterns.length < ALL_PATTERNS.length && !f.patterns.includes(offerPattern(m))) return false

  const lc = languageClass(m)
  if (f.language === 'english-taught' && lc !== 'EN' && lc !== 'DE/EN') return false
  if (f.language !== 'english-taught' && f.language !== 'any' && lc !== f.language) return false

  const subs = subjectsOf(m)
  if (f.programOnly && !subs.some((s) => PROGRAM_SUBJECTS.includes(s))) return false
  if (f.subjects.length && !f.subjects.some((s) => subs.includes(s))) return false
  if (f.seeProfile && !m.eligibility.some((e) => e.profile === f.seeProfile)) return false
  if (f.specialization && !m.eligibility.some((e) => e.subject === 'SPEC' && e.specialization === f.specialization)) return false
  if (f.credits && String(m.credits.value ?? 'unknown') !== f.credits) return false

  if (f.reqType === 'mandatory' && !isMandatorySomewhere(m)) return false
  if (f.reqType === 'elective' && !m.eligibility.some((e) => e.groupKind === 'elective')) return false
  if (f.reqType === 'rosp' && !isResearchProject(m)) return false

  if (f.activity.length) {
    const types = m.activityTypes.length ? m.activityTypes : ['none']
    if (!f.activity.some((a) => types.includes(a))) return false
  }
  if (f.savedOnly && !ctx.saved.includes(m.id)) return false
  return true
}

export function sortModules(list: Module[], sort: Filters['sort']): Module[] {
  const out = [...list]
  const ects = (m: Module) => m.credits.value ?? -1
  switch (sort) {
    case 'ects-asc':
      return out.sort((a, b) => ects(a) - ects(b) || a.name.localeCompare(b.name))
    case 'ects-desc':
      return out.sort((a, b) => ects(b) - ects(a) || a.name.localeCompare(b.name))
    case 'id':
      return out.sort((a, b) => a.id.localeCompare(b.id))
    default:
      return out.sort((a, b) => a.name.localeCompare(b.name))
  }
}

export function activeFilterCount(f: Filters, def: Filters): number {
  let n = 0
  for (const k of Object.keys(def) as (keyof Filters)[]) {
    if (k === 'sort' || k === 'q') continue
    if (JSON.stringify(f[k]) !== JSON.stringify(def[k])) n++
  }
  return n
}

/**
 * Filters restored from sessionStorage, validated key by key against the defaults (stored data may come
 * from an older version: e.g. the former semester values "ws" / "scheduled").
 */
export function sanitizeFilters(raw: unknown, def: Filters): Filters {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def
  const r = raw as Record<string, unknown>
  const out: Filters = { ...def }
  const legacy: Record<string, SemesterFilter> = { ws: 'expected', scheduled: 'confirmed' }
  const sem = typeof r.semester === 'string' ? (legacy[r.semester] ?? r.semester) : undefined
  if (SEMESTER_FILTERS.includes(sem as SemesterFilter)) out.semester = sem as SemesterFilter
  for (const k of Object.keys(def) as (keyof Filters)[]) {
    if (k === 'semester' || !(k in r)) continue
    const v = r[k]
    const d = def[k]
    if (Array.isArray(d)) {
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) (out as unknown as Record<string, unknown>)[k] = v
    } else if (typeof v === typeof d) (out as unknown as Record<string, unknown>)[k] = v
  }
  return out
}
