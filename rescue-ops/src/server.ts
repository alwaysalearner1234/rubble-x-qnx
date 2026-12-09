import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { RescueOpsStore } from "./missionStore.ts";

const store = new RescueOpsStore();
const PORT = Number(process.env.RESCUE_OPS_PORT ?? 9400);
const MAX_BODY = 64 * 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
async function body(req: IncomingMessage): Promise<any> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk.toString();
    if (raw.length > MAX_BODY) throw new Error("Request body too large");
  }
  return raw ? JSON.parse(raw) : {};
}
function routeId(pathname: string, prefix: string): string | null {
  if (!pathname.startsWith(prefix)) return null;
  const id = decodeURIComponent(pathname.slice(prefix.length));
  return id && !id.includes("/") ? id : null;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const method = req.method ?? "GET";
  try {
    if (method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, simulated: true, service: "rescue-ops" });
    if (method === "GET" && url.pathname === "/state") return send(res, 200, store.getState());
    if (method === "GET" && url.pathname === "/sectors") return send(res, 200, store.getState().sectors);
    if (method === "GET" && url.pathname === "/assets") return send(res, 200, store.getState().assets);
    if (method === "GET" && url.pathname === "/hazards") return send(res, 200, store.getState().hazards);
    if (method === "GET" && url.pathname === "/incidents") return send(res, 200, store.getState().incidents);
    if (method === "GET" && url.pathname === "/extractions") return send(res, 200, store.getState().extractionQueue);
    if (method === "GET" && url.pathname === "/timeline") return send(res, 200, store.getState().timeline);

    // Server-sent events provide a simple live event stream until the dashboard WS gateway is wired.
    if (method === "GET" && url.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(`event: snapshot\ndata: ${JSON.stringify(store.getState())}\n\n`);
      const unsubscribe = store.subscribe(event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
      req.on("close", unsubscribe);
      return;
    }

    if (method === "PATCH" && url.pathname.startsWith("/sectors/")) {
      const data = await body(req);
      const id = routeId(url.pathname, "/sectors/");
      if (!id) return send(res, 400, { error: "Invalid sector id" });
      return send(res, 200, store.updateSectorState(id, data.state, data.searchedPercent));
    }
    if (method === "POST" && url.pathname.startsWith("/assets/") && url.pathname.endsWith("/assign")) {
      const id = routeId(url.pathname.slice(0, -7), "/assets/");
      const data = await body(req);
      if (!id) return send(res, 400, { error: "Invalid asset id" });
      return send(res, 200, store.assignAsset(id, data.sectorId));
    }
    if (method === "PATCH" && url.pathname.startsWith("/assets/")) {
      const id = routeId(url.pathname, "/assets/");
      const data = await body(req);
      if (!id) return send(res, 400, { error: "Invalid asset id" });
      return send(res, 200, store.updateAssetTelemetry(id, data));
    }
    if (method === "POST" && url.pathname === "/hazards") return send(res, 201, store.reportHazard(await body(req)));
    if (method === "POST" && url.pathname.startsWith("/hazards/") && url.pathname.endsWith("/acknowledge")) {
      const id = routeId(url.pathname.slice(0, -12), "/hazards/");
      const data = await body(req);
      if (!id) return send(res, 400, { error: "Invalid hazard id" });
      return send(res, 200, store.acknowledgeHazard(id, data.operator));
    }
    if (method === "POST" && url.pathname.startsWith("/hazards/") && url.pathname.endsWith("/resolve")) {
      const id = routeId(url.pathname.slice(0, -8), "/hazards/");
      if (!id) return send(res, 400, { error: "Invalid hazard id" });
      return send(res, 200, store.resolveHazard(id));
    }
    if (method === "POST" && url.pathname === "/incidents") return send(res, 201, store.receiveIncident(await body(req)));
    if (method === "PATCH" && url.pathname.startsWith("/incidents/")) {
      const id = routeId(url.pathname, "/incidents/");
      const data = await body(req);
      if (!id) return send(res, 400, { error: "Invalid incident id" });
      return send(res, 200, store.updateIncidentStatus(id, data.status));
    }
    if (method === "POST" && url.pathname === "/alerts") return send(res, 201, store.receiveMedicalAlert(await body(req)));
    if (method === "PATCH" && url.pathname.startsWith("/extractions/")) {
      const id = routeId(url.pathname, "/extractions/");
      const data = await body(req);
      if (!id) return send(res, 400, { error: "Invalid incident id" });
      return send(res, 200, store.updateExtractionStatus(id, data.status));
    }
    if (method === "POST" && url.pathname === "/notes") {
      const data = await body(req);
      return send(res, 201, store.addOperatorNote(data.message, data.severity));
    }
    return send(res, 404, { error: "Route not found" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const clientError = message.startsWith("Unknown ") || message.startsWith("Invalid ") ||
      message.startsWith("Cannot ") || message.startsWith("Sector ") || message.startsWith("Asset ") ||
      message.startsWith("Hazard ") || message.startsWith("Incident ") || message.startsWith("No extraction") ||
      message.startsWith("Only ") || message.startsWith("Medical ") || message.startsWith("position") ||
      message.startsWith("confidence") || message.startsWith("battery") || message.startsWith("health") ||
      message.startsWith("linkQuality") || message.startsWith("searchedPercent") || message.startsWith("triage") ||
      message.startsWith("alertId") || message.startsWith("incidentId") || message.startsWith("Operator ") ||
      message.startsWith("Request body") || message.startsWith("Invalid incident") || message.startsWith("Invalid extraction");
    send(res, clientError ? 400 : 500, { error: message });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`RUBBLE-X Rescue Ops listening on http://localhost:${PORT} (SIMULATED)`);
});
