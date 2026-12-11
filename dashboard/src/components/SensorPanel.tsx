// Multi-sensor panel: thermal, acoustic, CO2, LiDAR and instability, with explicit STALE badges during comms loss.
import { AlertTriangle } from 'lucide-react'
import { PanelHeader, StatusChip } from './ds.tsx'
import type { DashboardState } from '../lib/types.ts'

const SPEC = [
  { key: 'thermal', label: 'Thermal', unit: '°C', min: 15, max: 40 },
  { key: 'acoustic', label: 'Acoustic', unit: 'dB', min: 25, max: 70 },
  { key: 'co2', label: 'CO₂', unit: 'ppm', min: 400, max: 1600 },
  { key: 'lidar', label: 'LiDAR', unit: 'm', min: 0, max: 12 },
  { key: 'instability', label: 'Instability', unit: '/10', min: 0, max: 10 },
] as const

const STATUS_COLOR: Record<string, string> = {
  IDLE: '#94A3B8', ACTIVE: '#38BDF8', SIGNAL: '#10B981', PATTERN: '#10B981', WARNING: '#F59E0B', ERROR: '#EF4444', STALE: '#F59E0B',
}

export default function SensorPanel({ state }: { state: DashboardState }) {
  const s = state.sensors
  const stale = !!s && Object.values(s.readings).some(r => r.status === 'STALE')
  return (
    <section className="glass-panel overflow-hidden" aria-label="Multi-sensor panel">
      <PanelHeader title="Multi-Sensor Panel" right={<>
        {stale && <StatusChip variant="warning" Icon={AlertTriangle} label="STALE · comms loss" pulse />}
        <StatusChip variant={state.links.sensors === 'LIVE' ? 'nominal' : 'warning'} label={`SOURCE ${state.links.sensors}`} />
        <StatusChip variant="simulated" label="SIMULATED" />
      </>} />
      <div className="p-4 space-y-3">
        {!s && <p className="text-muted text-[13px]">Waiting for telemetry-driven sensor data.</p>}
        {s && SPEC.map(sp => {
          const r = s.readings[sp.key]
          if (!r) return null
          const pct = Math.min(100, Math.max(0, ((r.value - sp.min) / (sp.max - sp.min)) * 100))
          const color = STATUS_COLOR[r.status]
          return (
            <div key={sp.key} data-testid={`sensor-${sp.key}`} className={stale ? 'opacity-70' : ''}>
              <div className="flex items-center justify-between text-[12px] mb-1">
                <span className="font-semibold">{sp.label}</span>
                <span className="flex items-center gap-2">
                  <span className="readout">{r.value} {sp.unit}</span>
                  <span className={`text-[10px] font-bold border rounded-[4px] px-1.5 py-0.5 ${r.status === 'STALE' ? 'border-amber text-amber bg-amber/10' : 'border-line'}`} style={r.status === 'STALE' ? undefined : { color }}>{r.status}</span>
                </span>
              </div>
              <div className="h-1.5 bg-panel2 rounded-full overflow-hidden">
                <div className="h-full rounded-full transition-all duration-300" style={{ width: `${pct}%`, background: color }} />
              </div>
              {r.status === 'STALE' && <div className="text-[10px] text-amber mt-0.5">Last value held, updated {(r.updatedAtMs / 1000).toFixed(1)} s. Not live.</div>}
            </div>
          )
        })}
      </div>
    </section>
  )
}
