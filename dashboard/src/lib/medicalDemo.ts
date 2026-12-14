// Browser-side stand-in for the Medical Intelligence service (port 9300). Advisory triage from SIMULATED vitals.
// Triage stays advisory until a clinician approves it. This is not a medical diagnosis.
import type { MedicalAlert, SurvivorIncident } from './types.ts'
import { SIMULATED_VITALS, SOURCES, dist2d } from '../../../simulator/src/core/scenario.ts'

export const MEDICAL_LABEL = 'SIMULATED — Not a Medical Diagnosis' as const
type Triage = MedicalAlert['triage']

export function suggestTriage(v: { respirationRateBpm?: number; heartRateBpm?: number; conscious?: boolean; traumaFlags?: string[] }): Triage {
  const rr = v.respirationRateBpm
  if (rr === undefined || !Number.isFinite(rr) || rr < 0) return 'UNASSESSED'
  if (rr === 0 || rr > 30 || v.conscious === false) return 'CRITICAL_RED'
  if (rr > 20 || (v.heartRateBpm ?? 0) > 100 || (v.traumaFlags?.length ?? 0) > 0) return 'URGENT_YELLOW'
  return 'DELAYED_GREEN'
}

/** Simulated vitals for the source nearest to the incident position. */
export function vitalsFor(position: readonly number[]): MedicalAlert['vitals'] | undefined {
  const near = SOURCES.filter(s => s.kind === 'SURVIVOR').sort((a, b) => dist2d(position, a.position) - dist2d(position, b.position))[0]
  return near && dist2d(position, near.position) < 5 ? SIMULATED_VITALS[near.id] : undefined
}

export class MedicalDemo {
  #alerts = new Map<string, MedicalAlert>()
  #seq = 0
  readonly now: () => number
  constructor(now: () => number) { this.now = now }

  alerts(): MedicalAlert[] { return [...this.#alerts.values()] }

  ingest(inc: SurvivorIncident): MedicalAlert {
    const existing = [...this.#alerts.values()].find(a => a.incidentId === inc.incidentId)
    if (existing) return existing
    const vitals = vitalsFor(inc.position)
    const suggested = vitals ? suggestTriage(vitals) : 'UNASSESSED'
    const alert: MedicalAlert = {
      schemaVersion: '1.0', simulated: true, timestampMs: Math.round(this.now()),
      alertId: `med-${String(++this.#seq).padStart(3, '0')}`, incidentId: inc.incidentId,
      triage: suggested, clinicianApproved: false, escalate: suggested === 'CRITICAL_RED' || suggested === 'UNASSESSED',
      label: MEDICAL_LABEL, ...(vitals ? { vitals } : {}),
    }
    this.#alerts.set(alert.alertId, alert)
    return alert
  }

  /** Clinician decision. Only this sets clinicianApproved. */
  approve(alertId: string, triage: Triage, _clinician: string): MedicalAlert {
    const a = this.#alerts.get(alertId)
    if (!a) throw new Error(`unknown alert ${alertId}`)
    const next: MedicalAlert = { ...a, triage, clinicianApproved: true, escalate: triage === 'CRITICAL_RED', timestampMs: Math.round(this.now()) }
    this.#alerts.set(alertId, next)
    return next
  }
}
