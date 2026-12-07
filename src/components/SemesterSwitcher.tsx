import { useData } from '../lib/data'
import { semesterSummary } from '../lib/planner'
import { SEMESTERS } from '../lib/semesters'
import { useStore } from '../state/store'
import { cx } from './ui'

/**
 * Global semester selector. Switching only changes which semester is browsed and planned;
 * every semester keeps its own plan, so nothing is ever removed.
 */
export function SemesterSwitcher({ compact = false }: { compact?: boolean }) {
  const store = useStore()
  const { moduleById } = useData()
  const active = store.state.activeSemester
  return (
    <div
      role="radiogroup"
      aria-label="Semester"
      className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
    >
      {SEMESTERS.map((s) => {
        const on = s.id === active
        const ects = semesterSummary(store.state, s.id, moduleById).total
        return (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={on}
            title={`${s.longLabel}${ects ? ` · ${ects} ECTS planned` : ''}`}
            onClick={() => store.setActiveSemester(s.id)}
            className={cx(
              'rounded-md text-center font-medium transition-colors',
              compact ? 'px-2 py-1 text-xs' : 'px-2 py-1.5 text-sm',
              on ? 'bg-white text-accent-700 shadow-sm ring-1 ring-accent-200' : 'text-slate-600 hover:text-slate-900',
            )}
          >
            <span className="block leading-tight">{compact ? s.shortLabel : s.label}</span>
            {!compact && <span className={cx('block text-[11px] leading-tight font-normal', on ? 'text-accent-700/80' : 'text-slate-400')}>{ects} ECTS</span>}
          </button>
        )
      })}
    </div>
  )
}
