import test from "node:test";
import assert from "node:assert/strict";
import { RescueOpsStore } from "../src/missionStore.ts";
import type { SurvivorIncident, MedicalAlert } from "../src/types.ts";

function fixture() {
  let now = 1000;
  const store = new RescueOpsStore(() => now++);
  return store;
}
function incident(id: string, sectorId: string, confidence: number): SurvivorIncident {
  return {
    schemaVersion: "1.0", simulated: true, timestampMs: 1200, incidentId: id,
    status: "CONFIRMED", position: sectorId === "B2" ? [6, 0, -4] : [18, 0, 4],
    sectorId, confidence, evidence: ["THERMAL", "ACOUSTIC"], confirmedByOperator: true
  };
}
function alert(id: string, triage: MedicalAlert["triage"], timestampMs = 1500): MedicalAlert {
  return {
    schemaVersion: "1.0", simulated: true, timestampMs, alertId: `alert-${id}`,
    incidentId: id, triage, clinicianApproved: true,
    label: "SIMULATED — Not a Medical Diagnosis"
  };
}

test("initializes the six canonical demo sectors and hazards", () => {
  const state = fixture().getState();
  assert.deepEqual(state.sectors.map(s => s.id), ["A1", "A2", "B1", "B2", "B3", "C2"]);
  assert.equal(state.sectors.find(s => s.id === "B1")?.state, "HAZARD_BLOCKED");
  assert.equal(state.hazards.length, 2);
  assert.equal(state.simulated, true);
});

test("blocks search in a critical hazard sector until hazard is acknowledged and resolved", () => {
  const store = fixture();
  assert.throws(() => store.updateSectorState("B1", "ACTIVE_SEARCH"), /CRITICAL hazard/);
  store.acknowledgeHazard("H-01", "operator-1");
  store.resolveHazard("H-01");
  assert.equal(store.updateSectorState("B1", "ACTIVE_SEARCH").state, "ACTIVE_SEARCH");
});

test("assigns assets and derives degraded/offline health from telemetry", () => {
  const store = fixture();
  store.assignAsset("ROBOT-01", "B2");
  assert.equal(store.getState().sectors.find(s => s.id === "B2")?.assignedAssetIds[0], "ROBOT-01");
  assert.equal(store.updateAssetTelemetry("ROBOT-01", { battery: 18, health: 70, linkQuality: 80 }).status, "DEGRADED");
  assert.equal(store.updateAssetTelemetry("ROBOT-01", { battery: 8, health: 70, linkQuality: 80 }).status, "OFFLINE");
});

test("critical hazards block sectors and emit operator escalation timeline events", () => {
  const store = fixture();
  const hazard = store.reportHazard({
    hazardId: "H-03", type: "AFTERSHOCK", severity: "CRITICAL", sectorId: "B2",
    description: "Aftershock increased simulated instability."
  });
  assert.equal(hazard.escalated, true);
  assert.equal(store.getState().sectors.find(s => s.id === "B2")?.state, "HAZARD_BLOCKED");
  assert.ok(store.getState().timeline.some(e => e.hazardId === "H-03" && e.severity === "CRITICAL"));
});

test("incident plus medical triage creates and reorders extraction queue", () => {
  const store = fixture();
  store.receiveIncident(incident("survivor-1", "B2", 82));
  store.receiveIncident(incident("survivor-2", "B3", 70));
  store.receiveMedicalAlert(alert("survivor-2", "URGENT_YELLOW"));
  store.receiveMedicalAlert(alert("survivor-1", "CRITICAL_RED"));
  assert.deepEqual(store.getState().extractionQueue.map(t => t.incidentId), ["survivor-1", "survivor-2"]);
});

test("rejects non-simulated incidents, confidence 100 and medical alerts without disclaimer", () => {
  const store = fixture();
  assert.throws(() => store.receiveIncident({ ...incident("bad", "B2", 50), confidence: 100 }), /confidence/);
  assert.throws(() => store.receiveIncident({ ...incident("live", "B2", 50), simulated: false } as unknown as SurvivorIncident), /simulated incidents/);
  store.receiveIncident(incident("survivor-1", "B2", 80));
  assert.throws(() => store.receiveMedicalAlert({ ...alert("survivor-1", "URGENT_YELLOW"), label: "Not a diagnosis" } as unknown as MedicalAlert), /disclaimer/);
});

test("tracks extraction through medical handover in chronological order", () => {
  const store = fixture();
  store.receiveIncident(incident("survivor-1", "B2", 90));
  store.updateExtractionStatus("survivor-1", "PREPARING");
  store.updateExtractionStatus("survivor-1", "IN_PROGRESS");
  store.updateExtractionStatus("survivor-1", "EXTRACTED");
  const timeline = store.getState().timeline.filter(e => e.incidentId === "survivor-1");
  assert.ok(timeline.some(e => e.kind === "SURVIVOR_DISCOVERED"));
  assert.ok(timeline.some(e => e.kind === "MEDICAL_HANDOVER"));
  assert.ok(timeline.findIndex(e => e.kind === "SURVIVOR_DISCOVERED") < timeline.findIndex(e => e.kind === "MEDICAL_HANDOVER"));
});

test("publishes updates to subscribers", () => {
  const store = fixture();
  const received: string[] = [];
  store.subscribe(event => received.push(event.type));
  store.updateSectorState("B2", "ACTIVE_SEARCH", 25);
  assert.ok(received.includes("sector.updated"));
  assert.ok(received.includes("timeline.appended"));
});
