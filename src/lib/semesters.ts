/**
 * Planning semesters. Adding a semester later = one more entry in SEMESTERS (the id union, the
 * per-semester plans, storage, import/export and the selector all follow from this list).
 *
 * `label` uses the handbook's own normalised semester labels ("WS 2026/27", "SS 2027"), which is
 * also how course-table listings and semester notes in modules.json are keyed.
 */
import type { TermNorm } from './types'

export const SEMESTERS = [
  {
    id: 'WS2026',
    label: 'WS 2026/27',
    longLabel: 'Winter Semester 2026/27',
    shortLabel: 'WS 26/27',
    term: 'WT',
    /** Lecture period boundaries are not used; these are the official semester dates (1 Oct – 31 Mar). */
    start: '2026-10-01',
    end: '2027-03-31',
    fileSlug: 'ws2026-27',
  },
  {
    id: 'SS2027',
    label: 'SS 2027',
    longLabel: 'Summer Semester 2027',
    shortLabel: 'SS 27',
    term: 'ST',
    start: '2027-04-01',
    end: '2027-09-30',
    fileSlug: 'ss2027',
  },
] as const satisfies readonly SemesterShape[]

interface SemesterShape {
  id: string
  label: string
  longLabel: string
  shortLabel: string
  term: 'WT' | 'ST'
  start: string
  end: string
  fileSlug: string
}

export type Semester = (typeof SEMESTERS)[number]
export type SemesterId = Semester['id']
export type Term = 'WT' | 'ST'

export const SEMESTER_IDS: SemesterId[] = SEMESTERS.map((s) => s.id)
/** Existing (v1) data and new users start in the winter semester. */
export const DEFAULT_SEMESTER: SemesterId = 'WS2026'

export function isSemesterId(x: unknown): x is SemesterId {
  return typeof x === 'string' && (SEMESTER_IDS as string[]).includes(x)
}

export function semesterById(id: SemesterId): Semester {
  return SEMESTERS.find((s) => s.id === id)!
}

/** Accepts an id ("SS2027") or a label ("SS 2027", "WS 2026/27", "Summer Semester 2027"). */
export function parseSemester(x: unknown): SemesterId | null {
  if (typeof x !== 'string') return null
  const t = x.trim()
  const s = SEMESTERS.find((s) => s.id === t || s.label === t || s.longLabel === t || s.shortLabel === t)
  return s ? s.id : null
}

export const TERM_NAME: Record<Term, string> = { WT: 'winter', ST: 'summer' }
export const otherTerm = (t: Term): Term => (t === 'WT' ? 'ST' : 'WT')

/** Chronological order of any handbook semester label ("SS 2026" < "WS 2026/27" < "SS 2027"). */
export function semesterOrder(label: string): number {
  const m = /^(WS|SS) (\d{4})/.exec(label)
  return m ? Number(m[2]) * 2 + (m[1] === 'WS' ? 1 : 0) : 0
}

/** The same term one year earlier ("SS 2027" → "SS 2026", "WS 2026/27" → "WS 2025/26"). */
export function previousYearLabel(s: Semester): string {
  const y = Number(/\d{4}/.exec(s.label)![0]) - 1
  return s.term === 'ST' ? `SS ${y}` : `WS ${y}/${String(y + 1).slice(2)}`
}

/** Does a recurrence value describe a regular offering in this term? */
export function recurrenceCovers(r: TermNorm, term: Term): boolean {
  return r === term || r === 'WT+ST'
}
