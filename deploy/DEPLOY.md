# Deploying `procglass` on a Linux VM (Incus, Proxmox, Cloud, or Bare Metal)

This guide is a self-contained runbook for deploying `procglass` in **production single-port mode** managed by `systemd`.

In production, Hono serves **both** the compiled React frontend (`dist/client/`) and `/api/*` (JSON + SSE + `node:sqlite`) from a single Node.js process — no Vite, no Docker, and no external database required.

---

## 1. Prerequisites on the Target VM

| Requirement | Minimum / Notes | Check command |
| --- | --- | --- |
| **OS** | Linux with `/proc` and `/sys` (ideal for **Incus VMs**, Proxmox VMs, bare metal) | `uname -s` (`Linux`) |
| **Init system** | `systemd` (for background service) | `systemctl --version` |
| **Node.js** | **24+** (required for built-in `node:sqlite`) | `node -v` |
| **npm** | Bundled with Node 24+ | `npm -v` |
| **git** | For cloning and updating the repo | `git --version` |
| **curl** | Used for post-install health check | `curl --version` |
| **ss** (`iproute2`) | Optional; enables Listening Ports card | `command -v ss` |
| **Tailscale** | Recommended for private access | `tailscale ip -4` |

> **Note for Incus users:** `procglass` was originally built to monitor **Incus VMs**. Incus system containers also work, though `/proc` metrics reflect the host unless LXCFS is active.

> **Note on Node PATH:** If Node was installed via `nvm`/`fnm` inside a user home directory, ensure `node` is in `PATH` when running `./deploy/install.sh` — the script captures the exact absolute binary path and writes it into the `systemd` unit so `systemd` never fails with `203/EXEC`.

---

## 2. Fresh Install

### Step 1: Clone the repository

Pick a permanent directory owned by the non-root user that will run the service (for example `~/apps/procglass` or `/opt/procglass`):

```bash
git clone https://github.com/brohrich/procglass.git ~/apps/procglass
cd ~/apps/procglass
```

### Step 2: Run the installer

```bash
./deploy/install.sh
```

What `./deploy/install.sh` does automatically:
1. Verifies Linux + Node.js 24+ + `npm`.
2. Runs `npm ci`, `npm run typecheck`, and `npm run build`.
3. Creates `./data/` (for SQLite `./data/app.db`).
4. Writes `.env` (permissions `0600`) if one does not already exist:
   - Default `--host auto` binds to your **Tailscale IPv4** (`tailscale ip -4`) if Tailscale is connected, otherwise **`127.0.0.1`** — safe by default on public cloud VMs.
5. Renders and installs `/etc/systemd/system/procglass.service` (running as your non-root user with lightweight filesystem hardening: `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=strict`, `ReadWritePaths=<data-dir>`).
6. Enables and starts `procglass.service`.
7. Polls `/api/health` and exits non-zero if the server is not healthy within 10 seconds.

### Common installer flags

```bash
# Bind directly to the VM's Tailscale IP on port 3001 (private tailnet access)
./deploy/install.sh --host tailscale --port 3001

# Bind to localhost only (recommended if using `tailscale serve` for HTTPS)
./deploy/install.sh --host 127.0.0.1 --port 3001

# Bind to all interfaces (ONLY on a firewalled private LAN — app has no login!)
./deploy/install.sh --host 0.0.0.0 --port 3001

# Store SQLite database in a separate persistent path
./deploy/install.sh --data-dir /var/lib/procglass

# Dry-run: install deps, typecheck, build, and print the rendered systemd unit
./deploy/install.sh --no-start
```

---

## 3. Networking & Security

`procglass` has **no built-in authentication** and exposes live host details (processes, open ports, systemd status). **Never expose port `3001` directly to the public internet.**

### Option A — Direct Tailscale IP (simplest)
```bash
./deploy/install.sh --host tailscale --port 3001
```
Open: `http://<vm-tailscale-name>.<your-tailnet>.ts.net:3001`

### Option B — Automatic Private HTTPS via `tailscale serve`
```bash
./deploy/install.sh --host 127.0.0.1 --port 3001
sudo tailscale serve --bg 3001
```
Open: `https://<vm-tailscale-name>.<your-tailnet>.ts.net` (valid TLS cert, zero open ports on the VM's LAN/WAN interface). Skip this option if another service (such as VS Code Server) already uses port 443 on the VM — use Option A on port `3001` instead.

### Option C — Private LAN or SSH Tunnel
```bash
./deploy/install.sh --host 127.0.0.1 --port 3001
# From your workstation:
ssh -L 3001:127.0.0.1:3001 user@your-vm
```

---

## 4. Verification Checklist

```bash
# 1. Confirm systemd unit is active and enabled on boot
systemctl is-active procglass.service
systemctl is-enabled procglass.service

# 2. Verify all core API endpoints
set -a && source .env && set +a
CHECK_HOST="${HOST}"
[[ "${CHECK_HOST}" == "0.0.0.0" ]] && CHECK_HOST="127.0.0.1"

curl -fsS "http://${CHECK_HOST}:${PORT}/api/health"
curl -fsS "http://${CHECK_HOST}:${PORT}/api/metrics/current" | head -c 300 && echo
curl -fsS "http://${CHECK_HOST}:${PORT}/api/metrics/history?range=5m" | head -c 300 && echo

# 3. Confirm static frontend HTML is served on the same port
curl -fsSI "http://${CHECK_HOST}:${PORT}/" | head -n 5

# 4. Confirm SQLite database file was created
ls -lh "${DB_PATH:-./data/app.db}"
```

---

## 5. Updating an Existing Deployment

`./deploy/install.sh` is **idempotent** — it preserves your `.env` and `./data/app.db` (schema migrations are automatic and non-destructive):

```bash
cd ~/apps/procglass
git pull --ff-only origin main
./deploy/install.sh
```

---

## 6. Operations & Troubleshooting

| Task / Symptom | Command / Fix |
| --- | --- |
| View live logs | `journalctl -u procglass -f` |
| Restart after editing `.env` | `sudo systemctl restart procglass` |
| Service fails with `status=203/EXEC` | `node` binary path changed. Re-run `./deploy/install.sh` to update `ExecStart`. |
| `Error: Node.js 24+ is required` | Install Node 24+ and ensure `which node` resolves to it before running `./deploy/install.sh`. |
| `EADDRINUSE` on port 3001 | Change `PORT=` in `.env` and restart. |
| Tailscale IP not ready on cold boot | Switch to Option B (`HOST=127.0.0.1` + `tailscale serve --bg 3001`). |
| Running `npm run dev` remotely | Set `VITE_ALLOWED_HOSTS=your-vm.your-tailnet.ts.net` in `.env`. |

---

## 7. Uninstalling

```bash
cd ~/apps/procglass
./deploy/uninstall.sh
```

Stops, disables, and removes `/etc/systemd/system/procglass.service` while preserving your repository, `.env`, and `./data/app.db`.
