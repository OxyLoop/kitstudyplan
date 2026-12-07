import { AlertTriangle, Download } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { SemesterSwitcher } from '../components/SemesterSwitcher'
import { Button, Card, PageHeader } from '../components/ui'
import { useData } from '../lib/data'
import { EE_FOCI, SEE_PROFILES, SPEC_LABEL, SUBJECT_LABEL } from '../lib/domain'
import { EMPTY_STATE, assignmentOptions, type Settings } from '../lib/planner'
import { SEMESTERS } from '../lib/semesters'
import { BACKUP_KEY, legacyBackup } from '../lib/storage'
import { useStore } from '../state/store'

export default function SettingsPage() {
  const data = useData()
  const store = useStore()
  const s = store.state.settings
  const [pending, setPending] = useState<{ patch: Partial<Settings>; affected: { id: string; name: string; reason: string; semester: string }[] } | null>(null)

  /** Apply a profile-related change, warning first if planned modules lose eligibility. Nothing is deleted. */
  const change = (patch: Partial<Settings>) => {
    const next = { ...s, ...patch }
    // The SEE profile and specialization are global, so check every semester plan.
    const affected = SEMESTERS.flatMap((sem) =>
      store.state.semesters[sem.id].plan.flatMap((e) => {
        const m = data.moduleById.get(e.moduleId)
        if (!m || !e.category) return []
        const before = assignmentOptions(m, s).find((o) => o.subject === e.category)
        const after = assignmentOptions(m, next).find((o) => o.subject === e.category)
        return before?.valid !== false && after && !after.valid
          ? [{ id: m.id, name: m.name, semester: sem.label, reason: `${SUBJECT_LABEL[e.category]}: ${after.reason ?? 'not eligible'}` }]
          : []
      }),
    )
    if (affected.length) setPending({ patch, affected })
    else store.setSettings(patch)
  }

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title="Settings" subtitle="Stored locally in this browser. Changing settings never deletes planned modules. Profile and specialization apply to all semesters." />

      <Card className="divide-y divide-slate-100">
        <Row label="Semester" hint="Which semester you browse and plan. Each semester keeps its own plan; switching never removes anything.">
          <div className="max-w-xs"><SemesterSwitcher /></div>
        </Row>
        <Row label="Preferred language" hint="Sets the default language filter in the Module Explorer.">
          <select value={s.preferredLanguage} onChange={(e) => store.setSettings({ preferredLanguage: e.target.value as Settings['preferredLanguage'] })} className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm">
            <option value="EN">English</option>
            <option value="ANY">No preference</option>
          </select>
        </Row>
        <Row label="Preferred SEE profile" hint="Exactly one SEE profile may be attended (study plan p. 23).">
          <select value={s.seeProfile ?? ''} onChange={(e) => change({ seeProfile: e.target.value || null, eeFocus: null })} className="w-full max-w-xs rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm">
            <option value="">Not selected</option>
            {SEE_PROFILES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </Row>
        {s.seeProfile === 'Electrical Engineering and Information Technology' && (
          <Row label="EE&IT focus" hint="All modules must be chosen from the same focus (p. 25).">
            <select value={s.eeFocus ?? ''} onChange={(e) => change({ eeFocus: e.target.value || null })} className="w-full max-w-xs rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm">
              <option value="">Not selected</option>
              {EE_FOCI.map((f) => <option key={f} value={f}>{f.replace('Focus: ', '')}</option>)}
            </select>
          </Row>
        )}
        <Row label="Intended specialization" hint="Mathematics, Computer Science or SEE (same profile as your SEE subject).">
          <select value={s.specialization ?? ''} onChange={(e) => change({ specialization: (e.target.value || null) as Settings['specialization'] })} className="w-full max-w-xs rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm">
            <option value="">Not selected</option>
            {(['MATH', 'CS', 'SEE'] as const).map((k) => <option key={k} value={k}>{SPEC_LABEL[k]}</option>)}
          </select>
        </Row>
        <Row label={`Target ECTS for ${store.semester.label}`} hint="Optional, per semester. The study plan suggests about 30 ECTS per semester.">
          <input
            type="number"
            min={1}
            max={60}
            value={store.active.targetEcts ?? ''}
            onChange={(e) => store.setTargetEcts(e.target.value ? Math.max(1, Math.min(60, Number(e.target.value))) : null)}
            placeholder="e.g. 30"
            className="w-24 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
          />
        </Row>
      </Card>

      {pending && (
        <div role="alertdialog" aria-labelledby="warn-title" className="rounded-lg border border-amber-300 bg-amber-50 p-4">
          <h2 id="warn-title" className="flex items-center gap-2 text-sm font-semibold text-amber-900"><AlertTriangle size={16} /> Some planned modules may become ineligible</h2>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-amber-900">
            {pending.affected.map((a) => <li key={`${a.semester}-${a.id}`}><Link className="underline" to={`/module/${a.id}`}>{a.name}</Link> ({a.semester}) — {a.reason}</li>)}
          </ul>
          <p className="mt-2 text-xs text-amber-800">The modules stay in your plan; they will be flagged so you can reassign or remove them.</p>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" onClick={() => { store.setSettings(pending.patch); setPending(null) }}>Apply change</Button>
            <Button onClick={() => setPending(null)}>Cancel</Button>
          </div>
        </div>
      )}

      <Card className="p-4">
        <h2 className="text-sm font-semibold text-slate-900">Data on this device</h2>
        <ul className="mt-1 space-y-0.5 text-sm text-slate-600">
          {SEMESTERS.map((sem) => (
            <li key={sem.id}>
              {sem.longLabel}: {store.state.semesters[sem.id].plan.length} planned module(s), {store.state.semesters[sem.id].externals.length} external course(s)
            </li>
          ))}
          <li>{store.state.saved.length} saved, {store.state.compare.length} in comparison.</li>
        </ul>
        <p className="mt-1 text-xs text-slate-500">Use Export in the planner for a backup.</p>
        <MigrationInfo />
        <Button
          variant="danger"
          size="sm"
          className="mt-3"
          onClick={() => {
            if (confirm('Delete ALL semester plans, saved modules, comparison and settings from this browser? This cannot be undone. (A backup of data from the previous app version, if any, is kept.)')) store.replaceState(EMPTY_STATE)
          }}
        >
          Clear all local data
        </Button>
      </Card>
    </div>
  )
}

/** Shows the one-time v1 → v2 migration and lets the user download the untouched v1 backup. */
function MigrationInfo() {
  const { load } = useStore()
  const backup = typeof localStorage === 'undefined' ? null : legacyBackup(localStorage)
  const m = load.migration
  if (!m && !backup && !load.messages.length) return null
  return (
    <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
      {m && (
        <p>
          Your plan from the previous version was moved into Winter Semester 2026/27 on {new Date(m.at).toLocaleString()} ({m.counts.modules} module(s), {m.counts.externals} external course(s), {m.counts.saved} saved).{' '}
          {m.verified ? 'Verified after saving.' : 'It could not be verified after saving — please check your plan and keep the backup.'}
        </p>
      )}
      {!m && load.messages.map((t) => <p key={t} className="mt-1 text-amber-800">{t}</p>)}
      {backup && (
        <Button
          size="sm"
          className="mt-2"
          title={`Stored in this browser under ${BACKUP_KEY}`}
          onClick={() => {
            const url = URL.createObjectURL(new Blob([backup], { type: 'application/json' }))
            const a = document.createElement('a')
            a.href = url
            a.download = 'cds-plan-v1-backup.json'
            a.click()
            URL.revokeObjectURL(url)
          }}
        >
          <Download size={14} /> Download backup of previous version
        </Button>
      )}
    </div>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 p-4 sm:grid-cols-[14rem_1fr] sm:items-center">
      <div>
        <div className="text-sm font-medium text-slate-800">{label}</div>
        {hint && <div className="text-xs text-slate-500">{hint}</div>}
      </div>
      <div>{children}</div>
    </div>
  )
}
