# QNX 8.0 + QEMU Setup

> **Status: UNTESTED.** These steps follow QNX's documented workflow but have not been run in this repository yet. The first person to run them should correct this file and record proof logs under `docs/evidence/` (Stage 7).

## Prerequisites

- A free non-commercial or evaluation QNX licence from <https://www.qnx.com/> (myQNX account).
- QNX Software Center, used to install **QNX Software Development Platform (SDP) 8.0**.
- QEMU 7+ (`qemu-system-x86_64`) with hardware acceleration (KVM on Linux, WHPX or HAXM on Windows).
- Recommended host: Linux or WSL2 (Ubuntu 22.04). The `mkqnximage` tool is most reliable there.

## 1. Install the SDP

1. Install QNX Software Center and sign in.
2. Install **QNX SDP 8.0** to `~/qnx800`.
3. Activate the build environment in every shell:

```bash
source ~/qnx800/qnxsdp-env.sh
echo $QNX_TARGET   # should print a path under ~/qnx800
```

## 2. Create and boot a QEMU image

```bash
mkdir -p ~/qnx-image && cd ~/qnx-image
mkqnximage --type=qemu --arch=x86_64 --hostname=rubblex --ssh-ident=$HOME/.ssh/id_rsa.pub --graphics=no --build
mkqnximage --run            # boots QNX 8.0 in QEMU
```

Once booted, find the guest IP (the script prints it, usually `10.0.2.15` with user networking) and log in:

```bash
ssh root@<guest-ip>
uname -a            # record this output as proof of QNX 8.0
```

If the image should forward the controller ports to the host, add `--ports=9000:9000` to the `--run` command, or use `mkqnximage --help` for the networking options in your SDP version.

## 3. Cross-compile the controller (Stage 2A)

```bash
source ~/qnx800/qnxsdp-env.sh
cd qnx-controller
make QNX=1          # uses q++ -Vgcc_ntox86_64_cxx
scp build/rubblex_ctrl root@<guest-ip>:/tmp/
ssh root@<guest-ip> /tmp/rubblex_ctrl --port 9000
```

## 4. Collect evidence (Stage 7)

Save to `docs/evidence/`:

- `uname -a` and `pidin info` from the guest.
- Controller startup log.
- A telemetry capture showing the E-STOP latch and a rejected command.

## Troubleshooting

| Symptom | Check |
|---|---|
| `mkqnximage: command not found` | `source qnxsdp-env.sh` in this shell |
| QEMU is very slow | Enable KVM/WHPX acceleration |
| Cannot reach guest from host | Use port forwarding, or check the guest IP with `ifconfig` |
