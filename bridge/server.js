import { WebSocketServer, WebSocket } from "ws";
import net from "node:net";

const PORT = 9000;
const QNX_HOST = "192.168.121.132";
const QNX_PORT = 9001;

const telemetryClients = new Set();

function sendToQNX(message) {
    return new Promise((resolve, reject) => {
        const socket = net.createConnection(
            { host: QNX_HOST, port: QNX_PORT },
            () => socket.write(message + "\n")
        );

        let response = "";
        socket.setTimeout(3000);

        socket.on("data", (data) => {
            response += data.toString();

            if (response.includes("\n")) {
                socket.end();
                resolve(response.trim());
            }
        });

        socket.on("timeout", () => {
            socket.destroy();
            reject(new Error("QNX gateway timeout"));
        });

        socket.on("error", reject);
    });
}

function commandToQNX(message) {
    return [
        "COMMAND",
        message.type,
        message.origin ?? 0,
        message.mode ?? 0,
        message.timestampMs ?? Date.now(),
        message.velocity ?? 0,
        message.turnRate ?? 0,
        message.target?.[0] ?? 0,
        message.target?.[1] ?? 0,
        message.target?.[2] ?? 0,
        message.commandId ?? "bridge-command",
        message.robotId ?? "rx-01",
        message.approvalId ?? "-"
    ].join(" ");
}

const wss = new WebSocketServer({ port: PORT });

console.log(`RUBBLE-X WebSocket bridge listening on port ${PORT}`);
console.log(`QNX gateway: ${QNX_HOST}:${QNX_PORT}`);

wss.on("connection", (ws, req) => {
    if (req.url === "/control") {
        console.log("Control client connected");

        ws.on("message", async (data) => {
            try {
                const message = JSON.parse(data.toString());

                let result;

                if (message.type === "HEARTBEAT") {
                    result = await sendToQNX("HEARTBEAT");
                    ws.send(JSON.stringify({
                        type: "HEARTBEAT_ACK",
                        source: "QNX",
                        result,
                        timestampMs: Date.now()
                    }));
                    return;
                }

                result = await sendToQNX(commandToQNX(message));

                const parts = result.split(" ");

                ws.send(JSON.stringify({
                    commandId: parts[3] ?? message.commandId,
                    accepted: parts[1] === "1",
                    rejectReason: parts[2] ?? "UNKNOWN",
                    source: "QNX",
                    rawResponse: result
                }));

            } catch (error) {
                ws.send(JSON.stringify({
                    accepted: false,
                    reason: error.message
                }));
            }
        });

    } else if (req.url === "/telemetry") {
        telemetryClients.add(ws);
        console.log("Telemetry client connected");
        ws.on("close", () => telemetryClients.delete(ws));
    } else {
        ws.close(1008, "Unknown endpoint");
    }
});

setInterval(async () => {
    try {
        const result = await sendToQNX("TELEMETRY");
        const parts = result.split(" ");

        const telemetry = {
            schemaVersion: "1.0",
            simulated: false,
            timestampMs: Date.now(),
            robotId: "rx-01",
            source: "QNX",
            x: Number(parts[1]),
            y: Number(parts[2]),
            z: Number(parts[3]),
            controllerState: Number(parts[4]),
            watchdogOk: Number(parts[5])
        };

        const json = JSON.stringify(telemetry);

        for (const client of telemetryClients) {
            if (client.readyState === WebSocket.OPEN) {
                client.send(json);
            }
        }
    } catch (error) {
        console.error("QNX telemetry error:", error.message);
    }
}, 100);