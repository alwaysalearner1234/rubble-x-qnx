// RUBBLE-X shared message types. Mirror of schemas/*.schema.json (schemaVersion 1.0).
// All values are SIMULATED.

export type OperatingMode = 'CRAWLING' | 'ADAPTIVE' | 'TRANSFORMING' | 'SPHERICAL'
export type Vec3 = [number, number, number]

export interface Envelope {
  schemaVersion: '1.0'
  simulated: true
  /** ms since mission start, sender clock */
  timestampMs: number
}

export type SensorStatus = 'IDLE' | 'ACTIVE' | 'SIGNAL' | 'PATTERN' | 'WARNING' | 'ERROR' | 'STALE'
export interface Reading<U extends string> { value: number; unit: U; status: SensorStatus; updatedAtMs: number }

export type ControllerState = 'IDLE' | 'RUNNING' | 'SAFE_STOP' | 'ESTOP'

export interface Telemetry extends Envelope {
  robotId: string
  pose: { x: number; y: number; z: number; heading: number }
  operatingMode: OperatingMode
  /** 0 = hexapod, 100 = sealed sphere */
  transformationProgress?: number
  velocity: number
  battery: number
  linkQuality: number
  fault?: 'NONE' | 'MOTOR_FAULT' | 'COMMS_LOSS'
  controller: {
    state: ControllerState
    estopLatched: boolean
    watchdogOk: boolean
    lastHeartbeatMs: number
    lastRejectReason?: string
  }
}

export interface SensorReadings extends Envelope {
  robotId: string
  readings: {
    thermal: Reading<'degC'>
    acoustic: Reading<'dB'>
    co2: Reading<'ppm'>
    lidar: Reading<'m'>
    instability?: Reading<'index'>
  }
}

export type CommandType =
  | 'DEPLOY' | 'MOVE' | 'TURN' | 'SET_MODE' | 'STOP' | 'ESTOP' | 'ESTOP_RESET'
  | 'DOCK_POD' | 'CLEAR_DEBRIS' | 'DELIVER_FIRST_AID' | 'ENTER_UNSTABLE_ZONE'

/** Commands that need a HITL approvalId. */
export const CONSEQUENTIAL_COMMANDS: readonly CommandType[] = ['CLEAR_DEBRIS', 'DELIVER_FIRST_AID', 'ENTER_UNSTABLE_ZONE']

export interface MissionCommand extends Envelope {
  commandId: string
  robotId: string
  type: CommandType
  origin: 'AI_AGENT' | 'OPERATOR' | 'SYSTEM'
  params?: {
    velocity?: number
    turnRate?: number
    mode?: OperatingMode
    targetId?: string
    target?: Vec3
    pod?: 'MEDICAL_POD' | 'DEBRIS_GRIPPER_POD'
  }
  approvalId?: string
}

export type IncidentStatus = 'SCANNING' | 'SIGNAL_MARKED' | 'CONFIRMED' | 'EXTRACTION_QUEUED' | 'EXTRACTED'

export interface SurvivorIncident extends Envelope {
  incidentId: string
  status: IncidentStatus
  position: Vec3
  sectorId?: string
  /** 0-95, never 100 */
  confidence: number
  evidence?: Array<'THERMAL' | 'ACOUSTIC' | 'CO2' | 'LIDAR' | 'OPTICAL'>
  confirmedByOperator?: boolean
  accessNotes?: string
}

export type Triage = 'UNASSESSED' | 'CRITICAL_RED' | 'URGENT_YELLOW' | 'DELAYED_GREEN'

export interface MedicalAlert extends Envelope {
  alertId: string
  incidentId: string
  triage: Triage
  clinicianApproved: boolean
  escalate?: boolean
  label: 'SIMULATED — Not a Medical Diagnosis'
  vitals?: { heartRateBpm?: number; respirationRateBpm?: number; conscious?: boolean; traumaFlags?: string[] }
}

export interface HitlApproval extends Envelope {
  approvalId: string
  commandId: string
  kind: 'ENTER_UNSTABLE_ZONE' | 'FIRST_AID_DELIVERY' | 'DEBRIS_CLEARANCE'
  decision: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED'
  reasoning: string
  decidedBy?: string
  decidedAtMs?: number
  note?: string
}
