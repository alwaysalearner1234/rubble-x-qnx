// Human-in-the-loop approval modal. Shows the oldest pending approval. The AI cannot approve its own request.
import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Btn, StatusChip } from './ds.tsx'
import { store } from '../lib/store.ts'
import type { DashboardState } from '../lib/types.ts'

export default function ApprovalModal({ state }: { state: DashboardState }) {
  const [by, setBy] = useState('operator-1')
  const [note, setNote] = useState('')
  const view = state.approvals.find(a => a.approval.decision === 'PENDING')
  if (!view) return null
  const { approval, command } = view
  const target = command.params?.target
  return (
    <div className="fixed inset-0 z-40 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Human approval required">
      <div className="glass-panel modal-in max-w-lg w-full p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="text-amber" size={20} />
          <h2 className="text-[16px] font-bold">Human approval required</h2>
          <StatusChip variant="simulated" label="SIMULATED" />
        </div>
        <div className="text-[13px] space-y-1">
          <div><span className="text-muted">Action: </span><strong data-testid="approval-kind">{approval.kind}</strong> <span className="text-muted">({approval.approvalId})</span></div>
          <div><span className="text-muted">Target: </span><span className="readout">{command.params?.targetId ?? 'n/a'} {target ? `[${target.join(', ')}]` : ''}</span></div>
          <div className="text-muted">AI reasoning: <span className="text-rx-text">{approval.reasoning}</span></div>
        </div>
        <label className="block text-[12px] text-muted">Operator name
          <input value={by} onChange={e => setBy(e.target.value)} className="mt-1 w-full bg-panel2 border border-line rounded-[8px] px-3 py-2 text-rx-text" />
        </label>
        <label className="block text-[12px] text-muted">Note (optional)
          <input value={note} onChange={e => setNote(e.target.value)} className="mt-1 w-full bg-panel2 border border-line rounded-[8px] px-3 py-2 text-rx-text" />
        </label>
        <div className="flex gap-2 justify-end">
          <Btn variant="danger-engaged" onClick={() => void store.decide(approval.approvalId, 'REJECTED', by, note || undefined)}>Reject</Btn>
          <Btn variant="primary" disabled={!by.trim()} onClick={() => void store.decide(approval.approvalId, 'APPROVED', by, note || undefined)}>Approve</Btn>
        </div>
        <p className="text-[11px] text-muted">The QNX controller checks this approval again. E-STOP still wins over everything.</p>
      </div>
    </div>
  )
}
