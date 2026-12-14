#include <sys/neutrino.h>
#include <sys/dispatch.h>
#include <time.h>
#include <cstdio>
#include <cstring>

#include "rubblex/ipc_protocol.hpp"
#include "..\..\schemas\cpp\rubblex_schemas.hpp"

using namespace rubblex;
using namespace rubblex::ipc;

int main() {
    int coid = name_open("rubblex/ctrl", 0);
    if (coid == -1) {
        perror("name_open");
        return 1;
    }

    CommandRequest request{};
    CommandResponse response{};

    request.protocolVersion = kProtocolVersion;
    request.messageType = MessageType::Heartbeat;

    printf("Sending heartbeat...\n");

    if (MsgSend(coid, &request, sizeof(request),
                &response, sizeof(response)) == -1) {
        perror("Heartbeat MsgSend");
        name_close(coid);
        return 1;
    }

    printf("Heartbeat accepted: %d\n", response.accepted);

    request = CommandRequest{};
    response = CommandResponse{};

    request.protocolVersion = kProtocolVersion;
    request.messageType = MessageType::Command;
    request.commandType = static_cast<uint8_t>(CommandType::Deploy);
    request.origin = static_cast<uint8_t>(CommandOrigin::Operator);
    request.mode = static_cast<uint8_t>(OperatingMode::Crawling);

    strcpy(request.commandId, "watchdog-test-deploy");
    strcpy(request.robotId, "rx-01");

    printf("Sending Deploy command...\n");

    if (MsgSend(coid, &request, sizeof(request),
                &response, sizeof(response)) == -1) {
        perror("Deploy MsgSend");
        name_close(coid);
        return 1;
    }

    printf("Deploy accepted: %d\n", response.accepted);
    printf("Waiting 2.5 seconds without heartbeat...\n");

    timespec delay{2, 500000000};
    nanosleep(&delay, nullptr);

    TelemetryResponse telemetry{};

    request = CommandRequest{};
    request.protocolVersion = kProtocolVersion;
    request.messageType = MessageType::GetTelemetry;

    printf("Requesting telemetry...\n");

    if (MsgSend(coid, &request, sizeof(request),
                &telemetry, sizeof(telemetry)) == -1) {
        perror("Telemetry MsgSend");
        name_close(coid);
        return 1;
    }

    printf("\n--- Watchdog Test Results ---\n");
    printf("Controller state: %u\n", telemetry.controllerState);
    printf("Fault: %u\n", telemetry.fault);
    printf("Watchdog OK: %u\n", telemetry.watchdogOk);

    printf("Expected state: 2 (SafeStop)\n");
    printf("Expected fault: 2 (CommsLoss)\n");

    name_close(coid);
    return 0;
}