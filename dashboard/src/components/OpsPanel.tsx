// Rescue ops panel (sector status board, extraction priority queue) and the chronological event log.
import { PanelHeader, StatusChip } from './ds.tsx'
import type { DashboardState } from '../lib/types.ts'

const STATE_STYLE: Record<string, string> = {
  UNSEARCHED: 'text-muted border-line', ACTIVE_SEARCH: 'text-cyan border-cyan/40 bg-cyan/10',
  HAZARD_BLOCKED: 'text-red border-red/40 bg-red/10', CLEARED: 'text-green border-green/40 bg-green/10',
}

/** Mission-relative ms from the simulator, or an epoch from a live service. */
export const fmtTime = (ms: number): string => {
  if (ms > 1e11) return new Date(ms).toLocaleTimeString()
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export function OpsPanel({ state }: { state: DashboardState }) {
  const ops = state.ops
  return (
    <section className="glass-panel overflow-hidden" aria-label="Rescue operations">
      <PanelHeader title="Rescue Ops" right={<>
        <StatusChip variant={state.links.ops === 'LIVE' ? 'nominal' : 'warning'} label={`OPS ${state.links.ops}`} />
        <StatusChip variant="simulated" label="SIMULATED" />
      </>} />
      <div className="p-4 space-y-4">
        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Sector status board</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" data-testid="sector-board">
            {(ops?.sectors ?? []).map(s => (
              <div key={s.id} className="border border-line rounded-[8px] px-2 py-1.5 text-[12px]">
                <div className="flex justify-between"><strong>{s.id}</strong><span className="readout text-muted">{s.searchedPercent}%</span></div>
                <span className={`text-[10px] font-bold border rounded-[4px] px-1.5 py-0.5 ${STATE_STYLE[s.state] ?? ''}`}>{s.state}</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Extraction priority queue</div>
          {(ops?.extractionQueue.length ?? 0) === 0 && <p className="text-[12px] text-muted">Queue is empty. A marked survivor with a medical alert is queued here.</p>}
          <ol className="space-y-1.5" data-testid="extraction-queue">
            {ops?.extractionQueue.map((t, i) => (
              <li key={t.incidentId} className="flex items-center gap-3 border border-line rounded-[8px] px-3 py-1.5 text-[12px]">
                <span className="text-cyan font-bold w-5">{i + 1}</span>
                <span className="font-semibold">{t.incidentId}</span>
                <span className="text-muted">{t.sectorId}</span>
                <span className="text-muted">{t.triage}</span>
                <span className="ml-auto text-[10px] font-bold border border-line rounded-[4px] px-1.5 py-0.5">{t.status}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}

const LEVEL_COLOR = { info: 'text-muted', warn: 'text-amber', danger: 'text-red', success: 'text-green' } as const

export function EventLog({ state }: { state: DashboardState }) {
  const timeline = (state.ops?.timeline ?? []).map(e => ({
    key: `ops-${e.eventId}`, t: e.timestampMs, level: (e.severity === 'CRITICAL' ? 'danger' : e.severity === 'WARNING' ? 'warn' : e.severity === 'SUCCESS' ? 'success' : 'info') as keyof typeof LEVEL_COLOR,
    src: 'ops', msg: e.message,
  }))
  const local = state.events.map(e => ({ key: `ui-${e.id}`, t: e.tMs, level: e.level, src: e.source, msg: e.message }))
  const rows = [...timeline, ...local].sort((a, b) => a.t - b.t).slice(-60)
  return (
    <section className="glass-panel overflow-hidden flex flex-col" aria-label="Mission timeline">
      <PanelHeader title="Mission Timeline" right={<StatusChip variant="simulated" label="SIMULATED" />} />
      <ul className="p-3 space-y-1 max-h-[320px] overflow-auto text-[12px]" data-testid="event-log">
        {rows.length === 0 && <li className="text-muted">No events yet.</li>}
        {[...rows].reverse().map(r => (
          <li key={r.key} className="flex gap-2">
            <span className="readout text-muted shrink-0">{fmtTime(r.t)}</span>
            <span className="uppercase text-[10px] text-muted w-14 shrink-0 pt-0.5">{r.src}</span>
            <span className={LEVEL_COLOR[r.level]}>{r.msg}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
