# QNX 8.0 + QEMU / VMware Setup

> **Status: VERIFIED on QNX Neutrino RTOS 8.0.0 (`x86_64`).** Runtime (`uname -a`, `pidin`), host-to-guest TCP connectivity (port `9001`), WebSocket control bridge (`ws://localhost:9000/control` ACK), and controller tests have been executed and recorded under `docs/evidence/` (Stage 2A / PR #24).

## Prerequisites

- A free non-commercial or evaluation QNX licence from <https://www.qnx.com/> (myQNX account).
- QNX Software Center, used to install **QNX Software Development Platform (SDP) 8.0**.
- Virtualization host: QEMU 7+ (`qemu-system-x86_64` with KVM/WHPX) or VMware Workstation running a QNX 8.0 `x86_64` guest image.
- Host Node.js 22.18+ or Node 24 for running the WebSocket control bridge (`bridge/server.js`).

## 1. Install the SDP

1. Install QNX Software Center and sign in.
2. Install **QNX SDP 8.0** to `~/qnx800` (or `C:\Users\<user>\qnx800` on Windows).
3. Activate the build environment in your shell:

```bash
source ~/qnx800/qnxsdp-env.sh
echo $QNX_TARGET   # should print a path under ~/qnx800
```

## 2. Boot the QNX 8.0 Guest Image (QEMU or VMware)

### Option A: QEMU (`mkqnximage`)

```bash
mkdir -p ~/qnx-image && cd ~/qnx-image
mkqnximage --type=qemu --arch=x86_64 --hostname=rubblex --ssh-ident=$HOME/.ssh/id_rsa.pub --graphics=no --build
mkqnximage --run --ports=9001:9001   # forwards TCP gateway port 9001 to host
```

### Option B: VMware Workstation (`x86_64` QNX 8.0 VM)

1. Boot the QNX 8.0 `x86_64` guest VM and note its guest IP via `ifconfig` (e.g., `192.168.121.132`).
2. Verify OS version and active processes inside the guest shell:

```bash
uname -a
# Expected: QNX <hostname> 8.0.0 ... x86pc x86_64
pidin
```

## 3. Cross-Compile & Start QNX IPC Server + TCP Gateway (Stage 2A)

1. Cross-compile the C++17 controller, native QNX IPC server/client, and TCP gateway using QNX SDP 8.0 (`q++`):

```bash
source ~/qnx800/qnxsdp-env.sh
cd qnx-controller
make QNX=1          # uses q++ -Vgcc_ntox86_64_cxx
```

2. Copy the compiled binaries to the QNX 8.0 guest (`/data/home/root/` or `/tmp/`) and launch both the native QNX IPC server and the TCP gateway:

```bash
scp build/rubblex_ipc_server build/rubblex_tcp_gateway root@<guest-ip>:/data/home/root/
ssh root@<guest-ip>
/data/home/root/rubblex_ipc_server &
/data/home/root/rubblex_tcp_gateway &
# Output: RUBBLE-X TCP gateway listening on port 9001
```

3. Verify host-to-guest connectivity to port `9001` from the host machine:

```powershell
# Windows PowerShell
Test-NetConnection <guest-ip> -Port 9001   # TcpTestSucceeded : True
```

```bash
# Linux / macOS
nc -zv <guest-ip> 9001
```

## 4. Start the Host WebSocket Control Bridge (Port 9000)

From the repository root on the host machine, start `bridge/server.js` pointing at the QNX guest's TCP gateway (`9001`):

```bash
cd bridge
QNX_HOST=<guest-ip> QNX_PORT=9001 node server.js
```

Verify the live WebSocket control endpoint and QNX command ACK round-trip:

```bash
npx wscat -c ws://localhost:9000/control
# Connected (press CTRL+C to quit)
```

With the bridge running on `localhost:9000`, launch the full RUBBLE-X stack connected to live QNX 8.0:

```bash
npm run start:all -- --qnx
```

## 5. Evidence Recorded (`docs/evidence/`)

- `uname -a` and `pidin` output confirming QNX 8.0.0 `x86_64` and running `rubblex_ipc_server` / `rubblex_tcp_gateway` processes.
- Host-to-guest TCP port `9001` connectivity check (`TcpTestSucceeded : True`).
- WebSocket control connection (`ws://localhost:9000/control`) and QNX command ACK logs.
- Controller unit/safety test suite output (`all tests passed`).

## Troubleshooting

| Symptom | Check |
|---|---|
| `mkqnximage: command not found` | `source qnxsdp-env.sh` in the active shell |
| QEMU is very slow | Enable KVM (Linux) or WHPX (Windows) hardware acceleration |
| Host cannot reach guest port `9001` | Check guest IP with `ifconfig`, confirm `rubblex_tcp_gateway` is listed in `pidin`, or forward `--ports=9001:9001` in QEMU |
| `ws://localhost:9000/control` refuses connection | Ensure `bridge/server.js` is running with `QNX_HOST=<guest-ip>` and `QNX_PORT=9001` |
