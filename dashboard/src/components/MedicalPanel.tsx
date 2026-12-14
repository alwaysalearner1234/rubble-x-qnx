// Medical intelligence panel: incident cards, simulated vitals, clinician triage approval, handover export.
import { useState } from 'react'
import { Download, HeartPulse } from 'lucide-react'
import { Btn, PanelHeader, StatusChip } from './ds.tsx'
import { store } from '../lib/store.ts'
import { buildHandoverReport, downloadText } from '../lib/report.ts'
import { MEDICAL_LABEL } from '../lib/medicalDemo.ts'
import type { DashboardState, MedicalAlert } from '../lib/types.ts'

const TRIAGE_STYLE: Record<MedicalAlert['triage'], string> = {
  UNASSESSED: 'text-muted border-line', CRITICAL_RED: 'text-red border-red/40 bg-red/10',
  URGENT_YELLOW: 'text-amber border-amber/40 bg-amber/10', DELAYED_GREEN: 'text-green border-green/40 bg-green/10',
}
const OPTIONS: MedicalAlert['triage'][] = ['CRITICAL_RED', 'URGENT_YELLOW', 'DELAYED_GREEN']

export default function MedicalPanel({ state }: { state: DashboardState }) {
  const [clinician, setClinician] = useState('Dr. Sim')
  return (
    <section className="glass-panel overflow-hidden" aria-label="Medical intelligence">
      <PanelHeader title="Medical Intelligence" right={<>
        <StatusChip variant={state.links.medical === 'LIVE' ? 'nominal' : 'warning'} label={`MEDICAL ${state.links.medical}`} />
        <StatusChip variant="simulated" label="SIMULATED" />
      </>} />
      <div className="p-4 space-y-3">
        <div className="border border-amber/50 bg-amber/10 text-amber rounded-[8px] px-3 py-2 text-[12px] font-bold flex items-center gap-2" data-testid="medical-banner">
          <HeartPulse size={14} /> {MEDICAL_LABEL}
        </div>
        <label className="block text-[12px] text-muted">Clinician
          <input value={clinician} onChange={e => setClinician(e.target.value)} className="mt-1 w-full bg-panel2 border border-line rounded-[8px] px-3 py-1.5 text-rx-text" />
        </label>
        {state.incidents.length === 0 && <p className="text-[13px] text-muted">No survivor signals marked yet. Scan near a source to create an incident.</p>}
        {state.incidents.map(inc => {
          const alert = state.alerts.find(a => a.incidentId === inc.incidentId)
          const v = alert?.vitals
          return (
            <div key={inc.incidentId} className="border border-line rounded-[8px] p-3 space-y-2" data-testid={`incident-${inc.incidentId}`}>
              <div className="flex items-center justify-between">
                <div className="font-semibold text-[13px]">{inc.incidentId} <span className="text-muted font-normal">· sector {inc.sectorId ?? '?'} · {inc.status}</span></div>
                <span className="readout text-green text-[12px]">{inc.confidence}%</span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-[12px]">
                {[['HR', v?.heartRateBpm, 'bpm'], ['RR', v?.respirationRateBpm, '/min'], ['Conscious', v?.conscious === undefined ? undefined : v.conscious ? 'yes' : 'no', ''], ['Flags', v?.traumaFlags?.length ? v.traumaFlags.join(',') : v ? 'none' : undefined, '']].map(([k, val, u]) => (
                  <div key={String(k)} className="bg-panel2 rounded-[4px] px-2 py-1"><div className="text-muted text-[10px]">{k}</div><div className="readout">{val ?? 'n/a'} {val !== undefined ? u : ''}</div></div>
                ))}
              </div>
              <div className="text-[10px] text-amber">{MEDICAL_LABEL}</div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-[11px] font-bold border rounded-[4px] px-2 py-0.5 ${TRIAGE_STYLE[alert?.triage ?? 'UNASSESSED']}`}>{alert?.triage ?? 'UNASSESSED'}</span>
                <span className="text-[11px] text-muted">{alert?.clinicianApproved ? 'clinician approved' : 'advisory until a clinician approves'}</span>
                {alert && !alert.clinicianApproved && OPTIONS.map(o => (
                  <Btn key={o} variant={o === alert.triage ? 'primary' : 'default'} onClick={() => void store.clinicianApprove(alert.alertId, o, clinician)}>Approve {o.replace('_', ' ')}</Btn>
                ))}
              </div>
            </div>
          )
        })}
        <Btn Icon={Download} onClick={() => downloadText('rubblex-handover-report.txt', buildHandoverReport(state))} disabled={state.incidents.length === 0}>Export handover report</Btn>
      </div>
    </section>
  )
}
