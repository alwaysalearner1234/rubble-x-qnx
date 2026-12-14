
#pragma once

#include <cstdint>
#include <type_traits>

namespace rubblex::ipc {

inline constexpr std::uint16_t kProtocolVersion = 1;
inline constexpr int kMaxIdLength = 64;

enum class MessageType : std::uint16_t {
    Command = 1,
    Heartbeat = 2,
    GetTelemetry = 3
};

struct CommandRequest {
    std::uint16_t protocolVersion{kProtocolVersion};
    MessageType messageType{MessageType::Command};

    std::int64_t timestampMs{};

    char commandId[kMaxIdLength]{};
    char robotId[kMaxIdLength]{};
    char approvalId[kMaxIdLength]{};

    std::uint8_t commandType{};
    std::uint8_t origin{};
    std::uint8_t mode{};

    double velocity{};
    double turnRate{};
    double target[3]{};
};

struct CommandResponse {
    std::uint16_t protocolVersion{kProtocolVersion};

    std::uint8_t accepted{};
    std::uint8_t rejectReason{};

    char commandId[kMaxIdLength]{};
};
struct TelemetryResponse {
    std::uint16_t protocolVersion{kProtocolVersion};
    std::int64_t timestampMs{};

    char robotId[kMaxIdLength]{};

    double x{};
    double y{};
    double z{};
    double heading{};

    std::uint8_t mode{};
    double transformationProgress{};
    double velocity{};
    double battery{};
    double linkQuality{};

    std::uint8_t fault{};
    std::uint8_t controllerState{};
    std::uint8_t estopLatched{};
    std::uint8_t watchdogOk{};

    std::int64_t lastHeartbeatMs{};
    char lastRejectReason[kMaxIdLength]{};
};
static_assert(std::is_trivially_copyable<CommandRequest>::value,
              "IPC request must be trivially copyable");

static_assert(std::is_trivially_copyable<CommandResponse>::value,
              "IPC response must be trivially copyable");

 static_assert(std::is_trivially_copyable<TelemetryResponse>::value,
              "IPC telemetry must be trivially copyable");
} // namespace rubblex::ipc
