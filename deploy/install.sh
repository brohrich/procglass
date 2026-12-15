#!/usr/bin/env bash
set -euo pipefail

# Idempotent installer/updater for procglass as a systemd service.
# Works on any Linux VM (Incus, Proxmox, cloud VPS, bare metal) with systemd and Node.js 24+.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

INSTALL_DIR="${DEFAULT_DIR}"
SERVICE_USER="${SUDO_USER:-$(id -un)}"
SERVICE_GROUP=""
HOST_OPT="auto"
PORT_OPT="3001"
DATA_DIR=""
NO_START="false"
SERVICE_NAME="procglass"

usage() {
  cat <<'EOF'
Usage: ./deploy/install.sh [options]

Options:
  --dir <path>        App directory (default: repo root containing this script)
  --user <username>   Linux user to run the service as (default: current user)
  --host <addr>       Bind host: 'auto' (Tailscale IP if present, else 127.0.0.1),
                      'tailscale', '127.0.0.1', '0.0.0.0', or a specific IP
  --port <port>       Port to listen on (default: 3001)
  --data-dir <path>   Directory for SQLite app.db (default: <dir>/data)
  --no-start          Build and render config without installing/starting systemd
  -h, --help          Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      INSTALL_DIR="$2"
      shift 2
      ;;
    --user)
      SERVICE_USER="$2"
      shift 2
      ;;
    --host)
      HOST_OPT="$2"
      shift 2
      ;;
    --port)
      PORT_OPT="$2"
      shift 2
      ;;
    --data-dir)
      DATA_DIR="$2"
      shift 2
      ;;
    --no-start)
      NO_START="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

INSTALL_DIR="$(cd "${INSTALL_DIR}" && pwd)"
DATA_DIR="${DATA_DIR:-${INSTALL_DIR}/data}"
ENV_FILE="${INSTALL_DIR}/.env"
SERVICE_GROUP="$(id -gn "${SERVICE_USER}")"

echo "==> Checking prerequisites..."
if [[ "$(uname -s)" != "Linux" ]]; then
  echo "Error: procglass requires Linux (/proc metrics)." >&2
  exit 1
fi

NODE_BIN="$(command -v node || true)"
if [[ -z "${NODE_BIN}" ]]; then
  echo "Error: node not found in PATH. Install Node.js 24+ first." >&2
  exit 1
fi

NODE_MAJOR="$("${NODE_BIN}" -p 'Number(process.versions.node.split(".")[0])')"
if [[ "${NODE_MAJOR}" -lt 24 ]]; then
  echo "Error: Node.js 24+ is required (found $("${NODE_BIN}" -v) at ${NODE_BIN})." >&2
  echo "procglass uses Node's built-in node:sqlite module." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm not found in PATH." >&2
  exit 1
fi

echo "    Node: $("${NODE_BIN}" -v) (${NODE_BIN})"
echo "    App:  ${INSTALL_DIR}"
echo "    User: ${SERVICE_USER}:${SERVICE_GROUP}"

resolve_host() {
  case "${HOST_OPT}" in
    auto)
      if command -v tailscale >/dev/null 2>&1; then
        local ts_ip
        ts_ip="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
        if [[ -n "${ts_ip}" ]]; then
          echo "${ts_ip}"
          return
        fi
      fi
      echo "127.0.0.1"
      ;;
    tailscale)
      if ! command -v tailscale >/dev/null 2>&1; then
        echo "Error: --host tailscale requested, but tailscale CLI is not installed." >&2
        exit 1
      fi
      local ts_ip
      ts_ip="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
      if [[ -z "${ts_ip}" ]]; then
        echo "Error: tailscale ip -4 returned no address. Is Tailscale connected?" >&2
        exit 1
      fi
      echo "${ts_ip}"
      ;;
    *)
      echo "${HOST_OPT}"
      ;;
  esac
}

echo "==> Installing dependencies & building..."
cd "${INSTALL_DIR}"
npm ci
npm run typecheck
npm run build

mkdir -p "${DATA_DIR}"

if [[ ! -f "${ENV_FILE}" ]]; then
  BIND_HOST="$(resolve_host)"
  echo "==> Writing initial ${ENV_FILE} (HOST=${BIND_HOST}, PORT=${PORT_OPT})..."
  cat > "${ENV_FILE}" <<EOF
# Managed by deploy/install.sh — edit freely; future runs preserve this file.
HOST=${BIND_HOST}
PORT=${PORT_OPT}
DB_PATH=${DATA_DIR}/app.db
EOF
  chmod 600 "${ENV_FILE}"
else
  echo "==> Preserving existing ${ENV_FILE}"
fi

# If invoked as root (e.g. cloud-init), ensure the service user owns data/ and .env.
if [[ "$(id -u)" -eq 0 ]]; then
  chown -R "${SERVICE_USER}:${SERVICE_GROUP}" "${DATA_DIR}" "${ENV_FILE}"
fi

EFFECTIVE_HOST="$(grep -E '^HOST=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2- || echo "127.0.0.1")"
EFFECTIVE_PORT="$(grep -E '^PORT=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2- || echo "3001")"
HEALTH_HOST="${EFFECTIVE_HOST}"
if [[ "${HEALTH_HOST}" == "0.0.0.0" || "${HEALTH_HOST}" == "::" ]]; then
  HEALTH_HOST="127.0.0.1"
fi

TEMPLATE_FILE="${INSTALL_DIR}/deploy/procglass.service.template"
if [[ ! -f "${TEMPLATE_FILE}" ]]; then
  echo "Error: missing template ${TEMPLATE_FILE}" >&2
  exit 1
fi

RENDERED_UNIT="$(mktemp)"
trap 'rm -f "${RENDERED_UNIT}"' EXIT

sed \
  -e "s|{{USER}}|${SERVICE_USER}|g" \
  -e "s|{{GROUP}}|${SERVICE_GROUP}|g" \
  -e "s|{{INSTALL_DIR}}|${INSTALL_DIR}|g" \
  -e "s|{{DATA_DIR}}|${DATA_DIR}|g" \
  -e "s|{{ENV_FILE}}|${ENV_FILE}|g" \
  -e "s|{{NODE_BIN}}|${NODE_BIN}|g" \
  "${TEMPLATE_FILE}" > "${RENDERED_UNIT}"

if [[ "${NO_START}" == "true" ]]; then
  echo "==> --no-start set; skipping systemd installation. Rendered unit:"
  cat "${RENDERED_UNIT}"
  exit 0
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "Error: systemctl not found. Use --no-start and run 'npm start' manually." >&2
  exit 1
fi

SUDO=""
if [[ "$(id -u)" -ne 0 ]]; then
  SUDO="sudo"
fi

echo "==> Installing /etc/systemd/system/${SERVICE_NAME}.service..."
${SUDO} install -m 0644 "${RENDERED_UNIT}" "/etc/systemd/system/${SERVICE_NAME}.service"
${SUDO} systemctl daemon-reload
${SUDO} systemctl enable "${SERVICE_NAME}.service"
${SUDO} systemctl restart "${SERVICE_NAME}.service"

echo "==> Waiting for health check at http://${HEALTH_HOST}:${EFFECTIVE_PORT}/api/health..."
for _ in $(seq 1 20); do
  if curl -fsS "http://${HEALTH_HOST}:${EFFECTIVE_PORT}/api/health" >/dev/null 2>&1; then
    echo "✓ ${SERVICE_NAME} is up and healthy!"
    echo "  URL:  http://${EFFECTIVE_HOST}:${EFFECTIVE_PORT}"
    echo "  Logs: journalctl -u ${SERVICE_NAME} -f"
    exit 0
  fi
  sleep 0.5
done

echo "Error: ${SERVICE_NAME} did not pass health check within 10s." >&2
echo "Check logs with: journalctl -u ${SERVICE_NAME} -n 50 --no-pager" >&2
exit 1
