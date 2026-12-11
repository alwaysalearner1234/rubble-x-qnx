// Sticky header. The E-STOP and ESTOP_RESET controls live here so they are reachable from every view.
import { OctagonX, RotateCcw, ShieldCheck } from 'lucide-react'
import { Btn, StatusChip } from './ds.tsx'
import { store } from '../lib/store.ts'
import type { DashboardState, LinkMode, ServiceKey } from '../lib/types.ts'

export type ViewId = 'all' | 'map' | 'qnx' | 'sensors' | 'ai' | 'medical' | 'ops'
export const VIEWS: Array<{ id: ViewId; label: string }> = [
  { id: 'all', label: 'All modules' }, { id: 'map', label: '3D + Map' }, { id: 'qnx', label: 'QNX safety' },
  { id: 'sensors', label: 'Sensors' }, { id: 'ai', label: 'AI + HITL' }, { id: 'medical', label: 'Medical' }, { id: 'ops', label: 'Rescue ops' },
]

const LINK_VARIANT: Record<LinkMode, 'nominal' | 'warning' | 'critical'> = { LIVE: 'nominal', DEMO: 'warning', OFFLINE: 'critical' }
const SERVICE_LABEL: Record<ServiceKey, string> = { qnx: 'QNX 9000', sensors: 'SIM 9100', agent: 'AGENT 9200', medical: 'MED 9300', ops: 'OPS 9400' }

export default function Header({ state, view, onView }: { state: DashboardState; view: ViewId; onView: (v: ViewId) => void }) {
  const c = state.telemetry?.controller
  const latched = c?.state === 'ESTOP' || c?.state === 'SAFE_STOP'
  return (
    <header className="sticky top-0 z-30 bg-panel border-b border-line">
      <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
        <div className="mr-2">
          <div className="text-[15px] font-bold tracking-wide">RUBBLE-X <span className="text-cyan">QNX</span></div>
          <div className="text-[11px] text-muted">Operator dashboard · Collapsed Apartment Block</div>
        </div>
        <StatusChip variant="simulated" label="SIMULATED" Icon={ShieldCheck} />
        <div className="flex flex-wrap gap-1.5" aria-label="Service links">
          {(Object.keys(state.links) as ServiceKey[]).map(k => (
            <StatusChip key={k} variant={LINK_VARIANT[state.links[k]]} label={`${SERVICE_LABEL[k]} ${state.links[k]}`} />
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <StatusChip variant={c?.state === 'RUNNING' ? 'nominal' : c?.state === 'IDLE' || !c ? 'default' : 'critical'} label={`CTRL ${c?.state ?? 'NO DATA'}`} size="md" pulse={latched} />
          <Btn variant="danger" Icon={OctagonX} onClick={() => void store.estop()} className="estop-glow min-w-[110px]" ariaLabel="Global emergency stop">E-STOP</Btn>
          <Btn variant="warn" Icon={RotateCcw} onClick={() => void store.estopReset()} disabled={!latched} ariaLabel="Reset emergency stop">ESTOP_RESET</Btn>
        </div>
      </div>
      <nav className="flex gap-1 px-3 pb-2 overflow-x-auto" aria-label="Views">
        {VIEWS.map(v => (
          <button key={v.id} onClick={() => onView(v.id)}
            className={`px-3 py-1.5 rounded-[8px] text-[12px] font-semibold border whitespace-nowrap ${view === v.id ? 'border-cyan text-cyan bg-cyan/10' : 'border-line text-muted hover:text-rx-text'}`}>
            {v.label}
          </button>
        ))}
      </nav>
      <p className="px-4 pb-2 text-[11px] text-muted">
        <strong className="text-amber">SIMULATED / PROTOTYPE.</strong> Not a certified safety system or medical device. Confidence is illustrative and never 100%.
      </p>
    </header>
  )
}
