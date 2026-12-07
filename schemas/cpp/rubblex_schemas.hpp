// RUBBLE-X shared message types for the QNX controller. Mirror of schemas/*.schema.json (1.0).
// Header-only, C++17, no dynamic allocation in the command path.
#pragma once
#include <array>
#include <cstdint>
#include <string>

namespace rubblex {

inline constexpr const char* kSchemaVersion = "1.0";
inline constexpr const char* kSimulatedMedicalLabel = "SIMULATED \xE2\x80\x94 Not a Medical Diagnosis";
inline constexpr double kMaxConfidencePct = 95.0;  // never 100

enum class OperatingMode : std::uint8_t { Crawling, Adaptive, Transforming, Spherical };
enum class ControllerState : std::uint8_t { Idle, Running, SafeStop, EStop };
enum class Fault : std::uint8_t { None, MotorFault, CommsLoss };
enum class SensorStatus : std::uint8_t { Idle, Active, Signal, Pattern, Warning, Error, Stale };
enum class CommandOrigin : std::uint8_t { AiAgent, Operator, System };
enum class CommandType : std::uint8_t {
  Deploy, Move, Turn, SetMode, Stop, EStop, EStopReset,
  DockPod, ClearDebris, DeliverFirstAid, EnterUnstableZone
};
enum class IncidentStatus : std::uint8_t { Scanning, SignalMarked, Confirmed, ExtractionQueued, Extracted };
enum class Triage : std::uint8_t { Unassessed, CriticalRed, UrgentYellow, DelayedGreen };
enum class ApprovalKind : std::uint8_t { EnterUnstableZone, FirstAidDelivery, DebrisClearance };
enum class Decision : std::uint8_t { Pending, Approved, Rejected, Expired };

using Vec3 = std::array<double, 3>;

struct Pose { double x{}, y{}, z{}, heading{}; };

struct Reading { double value{}; SensorStatus status{SensorStatus::Idle}; std::int64_t updatedAtMs{}; };

struct ControllerInfo {
  ControllerState state{ControllerState::Idle};
  bool estopLatched{false};
  bool watchdogOk{true};
  std::int64_t lastHeartbeatMs{};
  std::string lastRejectReason;
};

struct Telemetry {
  std::int64_t timestampMs{};
  std::string robotId;
  Pose pose;
  OperatingMode mode{OperatingMode::Crawling};
  double transformationProgress{};  // 0 hexapod .. 100 sphere
  double velocity{};
  double battery{100};
  double linkQuality{100};
  Fault fault{Fault::None};
  ControllerInfo controller;
};

struct SensorReadings {
  std::int64_t timestampMs{};
  std::string robotId;
  Reading thermal, acoustic, co2, lidar, instability;
};

struct MissionCommand {
  std::int64_t timestampMs{};
  std::string commandId;
  std::string robotId;
  CommandType type{CommandType::Stop};
  CommandOrigin origin{CommandOrigin::System};
  double velocity{};
  double turnRate{};
  OperatingMode mode{OperatingMode::Crawling};
  Vec3 target{};
  std::string approvalId;  // required for ClearDebris, DeliverFirstAid, EnterUnstableZone
};

inline bool isConsequential(CommandType t) {
  return t == CommandType::ClearDebris || t == CommandType::DeliverFirstAid || t == CommandType::EnterUnstableZone;
}

}  // namespace rubblex
