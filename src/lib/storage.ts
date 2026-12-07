/**
 * localStorage persistence with a safe v1 → v2 migration.
 *
 *  v1  'cds-study-planner/v1'  single WS 2026/27 plan (first release)
 *  v2  'cds-study-planner/v2'  one plan per semester + active semester
 *
 * Load order:
 *  1. Readable v2 data → used as is (sanitised). The migration never runs again (idempotent).
 *  2. Otherwise v1 data → migrated into WS 2026/27 (SS 2027 empty). Before anything is written, the raw
 *     v1 text is copied to 'cds-study-planner/v1-backup'. The v2 result is written, read back and
 *     compared with the migrated state; only then is the migration recorded as verified.
 *     The v1 key itself is never modified or deleted, so the original stays recoverable.
 *  3. Unreadable data is never discarded: it is copied to a '…-unreadable' key before falling back.
 */
import { LEGACY_STORAGE_KEY, STORAGE_KEY, EMPTY_STATE, planOf, sanitizeState, type AppState } from './planner'
import { SEMESTER_IDS, type SemesterId } from './semesters'

export const BACKUP_KEY = 'cds-study-planner/v1-backup'
export const MIGRATION_KEY = 'cds-study-planner/migration'
export const UNREADABLE_SUFFIX = '-unreadable'

/** The subset of the Storage API used here (localStorage, or a Map-backed fake in tests). */
export interface KV {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface MigrationRecord {
  from: 1
  to: 2
  at: string
  verified: boolean
  counts: { modules: number; externals: number; saved: number; timeSlots: number }
  backupKey: string
}

export type LoadStatus = 'v2' | 'migrated' | 'migration-unverified' | 'empty' | 'recovered'

export interface LoadResult {
  state: AppState
  status: LoadStatus
  messages: string[]
  migration: MigrationRecord | null
}

const get = (kv: KV, k: string): string | null => {
  try {
    return kv.getItem(k)
  } catch {
    return null
  }
}
const set = (kv: KV, k: string, v: string): boolean => {
  try {
    kv.setItem(k, v)
    return true
  } catch {
    return false
  }
}
const parse = (raw: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(raw) }
  } catch {
    return { ok: false }
  }
}
const isObject = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)

export function stateCounts(s: AppState, only?: SemesterId) {
  const ids = only ? [only] : SEMESTER_IDS
  return {
    modules: ids.reduce((a, id) => a + planOf(s, id).plan.length, 0),
    externals: ids.reduce((a, id) => a + planOf(s, id).externals.length, 0),
    saved: s.saved.length,
    timeSlots: ids.reduce(
      (a, id) => a + planOf(s, id).plan.reduce((b, e) => b + e.times.length, 0) + planOf(s, id).externals.reduce((b, x) => b + x.times.length, 0),
      0,
    ),
  }
}

export function readMigrationRecord(kv: KV): MigrationRecord | null {
  const raw = get(kv, MIGRATION_KEY)
  if (!raw) return null
  const p = parse(raw)
  return p.ok && isObject(p.value) ? (p.value as MigrationRecord) : null
}

export function loadPersisted(kv: KV, knownIds?: Set<string>, now: () => Date = () => new Date()): LoadResult {
  const messages: string[] = []
  let status: LoadStatus = 'empty'

  // 1. v2
  const raw2 = get(kv, STORAGE_KEY)
  if (raw2 !== null) {
    const p = parse(raw2)
    if (p.ok && isObject(p.value) && (p.value as { version?: unknown }).version === 2) {
      return { state: sanitizeState(p.value, knownIds), status: 'v2', messages, migration: readMigrationRecord(kv) }
    }
    // keep whatever was there before it can be overwritten
    set(kv, STORAGE_KEY + UNREADABLE_SUFFIX, raw2)
    messages.push('Stored multi-semester data could not be read; a copy was kept and older data was used instead.')
    status = 'recovered'
  }

  // 2. v1 → v2
  const raw1 = get(kv, LEGACY_STORAGE_KEY)
  if (raw1 !== null) {
    if (get(kv, BACKUP_KEY) === null) set(kv, BACKUP_KEY, raw1)
    const p = parse(raw1)
    if (!p.ok || !isObject(p.value)) {
      messages.push('Saved data from the previous version could not be read. It is kept unchanged as a backup.')
      return { state: EMPTY_STATE, status: 'recovered', messages, migration: null }
    }
    const migrated = sanitizeState(p.value, knownIds)
    const written = set(kv, STORAGE_KEY, JSON.stringify(migrated))
    // verify: read back what was written and compare with the migrated state
    const back = written ? get(kv, STORAGE_KEY) : null
    const backParsed = back !== null ? parse(back) : { ok: false as const }
    const verified = backParsed.ok && JSON.stringify(sanitizeState(backParsed.value, knownIds)) === JSON.stringify(migrated)
    const record: MigrationRecord = {
      from: 1,
      to: 2,
      at: now().toISOString(),
      verified,
      counts: stateCounts(migrated),
      backupKey: BACKUP_KEY,
    }
    set(kv, MIGRATION_KEY, JSON.stringify(record))
    messages.push(
      verified
        ? 'Your existing plan was moved to Winter Semester 2026/27. Summer Semester 2027 starts empty.'
        : 'Your existing plan was moved to Winter Semester 2026/27, but it could not be verified in browser storage. The original data is kept as a backup.',
    )
    return { state: migrated, status: verified ? 'migrated' : 'migration-unverified', messages, migration: record }
  }

  return { state: EMPTY_STATE, status, messages, migration: null }
}

/** Writes the state; returns false when storage is unavailable (private mode) — the state then lives in memory. */
export function persist(kv: KV, state: AppState): boolean {
  return set(kv, STORAGE_KEY, JSON.stringify(state))
}

/** The untouched v1 text, for download from Settings. */
export function legacyBackup(kv: KV): string | null {
  return get(kv, BACKUP_KEY) ?? get(kv, LEGACY_STORAGE_KEY)
}
