#!/usr/bin/env bash
set -euo pipefail

SERVICE_NAME="procglass"
UNIT_PATH="/etc/systemd/system/${SERVICE_NAME}.service"

SUDO=""
if [[ "$(id -u)" -ne 0 ]]; then
  SUDO="sudo"
fi

if command -v systemctl >/dev/null 2>&1; then
  if systemctl list-unit-files "${SERVICE_NAME}.service" >/dev/null 2>&1; then
    echo "==> Stopping and disabling ${SERVICE_NAME}.service..."
    ${SUDO} systemctl disable --now "${SERVICE_NAME}.service" || true
  fi
fi

if [[ -f "${UNIT_PATH}" ]]; then
  echo "==> Removing ${UNIT_PATH}..."
  ${SUDO} rm -f "${UNIT_PATH}"
  ${SUDO} systemctl daemon-reload
fi

echo "✓ ${SERVICE_NAME} systemd service removed."
echo "  Your repo files, .env, and ./data/app.db were preserved."
