#include "rubblex/controller.hpp"

#include <cmath>
#include <cstdio>
#include <sstream>

namespace rubblex {

const char* toString(Reject r) {
  switch (r) {
    case Reject::None: return "NONE";
    case Reject::Malformed: return "MALFORMED";
    case Reject::EstopLatched: return "ESTOP_LATCHED";
    case Reject::SafeStopActive: return "SAFE_STOP_ACTIVE";
    case Reject::VelocityOutOfBounds: return "VELOCITY_OUT_OF_BOUNDS";
    case Reject::PoseOutOfBounds: return "POSE_OUT_OF_BOUNDS";
    case Reject::NotDeployed: return "NOT_DEPLOYED";
    case Reject::ApprovalMissing: return "APPROVAL_MISSING";
    case Reject::ApprovalNotGranted: return "APPROVAL_NOT_GRANTED";
    case Reject::ModeNotAllowed: return "MODE_NOT_ALLOWED";
    case Reject::NotAuthorized: return "NOT_AUTHORIZED";
    case Reject::HeartbeatStale: return "HEARTBEAT_STALE";
  }
  return "MALFORMED";
}

namespace {
bool finite(double v) { return std::isfinite(v); }
ApprovalKind kindFor(CommandType t) {
  switch (t) {
    case CommandType::ClearDebris: return ApprovalKind::DebrisClearance;
    case CommandType::DeliverFirstAid: return ApprovalKind::FirstAidDelivery;
    default: return ApprovalKind::EnterUnstableZone;
  }
}
bool isHexapod(OperatingMode m) { return m == OperatingMode::Crawling || m == OperatingMode::Adaptive; }
}  // namespace

Controller::Controller(Config cfg) : cfg_(std::move(cfg)) {}

void Controller::heartbeat(std::int64_t nowMs) {
  everHeartbeat_ = true;
  lastHeartbeatMs_ = nowMs;
}

void Controller::onApproval(const std::string& approvalId, const std::string& commandId, ApprovalKind kind, Decision d) {
  if (approvalId.empty()) return;
  auto it = approvals_.find(approvalId);
  // A decision, once made, is final. Pending approvals may be updated.
  if (it != approvals_.end() && it->second.decision != Decision::Pending) return;
  approvals_[approvalId] = Approval{commandId, kind, d};
}

bool Controller::heartbeatFresh(std::int64_t nowMs) const {
  return everHeartbeat_ && (nowMs - lastHeartbeatMs_) <= cfg_.watchdogTimeoutMs;
}

double Controller::velocityLimit() const {
  return mode_ == OperatingMode::Spherical ? cfg_.maxVelocitySpherical : cfg_.maxVelocity;
}

bool Controller::inBounds(double x, double y, double z) const {
  return finite(x) && finite(y) && finite(z) && x >= cfg_.minX && x <= cfg_.maxX && y >= cfg_.minY &&
         y <= cfg_.maxY && z >= cfg_.minZ && z <= cfg_.maxZ;
}

void Controller::haltMotion() {
  velocity_ = 0;
  turnRate_ = 0;
}

Ack Controller::reject(const MissionCommand& c, Reject r) {
  lastReject_ = r;
  return Ack{c.commandId, false, r};
}

Ack Controller::accept(const MissionCommand& c) { return Ack{c.commandId, true, Reject::None}; }

Reject Controller::checkApproval(const MissionCommand& c) {
  if (c.approvalId.empty()) return Reject::ApprovalMissing;
  auto it = approvals_.find(c.approvalId);
  if (it == approvals_.end()) return Reject::ApprovalNotGranted;
  const Approval& a = it->second;
  if (a.decision != Decision::Approved || a.commandId != c.commandId || a.kind != kindFor(c.type))
    return Reject::ApprovalNotGranted;
  return Reject::None;
}

Ack Controller::handle(const MissionCommand& c, std::int64_t nowMs) {
  // Stage 1: structural validation.
  if (c.commandId.empty() || c.robotId != cfg_.robotId || !finite(c.velocity) || !finite(c.turnRate) ||
      !finite(c.target[0]) || !finite(c.target[1]) || !finite(c.target[2]))
    return reject(c, Reject::Malformed);

  // Stage 2: E-STOP is always accepted, from any origin, in any state.
  if (c.type == CommandType::EStop) {
    estopLatched_ = true;
    state_ = ControllerState::EStop;
    haltMotion();
    return accept(c);
  }
  if (c.type == CommandType::Stop) {
    haltMotion();
    return accept(c);
  }
  if (c.type == CommandType::EStopReset) {
    if (c.origin != CommandOrigin::Operator) return reject(c, Reject::NotAuthorized);
    if (state_ != ControllerState::EStop && state_ != ControllerState::SafeStop) return accept(c);  // nothing to reset
    if (!heartbeatFresh(nowMs)) return reject(c, Reject::HeartbeatStale);
    estopLatched_ = false;
    fault_ = Fault::None;
    state_ = deployed_ ? ControllerState::Running : ControllerState::Idle;
    return accept(c);
  }

  // Stage 3: latched states block every other command.
  if (state_ == ControllerState::EStop) return reject(c, Reject::EstopLatched);
  if (state_ == ControllerState::SafeStop) return reject(c, Reject::SafeStopActive);

  if (c.type == CommandType::Deploy) {
    if (!heartbeatFresh(nowMs)) return reject(c, Reject::HeartbeatStale);
    deployed_ = true;
    state_ = ControllerState::Running;
    return accept(c);
  }
  if (!deployed_ || state_ != ControllerState::Running) return reject(c, Reject::NotDeployed);
  if (!heartbeatFresh(nowMs)) return reject(c, Reject::HeartbeatStale);

  switch (c.type) {
    case CommandType::Move: {
      if (mode_ == OperatingMode::Transforming) return reject(c, Reject::ModeNotAllowed);
      if (std::fabs(c.velocity) > velocityLimit()) return reject(c, Reject::VelocityOutOfBounds);
      velocity_ = c.velocity;
      return accept(c);
    }
    case CommandType::Turn: {
      if (mode_ == OperatingMode::Transforming) return reject(c, Reject::ModeNotAllowed);
      if (std::fabs(c.turnRate) > cfg_.maxTurnRate) return reject(c, Reject::VelocityOutOfBounds);
      turnRate_ = c.turnRate;
      return accept(c);
    }
    case CommandType::SetMode: {
      // TRANSFORMING is a transient state the controller enters itself.
      if (c.mode == OperatingMode::Transforming || mode_ == OperatingMode::Transforming)
        return reject(c, Reject::ModeNotAllowed);
      if (c.mode == mode_) return accept(c);
      haltMotion();
      transformTarget_ = c.mode;
      const bool toFromSphere = (c.mode == OperatingMode::Spherical) || (mode_ == OperatingMode::Spherical);
      if (toFromSphere) {
        mode_ = OperatingMode::Transforming;
      } else {
        mode_ = c.mode;  // Crawling <-> Adaptive needs no body change
      }
      return accept(c);
    }
    case CommandType::DockPod: {
      if (!isHexapod(mode_)) return reject(c, Reject::ModeNotAllowed);
      return accept(c);
    }
    case CommandType::ClearDebris:
    case CommandType::DeliverFirstAid:
    case CommandType::EnterUnstableZone: {
      if (!inBounds(c.target[0], c.target[1], c.target[2])) return reject(c, Reject::PoseOutOfBounds);
      if (c.type != CommandType::EnterUnstableZone && !isHexapod(mode_)) return reject(c, Reject::ModeNotAllowed);
      const Reject r = checkApproval(c);
      if (r != Reject::None) return reject(c, r);
      approvals_.erase(c.approvalId);  // single use
      return accept(c);
    }
    default:
      return reject(c, Reject::Malformed);
  }
}

void Controller::tick(std::int64_t nowMs) {
  const double dt = lastTickMs_ < 0 ? 0.0 : static_cast<double>(nowMs - lastTickMs_) / 1000.0;
  lastTickMs_ = nowMs;

  // Watchdog: a running robot with a silent link stops itself.
  if (state_ == ControllerState::Running && !heartbeatFresh(nowMs)) {
    state_ = ControllerState::SafeStop;
    fault_ = Fault::CommsLoss;
    haltMotion();
  }
  if (state_ != ControllerState::Running || dt <= 0) return;

  // Transform progress.
  if (mode_ == OperatingMode::Transforming) {
    const double goal = transformTarget_ == OperatingMode::Spherical ? 100.0 : 0.0;
    const double step = cfg_.transformRatePctPerSec * dt;
    if (std::fabs(goal - transformProgress_) <= step) {
      transformProgress_ = goal;
      mode_ = transformTarget_;
    } else {
      transformProgress_ += goal > transformProgress_ ? step : -step;
    }
    return;
  }

  pose_.heading += turnRate_ * dt;
  const double nx = pose_.x + velocity_ * dt * std::sin(pose_.heading);
  const double nz = pose_.z + velocity_ * dt * std::cos(pose_.heading);
  if (!inBounds(nx, pose_.y, nz)) {
    haltMotion();  // never move out of the world
    lastReject_ = Reject::PoseOutOfBounds;
  } else {
    pose_.x = nx;
    pose_.z = nz;
  }
}

Telemetry Controller::telemetry(std::int64_t nowMs) const {
  Telemetry t;
  t.timestampMs = nowMs;
  t.robotId = cfg_.robotId;
  t.pose = pose_;
  t.mode = mode_;
  t.transformationProgress = transformProgress_;
  t.velocity = std::fabs(velocity_);
  t.fault = fault_;
  t.controller.state = state_;
  t.controller.estopLatched = estopLatched_;
  t.controller.watchdogOk = heartbeatFresh(nowMs);
  t.controller.lastHeartbeatMs = lastHeartbeatMs_;
  t.controller.lastRejectReason = lastReject_ == Reject::None ? "" : toString(lastReject_);
  return t;
}

namespace {
const char* modeName(OperatingMode m) {
  switch (m) {
    case OperatingMode::Crawling: return "CRAWLING";
    case OperatingMode::Adaptive: return "ADAPTIVE";
    case OperatingMode::Transforming: return "TRANSFORMING";
    case OperatingMode::Spherical: return "SPHERICAL";
  }
  return "CRAWLING";
}
const char* stateName(ControllerState s) {
  switch (s) {
    case ControllerState::Idle: return "IDLE";
    case ControllerState::Running: return "RUNNING";
    case ControllerState::SafeStop: return "SAFE_STOP";
    case ControllerState::EStop: return "ESTOP";
  }
  return "IDLE";
}
std::string jsonEscape(const std::string& s) {
  std::string out;
  for (unsigned char ch : s) {
    if (ch == '"' || ch == '\\') { out += '\\'; out += static_cast<char>(ch); }
    else if (ch < 0x20) { char b[8]; std::snprintf(b, sizeof b, "\\u%04x", ch); out += b; }
    else out += static_cast<char>(ch);
  }
  return out;
}
const char* faultName(Fault f) {
  switch (f) {
    case Fault::None: return "NONE";
    case Fault::MotorFault: return "MOTOR_FAULT";
    case Fault::CommsLoss: return "COMMS_LOSS";
  }
  return "NONE";
}
}  // namespace

std::string toJson(const Telemetry& t) {
  char buf[768];
  std::snprintf(buf, sizeof buf,
      "{\"schemaVersion\":\"1.0\",\"simulated\":true,\"timestampMs\":%lld,\"robotId\":\"%s\","
      "\"pose\":{\"x\":%.3f,\"y\":%.3f,\"z\":%.3f,\"heading\":%.4f},\"operatingMode\":\"%s\","
      "\"transformationProgress\":%.1f,\"velocity\":%.3f,\"battery\":%.1f,\"linkQuality\":%.1f,\"fault\":\"%s\","
      "\"controller\":{\"state\":\"%s\",\"estopLatched\":%s,\"watchdogOk\":%s,\"lastHeartbeatMs\":%lld%s%s%s}}",
      static_cast<long long>(t.timestampMs), jsonEscape(t.robotId).c_str(), t.pose.x, t.pose.y, t.pose.z, t.pose.heading,
      modeName(t.mode), t.transformationProgress, t.velocity, t.battery, t.linkQuality, faultName(t.fault),
      stateName(t.controller.state), t.controller.estopLatched ? "true" : "false",
      t.controller.watchdogOk ? "true" : "false", static_cast<long long>(t.controller.lastHeartbeatMs),
      t.controller.lastRejectReason.empty() ? "" : ",\"lastRejectReason\":\"",
      t.controller.lastRejectReason.c_str(), t.controller.lastRejectReason.empty() ? "" : "\"");
  return buf;
}

std::string toJson(const Ack& a) {
  std::ostringstream o;
  o << "{\"commandId\":\"" << jsonEscape(a.commandId) << "\",\"accepted\":" << (a.accepted ? "true" : "false");
  if (!a.accepted) o << ",\"reason\":\"" << toString(a.reason) << "\"";
  o << "}";
  return o.str();
}

}  // namespace rubblex

