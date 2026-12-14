from datetime import datetime

from triage import triage, simulate_vitals, demo_vitals_for

VALID_STATUSES = [
    "FOUND",
    "DOCTOR_REVIEWING",
    "READY_FOR_EXTRACTION",
    "EXTRACTED",
    "HANDED_OVER",
]

VALID_PRIORITIES = ["RED", "YELLOW", "GREEN", "BLACK"]


def create_incident(incident_id, location, accessible):
    """Create a medical incident record for a found survivor (SIMULATED)."""

    # Invent vitals, then ask our triage function what it suggests.
    # The demo survivors get their fixed vitals; everyone else gets seeded ones.
    vitals = None
    if isinstance(location, (list, tuple)) and len(location) >= 3:
        vitals = demo_vitals_for(location)
    if vitals is None:
        vitals = simulate_vitals(incident_id)
    result = triage(
        vitals["breathing_rate"],
        vitals["responds"],
        vitals["surface_temp_c"],
        vitals["heart_rate"],
        vitals["trauma_flags"],
    )

    # Note the time, so the timeline can say when this happened.
    now = datetime.now().strftime("%H:%M:%S")

    return {
        "id": incident_id,
        "location": location,
        "accessible": accessible,
        "vitals": vitals,
        "triage": result,
        "status": "FOUND",
        "timeline": [
            {"time": now, "event": "Survivor found, incident created"},
        ],
        "simulated": True,
    }


def update_status(incident, new_status, note):
    """Move an incident to a new status and log it in the timeline."""

    # Refuse statuses we don't know about.
    if new_status not in VALID_STATUSES:
        raise ValueError("Unknown status: " + str(new_status))

    # RULE: nobody can be extracted or handed over before a clinician review.
    if new_status in ["EXTRACTED", "HANDED_OVER"] and "review" not in incident:
        raise ValueError("Clinician review required before " + new_status)

    now = datetime.now().strftime("%H:%M:%S")

    incident["status"] = new_status
    incident["timeline"].append(
        {"time": now, "event": note}
    )
    return incident


def clinician_review(incident, clinician, approved_priority, comment):
    """Record a remote clinician's decision on an incident (SIMULATED)."""

    if approved_priority not in VALID_PRIORITIES:
        raise ValueError("Unknown priority: " + str(approved_priority))

    # What our software suggested, before the doctor looked at it.
    suggested = incident["triage"]["priority"]
    changed = approved_priority != suggested

    incident["review"] = {
        "clinician": clinician,
        "suggested_priority": suggested,
        "final_priority": approved_priority,
        "changed": changed,
        "comment": comment,
    }

    if changed:
        note = (
            clinician + " changed priority "
            + suggested + " to " + approved_priority
            + ": " + comment
        )
    else:
        note = clinician + " confirmed " + approved_priority + ": " + comment

    update_status(incident, "READY_FOR_EXTRACTION", note)
    return incident


def handover_report(incident):
    """Build a plain-text handover summary for one incident (SIMULATED)."""

    vitals = incident["vitals"]
    triage_result = incident["triage"]
    review = incident.get("review")  # None if no doctor has reviewed yet

    lines = []
    lines.append("MEDICAL HANDOVER REPORT (SIMULATED DATA)")
    lines.append("Incident: " + incident["id"])
    lines.append("Status: " + incident["status"])
    lines.append("Location: " + str(incident["location"]))
    lines.append("Accessible: " + ("Yes" if incident["accessible"] else "No"))
    lines.append("")

    lines.append("VITALS")
    lines.append(f"  Breathing rate: {vitals['breathing_rate']} per minute")
    lines.append("  Responds: " + ("Yes" if vitals["responds"] else "No"))
    lines.append(f"  Surface temp: {vitals['surface_temp_c']} C (rough estimate)")
    lines.append("")

    lines.append("SOFTWARE TRIAGE")
    lines.append("  Suggested: " + triage_result["priority"])
    lines.append("  Reason: " + triage_result["reason"])
    for note in triage_result["notes"]:
        lines.append("  Note: " + note)
    lines.append("")

    lines.append("CLINICIAN REVIEW")
    if review is None:
        lines.append("  NOT YET REVIEWED")
    else:
        lines.append("  Clinician: " + review["clinician"])
        lines.append("  Final priority: " + review["final_priority"])
        lines.append("  Changed from suggestion: " + ("Yes" if review["changed"] else "No"))
        lines.append("  Comment: " + review["comment"])
    lines.append("")

    lines.append("TIMELINE")
    for entry in incident["timeline"]:
        lines.append("  " + entry["time"] + " - " + entry["event"])
    lines.append("")

    lines.append(triage_result["advisory"])

    return "\n".join(lines)


if __name__ == "__main__":
    incident = create_incident("INC-001", {"x": 6, "z": 2}, True)

    update_status(incident, "DOCTOR_REVIEWING", "Sent to remote clinician")
    clinician_review(incident, "Dr. Test", "RED", "Patient looks worse on camera")
    update_status(incident, "EXTRACTED", "Survivor extracted from rubble")
    update_status(incident, "HANDED_OVER", "Handed to ambulance crew")

    print(handover_report(incident))

    print()
    second = create_incident("INC-002", {"x": 3, "z": 5}, False)
    print(handover_report(second))