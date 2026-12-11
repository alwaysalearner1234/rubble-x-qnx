// Unified dashboard state. Every value is SIMULATED.
import type {
  HitlApproval, MedicalAlert, MissionCommand, SensorReadings, SurvivorIncident, Telemetry,
} from '../../../schemas/ts/index.ts'
import type { RankedZone } from '../../../ai-agent/src/zones.ts'
import type { MissionPlan } from '../../../ai-agent/src/planner.ts'
import type { MissionState as OpsState } from '../../../rescue-ops/src/types.ts'

export type { HitlApproval, MedicalAlert, MissionCommand, SensorReadings, SurvivorIncident, Telemetry, RankedZone, MissionPlan, OpsState }
export type Vec3 = [number, number, number]

/** LIVE = connected to the real service. DEMO = in-browser fallback. OFFLINE = nothing available. */
export type LinkMode = 'LIVE' | 'DEMO' | 'OFFLINE'
export type ServiceKey = 'qnx' | 'sensors' | 'agent' | 'medical' | 'ops'

export interface LogEvent { id: number; tMs: number; level: 'info' | 'warn' | 'danger' | 'success'; source: string; message: string }
export interface ApprovalView { approval: HitlApproval; command: MissionCommand }
export interface RankingView { ranked: RankedZone[]; excluded: Array<{ id: string; reason: string }> }
export interface AckView { commandId: string; type: string; accepted: boolean; reason?: string; atMs: number }

export interface DashboardState {
  links: Record<ServiceKey, LinkMode>
  telemetry: Telemetry | null
  sensors: SensorReadings | null
  trail: Array<[number, number]>
  ranking: RankingView | null
  plan: MissionPlan | null
  approvals: ApprovalView[]
  incidents: SurvivorIncident[]
  alerts: MedicalAlert[]
  ops: OpsState | null
  events: LogEvent[]
  cleared: string[]
  zoneEntered: boolean
  aidDelivered: string[]
  autopilot: { label: string; target: Vec3 } | null
  lastAck: AckView | null
  scanNote: string
  hazards: { aftershock: boolean; commsLoss: boolean }
  /** Mission milliseconds from the latest telemetry frame. */
  missionMs: number
}
