import { lazy, Suspense, useEffect, useState } from 'react'
import { AlertTriangle, OctagonX } from 'lucide-react'
import Header, { type ViewId } from './components/Header.tsx'
import QnxPanel from './components/QnxPanel.tsx'
import SensorPanel from './components/SensorPanel.tsx'
import AIPanel from './components/AIPanel.tsx'
import ApprovalModal from './components/ApprovalModal.tsx'
import TacticalMap from './components/TacticalMap.tsx'
import MedicalPanel from './components/MedicalPanel.tsx'
import { EventLog, OpsPanel } from './components/OpsPanel.tsx'
import { PanelHeader, StatusChip } from './components/ds.tsx'
import { store, useDashboard } from './lib/store.ts'

const Viewport3D = lazy(() => import('./components/Viewport3D.tsx'))

function Banners({ state }: { state: ReturnType<typeof useDashboard> }) {
  const c = state.telemetry?.controller
  return (
    <div className="space-y-2" aria-live="polite">
      {c?.state === 'ESTOP' && <div className="border border-red bg-red/15 text-red rounded-[8px] px-4 py-2 font-bold flex items-center gap-2"><OctagonX size={16} /> E-STOP LATCHED. All motion is blocked until an operator ESTOP_RESET.</div>}
      {c?.state === 'SAFE_STOP' && <div className="border border-red bg-red/15 text-red rounded-[8px] px-4 py-2 font-bold flex items-center gap-2"><AlertTriangle size={16} /> SAFE_STOP: heartbeat lost (COMMS_LOSS). Sensors are STALE. Restore the link, then ESTOP_RESET.</div>}
      {state.hazards.aftershock && <div className="border border-amber bg-amber/10 text-amber rounded-[8px] px-4 py-2 font-bold">H-03 AFTERSHOCK: instability +2 in B2. SPHERICAL transit advised. Entering the unstable zone needs approval.</div>}
    </div>
  )
}

export default function App() {
  const state = useDashboard()
  const [view, setView] = useState<ViewId>('all')
  useEffect(() => { store.start(); return () => store.stop() }, [])

  const viewport = (
    <section key="vp" className="glass-panel overflow-hidden">
      <PanelHeader title="Live Environment Simulation" right={<>
        <StatusChip variant="simulated" label="SIMULATED" />
        <StatusChip variant="info" label={state.telemetry?.operatingMode ?? 'NO DATA'} />
      </>} />
      <div className="relative" style={{ height: 'clamp(300px, 52vh, 560px)' }}>
        <div className="corner-ticks"><i /><i /><i /><i /></div>
        <Suspense fallback={<div className="flex items-center justify-center h-full text-muted text-sm">Loading 3D environment…</div>}>
          <Viewport3D state={state} />
        </Suspense>
      </div>
    </section>
  )
  const map = <TacticalMap key="map" state={state} />
  const qnx = <QnxPanel key="qnx" state={state} />
  const sensors = <SensorPanel key="sensors" state={state} />
  const ai = <AIPanel key="ai" state={state} />
  const medical = <MedicalPanel key="med" state={state} />
  const ops = <OpsPanel key="ops" state={state} />
  const log = <EventLog key="log" state={state} />

  const layouts: Record<ViewId, { left: JSX.Element[]; right: JSX.Element[] }> = {
    all: { left: [viewport, map, ops, log], right: [qnx, sensors, ai, medical] },
    map: { left: [viewport], right: [map, qnx] },
    qnx: { left: [qnx], right: [log] },
    sensors: { left: [viewport, sensors], right: [map] },
    ai: { left: [ai], right: [viewport, log] },
    medical: { left: [medical], right: [ops, log] },
    ops: { left: [ops, map], right: [log] },
  }
  const { left, right } = layouts[view]
  return (
    <div className="min-h-screen bg-bg text-rx-text font-sans flex flex-col">
      <Header state={state} view={view} onView={setView} />
      <main className="flex-1 max-w-[1680px] w-full mx-auto px-3 md:px-5 py-4 grid gap-4 grid-cols-1 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="lg:col-span-2"><Banners state={state} /></div>
        <div className="flex flex-col gap-4 min-w-0">{left}</div>
        <div className="flex flex-col gap-4 min-w-0">{right}</div>
      </main>
      <footer className="max-w-[1680px] w-full mx-auto px-5 pb-6 pt-2">
        <p className="text-[11px] text-muted border-t border-line pt-3 leading-relaxed">
          <strong className="text-amber">SIMULATED / PROTOTYPE.</strong> Robot motion, telemetry, sensor values, survivor confidence, vitals and AI advisories are
          simulated. Services marked DEMO run as in-browser stand-ins. Confidence is illustrative and capped at 95%. Not a medical diagnosis and not a certified safety system.
        </p>
      </footer>
      <ApprovalModal state={state} />
    </div>
  )
}
