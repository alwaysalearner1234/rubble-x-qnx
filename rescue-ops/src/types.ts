export type SectorState = "UNSEARCHED" | "ACTIVE_SEARCH" | "HAZARD_BLOCKED" | "CLEARED";
export type HazardSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type HazardType = "AFTERSHOCK" | "BLOCKED_PASSAGE" | "COMMS_DEGRADATION" | "STRUCTURAL_INSTABILITY" | "OTHER";
export type AssetStatus = "AVAILABLE" | "ASSIGNED" | "DEPLOYED" | "DEGRADED" | "OFFLINE";
export type ExtractionStatus = "QUEUED" | "PREPARING" | "IN_PROGRESS" | "EXTRACTED" | "CANCELLED";
export type TimelineKind =
  | "MISSION_STARTED" | "SECTOR_STATE_CHANGED" | "ASSET_ASSIGNED" | "ASSET_TELEMETRY"
  | "HAZARD_REPORTED" | "HAZARD_ACKNOWLEDGED" | "SURVIVOR_DISCOVERED"
  | "INCIDENT_STATUS_CHANGED" | "MEDICAL_ALERT_RECEIVED" | "EXTRACTION_QUEUED"
  | "EXTRACTION_STATUS_CHANGED" | "MEDICAL_HANDOVER" | "OPERATOR_NOTE";

export interface Sector {
  id: string;
  label: string;
  bounds: { x: [number, number]; z: [number, number] };
  state: SectorState;
  assignedAssetIds: string[];
  hazardIds: string[];
  incidentIds: string[];
  searchedPercent: number;
  updatedAtMs: number;
}

export interface Asset {
  assetId: string;
  kind: "RESCUE_ROBOT" | "MEDICAL_POD" | "DEBRIS_GRIPPER_POD" | "DRONE" | "OTHER";
  status: AssetStatus;
  assignedSectorId?: string;
  battery: number;
  health: number;
  linkQuality: number;
  lastTelemetryAtMs: number;
  fault?: string;
}

export interface Hazard {
  hazardId: string;
  type: HazardType;
  severity: HazardSeverity;
  sectorId: string;
  description: string;
  active: boolean;
  acknowledged: boolean;
  reportedAtMs: number;
  acknowledgedAtMs?: number;
  escalated: boolean;
}

export interface SurvivorIncident {
  schemaVersion: "1.0";
  simulated: true;
  timestampMs: number;
  incidentId: string;
  status: "SCANNING" | "SIGNAL_MARKED" | "CONFIRMED" | "EXTRACTION_QUEUED" | "EXTRACTED";
  position: [number, number, number];
  sectorId?: string;
  confidence: number;
  evidence?: Array<"THERMAL" | "ACOUSTIC" | "CO2" | "LIDAR" | "OPTICAL">;
  confirmedByOperator?: boolean;
  accessNotes?: string;
}

export interface MedicalAlert {
  schemaVersion: "1.0";
  simulated: true;
  timestampMs: number;
  alertId: string;
  incidentId: string;
  triage: "UNASSESSED" | "CRITICAL_RED" | "URGENT_YELLOW" | "DELAYED_GREEN";
  clinicianApproved: boolean;
  escalate?: boolean;
  label: "SIMULATED — Not a Medical Diagnosis";
  vitals?: { heartRateBpm?: number; respirationRateBpm?: number; conscious?: boolean; traumaFlags?: string[] };
}

export interface ExtractionTask {
  incidentId: string;
  sectorId: string;
  priority: number;
  priorityReason: string;
  triage: MedicalAlert["triage"];
  status: ExtractionStatus;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TimelineEvent {
  eventId: string;
  kind: TimelineKind;
  timestampMs: number;
  severity: "INFO" | "WARNING" | "CRITICAL" | "SUCCESS";
  message: string;
  sectorId?: string;
  incidentId?: string;
  assetId?: string;
  hazardId?: string;
  details?: Record<string, unknown>;
}

export interface MissionState {
  schemaVersion: "1.0";
  simulated: true;
  missionStartedAtMs: number;
  sectors: Sector[];
  assets: Asset[];
  hazards: Hazard[];
  incidents: SurvivorIncident[];
  medicalAlerts: MedicalAlert[];
  extractionQueue: ExtractionTask[];
  timeline: TimelineEvent[];
}

export interface RescueOpsEvent {
  type: "state.updated" | "sector.updated" | "asset.updated" | "hazard.updated" | "incident.updated" | "queue.updated" | "timeline.appended";
  timestampMs: number;
  data: unknown;
}
