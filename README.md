<p align="center">
  <img src="docs/logo.svg" alt="procglass" width="460" />
</p>

<p align="center">
  <strong>A frosted-glass, real-time Linux VM monitoring dashboard powered by <code>/proc</code>, Hono, React, and built-in <code>node:sqlite</code>.</strong>
</p>

<p align="center">
  <a href="https://github.com/brohrich/procglass/actions/workflows/ci.yml"><img src="https://github.com/brohrich/procglass/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D24-38bdf8?style=flat-square" alt="Node 24+" />
  <img src="https://img.shields.io/badge/license-MIT-a78bfa?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/zero-native%20deps-34d399?style=flat-square" alt="Zero native deps" />
</p>

---

**procglass** was built to monitor **Incus VMs** (and works great on any Linux VM, homelab node, or bare-metal host) without Docker, Prometheus stacks, or heavy agents. It runs as a **single Node.js process** with **zero native C++ dependencies**, reads real telemetry straight from Linux kernel interfaces (`/proc`, `/sys`, `ss`, `systemctl`), streams live updates every 2 seconds over **Server-Sent Events (SSE)**, and stores 90 days of history in Node's built-in **`node:sqlite`**.

<p align="center">
  <img src="docs/screenshots/overview-desktop.png" alt="procglass Overview Dashboard" width="100%" />
</p>

---

## Features

- **Live Overview (SSE every 2s)**
  - **CPU Hero Gauge**: Animated circular ring gauge, per-core live bars (`C0`–`CN`), `user / sys / iowait / steal` breakdown (great for spotting hypervisor contention across VMs), and a live SSE sparkline.
  - **Memory Breakdown**: 3-segment bar separating **Apps**, **Linux Page Cache & Buffers**, and **Free** memory, plus swap status.
  - **Disk Capacity & Live I/O**: Root volume usage via `fs.statfs('/')` paired with live whole-device Read/Write throughput from `/proc/diskstats`.
  - **Network I/O**: Live Download/Upload rates from `/proc/net/dev` with automatic physical vs. virtual NIC detection (`/sys/class/net`) so virtual tunnels (like `tailscale0`) aren't double-counted in totals.
  - **Linux Pressure Stall Information (PSI)**: Real `/proc/pressure/{cpu,memory,io}` `10s / 60s / 5m` stall metrics.
  - **Listening Ports & Active TCP**: Open TCP sockets via `ss -tlpnH` with `All (0.0.0.0)` / `Tailscale` / `Local` bind-scope badges and established TCP count.
  - **Uptime & systemd Health**: Live uptime and running/active/failed `systemd` unit counts with an interactive health dialog.
  - **Top 5 Processes**: Interactive table — click any process row to open a live-updating detail dialog.
- **Persistent History (`node:sqlite`, 10s sampling, 90-day retention)**
  - Interactive **Recharts** time-series area charts for **CPU**, **Memory**, **Load Average (1m)**, **Network I/O (RX/TX)**, and **Disk I/O (Read/Write)**.
  - Smooth `5m` / `1h` / `6h` / `24h` / `7d` / `30d` / `60d` / `90d` window switcher with adaptive in-SQLite `GROUP BY` bucketing (~360 chart points returned in milliseconds) and automatic refresh cadence.
- **Dark-first Frosted Glass UI**
  - Responsive bento grid designed for desktop and mobile, `tabular-nums` on every number, custom translucent scrollbars, and spring animations (`motion/react`) that honor `prefers-reduced-motion`.

<details>
<summary><strong>More screenshots: History charts &amp; Mobile view</strong></summary>

<br />

#### History View (`5m` – `90d`)
<img src="docs/screenshots/history-desktop.png" alt="procglass History Charts" width="100%" />

#### Mobile Responsive View
<p align="center">
  <img src="docs/screenshots/overview-mobile.png" alt="procglass Mobile Overview" width="320" />
</p>

</details>

---

## Built for Incus VMs & Linux Hosts

`procglass` runs natively inside your VM instead of inside a container:
- Direct, unvirtualized access to `/proc/*`, `/sys/class/net`, `/sys/block`, `ss`, and `systemctl`.
- Tracks **CPU Steal %** and **Linux PSI** so you can immediately tell whether a VM is bottlenecked internally or contending with sibling VMs on the host.
- Tiny footprint: one compiled Node.js process serving both `/api/*` and the static React frontend on a single port, using WAL-mode SQLite (`./data/app.db`).

> **Note for Incus system containers:** `procglass` works inside Incus containers too, though `/proc` counters reflect the host unless LXCFS is active.

---

## Quick Start

### Requirements
- **Linux** with `/proc` and `/sys`
- **Node.js 24+** (uses built-in `node:sqlite` and native TypeScript type stripping)

### Development mode
```bash
git clone https://github.com/brohrich/procglass.git
cd procglass
npm install
npm run dev
```

Open `http://localhost:5173`. Vite listens on `0.0.0.0:5173` and proxies `/api` to Hono on `127.0.0.1:3001`.
*(Accessing dev mode via a custom or Tailscale hostname? Set `VITE_ALLOWED_HOSTS=your-vm.your-tailnet.ts.net` in `.env`.)*

### Production single-port mode
```bash
npm run typecheck
npm run build
npm start
```

Hono serves both the compiled React bundle (`dist/client/`) and `/api/*` from a single port (`PORT`, default `3001`).

### Deploy as a `systemd` service on any Linux VM
```bash
./deploy/install.sh
```

The idempotent installer verifies Node 24+, builds the app, writes `.env` (defaulting safely to your Tailscale IPv4 or `127.0.0.1`), installs a hardened `procglass.service` unit, and verifies `/api/health`.

### Upgrading an existing installation
```bash
git pull --ff-only origin main
./deploy/install.sh
```

Re-running `./deploy/install.sh` rebuilds, restarts `procglass.service`, and preserves your `.env` and `./data/app.db` history (SQLite schema migrations run automatically on startup). See **[deploy/DEPLOY.md](deploy/DEPLOY.md)** for full flags, Tailscale HTTPS, and troubleshooting.

---

## Security & Private Networking

> **Important:** `procglass` has **no built-in authentication** and displays live host details (running processes, listening ports, systemd status). **Do not expose port `3001` directly to the public internet.**

Recommended access patterns:
- **Direct Tailscale IP (simplest):** `./deploy/install.sh --host tailscale --port 3001` (also avoids conflicts if another service already uses HTTPS port 443).
- **Tailscale HTTPS:** `./deploy/install.sh --host 127.0.0.1 --port 3001` then `sudo tailscale serve --bg 3001` (when port 443 is free).
- **SSH tunnel:** `./deploy/install.sh --host 127.0.0.1 --port 3001` then `ssh -L 3001:127.0.0.1:3001 user@your-vm`.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 19, strict TypeScript, Vite 8, Tailwind CSS v4, shadcn/ui (Radix Dialog), Lucide icons, Recharts v3, Motion (`motion/react`) |
| **Backend** | Hono (`@hono/node-server`), end-to-end typed RPC (`hc` + `InferResponseType`), Server-Sent Events (`streamSSE`) |
| **Database** | Built-in `node:sqlite` (`DatabaseSync`, WAL mode, `STRICT` table, non-destructive startup migrations) |

---

## API Routes

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | Status, hostname, Node version, server timestamp |
| `GET /api/metrics/current` | Full real-time VM telemetry snapshot |
| `GET /api/metrics/stream` | Server-Sent Events stream (`event: metrics` every 2s) |
| `GET /api/metrics/history?range=5m\|1h\|6h\|24h\|7d\|30d\|60d\|90d` | Saved SQLite history samples (in-SQLite `GROUP BY` bucketing above 360 points) |

---

## License

[MIT](LICENSE)
