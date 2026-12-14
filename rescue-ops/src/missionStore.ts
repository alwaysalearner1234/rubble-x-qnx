import type {
  Asset, AssetStatus, ExtractionStatus, ExtractionTask, Hazard, HazardSeverity, HazardType,
  MedicalAlert, MissionState, RescueOpsEvent, Sector, SectorState, SurvivorIncident,
  TimelineEvent, TimelineKind
} from "./types.ts";

type Listener = (event: RescueOpsEvent) => void;
type Clock = () => number;

const TRIAGE_WEIGHT: Record<MedicalAlert["triage"], number> = {
  CRITICAL_RED: 400, URGENT_YELLOW: 300, UNASSESSED: 200, DELAYED_GREEN: 100
};
const SEVERITY_WEIGHT: Record<HazardSeverity, number> = {
  LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function boundedNumber(value: number, min: number, max: number, label: string): number {
  assert(Number.isFinite(value), `${label} must be a finite number`);
  assert(value >= min && value <= max, `${label} must be between ${min} and ${max}`);
  return value;
}

const SECTOR_SEEDS: Omit<Sector, "updatedAtMs">[] = [
  { id: "A1", label: "Open street rubble", bounds: { x: [-30, -10], z: [-30, -10] }, state: "UNSEARCHED", assignedAssetIds: [], hazardIds: [], incidentIds: [], searchedPercent: 0 },
  { id: "A2", label: "Staging lane", bounds: { x: [-10, 10], z: [-30, -10] }, state: "CLEARED", assignedAssetIds: [], hazardIds: [], incidentIds: [], searchedPercent: 100 },
  { id: "B1", label: "Leaning wall", bounds: { x: [-30, -10], z: [-10, 10] }, state: "HAZARD_BLOCKED", assignedAssetIds: [], hazardIds: ["H-01"], incidentIds: [], searchedPercent: 0 },
  { id: "B2", label: "Collapsed slab / void", bounds: { x: [-10, 10], z: [-10, 10] }, state: "UNSEARCHED", assignedAssetIds: [], hazardIds: [], incidentIds: [], searchedPercent: 0 },
  { id: "B3", label: "Stairwell debris", bounds: { x: [10, 30], z: [-10, 10] }, state: "UNSEARCHED", assignedAssetIds: [], hazardIds: ["H-02"], incidentIds: [], searchedPercent: 0 },
  { id: "C2", label: "Rear courtyard / decoy heat source", bounds: { x: [-10, 10], z: [10, 30] }, state: "UNSEARCHED", assignedAssetIds: [], hazardIds: [], incidentIds: [], searchedPercent: 0 }
];

export class RescueOpsStore {
  #state: MissionState;
  #listeners = new Set<Listener>();
  #clock: Clock;
  #sequence = 0;

  constructor(now: Clock = () => Date.now()) {
    this.#clock = now;
    const started = this.#clock();
    const sectors = SECTOR_SEEDS.map(s => ({ ...clone(s), updatedAtMs: started }));
    const assets: Asset[] = [{
      assetId: "ROBOT-01", kind: "RESCUE_ROBOT", status: "AVAILABLE",
      battery: 98, health: 100, linkQuality: 100, lastTelemetryAtMs: started
    }, {
      assetId: "MED-POD-01", kind: "MEDICAL_POD", status: "AVAILABLE",
      battery: 100, health: 100, linkQuality: 100, lastTelemetryAtMs: started
    }, {
      assetId: "GRIPPER-01", kind: "DEBRIS_GRIPPER_POD", status: "AVAILABLE",
      battery: 100, health: 100, linkQuality: 100, lastTelemetryAtMs: started
    }];
    this.#state = {
      schemaVersion: "1.0", simulated: true, missionStartedAtMs: started,
      sectors, assets, hazards: [
        { hazardId: "H-01", type: "STRUCTURAL_INSTABILITY", severity: "HIGH", sectorId: "B1", description: "Leaning wall; instability index 7/10. Entry requires operator review.", active: true, acknowledged: false, reportedAtMs: started, escalated: true },
        { hazardId: "H-02", type: "BLOCKED_PASSAGE", severity: "MEDIUM", sectorId: "B3", description: "Loose debris D-02 obstructs access to the second survivor.", active: true, acknowledged: false, reportedAtMs: started, escalated: false }
      ],
      incidents: [], medicalAlerts: [], extractionQueue: [], timeline: []
    };
    this.#appendTimeline("MISSION_STARTED", "INFO", "Simulated rescue mission initialized.", { details: { sectors: sectors.length, assets: assets.length } }, false);
    this.#state.hazards.forEach(h => {
      if (h.escalated) this.#appendTimeline("HAZARD_REPORTED", "CRITICAL", `${h.hazardId}: ${h.description}`, { sectorId: h.sectorId, hazardId: h.hazardId });
      else this.#appendTimeline("HAZARD_REPORTED", "WARNING", `${h.hazardId}: ${h.description}`, { sectorId: h.sectorId, hazardId: h.hazardId });
    });
  }

  getState(): MissionState { return clone(this.#state); }
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(type: RescueOpsEvent["type"], data: unknown): void {
    const event: RescueOpsEvent = { type, timestampMs: this.#clock(), data: clone(data) };
    for (const listener of this.#listeners) listener(event);
  }
  #appendTimeline(kind: TimelineKind, severity: TimelineEvent["severity"], message: string,
    refs: Partial<Pick<TimelineEvent, "sectorId" | "incidentId" | "assetId" | "hazardId" | "details">> = {},
    emit = true): TimelineEvent {
    const event: TimelineEvent = { eventId: `evt-${++this.#sequence}`, kind, timestampMs: this.#clock(), severity, message, ...refs };
    this.#state.timeline.push(event);
    if (this.#state.timeline.length > 500) this.#state.timeline.splice(0, this.#state.timeline.length - 500);
    if (emit) this.#emit("timeline.appended", event);
    return event;
  }
  #sector(id: string): Sector {
    const sector = this.#state.sectors.find(s => s.id === id);
    assert(sector, `Unknown sector: ${id}`);
    return sector;
  }
  #asset(id: string): Asset {
    const asset = this.#state.assets.find(a => a.assetId === id);
    assert(asset, `Unknown asset: ${id}`);
    return asset;
  }
  #incident(id: string): SurvivorIncident {
    const incident = this.#state.incidents.find(i => i.incidentId === id);
    assert(incident, `Unknown incident: ${id}`);
    return incident;
  }

  updateSectorState(sectorId: string, state: SectorState, searchedPercent?: number): Sector {
    const sector = this.#sector(sectorId);
    if (state === "ACTIVE_SEARCH") {
      assert(!sector.hazardIds.some(id => this.#state.hazards.some(h => h.hazardId === id && h.active && (h.severity === "HIGH" || h.severity === "CRITICAL"))),
        `Sector ${sectorId} has an active HIGH/CRITICAL hazard; acknowledge/resolve it before search`);
    }
    if (state === "CLEARED") assert(!sector.hazardIds.some(id => this.#state.hazards.some(h => h.hazardId === id && h.active)),
      `Sector ${sectorId} still has active hazards`);
    sector.state = state;
    if (searchedPercent !== undefined) sector.searchedPercent = boundedNumber(searchedPercent, 0, 100, "searchedPercent");
    if (state === "CLEARED") sector.searchedPercent = 100;
    sector.updatedAtMs = this.#clock();
    this.#appendTimeline("SECTOR_STATE_CHANGED", state === "HAZARD_BLOCKED" ? "WARNING" : "INFO",
      `${sectorId} changed to ${state}.`, { sectorId, details: { searchedPercent: sector.searchedPercent } });
    this.#emit("sector.updated", sector);
    return clone(sector);
  }

  assignAsset(assetId: string, sectorId: string): Asset {
    const asset = this.#asset(assetId);
    const sector = this.#sector(sectorId);
    assert(asset.status !== "OFFLINE" && asset.status !== "DEGRADED", `Asset ${assetId} is not fit for assignment`);
    assert(sector.state !== "CLEARED" && sector.state !== "HAZARD_BLOCKED", `Cannot assign to ${sector.state} sector ${sectorId}`);
    if (asset.assignedSectorId) {
      const old = this.#sector(asset.assignedSectorId);
      old.assignedAssetIds = old.assignedAssetIds.filter(id => id !== assetId);
    }
    asset.assignedSectorId = sectorId;
    asset.status = "ASSIGNED";
    if (!sector.assignedAssetIds.includes(assetId)) sector.assignedAssetIds.push(assetId);
    this.#appendTimeline("ASSET_ASSIGNED", "INFO", `${assetId} assigned to sector ${sectorId}.`, { sectorId, assetId });
    this.#emit("asset.updated", asset);
    this.#emit("sector.updated", sector);
    return clone(asset);
  }

  updateAssetTelemetry(assetId: string, telemetry: { battery: number; health: number; linkQuality: number; fault?: string; timestampMs?: number }): Asset {
    const asset = this.#asset(assetId);
    asset.battery = boundedNumber(telemetry.battery, 0, 100, "battery");
    asset.health = boundedNumber(telemetry.health, 0, 100, "health");
    asset.linkQuality = boundedNumber(telemetry.linkQuality, 0, 100, "linkQuality");
    asset.lastTelemetryAtMs = telemetry.timestampMs ?? this.#clock();
    asset.fault = telemetry.fault;
    if (telemetry.fault || asset.health <= 15 || asset.battery <= 10 || asset.linkQuality <= 10) asset.status = "OFFLINE";
    else if (asset.health <= 50 || asset.battery <= 20 || asset.linkQuality <= 30) asset.status = "DEGRADED";
    else if (asset.assignedSectorId) asset.status = "ASSIGNED";
    else asset.status = "AVAILABLE";
    const critical = asset.status === "OFFLINE";
    this.#appendTimeline("ASSET_TELEMETRY", critical ? "CRITICAL" : asset.status === "DEGRADED" ? "WARNING" : "INFO",
      `${assetId} telemetry: battery ${asset.battery}%, health ${asset.health}%, link ${asset.linkQuality}%.`,
      { assetId, sectorId: asset.assignedSectorId, details: { status: asset.status, fault: asset.fault } });
    this.#emit("asset.updated", asset);
    return clone(asset);
  }

  reportHazard(input: { hazardId: string; type: HazardType; severity: HazardSeverity; sectorId: string; description: string }): Hazard {
    const sector = this.#sector(input.sectorId);
    assert(!this.#state.hazards.some(h => h.hazardId === input.hazardId), `Hazard already exists: ${input.hazardId}`);
    assert(input.description.trim().length > 0, "Hazard description is required");
    const escalated = SEVERITY_WEIGHT[input.severity] >= SEVERITY_WEIGHT.HIGH;
    const hazard: Hazard = { ...input, description: input.description.trim(), active: true, acknowledged: false, reportedAtMs: this.#clock(), escalated };
    this.#state.hazards.push(hazard);
    if (!sector.hazardIds.includes(hazard.hazardId)) sector.hazardIds.push(hazard.hazardId);
    if (escalated) sector.state = "HAZARD_BLOCKED";
    sector.updatedAtMs = this.#clock();
    this.#appendTimeline("HAZARD_REPORTED", escalated ? "CRITICAL" : "WARNING",
      `${hazard.hazardId} ${hazard.severity}: ${hazard.description}${escalated ? " Operator escalation required." : ""}`,
      { sectorId: sector.id, hazardId: hazard.hazardId });
    this.#emit("hazard.updated", hazard);
    this.#emit("sector.updated", sector);
    return clone(hazard);
  }

  acknowledgeHazard(hazardId: string, operator: string): Hazard {
    const hazard = this.#state.hazards.find(h => h.hazardId === hazardId);
    assert(hazard, `Unknown hazard: ${hazardId}`);
    assert(operator.trim().length > 0, "Operator identity is required");
    hazard.acknowledged = true;
    hazard.acknowledgedAtMs = this.#clock();
    this.#appendTimeline("HAZARD_ACKNOWLEDGED", "INFO", `${hazardId} acknowledged by ${operator}.`, { sectorId: hazard.sectorId, hazardId, details: { operator } });
    this.#emit("hazard.updated", hazard);
    return clone(hazard);
  }

  resolveHazard(hazardId: string): Hazard {
    const hazard = this.#state.hazards.find(h => h.hazardId === hazardId);
    assert(hazard, `Unknown hazard: ${hazardId}`);
    assert(hazard.acknowledged, `Hazard ${hazardId} must be acknowledged before resolution`);
    hazard.active = false;
    const sector = this.#sector(hazard.sectorId);
    const stillActive = sector.hazardIds.some(id => this.#state.hazards.some(h => h.hazardId === id && h.active));
    if (!stillActive && sector.state === "HAZARD_BLOCKED") sector.state = "UNSEARCHED";
    sector.updatedAtMs = this.#clock();
    this.#emit("hazard.updated", hazard);
    this.#emit("sector.updated", sector);
    return clone(hazard);
  }

  receiveIncident(incident: SurvivorIncident): SurvivorIncident {
    assert(incident.schemaVersion === "1.0" && incident.simulated === true, "Only schemaVersion 1.0 simulated incidents are accepted");
    assert(Number.isFinite(incident.timestampMs) && incident.timestampMs >= 0, "Invalid timestampMs");
    assert(incident.incidentId.trim().length > 0, "incidentId is required");
    boundedNumber(incident.confidence, 0, 95, "confidence");
    assert(incident.position.length === 3 && incident.position.every(Number.isFinite), "position must be a finite [x,y,z]");
    assert(!this.#state.incidents.some(i => i.incidentId === incident.incidentId), `Incident already exists: ${incident.incidentId}`);
    let sectorId = incident.sectorId;
    if (!sectorId) {
      const [x, , z] = incident.position;
      sectorId = this.#state.sectors.find(s => x >= s.bounds.x[0] && x <= s.bounds.x[1] && z >= s.bounds.z[0] && z <= s.bounds.z[1])?.id;
    }
    assert(sectorId, `Incident ${incident.incidentId} is outside known sectors`);
    const normalized = { ...clone(incident), sectorId };
    this.#state.incidents.push(normalized);
    const sector = this.#sector(sectorId);
    if (!sector.incidentIds.includes(incident.incidentId)) sector.incidentIds.push(incident.incidentId);
    this.#appendTimeline("SURVIVOR_DISCOVERED", "WARNING",
      `${incident.incidentId} detected in ${sectorId} (${incident.confidence}% simulated confidence).`,
      { sectorId, incidentId: incident.incidentId, details: { status: incident.status, evidence: incident.evidence ?? [] } });
    if (incident.status === "CONFIRMED" || incident.status === "EXTRACTION_QUEUED") this.#ensureExtraction(normalized);
    this.#emit("incident.updated", normalized);
    this.#emit("sector.updated", sector);
    return clone(normalized);
  }

  updateIncidentStatus(incidentId: string, status: SurvivorIncident["status"]): SurvivorIncident {
    const incident = this.#incident(incidentId);
    const allowed: Record<SurvivorIncident["status"], SurvivorIncident["status"][]> = {
      SCANNING: ["SIGNAL_MARKED", "CONFIRMED"],
      SIGNAL_MARKED: ["CONFIRMED"],
      CONFIRMED: ["EXTRACTION_QUEUED", "EXTRACTED"],
      EXTRACTION_QUEUED: ["EXTRACTED"],
      EXTRACTED: []
    };
    assert(incident.status === status || allowed[incident.status].includes(status), `Invalid incident transition ${incident.status} -> ${status}`);
    const previous = incident.status;
    incident.status = status;
    incident.timestampMs = this.#clock();
    this.#appendTimeline("INCIDENT_STATUS_CHANGED", "INFO", `${incidentId}: ${previous} → ${status}.`,
      { sectorId: incident.sectorId, incidentId });
    if (status === "CONFIRMED" || status === "EXTRACTION_QUEUED") this.#ensureExtraction(incident);
    if (status === "EXTRACTED") this.updateExtractionStatus(incidentId, "EXTRACTED");
    this.#emit("incident.updated", incident);
    return clone(incident);
  }

  receiveMedicalAlert(alert: MedicalAlert): MedicalAlert {
    assert(alert.schemaVersion === "1.0" && alert.simulated === true, "Only schemaVersion 1.0 simulated medical alerts are accepted");
    assert(alert.label === "SIMULATED — Not a Medical Diagnosis", "Medical alert must include the simulation disclaimer");
    assert(Number.isFinite(alert.timestampMs) && alert.timestampMs >= 0, "Invalid timestampMs");
    assert(alert.alertId.trim().length > 0, "alertId is required");
    const incident = this.#incident(alert.incidentId);
    const prior = this.#state.medicalAlerts.findIndex(a => a.alertId === alert.alertId);
    if (prior >= 0) this.#state.medicalAlerts[prior] = clone(alert);
    else this.#state.medicalAlerts.push(clone(alert));
    this.#appendTimeline("MEDICAL_ALERT_RECEIVED",
      alert.triage === "CRITICAL_RED" || alert.escalate ? "CRITICAL" : "WARNING",
      `${alert.incidentId} medical triage: ${alert.triage}${alert.clinicianApproved ? " (clinician approved)" : " (advisory; awaiting clinician)"}.`,
      { sectorId: incident.sectorId, incidentId: alert.incidentId, details: { alertId: alert.alertId, triage: alert.triage, clinicianApproved: alert.clinicianApproved, escalate: !!alert.escalate } });
    const task = this.#ensureExtraction(incident);
    task.triage = alert.triage;
    task.priorityReason = this.#priorityReason(incident, alert.triage);
    task.priority = this.#priority(incident, alert.triage);
    this.#sortQueue();
    this.#emit("queue.updated", this.#state.extractionQueue);
    this.#emit("incident.updated", incident);
    return clone(alert);
  }

  updateExtractionStatus(incidentId: string, status: ExtractionStatus): ExtractionTask {
    const task = this.#state.extractionQueue.find(t => t.incidentId === incidentId);
    assert(task, `No extraction task for ${incidentId}`);
    const transitions: Record<ExtractionStatus, ExtractionStatus[]> = {
      QUEUED: ["PREPARING", "CANCELLED"], PREPARING: ["IN_PROGRESS", "CANCELLED"],
      IN_PROGRESS: ["EXTRACTED", "CANCELLED"], EXTRACTED: [], CANCELLED: ["QUEUED"]
    };
    assert(task.status === status || transitions[task.status].includes(status), `Invalid extraction transition ${task.status} -> ${status}`);
    const previous = task.status;
    task.status = status;
    task.updatedAtMs = this.#clock();
    this.#appendTimeline("EXTRACTION_STATUS_CHANGED", status === "EXTRACTED" ? "SUCCESS" : "INFO",
      `${incidentId} extraction ${previous} → ${status}.`, { sectorId: task.sectorId, incidentId });
    if (status === "EXTRACTED") this.#appendTimeline("MEDICAL_HANDOVER", "SUCCESS",
      `${incidentId} handed over to the medical team (simulated).`, { sectorId: task.sectorId, incidentId });
    this.#sortQueue();
    this.#emit("queue.updated", this.#state.extractionQueue);
    return clone(task);
  }

  addOperatorNote(message: string, severity: TimelineEvent["severity"] = "INFO"): TimelineEvent {
    assert(message.trim().length > 0, "Note cannot be empty");
    return this.#appendTimeline("OPERATOR_NOTE", severity, message.trim());
  }

  #ensureExtraction(incident: SurvivorIncident): ExtractionTask {
    let task = this.#state.extractionQueue.find(t => t.incidentId === incident.incidentId);
    if (!task) {
      task = {
        incidentId: incident.incidentId, sectorId: incident.sectorId!, priority: this.#priority(incident, "UNASSESSED"),
        priorityReason: this.#priorityReason(incident, "UNASSESSED"), triage: "UNASSESSED",
        status: "QUEUED", createdAtMs: this.#clock(), updatedAtMs: this.#clock()
      };
      this.#state.extractionQueue.push(task);
      this.#appendTimeline("EXTRACTION_QUEUED", "WARNING", `${incident.incidentId} added to extraction queue.`, { sectorId: incident.sectorId, incidentId: incident.incidentId });
    }
    this.#sortQueue();
    this.#emit("queue.updated", this.#state.extractionQueue);
    return task;
  }
  #priority(incident: SurvivorIncident, triage: MedicalAlert["triage"]): number {
    // Triage dominates; confidence is a small deterministic tie-breaker, not a clinical score.
    return TRIAGE_WEIGHT[triage] + Math.round(incident.confidence);
  }
  #priorityReason(incident: SurvivorIncident, triage: MedicalAlert["triage"]): string {
    return `${triage} triage weight; ${incident.confidence}% simulated detection confidence used only as a tie-breaker.`;
  }
  #sortQueue(): void {
    const statusRank: Record<ExtractionStatus, number> = { QUEUED: 0, PREPARING: 1, IN_PROGRESS: 2, EXTRACTED: 3, CANCELLED: 4 };
    this.#state.extractionQueue.sort((a, b) =>
      statusRank[a.status] - statusRank[b.status] || b.priority - a.priority || a.createdAtMs - b.createdAtMs || a.incidentId.localeCompare(b.incidentId));
  }
}
