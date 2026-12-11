// QNX telemetry and safety panel: controller state, watchdog, last reject reason, mode switcher, drive and navigation.
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Navigation, Play, Square } from 'lucide-react'
import { Btn, PanelHeader, StatusChip } from './ds.tsx'
import { store } from '../lib/store.ts'
import type { DashboardState, Vec3 } from '../lib/types.ts'

const TARGETS: Array<{ label: string; at: Vec3 }> = [
  { label: 'B2 sweep', at: [2, 0, -2] },
  { label: 'B2 void mouth', at: [4, 0, -4] },
  { label: 'Survivor 1', at: [6, 0, -4] },
  { label: 'B3 at D-02', at: [14.6, 0, 4] },
  { label: 'Survivor 2', at: [18, 0, 4] },
  { label: 'C2 decoy', at: [-4, 0, 21] },
  { label: 'Staging', at: [0, 0, 0] },
]

const Row = ({ k, v, tone = '' }: { k: string; v: string; tone?: string }) => (
  <div className="flex justify-between text-[12px] py-0.5"><span className="text-muted">{k}</span><span className={`readout ${tone}`}>{v}</span></div>
)

export default function QnxPanel({ state }: { state: DashboardState }) {
  const t = state.telemetry
  const c = t?.controller
  const running = c?.state === 'RUNNING'
  const idle = !c || c.state === 'IDLE'
  const mode = t?.operatingMode
  const ack = state.lastAck
  return (
    <section className="glass-panel overflow-hidden" aria-label="QNX telemetry and safety">
      <PanelHeader title="QNX Telemetry & Safety" right={<StatusChip variant="simulated" label="SIMULATED" />} />
      <div className="p-4 space-y-3">
        <div className="grid grid-cols-2 gap-x-6">
          <div>
            <Row k="Controller" v={c?.state ?? 'NO DATA'} tone={c?.state === 'RUNNING' ? 'text-green' : c?.state === 'IDLE' ? '' : 'text-red'} />
            <Row k="Watchdog" v={c ? (c.watchdogOk ? 'OK' : 'TRIPPED') : 'n/a'} tone={c?.watchdogOk ? 'text-green' : 'text-red'} />
            <Row k="E-STOP latched" v={c ? String(c.estopLatched) : 'n/a'} tone={c?.estopLatched ? 'text-red' : ''} />
            <Row k="Fault" v={t?.fault ?? 'n/a'} tone={t?.fault && t.fault !== 'NONE' ? 'text-amber' : ''} />
            <Row k="Last heartbeat" v={c ? `${(c.lastHeartbeatMs / 1000).toFixed(1)} s` : 'n/a'} />
          </div>
          <div>
            <Row k="Mode" v={mode ?? 'n/a'} tone="text-cyan" />
            <Row k="Transform" v={t ? `${(t.transformationProgress ?? 0).toFixed(0)} %` : 'n/a'} />
            <Row k="Speed" v={t ? `${t.velocity.toFixed(2)} m/s` : 'n/a'} />
            <Row k="Pose x,z" v={t ? `${t.pose.x.toFixed(1)}, ${t.pose.z.toFixed(1)}` : 'n/a'} />
            <Row k="Battery / link" v={t ? `${t.battery.toFixed(0)}% / ${t.linkQuality.toFixed(0)}%` : 'n/a'} />
          </div>
        </div>
        <div className="border border-line rounded-[8px] px-3 py-2 text-[12px]" data-testid="reject-reason">
          <span className="text-muted">Last reject reason: </span>
          <span className="readout text-amber">{c?.lastRejectReason ?? 'none'}</span>
          {ack && <div className="text-muted mt-0.5">Last command {ack.type}: <span className={ack.accepted ? 'text-green' : 'text-red'}>{ack.accepted ? 'accepted' : `rejected (${ack.reason})`}</span></div>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn variant="primary" Icon={Play} onClick={() => void store.deploy()} disabled={!idle}>Deploy</Btn>
          <Btn Icon={Square} onClick={() => void store.stopMotion()} disabled={!running}>Stop</Btn>
        </div>
        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Mode switcher</div>
          <div className="flex flex-wrap gap-2">
            {(['CRAWLING', 'ADAPTIVE', 'SPHERICAL'] as const).map(m => (
              <Btn key={m} variant={mode === m ? 'primary' : 'default'} onClick={() => void store.setMode(m)} disabled={!running || mode === 'TRANSFORMING'}>{m}</Btn>
            ))}
            {mode === 'TRANSFORMING' && <StatusChip variant="warning" label="TRANSFORMING" pulse />}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Manual drive</div>
          <div className="grid grid-cols-3 gap-1.5 w-[180px]">
            <span /><Btn Icon={ArrowUp} ariaLabel="Forward" disabled={!running} onClick={() => void store.drive(mode === 'SPHERICAL' ? 0.4 : 0.8, 0)}>{''}</Btn><span />
            <Btn Icon={ArrowLeft} ariaLabel="Turn left" disabled={!running} onClick={() => void store.drive(0, -0.8)}>{''}</Btn>
            <Btn Icon={Square} ariaLabel="Stop" disabled={!running} onClick={() => void store.stopMotion()}>{''}</Btn>
            <Btn Icon={ArrowRight} ariaLabel="Turn right" disabled={!running} onClick={() => void store.drive(0, 0.8)}>{''}</Btn>
            <span /><Btn Icon={ArrowDown} ariaLabel="Reverse" disabled={!running} onClick={() => void store.drive(-0.5, 0)}>{''}</Btn><span />
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted uppercase mb-1">Navigate {state.autopilot && <span className="text-cyan normal-case">· to {state.autopilot.label}</span>}</div>
          <div className="flex flex-wrap gap-1.5">
            {TARGETS.map(g => <Btn key={g.label} Icon={Navigation} disabled={!running} onClick={() => store.goTo(g.label, g.at)}>{g.label}</Btn>)}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-1 border-t border-line">
          <Btn variant="warn" onClick={() => void store.injectCommsLoss(10_000)} disabled={!running}>Trigger H-04 comms loss</Btn>
          <Btn variant="ghost" onClick={() => store.resetMission()}>Reset mission (demo)</Btn>
        </div>
      </div>
    </section>
  )
}
