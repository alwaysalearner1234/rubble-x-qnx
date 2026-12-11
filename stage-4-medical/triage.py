import math
import random

# Possible injury labels. Only LEG_ENTRAPMENT comes from the team's example;
# the others are placeholders for a medic to confirm.
TRAUMA_FLAGS = ["LEG_ENTRAPMENT", "CHEST_COMPRESSION", "HEAD_INJURY", "BLEEDING"]


def triage(breathing_rate, responds, surface_temp_c=None,
           heart_rate=None, trauma_flags=None):
    """Suggest a triage color for a survivor (SIMULATED, advisory only)."""

    if trauma_flags is None:
        trauma_flags = []

    # GUARD: if the breathing reading is missing or broken, don't guess.
    if (
        breathing_rate is None
        or not math.isfinite(breathing_rate)
        or breathing_rate < 0
    ):
        return {
            "priority": "UNKNOWN",
            "reason": "Breathing reading missing or invalid",
            "notes": [],
            "advisory": "Simulated. A medic must assess manually.",
        }

    # BLACK: no breathing detected at all.
    if breathing_rate == 0:
        color = "BLACK"
        reason = "No breathing detected"

    # RED: breathing faster than 30 breaths per minute (danger sign).
    elif breathing_rate > 30:
        color = "RED"
        reason = "Breathing too fast"

    # RED: not responding to the robot's voice (danger sign).
    elif not responds:
        color = "RED"
        reason = "Survivor not responding"

    # YELLOW: breathing a little fast, or fast heart rate, or an injury flag.
    elif breathing_rate > 20:
        color = "YELLOW"
        reason = "Breathing faster than normal"
    elif heart_rate is not None and heart_rate > 100:
        color = "YELLOW"
        reason = "Heart rate high"
    elif len(trauma_flags) > 0:
        color = "YELLOW"
        reason = "Injury flagged: " + ", ".join(trauma_flags)

    # GREEN: breathing normally, responding, and nothing else flagged.
    else:
        color = "GREEN"
        reason = "Stable: breathing normal, responding, no injuries flagged"

    # NOTES: temperature never changes the colour, it only adds a hint.
    notes = []
    if surface_temp_c is None or not math.isfinite(surface_temp_c):
        notes.append("Temperature unavailable")
    elif surface_temp_c < 33:
        notes.append("Surface temperature low: possible cold exposure")
    elif surface_temp_c > 38:
        notes.append("Surface temperature high: possible overheating")

    return {
        "priority": color,
        "reason": reason,
        "notes": notes,
        "advisory": "Simulated. A medic must verify.",
    }


def simulate_vitals():
    """Make up vitals for one pretend survivor (SIMULATED)."""
    return {
        "breathing_rate": random.randint(0, 40),
        "responds": random.choice([True, False]),
        "surface_temp_c": round(random.uniform(30.0, 38.0), 1),
        "heart_rate": random.randint(40, 160),
        "trauma_flags": random.sample(TRAUMA_FLAGS, random.randint(0, 2)),
    }