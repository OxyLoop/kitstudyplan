/**
 * Semester availability of a module, derived only from handbook evidence (modules.json → offering).
 *
 *  confirmed    explicit evidence for exactly this semester: a course listed for it in a component's
 *               course table, or a sentence that explicitly says the module/course is offered then
 *  regular      recurrence "Each <term>" for the semester's term (expected, NOT confirmed)
 *  both         recurrence "Each term" (expected, NOT confirmed)
 *  uncertain    recurrence "Irregular" or "see Annotations"
 *  other-term   recurrence names the other term only
 *  unspecified  no recurrence in the handbook
 *
 * Contradictions (e.g. a listed course while the recurrence names the other term, "not offered" notes,
 * usage limits ending before the semester) are reported as warnings; they never change the evidence.
 */
import { otherTerm, previousYearLabel, recurrenceCovers, semesterOrder, TERM_NAME, type Semester } from './semesters'
import type { Module, OfferingNote, ScheduledCourse } from './types'

export type Availability = 'confirmed' | 'regular' | 'both' | 'uncertain' | 'other-term' | 'unspecified'

export const AVAILABILITY_ORDER: Availability[] = ['confirmed', 'regular', 'both', 'uncertain', 'other-term', 'unspecified']
/** Shown by the default "Expected in …" filter. */
export const EXPECTED: Availability[] = ['confirmed', 'regular', 'both']

export interface AvailabilityWarning {
  code: 'recurrence-mismatch' | 'not-offered' | 'last-offered' | 'last-chance' | 'usage-ends' | 'usage-starts'
  text: string
  page: number | null
  quote?: string
}

export interface AvailabilityInfo {
  status: Availability
  /** Courses the handbook lists for this semester. */
  listings: ScheduledCourse[]
  /** Explicit sentences announcing an offering in this semester. */
  confirmingNotes: OfferingNote[]
  warnings: AvailabilityWarning[]
  /** Every handbook sentence naming this semester (any kind), for display. */
  notes: OfferingNote[]
  /** Listing for the same term one year earlier (e.g. SS 2026 for SS 2027): context only, never a confirmation. */
  previous: { label: string; courses: ScheduledCourse[] } | null
}

const POSITIVE = new Set(['offered', 'first-offered'])

export function availability(m: Module, s: Semester): AvailabilityInfo {
  const o = m.offering
  const listings = o.courseListings.find((b) => b.semester === s.label)?.courses ?? []
  const notes = o.notes.filter((n) => n.semester === s.label)
  const confirmingNotes = notes.filter((n) => POSITIVE.has(n.kind))
  const confirmed = listings.length > 0 || confirmingNotes.length > 0
  const r = m.recurrence.normalized
  const base: Availability =
    r === 'WT+ST' ? 'both' : r === s.term ? 'regular' : r === otherTerm(s.term) ? 'other-term' : r === 'UNKNOWN' ? 'unspecified' : 'uncertain'

  const warnings: AvailabilityWarning[] = []
  if (confirmed && !recurrenceCovers(r, s.term))
    warnings.push({
      code: 'recurrence-mismatch',
      page: m.pages.start,
      text: `The module recurrence is "${m.recurrence.raw ?? 'not specified'}", but ${
        listings.length ? `a ${s.label} course is listed (${[...new Set(listings.map((c) => c.title))].join('; ')})` : `the handbook announces an offering in ${s.label}`
      }. Check whether the complete module is offered in ${s.label}.`,
    })
  for (const n of notes.filter((n) => n.kind === 'not-offered'))
    warnings.push({ code: 'not-offered', page: n.page, quote: n.text, text: `The handbook states that ${n.sourceKind === 'component' ? `a course of this module (${n.sourceId})` : 'this module'} is not offered in ${s.label}.` })
  for (const n of o.notes.filter((n) => n.kind === 'last-offered')) {
    const d = semesterOrder(n.semester) - semesterOrder(s.label)
    if (d < 0)
      warnings.push({ code: 'last-offered', page: n.page, quote: n.text, text: `The handbook names ${n.semester} as the last offering${n.sourceKind === 'component' ? ` of a course (${n.sourceId})` : ''}.` })
    else if (d === 0)
      warnings.push({ code: 'last-chance', page: n.page, quote: n.text, text: `The handbook says ${s.label} is the last offering${n.sourceKind === 'component' ? ` of a course (${n.sourceId})` : ''}.` })
  }
  for (const u of o.usage) {
    if (u.kind === 'until' && u.date < s.start)
      warnings.push({ code: 'usage-ends', page: u.page, quote: u.raw, text: `Usage${u.path ? ` in "${lastPart(u.path)}"` : ''} ends on ${u.date}, before ${s.label} begins.` })
    if (u.kind === 'from' && u.date > s.end)
      warnings.push({ code: 'usage-starts', page: u.page, quote: u.raw, text: `Usage${u.path ? ` in "${lastPart(u.path)}"` : ''} starts on ${u.date}, after ${s.label} ends.` })
  }
  const prevLabel = previousYearLabel(s)
  const prev = !confirmed ? o.courseListings.find((b) => b.semester === prevLabel) : undefined
  // the same sentence often appears in several components of a module: report it once
  const seen = new Set<string>()
  const unique = warnings.filter((w) => {
    const k = `${w.code}|${w.text}`
    return seen.has(k) ? false : (seen.add(k), true)
  })
  return {
    status: confirmed ? 'confirmed' : base,
    listings,
    confirmingNotes,
    warnings: unique,
    notes,
    previous: prev ? { label: prevLabel, courses: prev.courses } : null,
  }
}

const lastPart = (path: string) => path.split(' / ').slice(-1)[0]

export function availabilityLabel(a: Availability, s: Semester): string {
  switch (a) {
    case 'confirmed':
      return `Confirmed for ${s.label}`
    case 'regular':
      return `Regular ${TERM_NAME[s.term]} offering`
    case 'both':
      return 'Offered in both semesters'
    case 'uncertain':
      return 'Availability uncertain'
    case 'other-term':
      return `Normally offered in ${TERM_NAME[otherTerm(s.term)]}`
    case 'unspecified':
      return 'Not specified'
  }
}

export function availabilityHelp(a: Availability, s: Semester): string {
  switch (a) {
    case 'confirmed':
      return `Explicit evidence for ${s.label}: the handbook lists a course for this semester in a module component, or states that it is offered then. Meeting times are not part of the handbook.`
    case 'regular':
      return `Recurrence "Each ${TERM_NAME[s.term]} term". This is the regular pattern, not a confirmation that the module runs in ${s.label}.`
    case 'both':
      return `Recurrence "Each term". Expected in ${s.label}, but not confirmed by a ${s.label} course listing.`
    case 'uncertain':
      return `Recurrence "Irregular" or "see Annotations" and no ${s.label} evidence. Do not assume it is available.`
    case 'other-term':
      return `Recurrence "Each ${TERM_NAME[otherTerm(s.term)]} term" and no ${s.label} evidence.`
    case 'unspecified':
      return 'The handbook does not specify when this module is offered.'
  }
}

/** Counts per status for a module list (used for explanations and the report). */
export function availabilityCounts(modules: Module[], s: Semester): Record<Availability, number> {
  const out = Object.fromEntries(AVAILABILITY_ORDER.map((a) => [a, 0])) as Record<Availability, number>
  for (const m of modules) out[availability(m, s).status]++
  return out
}
