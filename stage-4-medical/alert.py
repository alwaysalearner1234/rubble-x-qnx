import json
import math

LABEL = "SIMULATED — Not a Medical Diagnosis"

# Our colours on the left, the team's allowed values on the right.
TRIAGE_MAP = {
    "RED": "CRITICAL_RED",
    "YELLOW": "URGENT_YELLOW",
    "GREEN": "DELAYED_GREEN",
    "BLACK": "CRITICAL_RED",   # the team's form has no BLACK
    "UNKNOWN": "UNASSESSED",
}

# Placeholder rule: which of our colours should raise the escalate flag.
ESCALATE_FOR = ["RED", "BLACK", "UNKNOWN"]


def make_medical_alert(incident, alert_id, timestamp_ms):
    """Turn our internal incident into a team-format medical alert."""

    review = incident.get("review")

    # If a doctor has reviewed, use their final answer.
    if review is None:
        priority = incident["triage"]["priority"]
        approved = False
    else:
        priority = review["final_priority"]
        approved = True

    # Only fields the team's form allows may go in here.
    vitals = {"conscious": incident["vitals"]["responds"]}

    rate = incident["vitals"]["breathing_rate"]
    if rate is not None and math.isfinite(rate) and rate >= 0:
        vitals["respirationRateBpm"] = rate

    vitals["heartRateBpm"] = incident["vitals"]["heart_rate"]
    vitals["traumaFlags"] = incident["vitals"]["trauma_flags"]

    return {
        "schemaVersion": "1.0",
        "simulated": True,
        "timestampMs": timestamp_ms,
        "alertId": alert_id,
        "incidentId": incident["id"],
        "triage": TRIAGE_MAP[priority],
        "clinicianApproved": approved,
        "escalate": priority in ESCALATE_FOR,
        "label": LABEL,
        "vitals": vitals,
    }


if __name__ == "__main__":
    from incident import create_incident, clinician_review

    incident = create_incident("inc-001", {"x": 6, "z": 2}, True)

    print("BEFORE doctor review:")
    print(json.dumps(make_medical_alert(incident, "med-001", 123000), indent=2))

    clinician_review(incident, "Dr. Test", "RED", "Looks serious")

    print("AFTER doctor review:")
    print(json.dumps(make_medical_alert(incident, "med-002", 130000), indent=2))