
#include <sys/neutrino.h>
#include <sys/dispatch.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <string>

#include "rubblex/ipc_protocol.hpp"

using namespace rubblex::ipc;

static constexpr int TCP_PORT = 9001;

int main()
{
    int ipc_coid = name_open("rubblex/ctrl", 0);

    if (ipc_coid == -1) {
        perror("name_open rubblex/ctrl");
        return 1;
    }

    int server_fd = socket(AF_INET, SOCK_STREAM, 0);

    if (server_fd == -1) {
        perror("socket");
        name_close(ipc_coid);
        return 1;
    }

    int opt = 1;
    setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR,
               &opt, sizeof(opt));

    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = INADDR_ANY;
    address.sin_port = htons(TCP_PORT);

    if (bind(server_fd,
             reinterpret_cast<sockaddr*>(&address),
             sizeof(address)) == -1) {
        perror("bind");
        close(server_fd);
        name_close(ipc_coid);
        return 1;
    }

    if (listen(server_fd, 5) == -1) {
        perror("listen");
        close(server_fd);
        name_close(ipc_coid);
        return 1;
    }

    printf("RUBBLE-X TCP gateway listening on port %d\n",
           TCP_PORT);

    while (true) {
        int client_fd = accept(server_fd, nullptr, nullptr);

        if (client_fd == -1) {
            perror("accept");
            continue;
        }

        char buffer[128]{};

        while (true) {
            ssize_t bytes = recv(client_fd, buffer,
                                 sizeof(buffer) - 1, 0);

            if (bytes <= 0)
                break;

            buffer[bytes] = '\0';

            if (strncmp(buffer, "HEARTBEAT", 9) == 0) {
                CommandRequest request{};
                CommandResponse response{};

                request.messageType = MessageType::Heartbeat;

                if (MsgSend(ipc_coid, &request,
            sizeof(request), &response,
            sizeof(response)) == -1) {
    perror("MsgSend heartbeat");
    send(client_fd, "ERROR\n", 6, 0);
} else if (response.accepted) {
    send(client_fd, "HEARTBEAT_OK\n", 13, 0);
} else {
    send(client_fd, "HEARTBEAT_REJECTED\n", 19, 0);
}
            }
           
            else if (strncmp(buffer, "TELEMETRY", 9) == 0) {
                CommandRequest request{};
                TelemetryResponse response{};

                request.messageType = MessageType::GetTelemetry;

                if (MsgSend(ipc_coid, &request,
                            sizeof(request), &response,
                            sizeof(response)) == -1) {
                    perror("MsgSend telemetry");
                    send(client_fd, "ERROR\n", 6, 0);
                } else {
                    char output[256]{};

                    snprintf(output, sizeof(output),
                        "TELEMETRY %.2f %.2f %.2f %u %u\n",
                        response.x,
                        response.y,
                        response.z,
                        response.controllerState,
                        response.watchdogOk);

                    send(client_fd, output,
                         strlen(output), 0);
                }
                        }
            
            else if (strncmp(buffer, "COMMAND ", 8) == 0) {
                unsigned int type{}, origin{}, mode{};
                long long timestamp{};
                double velocity{}, turnRate{};
                double x{}, y{}, z{};
                char commandId[64]{};
                char robotId[64]{};
                char approvalId[64]{};

                int fields = sscanf(buffer + 8,
                    "%u %u %u %lld %lf %lf %lf %lf %lf %63s %63s %63s",
                    &type, &origin, &mode, &timestamp,
                    &velocity, &turnRate, &x, &y, &z,
                    commandId, robotId, approvalId);

                if (fields != 12 || type > 10 || origin > 2 || mode > 3) {
                    send(client_fd, "INVALID_COMMAND\n", 16, 0);
                    continue;
                }

                CommandRequest request{};
                CommandResponse response{};

                request.messageType = MessageType::Command;
                request.timestampMs = timestamp;
                request.commandType = static_cast<std::uint8_t>(type);
                request.origin = static_cast<std::uint8_t>(origin);
                request.mode = static_cast<std::uint8_t>(mode);
                request.velocity = velocity;
                request.turnRate = turnRate;
                request.target[0] = x;
                request.target[1] = y;
                request.target[2] = z;

                snprintf(request.commandId, sizeof(request.commandId),
                         "%s", commandId);
                snprintf(request.robotId, sizeof(request.robotId),
                         "%s", robotId);
                snprintf(request.approvalId, sizeof(request.approvalId),
                         "%s", approvalId);

                if (MsgSend(ipc_coid, &request,
                            sizeof(request), &response,
                            sizeof(response)) == -1) {
                    perror("MsgSend command");
                    send(client_fd, "ERROR\n", 6, 0);
                } else {
                    char output[160]{};

                    snprintf(output, sizeof(output),
                        "ACK %u %u %s\n",
                        response.accepted,
                        response.rejectReason,
                        response.commandId);

                    send(client_fd, output, strlen(output), 0);
                }
            }
            else {
                send(client_fd, "UNKNOWN_COMMAND\n", 16, 0);
            }

        }

        close(client_fd);
    }

    close(server_fd);
    name_close(ipc_coid);
    return 0;
}
