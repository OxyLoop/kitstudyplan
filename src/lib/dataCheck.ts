/**
 * Structural checks for the academic data files in public/data. They run before the app uses the
 * data, so a file from another release (for example a stale copy in the browser cache) is detected
 * and re-fetched or reported — never silently "repaired" with invented or empty values.
 *
 * When the dataset schema changes, extend these checks together with the extraction output.
 */

export const DATA_FILES = [
  'handbook.json',
  'modules.json',
  'module-components.json',
  'program-structure.json',
  'regulations.json',
  'extraction-report.json',
] as const
export type DataFile = (typeof DATA_FILES)[number]

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const isArr = Array.isArray

/** Problems with one module record (empty list = compatible). */
function moduleProblems(m: unknown): string[] {
  if (!isObj(m)) return ['not an object']
  const p: string[] = []
  if (typeof m.id !== 'string') p.push('id')
  if (typeof m.name !== 'string') p.push('name')
  if (!isObj(m.credits)) p.push('credits')
  if (!isObj(m.recurrence) || typeof m.recurrence.normalized !== 'string') p.push('recurrence')
  if (!isArr(m.components)) p.push('components')
  if (!isArr(m.eligibility)) p.push('eligibility')
  if (!isObj(m.pages)) p.push('pages')
  const o = m.offering
  if (!isObj(o)) p.push('offering')
  else for (const k of ['structureTerms', 'courseListings', 'notes', 'usage'] as const) if (!isArr(o[k])) p.push(`offering.${k}`)
  return p
}

/** Returns human-readable problems per file; an empty array means the data can be used. */
export function datasetProblems(files: Partial<Record<DataFile, unknown>>): string[] {
  const out: string[] = []
  const missing = DATA_FILES.filter((f) => files[f] === undefined)
  if (missing.length) out.push(`missing: ${missing.join(', ')}`)

  const meta = files['handbook.json']
  if (meta !== undefined && (!isObj(meta) || !isObj(meta.pdf))) out.push('handbook.json: unexpected format')

  const modules = files['modules.json']
  if (modules !== undefined) {
    if (!isArr(modules) || modules.length === 0) out.push('modules.json: not a list of modules')
    else {
      const bad = new Map<string, number>()
      for (const m of modules) for (const k of moduleProblems(m)) bad.set(k, (bad.get(k) ?? 0) + 1)
      if (bad.size) out.push(`modules.json: ${[...bad].map(([k, n]) => `${k} missing in ${n} module(s)`).join('; ')}`)
    }
  }

  const comps = files['module-components.json']
  if (comps !== undefined && (!isArr(comps) || comps.some((c) => !isObj(c) || typeof c.id !== 'string' || !isArr(c.partOf))))
    out.push('module-components.json: unexpected format')

  const structure = files['program-structure.json']
  if (structure !== undefined && (!isObj(structure) || !isArr(structure.nodes))) out.push('program-structure.json: unexpected format')

  const regs = files['regulations.json']
  if (regs !== undefined && !isObj(regs)) out.push('regulations.json: unexpected format')

  const report = files['extraction-report.json']
  if (report !== undefined && (!isObj(report) || !isObj(report.summary))) out.push('extraction-report.json: unexpected format')

  return out
}

/** Raised when the data stays incompatible after a cache-bypassing reload. Saved plans are untouched. */
export class DataIncompatibleError extends Error {
  constructor(public problems: string[]) {
    super(`The module handbook data does not match this version of the app (${problems.join(' · ')}).`)
    this.name = 'DataIncompatibleError'
  }
}

type Fetcher = (file: DataFile, mode: 'default' | 'reload') => Promise<unknown>

/**
 * Loads all academic data files. If any file is incompatible (e.g. served from a stale HTTP cache),
 * all files are fetched once more bypassing the cache; if they are still incompatible, a
 * DataIncompatibleError is thrown so the UI can show a recoverable error.
 */
export async function loadValidated(fetcher: Fetcher): Promise<{ files: Record<DataFile, unknown>; reloaded: boolean }> {
  const fetchAll = async (mode: 'default' | 'reload') =>
    Object.fromEntries(await Promise.all(DATA_FILES.map(async (f) => [f, await fetcher(f, mode)] as const))) as Record<DataFile, unknown>
  let files = await fetchAll('default')
  if (!datasetProblems(files).length) return { files, reloaded: false }
  files = await fetchAll('reload')
  const problems = datasetProblems(files)
  if (problems.length) throw new DataIncompatibleError(problems)
  return { files, reloaded: true }
}
