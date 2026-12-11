// Medical handover report. Built from dashboard state, exported as a text file. SIMULATED.
import type { DashboardState } from './types.ts'
import { MEDICAL_LABEL } from './medicalDemo.ts'

export function buildHandoverReport(s: DashboardState, generatedAt = new Date()): string {
  const lines: string[] = [
    'RUBBLE-X QNX · MEDICAL HANDOVER REPORT',
    MEDICAL_LABEL,
    'SIMULATED: no real casualties, sensors or patients. Not a certified medical device.',
    `Generated: ${generatedAt.toISOString()}  Mission time: ${(s.missionMs / 1000).toFixed(0)} s`,
    '',
  ]
  if (s.incidents.length === 0) lines.push('No survivor signals have been marked.')
  for (const inc of s.incidents) {
    const alert = s.alerts.find(a => a.incidentId === inc.incidentId)
    const v = alert?.vitals
    const q = s.ops?.extractionQueue.findIndex(t => t.incidentId === inc.incidentId) ?? -1
    lines.push(
      `Incident ${inc.incidentId}`,
      `  Position (scene m): [${inc.position.join(', ')}]  Sector: ${inc.sectorId ?? 'n/a'}`,
      `  Signal confidence: ${inc.confidence}% (illustrative, max 95%)  Evidence: ${(inc.evidence ?? []).join('+') || 'none'}`,
      `  Status: ${inc.status}${inc.accessNotes ? `  Access: ${inc.accessNotes}` : ''}`,
      `  Triage (advisory): ${alert?.triage ?? 'UNASSESSED'}  Clinician approved: ${alert?.clinicianApproved ? 'YES' : 'NO'}`,
      `  Simulated vitals: ${v ? `HR ${v.heartRateBpm ?? '?'} bpm, RR ${v.respirationRateBpm ?? '?'} /min, conscious ${v.conscious ?? '?'}, flags ${(v.traumaFlags ?? []).join(',') || 'none'}` : 'n/a'}`,
      `  First aid delivered: ${s.aidDelivered.includes(inc.incidentId) ? 'YES' : 'NO'}`,
      `  Extraction priority: ${q >= 0 ? `#${q + 1}` : 'not queued'}`,
      '',
    )
  }
  lines.push('Approvals:')
  const decided = s.approvals.filter(a => a.approval.decision !== 'PENDING')
  if (decided.length === 0) lines.push('  none')
  for (const a of decided) lines.push(`  ${a.approval.approvalId} ${a.approval.kind} ${a.approval.decision} by ${a.approval.decidedBy ?? 'n/a'}`)
  return lines.join('\n')
}

export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}
