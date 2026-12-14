// AI intelligence and HITL panel: bounded confidence gauges, ranked sectors, mission plan and proximity-gated actions.
import { Crosshair, Lock, Unlock } from 'lucide-react'
import { Btn, PanelHeader, StatusChip } from './ds.tsx'
import { store } from '../lib/store.ts'
import { ACTIONS, ACTION_LABEL, gate, type GateContext } from '../lib/gates.ts'
import { fuse } from '../../../ai-agent/src/confidence.ts'
import type { DashboardState } from '../lib/types.ts'

function Gauge({ label, value, tone }: { label: string; value: number; tone: string }) {
  // The agent never emits more than 95. Clamp again so a bad upstream value cannot show 100%.
  const v = Math.min(95, Math.max(0, Math.round(value)))
  return (
    <div data-testid={`gauge-${label}`}>
      <div className="flex justify-between text-[12px]"><span className="text-muted">{label}</span><span className="readout font-semibold">{v}% <span className="text-muted text-[10px]">/ max 95</span></span></div>
      <div className="relative h-2 bg-panel2 rounded-full overflow-hidden mt-1">
        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${(v / 100) * 100}%`, background: tone }} />
        <div className="absolute top-0 bottom-0 w-px bg-white/40" style={{ left: '95%' }} title="95% ceiling" />
      </div>
    </div>
  )
}

export default function AIPanel({ state }: { state: DashboardState }) {
  const t = state.telemetry
  const fused = state.sensors ? fuse(state.sensors.readings) : null
  const ctx: GateContext = { incidents: state.incidents, cleared: state.cleared, zoneEntered: state.zoneEntered, aidDelivered: state.aidDelivered }
  const pending = state.approvals.filter(a => a.approval.decision === 'PENDING')
  return (
    <section className="glass-panel overflow-hidden" aria-label="AI intelligence and HITL">
      <PanelHeader title="AI Intelligence & HITL" right={<>
        <StatusChip variant={state.links.agent === 'LIVE' ? 'nominal' : 'warning'} label={`AGENT ${state.links.agent}`} />
        <StatusChip variant="simulated" label="SIMULATED" />
      </>} />
      <div className="p-4 space-y-4">
        <div className="space-y-2">
          <Gauge label="Survivor confidence (here)" value={fused?.survivorConfidence ?? 0} tone="#10B981" />
          <Gauge label="Hazard confidence (here)" value={fused?.hazardConfidence ?? 0} tone="#F59E0B" />
          <div className="text-[11px] text-muted">Evidence: {fused?.evidence.join(' + ') || 'none'}{fused?.ignored.length ? ` · ignored ${fused.ignored.join(', ')}` : ''}</div>
          <div className="flex items-center gap-2">
            <Btn Icon={Crosshair} onClick={() => void store.scan()} disabled={!state.sensors}>Scan &amp; mark signal</Btn>
            <span className="text-[11px] text-muted" data-testid="scan-note">{state.scanNote}</span>
          </div>
        </div>

        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Ranked search sectors</div>
          <ol className="space-y-1.5" data-testid="ranking">
            {(state.ranking?.ranked ?? []).slice(0, 5).map((z, i) => (
              <li key={z.id} className="flex items-center gap-3 border border-line rounded-[8px] px-3 py-1.5 text-[12px]">
                <span className="text-cyan font-bold w-5">{i + 1}</span>
                <span className="font-semibold w-8">{z.id}</span>
                <span className="readout text-green">S {z.survivorConfidence}%</span>
                <span className="readout text-amber">H {z.hazardConfidence}%</span>
                <span className="text-muted ml-auto">{z.evidence.join('+') || 'no evidence'}</span>
              </li>
            ))}
          </ol>
          <div className="text-[11px] text-muted mt-1">Excluded: {(state.ranking?.excluded ?? []).map(e => `${e.id} (${e.reason})`).join(', ') || 'none'}</div>
        </div>

        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Mission plan {state.plan && `· ${state.plan.planId} → ${state.plan.zoneId}`}</div>
          {state.plan ? (
            <>
              <p className="text-[12px] text-muted mb-1">{state.plan.rationale}</p>
              <ol className="list-decimal pl-5 space-y-0.5 text-[12px]" data-testid="plan-steps">
                {state.plan.steps.map(s => <li key={s.command.commandId}><span className="font-semibold">{s.command.type}</span> <span className="text-muted">{s.why}</span></li>)}
              </ol>
            </>
          ) : <p className="text-[12px] text-muted">No plan available.</p>}
        </div>

        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Consequential actions (human approval, within 1.5 m)</div>
          <div className="space-y-1.5">
            {ACTIONS.map(a => {
              const g = gate(a, t, ctx)
              return (
                <div key={a} className="flex items-center gap-3">
                  <Btn variant={g.enabled ? 'warn' : 'default'} Icon={g.enabled ? Unlock : Lock} disabled={!g.enabled} onClick={() => void store.requestAction(a)} className="min-w-[200px] justify-start">
                    {ACTION_LABEL[a]}
                  </Btn>
                  <span className={`text-[11px] ${g.enabled ? 'text-green' : 'text-muted'}`} data-testid={`gate-${a}`}>{g.reason}</span>
                </div>
              )
            })}
          </div>
        </div>
        {pending.length > 0 && <StatusChip variant="warning" pulse label={`${pending.length} approval${pending.length > 1 ? 's' : ''} waiting for the operator`} />}
      </div>
    </section>
  )
}
