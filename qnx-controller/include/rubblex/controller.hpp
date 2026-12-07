// RUBBLE-X QNX controller core: command validation, motion supervision, E-STOP, watchdog.
// Portable C++17. No QNX-specific calls here, so it runs the same on QNX 8.0 and on a host for tests.
// All values are SIMULATED. This is not a certified safety system.
#pragma once
#include <cstdint>
#include <string>
#include <unordered_map>

#include "../../../schemas/cpp/rubblex_schemas.hpp"

namespace rubblex {

enum class Reject : std::uint8_t {
  None, Malformed, EstopLatched, SafeStopActive, VelocityOutOfBounds, PoseOutOfBounds,
  NotDeployed, ApprovalMissing, ApprovalNotGranted, ModeNotAllowed, NotAuthorized, HeartbeatStale
};

const char* toString(Reject r);

struct Ack {
  std::string commandId;
  bool accepted{false};
  Reject reason{Reject::None};
};

struct Config {
  std::string robotId{"rx-01"};
  double maxVelocity{1.0};            // m/s
  double maxVelocitySpherical{0.5};   // m/s
  double maxTurnRate{1.0};            // rad/s
  double minX{-30}, maxX{30}, minY{0}, maxY{5}, minZ{-30}, maxZ{30};
  std::int64_t watchdogTimeoutMs{2000};
  double transformRatePctPerSec{25.0};
};

class Controller {
 public:
  explicit Controller(Config cfg = {});

  /// Record a heartbeat from the command link.
  void heartbeat(std::int64_t nowMs);

  /// Record an operator decision from the HITL service. Approvals are bound to one command and used once.
  void onApproval(const std::string& approvalId, const std::string& commandId, ApprovalKind kind, Decision d);

  /// Validate and apply one command. Never throws. Unsafe input is rejected, never clamped.
  Ack handle(const MissionCommand& cmd, std::int64_t nowMs);

  /// Advance simulated motion and check the watchdog. Call at a fixed rate (e.g. 20 Hz).
  void tick(std::int64_t nowMs);

  Telemetry telemetry(std::int64_t nowMs) const;
  const Config& config() const { return cfg_; }

 private:
  struct Approval { std::string commandId; ApprovalKind kind; Decision decision; };

  Ack reject(const MissionCommand& c, Reject r);
  Ack accept(const MissionCommand& c);
  bool heartbeatFresh(std::int64_t nowMs) const;
  double velocityLimit() const;
  bool inBounds(double x, double y, double z) const;
  Reject checkApproval(const MissionCommand& c);
  void haltMotion();

  Config cfg_;
  Pose pose_{};
  OperatingMode mode_{OperatingMode::Crawling};
  OperatingMode transformTarget_{OperatingMode::Crawling};
  double transformProgress_{0};
  double velocity_{0};   // signed, m/s along heading
  double turnRate_{0};   // rad/s
  ControllerState state_{ControllerState::Idle};
  bool deployed_{false};
  bool estopLatched_{false};
  bool everHeartbeat_{false};
  std::int64_t lastHeartbeatMs_{0};
  std::int64_t lastTickMs_{-1};
  Reject lastReject_{Reject::None};
  Fault fault_{Fault::None};
  std::unordered_map<std::string, Approval> approvals_;
};

/// JSON encoders matching schemas/telemetry.schema.json and the ack in docs/api-contracts.md.
std::string toJson(const Telemetry& t);
std::string toJson(const Ack& a);

}  // namespace rubblex
