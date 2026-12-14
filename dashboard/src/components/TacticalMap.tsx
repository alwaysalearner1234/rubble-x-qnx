// 2D tactical map: sectors A1-C2, hazards H-01..H-04, survivor markers, robot and trail. North is -z (top).
import { PanelHeader, StatusChip } from './ds.tsx'
import { HAZARDS, SECTORS } from '../../../simulator/src/core/scenario.ts'
import type { DashboardState } from '../lib/types.ts'

const FILL: Record<string, string> = { UNSEARCHED: '#1b2633', ACTIVE_SEARCH: '#10436a', HAZARD_BLOCKED: '#5a1f1f', CLEARED: '#143d2e' }

export default function TacticalMap({ state }: { state: DashboardState }) {
  const t = state.telemetry
  const stateOf = (id: string, initial: string): string => state.ops?.sectors.find(s => s.id === id)?.state ?? initial
  const h = state.hazards
  return (
    <section className="glass-panel overflow-hidden" aria-label="Tactical map">
      <PanelHeader title="Tactical Map" right={<StatusChip variant="simulated" label="SIMULATED" />} />
      <div className="p-3">
        <svg viewBox="-32 -32 64 64" className="w-full max-h-[420px]" role="img" aria-label="Sector overlay A1 to C2">
          {SECTORS.map(s => (
            <g key={s.id}>
              <rect x={s.x[0]} y={s.z[0]} width={s.x[1] - s.x[0]} height={s.z[1] - s.z[0]} fill={FILL[stateOf(s.id, s.initialState)]} stroke="#263342" strokeWidth={0.25} />
              <text x={(s.x[0] + s.x[1]) / 2} y={(s.z[0] + s.z[1]) / 2 - 6} fill="#94A3B8" fontSize={2.6} textAnchor="middle" fontWeight={700}>{s.id}</text>
              <text x={(s.x[0] + s.x[1]) / 2} y={(s.z[0] + s.z[1]) / 2 - 3} fill="#64748b" fontSize={1.4} textAnchor="middle">{stateOf(s.id, s.initialState)}</text>
            </g>
          ))}
          {h.aftershock && <rect x={-10} y={-10} width={20} height={20} fill="none" stroke="#EF4444" strokeWidth={0.5} className="animate-pulse" />}
          {HAZARDS.filter(x => x.position).map(x => {
            const gone = x.id === 'H-02' && state.cleared.includes('D-02')
            if (gone) return null
            return (
              <g key={x.id} transform={`translate(${x.position![0]} ${x.position![2]})`}>
                {x.id === 'H-01' ? <circle r={3} fill="#F59E0B33" stroke="#F59E0B" strokeWidth={0.3} /> : <rect x={-1.6} y={-1.6} width={3.2} height={3.2} fill="#F59E0B33" stroke="#F59E0B" strokeWidth={0.3} />}
                <text y={0.6} fill="#F59E0B" fontSize={1.6} textAnchor="middle" fontWeight={700}>{x.id}</text>
              </g>
            )
          })}
          <text x={-29} y={-29} fill={h.aftershock ? '#EF4444' : '#475569'} fontSize={1.6} fontWeight={700}>H-03 AFTERSHOCK {h.aftershock ? 'ACTIVE' : 'idle'}</text>
          <text x={-29} y={-27} fill={h.commsLoss ? '#EF4444' : '#475569'} fontSize={1.6} fontWeight={700}>H-04 COMMS {h.commsLoss ? 'LOSS' : 'ok'}</text>
          {state.trail.length > 1 && <polyline points={state.trail.map(p => `${p[0]},${p[1]}`).join(' ')} fill="none" stroke="#38BDF8" strokeWidth={0.3} opacity={0.6} />}
          {state.incidents.map(i => (
            <g key={i.incidentId} transform={`translate(${i.position[0]} ${i.position[2]})`}>
              <circle r={1.4} fill="#10B98133" stroke="#10B981" strokeWidth={0.35} />
              <text y={-2} fill="#10B981" fontSize={1.5} textAnchor="middle" fontWeight={700}>{i.incidentId.replace('inc-', '')}</text>
            </g>
          ))}
          {state.autopilot && <circle cx={state.autopilot.target[0]} cy={state.autopilot.target[2]} r={0.9} fill="none" stroke="#38BDF8" strokeWidth={0.25} strokeDasharray="0.6 0.6" />}
          {t && (
            <g transform={`translate(${t.pose.x} ${t.pose.z}) rotate(${(-t.pose.heading * 180) / Math.PI})`} data-testid="robot-marker">
              {/* forward is +z (down on the map) at heading 0, so rotate counter-clockwise on screen */}
              <polygon points="0,1.8 -1.1,-1.1 1.1,-1.1" fill={t.controller.state === 'RUNNING' ? '#38BDF8' : '#EF4444'} stroke="#F8FAFC" strokeWidth={0.2} />
            </g>
          )}
        </svg>
      </div>
    </section>
  )
}
