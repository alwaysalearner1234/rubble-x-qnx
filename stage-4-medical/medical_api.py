import json
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

from alert import make_medical_alert
from incident import create_incident, clinician_review

PORT = 9300
RESCUE_OPS_URL = "http://localhost:9400/alerts"

# What a doctor may choose (team words) -> our own colours.
DOCTOR_CHOICES = {
    "CRITICAL_RED": "RED",
    "URGENT_YELLOW": "YELLOW",
    "DELAYED_GREEN": "GREEN",
}

START_TIME = time.time()

# The service's memory. It is cleared whenever the service restarts.
incidents = {}   # alert id -> our internal incident record
alerts = {}      # alert id -> the alert in the team's format
reviewers = {}   # alert id -> name of the clinician who reviewed it


def now_ms():
    """Milliseconds since the service started."""
    return int((time.time() - START_TIME) * 1000)


def forward_to_rescue_ops(alert):
    """Pass an approved alert to Rescue Ops. If it is down, carry on."""
    try:
        request = urllib.request.Request(
            RESCUE_OPS_URL,
            data=json.dumps(alert).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(request, timeout=2).close()
    except Exception as error:
        print("Rescue Ops not reachable, continuing:", error)


class Handler(BaseHTTPRequestHandler):
    """Answers requests that arrive on port 9300."""

    def send_json(self, status, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_body(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b""
        return json.loads(raw) if raw else {}

    # GET /alerts : show me what you have
    def do_GET(self):
        if self.path == "/alerts":
            return self.send_json(200, list(alerts.values()))
        self.send_json(404, {"error": "not found"})

    # POST /incidents : a survivor was found
    def do_POST(self):
        try:
            if self.path != "/incidents":
                return self.send_json(404, {"error": "not found"})

            body = self.read_body()
            incident_id = body.get("incidentId")
            if not isinstance(incident_id, str) or not incident_id.strip():
                return self.send_json(400, {"error": "incidentId is required"})

            alert_id = "med-" + incident_id

            # One survivor, one alert: if we already have it, return it.
            if alert_id in alerts:
                return self.send_json(200, alerts[alert_id])

            position = body.get("position", [0, 0, 0])
            incident = create_incident(incident_id, position, True)
            incidents[alert_id] = incident
            alerts[alert_id] = make_medical_alert(incident, alert_id, now_ms())
            self.send_json(201, alerts[alert_id])
        except Exception as error:
            self.send_json(400, {"error": str(error)})

    # PATCH /alerts/{id} : a clinician reviewed it
    def do_PATCH(self):
        try:
            path = unquote(self.path)
            if not path.startswith("/alerts/"):
                return self.send_json(404, {"error": "not found"})

            alert_id = path[len("/alerts/"):]
            if alert_id not in alerts:
                return self.send_json(404, {"error": "unknown alert"})

            body = self.read_body()

            reviewed_by = body.get("reviewedBy")
            if not isinstance(reviewed_by, str) or not reviewed_by.strip():
                return self.send_json(
                    400, {"error": "reviewedBy (clinician) is required"}
                )

            color = DOCTOR_CHOICES.get(body.get("triage"))
            if color is None:
                return self.send_json(
                    400,
                    {"error": "triage must be one of " + ", ".join(DOCTOR_CHOICES)},
                )

            incident = incidents[alert_id]
            clinician_review(incident, reviewed_by.strip(), color, "Reviewed on dashboard")
            alerts[alert_id] = make_medical_alert(incident, alert_id, now_ms())
            reviewers[alert_id] = reviewed_by.strip()

            forward_to_rescue_ops(alerts[alert_id])
            self.send_json(200, alerts[alert_id])
        except Exception as error:
            self.send_json(400, {"error": str(error)})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print("Medical service listening on port", PORT)
    print("Press the red Stop button in PyCharm to quit.")
    server.serve_forever()