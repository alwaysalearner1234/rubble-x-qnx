// Smoke-test runner: replays a scripted scenario on a simulated clock and prints JSON lines.
// Run it on QNX in QEMU and save the output as evidence. It is not the network bridge.
#include <cstdio>

#include "rubblex/controller.hpp"

using namespace rubblex;

static MissionCommand cmd(const char* id, CommandType t, CommandOrigin o = CommandOrigin::Operator) {
  MissionCommand c;
  c.commandId = id; c.robotId = "rx-01"; c.type = t; c.origin = o;
  return c;
}

int main() {
  Controller ctl;
  std::int64_t now = 0;
  auto send = [&](MissionCommand c) {
    std::printf("CMD %s -> %s\n", c.commandId.c_str(), toJson(ctl.handle(c, now)).c_str());
  };
  auto run = [&](std::int64_t ms, bool beat) {
    for (std::int64_t end = now + ms; now < end; now += 100) {
      if (beat) ctl.heartbeat(now);
      ctl.tick(now);
    }
    std::printf("TEL %s\n", toJson(ctl.telemetry(now)).c_str());
  };

  ctl.heartbeat(now);
  send(cmd("deploy", CommandType::Deploy));
  auto mv = cmd("move-ok", CommandType::Move, CommandOrigin::AiAgent); mv.velocity = 0.5;
  send(mv);
  run(2000, true);
  auto bad = cmd("move-too-fast", CommandType::Move, CommandOrigin::AiAgent); bad.velocity = 5.0;
  send(bad);                                   // invalid command rejection
  auto clr = cmd("clear-d02", CommandType::ClearDebris, CommandOrigin::AiAgent); clr.target = {16, 0, 4};
  send(clr);                                   // no HITL approval
  send(cmd("estop", CommandType::EStop));      // E-STOP override
  send(mv);                                    // rejected while latched
  run(500, true);
  send(cmd("reset", CommandType::EStopReset));
  send(mv);
  run(1000, true);
  run(2500, false);                            // comms loss: watchdog safe-stop
  send(mv);
  ctl.heartbeat(now);
  send(cmd("reset-2", CommandType::EStopReset));
  run(500, true);
  return 0;
}
