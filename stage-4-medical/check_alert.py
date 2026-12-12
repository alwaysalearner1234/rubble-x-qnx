import json
from pathlib import Path

from jsonschema import Draft202012Validator

from alert import make_medical_alert
from incident import create_incident, clinician_review

# Find the team's rulebook: one folder up, then into schemas/.
SCHEMA_FILE = (
    Path(__file__).resolve().parent.parent
    / "schemas"
    / "medical_alert.schema.json"
)

with open(SCHEMA_FILE, encoding="utf-8") as f:
    schema = json.load(f)

validator = Draft202012Validator(schema)


def check(name, alert):
    """Print PASS or FAIL for one alert."""
    errors = list(validator.iter_errors(alert))
    if errors:
        print("FAIL:", name)
        for error in errors:
            print("   -", error.message)
        return False
    print("PASS:", name)
    return True


if __name__ == "__main__":
    passed = 0

    # 20 random survivors, each checked before and after a doctor review.
    for number in range(1, 21):
        incident = create_incident("inc-" + str(number), {"x": 6, "z": 2}, True)

        if check("incident " + str(number) + " before review",
                 make_medical_alert(incident, "med-a", 1000)):
            passed += 1

        clinician_review(incident, "Dr. Test", "YELLOW", "Checked")

        if check("incident " + str(number) + " after review",
                 make_medical_alert(incident, "med-b", 2000)):
            passed += 1

    print()
    print(passed, "of 40 alerts passed")

    # A deliberately BAD alert, to prove the checker really catches mistakes.
    print()
    check("deliberately bad alert", {"triage": "BLACK", "label": "Diagnosis"})