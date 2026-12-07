import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useData } from '../lib/data'
import {
  EMPTY_STATE,
  MAX_COMPARE,
  STORAGE_KEY,
  addExternal,
  addToPlan,
  applyImport,
  planOf,
  removeFromPlan,
  sanitizeState,
  semestersWithModule,
  toggleList,
  updateSemester,
  type AppState,
  type ExternalCourse,
  type ImportPlan,
  type ImportResult,
  type PlanEntry,
  type SemesterPlan,
  type Settings,
  type TimetablePrefs,
} from '../lib/planner'
import { semesterById, type Semester, type SemesterId } from '../lib/semesters'
import { loadPersisted, persist, type LoadResult } from '../lib/storage'
import type { Module } from '../lib/types'

interface Store {
  state: AppState
  /** The active semester and its plan. All plan actions below act on it. */
  semester: Semester
  active: SemesterPlan
  setActiveSemester: (id: SemesterId) => void
  inPlan: (id: string) => boolean
  /** Semesters (in order) whose plan contains the module. */
  plannedIn: (id: string) => SemesterId[]
  isSaved: (id: string) => boolean
  inCompare: (id: string) => boolean
  addPlan: (m: Module) => void
  removePlan: (id: string) => void
  updateEntry: (id: string, patch: Partial<PlanEntry>) => void
  setPlanNotes: (s: string) => void
  setTargetEcts: (n: number | null) => void
  toggleSaved: (id: string) => void
  /** Returns false when the comparison is full. */
  toggleCompare: (id: string) => boolean
  setSettings: (s: Partial<Settings>) => void
  replaceState: (s: AppState) => void
  /** Applies a validated import (see parseImport). */
  importPlan: (imp: ImportPlan, mode: 'replace' | 'merge') => ImportResult
  addExternal: (x: ExternalCourse) => void
  updateExternal: (id: string, patch: Partial<ExternalCourse>) => void
  removeExternal: (id: string) => void
  updateTimetable: (fn: (t: TimetablePrefs) => TimetablePrefs) => void
  /** How the stored data was loaded (migration status for Settings). */
  load: Omit<LoadResult, 'state'>
}

const StoreContext = createContext<Store | null>(null)

const storage = () => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Loaded (and, if needed, migrated) exactly once per page load — StrictMode renders twice. */
let loaded: LoadResult | null = null
function loadOnce(known: Set<string>): LoadResult {
  if (!loaded) {
    const kv = storage()
    loaded = kv ? loadPersisted(kv, known) : { state: EMPTY_STATE, status: 'empty', messages: [], migration: null }
  }
  return loaded
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const data = useData()
  const known = useMemo(() => new Set(data.modules.map((m) => m.id)), [data])
  const initial = loadOnce(known)
  const [state, setState] = useState<AppState>(initial.state)
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    const kv = storage()
    if (kv) persist(kv, state) // storage unavailable (private mode) — state remains in memory
  }, [state])

  // keep tabs in sync
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          setState(sanitizeState(JSON.parse(e.newValue), known))
        } catch {
          /* ignore */
        }
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [known])

  const store = useMemo<Store>(() => {
    const sem = state.activeSemester
    const active = planOf(state, sem)
    const onActive = (fn: (p: SemesterPlan) => SemesterPlan) => setState((s) => updateSemester(s, s.activeSemester, fn))
    return {
      state,
      semester: semesterById(sem),
      active,
      setActiveSemester: (id) => setState((s) => (s.activeSemester === id ? s : { ...s, activeSemester: id })),
      inPlan: (id) => active.plan.some((e) => e.moduleId === id),
      plannedIn: (id) => semestersWithModule(state, id),
      isSaved: (id) => state.saved.includes(id),
      inCompare: (id) => state.compare.includes(id),
      addPlan: (m) => setState((s) => addToPlan(s, m)),
      removePlan: (id) => setState((s) => removeFromPlan(s, id)),
      updateEntry: (id, patch) => onActive((p) => ({ ...p, plan: p.plan.map((e) => (e.moduleId === id ? { ...e, ...patch } : e)) })),
      setPlanNotes: (planNotes) => onActive((p) => ({ ...p, planNotes })),
      setTargetEcts: (targetEcts) => onActive((p) => ({ ...p, targetEcts })),
      toggleSaved: (id) => setState((s) => ({ ...s, saved: toggleList(s.saved, id) })),
      // decided from the current state (not inside the updater, which React may run later)
      toggleCompare: (id) => {
        const cur = stateRef.current.compare
        if (!cur.includes(id) && cur.length >= MAX_COMPARE) return false
        setState((s) => ({ ...s, compare: toggleList(s.compare, id, MAX_COMPARE) }))
        return true
      },
      setSettings: (patch) => setState((s) => ({ ...s, settings: { ...s.settings, ...patch } })),
      replaceState: (s) => setState(sanitizeState(s, known)),
      importPlan: (imp, mode) => {
        const r = applyImport(stateRef.current, imp, mode)
        setState(r.state)
        return r
      },
      addExternal: (x) => setState((s) => addExternal(s, x)),
      updateExternal: (id, patch) =>
        onActive((p) => ({ ...p, externals: p.externals.map((x) => (x.id === id ? { ...x, ...patch, completed: false } : x)) })),
      removeExternal: (id) => onActive((p) => ({ ...p, externals: p.externals.filter((x) => x.id !== id) })),
      updateTimetable: (fn) => onActive((p) => ({ ...p, timetable: fn(p.timetable) })),
      load: { status: initial.status, messages: initial.messages, migration: initial.migration },
    }
  }, [state, known, initial])
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('useStore outside StoreProvider')
  return s
}
