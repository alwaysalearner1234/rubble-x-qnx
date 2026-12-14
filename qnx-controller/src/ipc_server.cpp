
#include "rubblex/controller.hpp"
#include "rubblex/ipc_protocol.hpp"

#include <sys/neutrino.h>
#include <sys/dispatch.h>

#include <cerrno>
#include <cstdio>
#include <cstring>
#include <pthread.h>
#include <time.h>
#include <sched.h>
#include <atomic>

namespace {

rubblex::Controller controller;
pthread_mutex_t controllerMutex = PTHREAD_MUTEX_INITIALIZER;
std::atomic<bool> running{true};

std::int64_t nowMs() {
    timespec ts{};
    clock_gettime(CLOCK_MONOTONIC, &ts);

    return static_cast<std::int64_t>(ts.tv_sec) * 1000 +
           ts.tv_nsec / 1000000;
}

template <std::size_t N>
bool copyString(char (&dest)[N], const std::string& src) {
    if (src.size() >= N) {
        return false;
    }

    std::memcpy(dest, src.c_str(), src.size() + 1);
    return true;
}

template <std::size_t N>
bool readString(std::string& dest, const char (&src)[N]) {
    if (std::memchr(src, '\0', N) == nullptr) {
        return false;
    }

    dest = src;
    return true;
}

bool validEnums(const rubblex::ipc::CommandRequest& req) {
    return req.commandType <=
               static_cast<std::uint8_t>(rubblex::CommandType::EnterUnstableZone)
        && req.origin <=
               static_cast<std::uint8_t>(rubblex::CommandOrigin::System)
        && req.mode <=
               static_cast<std::uint8_t>(rubblex::OperatingMode::Spherical);
}

bool convertRequest(const rubblex::ipc::CommandRequest& req,
                    rubblex::MissionCommand& cmd) {
    if (req.protocolVersion != rubblex::ipc::kProtocolVersion ||
        req.messageType != rubblex::ipc::MessageType::Command ||
        !validEnums(req)) {
        return false;
    }

    if (!readString(cmd.commandId, req.commandId) ||
        !readString(cmd.robotId, req.robotId) ||
        !readString(cmd.approvalId, req.approvalId)) {
        return false;
    }

    cmd.timestampMs = req.timestampMs;
    cmd.type = static_cast<rubblex::CommandType>(req.commandType);
    cmd.origin = static_cast<rubblex::CommandOrigin>(req.origin);
    cmd.mode = static_cast<rubblex::OperatingMode>(req.mode);

    cmd.velocity = req.velocity;
    cmd.turnRate = req.turnRate;

    for (int i = 0; i < 3; ++i) {
        cmd.target[i] = req.target[i];
    }

    return true;
}
bool convertTelemetry(const rubblex::Telemetry& data,
                      rubblex::ipc::TelemetryResponse& res) {
    res.protocolVersion = rubblex::ipc::kProtocolVersion;
    res.timestampMs = data.timestampMs;

    if (!copyString(res.robotId, data.robotId) ||
        !copyString(res.lastRejectReason, data.controller.lastRejectReason)) {
        return false;
    }

    res.x = data.pose.x;
    res.y = data.pose.y;
    res.z = data.pose.z;
    res.heading = data.pose.heading;

    res.mode = static_cast<std::uint8_t>(data.mode);
    res.transformationProgress = data.transformationProgress;
    res.velocity = data.velocity;
    res.battery = data.battery;
    res.linkQuality = data.linkQuality;

    res.fault = static_cast<std::uint8_t>(data.fault);
    res.controllerState =
        static_cast<std::uint8_t>(data.controller.state);

    res.estopLatched = data.controller.estopLatched ? 1 : 0;
    res.watchdogOk = data.controller.watchdogOk ? 1 : 0;
    res.lastHeartbeatMs = data.controller.lastHeartbeatMs;

    return true;
}
void* watchdogThread(void*) {
    while (running) {
        timespec delay{0, 50000000};
        nanosleep(&delay, nullptr);

        pthread_mutex_lock(&controllerMutex);
        controller.tick(nowMs());
        pthread_mutex_unlock(&controllerMutex);
    }

    return nullptr;
}

} // namespace

int main() {
    name_attach_t* attach = name_attach(nullptr, "rubblex/ctrl", 0);

    if (attach == nullptr) {
        std::perror("name_attach");
        return 1;
    }

    std::printf("RUBBLE-X IPC server listening on rubblex/ctrl\n");

    pthread_t watchdog{};

    pthread_attr_t watchdogAttr;
pthread_attr_init(&watchdogAttr);

struct sched_param watchdogSched{};
watchdogSched.sched_priority = 10;

pthread_attr_setschedpolicy(&watchdogAttr, SCHED_RR);
pthread_attr_setschedparam(&watchdogAttr, &watchdogSched);
pthread_attr_setinheritsched(&watchdogAttr, PTHREAD_EXPLICIT_SCHED);

if (pthread_create(&watchdog, &watchdogAttr, watchdogThread, nullptr) != 0) {
    std::perror("pthread_create watchdog");
    pthread_attr_destroy(&watchdogAttr);
    name_detach(attach, 0);
    return 1;
}

pthread_attr_destroy(&watchdogAttr);

    while (running) {
        rubblex::ipc::CommandRequest req{};
        rubblex::ipc::CommandResponse res{};
        struct _msg_info info{};

        int rcvid = MsgReceive(attach->chid, &req, sizeof(req), &info);

        if (rcvid == -1) {
            if (errno == EINTR) {
                continue;
            }

            std::perror("MsgReceive");
            break;
        }

        rubblex::Ack ack{};
        ack.commandId = "invalid-request";
        ack.reason = rubblex::Reject::Malformed;
        std::printf("IPC received size: %ld, expected: %zu\n", (long)info.msglen, sizeof(req));
        if (info.msglen != sizeof(req)) {
            std::printf("Rejected IPC packet: unexpected size\n");
        } else if (req.protocolVersion != rubblex::ipc::kProtocolVersion) {
            std::printf("Rejected IPC packet: protocol version mismatch\n");
      } else if (req.messageType == rubblex::ipc::MessageType::Heartbeat) {
    pthread_mutex_lock(&controllerMutex);
    controller.heartbeat(nowMs());
    pthread_mutex_unlock(&controllerMutex);

    ack.commandId = "heartbeat";
            ack.accepted = true;
            ack.reason = rubblex::Reject::None;
        } else if (req.messageType == rubblex::ipc::MessageType::Command) {
            rubblex::MissionCommand cmd{};

            if (convertRequest(req, cmd)) {
                pthread_mutex_lock(&controllerMutex);
                ack = controller.handle(cmd, nowMs());
                pthread_mutex_unlock(&controllerMutex);
            }
        }
else if (req.messageType ==
         rubblex::ipc::MessageType::GetTelemetry) {

    rubblex::Telemetry data{};

    pthread_mutex_lock(&controllerMutex);
    data = controller.telemetry(nowMs());
    pthread_mutex_unlock(&controllerMutex);

    rubblex::ipc::TelemetryResponse telemetryRes{};

   if (convertTelemetry(data, telemetryRes)) {
    if (MsgReply(rcvid, EOK, &telemetryRes,
                 sizeof(telemetryRes)) == -1) {
        std::perror("MsgReply telemetry");
    }

    continue;
}

ack.commandId = "telemetry-error";
ack.accepted = false;
ack.reason = rubblex::Reject::Malformed;
}
        if (!copyString(res.commandId, ack.commandId)) {
    copyString(res.commandId, "id-too-long");
}
        res.accepted = ack.accepted ? 1 : 0;
        res.rejectReason = static_cast<std::uint8_t>(ack.reason);

        if (MsgReply(rcvid, EOK, &res, sizeof(res)) == -1) {
            std::perror("MsgReply");
        }
    }

    running = false;
    pthread_join(watchdog, nullptr);

    name_detach(attach, 0);
    pthread_mutex_destroy(&controllerMutex);

    return 0;
}
