// Dependency-free tests. Build with `make test`. Exit code is the number of failures.
#include <cmath>
#include <cstdio>
#include <limits>

#include "rubblex/controller.hpp"

using namespace rubblex;

static int failures = 0;
#define CHECK(cond) do { if (!(cond)) { std::printf("FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond); ++failures; } } while (0)

static MissionCommand cmd(const char* id, CommandType t, CommandOrigin o = CommandOrigin::Operator) {
  MissionCommand c;
  c.commandId = id;
  c.robotId = "rx-01";
  c.type = t;
  c.origin = o;
  return c;
}

// Controller that is deployed and running with a live heartbeat at t=0.
static Controller deployed() {
  Controller c;
  c.heartbeat(0);
  c.handle(cmd("d", CommandType::Deploy), 0);
  c.tick(0);
  return c;
}

static void testEstopHaltsAndRejects() {
  Controller c = deployed();
  auto m = cmd("m1", CommandType::Move); m.velocity = 0.5;
  CHECK(c.handle(m, 10).accepted);
  c.tick(100); c.tick(200);
  CHECK(c.telemetry(200).velocity > 0);
  CHECK(c.handle(cmd("e", CommandType::EStop, CommandOrigin::AiAgent), 210).accepted);
  CHECK(c.telemetry(210).velocity == 0.0);
  CHECK(c.telemetry(210).controller.state == ControllerState::EStop);
  CHECK(c.telemetry(210).controller.estopLatched);
  const auto before = c.telemetry(210).pose;
  auto m2 = cmd("m2", CommandType::Move); m2.velocity = 0.5;
  auto a = c.handle(m2, 220);
  CHECK(!a.accepted && a.reason == Reject::EstopLatched);
  c.tick(1000);
  CHECK(c.telemetry(1000).pose.x == before.x && c.telemetry(1000).pose.z == before.z);
}

static void testEstopResetRules() {
  Controller c = deployed();
  c.handle(cmd("e", CommandType::EStop), 10);
  auto ai = c.handle(cmd("r1", CommandType::EStopReset, CommandOrigin::AiAgent), 20);
  CHECK(!ai.accepted && ai.reason == Reject::NotAuthorized);
  CHECK(c.telemetry(20).controller.estopLatched);
  c.heartbeat(30);
  CHECK(c.handle(cmd("r2", CommandType::EStopReset), 40).accepted);
  CHECK(c.telemetry(40).controller.state == ControllerState::Running);
  CHECK(!c.telemetry(40).controller.estopLatched);
}

static void testInvalidCommandsRejected() {
  Controller c = deployed();
  auto fast = cmd("f", CommandType::Move); fast.velocity = 5.0;
  auto a = c.handle(fast, 10);
  CHECK(!a.accepted && a.reason == Reject::VelocityOutOfBounds);
  CHECK(c.telemetry(10).velocity == 0.0);  // rejected, not clamped

  auto nan = cmd("n", CommandType::Move); nan.velocity = std::numeric_limits<double>::quiet_NaN();
  CHECK(c.handle(nan, 10).reason == Reject::Malformed);

  auto spin = cmd("t", CommandType::Turn); spin.turnRate = 3.0;
  CHECK(c.handle(spin, 10).reason == Reject::VelocityOutOfBounds);

  auto wrong = cmd("w", CommandType::Move); wrong.robotId = "other";
  CHECK(c.handle(wrong, 10).reason == Reject::Malformed);

  auto noid = cmd("", CommandType::Move);
  CHECK(c.handle(noid, 10).reason == Reject::Malformed);

  auto toMode = cmd("x", CommandType::SetMode); toMode.mode = OperatingMode::Transforming;
  CHECK(c.handle(toMode, 10).reason == Reject::ModeNotAllowed);

  Controller idle;
  idle.heartbeat(0);
  auto mv = cmd("i", CommandType::Move); mv.velocity = 0.1;
  CHECK(idle.handle(mv, 0).reason == Reject::NotDeployed);
}

static void testPoseBoundsStopRobot() {
  Controller c = deployed();
  auto m = cmd("m", CommandType::Move); m.velocity = 1.0;
  CHECK(c.handle(m, 0).accepted);
  for (std::int64_t t = 100; t <= 40000; t += 100) { c.heartbeat(t); c.tick(t); }
  const auto tel = c.telemetry(40000);
  CHECK(tel.pose.z <= c.config().maxZ);
  CHECK(tel.velocity == 0.0);
  CHECK(tel.controller.lastRejectReason == "POSE_OUT_OF_BOUNDS");
}

static void testWatchdogSafeStopAndRecovery() {
  Controller c = deployed();
  auto m = cmd("m", CommandType::Move); m.velocity = 0.5;
  c.handle(m, 0);
  c.tick(1000);
  CHECK(c.telemetry(1000).controller.state == ControllerState::Running);
  c.tick(2500);  // 2500 ms without heartbeat > 2000 ms timeout
  CHECK(c.telemetry(2500).controller.state == ControllerState::SafeStop);
  CHECK(c.telemetry(2500).velocity == 0.0);
  CHECK(c.telemetry(2500).fault == Fault::CommsLoss);
  CHECK(!c.telemetry(2500).controller.watchdogOk);
  CHECK(c.handle(m, 2600).reason == Reject::SafeStopActive);
  // Reset without a live link is refused.
  CHECK(c.handle(cmd("r", CommandType::EStopReset), 2700).reason == Reject::HeartbeatStale);
  c.heartbeat(2800);
  CHECK(c.handle(cmd("r2", CommandType::EStopReset), 2810).accepted);
  CHECK(c.telemetry(2810).controller.state == ControllerState::Running);
  CHECK(c.telemetry(2810).fault == Fault::None);
  CHECK(c.telemetry(2810).velocity == 0.0);  // motion must be re-commanded
  CHECK(c.handle(m, 2820).accepted);
}

static void testConsequentialNeedsApproval() {
  Controller c = deployed();
  c.heartbeat(10);
  auto clr = cmd("c1", CommandType::ClearDebris, CommandOrigin::AiAgent);
  clr.target = {16, 0, 4};
  CHECK(c.handle(clr, 10).reason == Reject::ApprovalMissing);

  clr.approvalId = "ghost";
  CHECK(c.handle(clr, 10).reason == Reject::ApprovalNotGranted);

  c.onApproval("a1", "c1", ApprovalKind::DebrisClearance, Decision::Rejected);
  clr.approvalId = "a1";
  CHECK(c.handle(clr, 10).reason == Reject::ApprovalNotGranted);

  c.onApproval("a2", "c1", ApprovalKind::DebrisClearance, Decision::Pending);
  clr.approvalId = "a2";
  CHECK(c.handle(clr, 10).reason == Reject::ApprovalNotGranted);

  c.onApproval("a2", "c1", ApprovalKind::DebrisClearance, Decision::Approved);
  CHECK(c.handle(clr, 10).accepted);
  CHECK(c.handle(clr, 11).reason == Reject::ApprovalNotGranted);  // single use

  // An approval cannot be reused for a different command or kind.
  c.onApproval("a3", "c2", ApprovalKind::FirstAidDelivery, Decision::Approved);
  auto other = cmd("c3", CommandType::ClearDebris, CommandOrigin::AiAgent);
  other.target = {1, 0, 1}; other.approvalId = "a3";
  CHECK(c.handle(other, 12).reason == Reject::ApprovalNotGranted);

  // A rejected decision cannot be flipped to approved later.
  c.onApproval("a1", "c1", ApprovalKind::DebrisClearance, Decision::Approved);
  clr.commandId = "c1"; clr.approvalId = "a1";
  CHECK(c.handle(clr, 13).reason == Reject::ApprovalNotGranted);

  // Out-of-bounds target is refused even when approved.
  c.onApproval("a4", "c4", ApprovalKind::DebrisClearance, Decision::Approved);
  auto far = cmd("c4", CommandType::ClearDebris, CommandOrigin::AiAgent);
  far.target = {500, 0, 0}; far.approvalId = "a4";
  CHECK(c.handle(far, 14).reason == Reject::PoseOutOfBounds);
}

static void testTransformSpherical() {
  Controller c = deployed();
  auto sm = cmd("s", CommandType::SetMode); sm.mode = OperatingMode::Spherical;
  CHECK(c.handle(sm, 0).accepted);
  CHECK(c.telemetry(0).mode == OperatingMode::Transforming);
  auto m = cmd("m", CommandType::Move); m.velocity = 0.2;
  CHECK(c.handle(m, 0).reason == Reject::ModeNotAllowed);
  for (std::int64_t t = 500; t <= 5000; t += 500) { c.heartbeat(t); c.tick(t); }
  CHECK(c.telemetry(5000).mode == OperatingMode::Spherical);
  CHECK(c.telemetry(5000).transformationProgress == 100.0);
  auto fast = cmd("f", CommandType::Move); fast.velocity = 0.8;
  CHECK(c.handle(fast, 5000).reason == Reject::VelocityOutOfBounds);  // sphere cap 0.5
  auto ok = cmd("o", CommandType::Move); ok.velocity = 0.5;
  CHECK(c.handle(ok, 5000).accepted);
}

static void testJson() {
  Controller c = deployed();
  const std::string j = toJson(c.telemetry(0));
  CHECK(j.find("\"simulated\":true") != std::string::npos);
  CHECK(j.find("\"state\":\"RUNNING\"") != std::string::npos);
  Ack a{"x\"y", false, Reject::EstopLatched};
  CHECK(toJson(a) == "{\"commandId\":\"x\\\"y\",\"accepted\":false,\"reason\":\"ESTOP_LATCHED\"}");
}

int main() {
  testEstopHaltsAndRejects();
  testEstopResetRules();
  testInvalidCommandsRejected();
  testPoseBoundsStopRobot();
  testWatchdogSafeStopAndRecovery();
  testConsequentialNeedsApproval();
  testTransformSpherical();
  testJson();
  std::printf(failures ? "%d FAILED\n" : "all tests passed\n", failures);
  return failures;
}
