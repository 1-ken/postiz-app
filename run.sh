#!/usr/bin/env bash
set -euo pipefail

POSTIZ_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$POSTIZ_DIR/docker-compose.yaml"
OVERRIDE_FILE="$POSTIZ_DIR/docker-compose.override.yml"
SIDECAR_DIR="$(cd "$POSTIZ_DIR/../sidecar" 2>/dev/null && pwd || true)"
NETWORK_NAME="postiz-shared-net"

usage() {
  cat <<EOF
Usage: $(basename "$0") [command] [options]

Mode B — full Postiz stack in Docker on :4007. Builds from THIS repo (Dockerfile.dev),
not ghcr.io/gitroomhq/postiz-app. No host Node required.

Commands:
  up [--with-sidecar]   Rebuild if needed, recreate stack in background (default)
  up-logs [svc]         Same as up, then follow logs
  fg                    Rebuild if needed, start in foreground
  check                 Preflight + ensure .env / network only (no start)
  down                  Stop and remove Postiz containers
  restart               Rebuild + force-recreate the Postiz stack
  logs [svc]            Follow logs only
  status                Show container status and port checks
  help                  Show this help message

Build: up / up-logs / fg / restart always pass --build --force-recreate
so local commits (e.g. Brand Automation) are baked into the image.

Options:
  --with-sidecar        After Postiz is up, also run ../sidecar/run.sh up
EOF
}

ensure_env() {
  if [ -f "$POSTIZ_DIR/.env" ]; then
    return 0
  fi
  if [ ! -f "$POSTIZ_DIR/.env.example" ]; then
    echo "Error: neither .env nor .env.example found in $POSTIZ_DIR" >&2
    exit 1
  fi
  echo "Creating $POSTIZ_DIR/.env from .env.example..."
  cp "$POSTIZ_DIR/.env.example" "$POSTIZ_DIR/.env"
  local jwt
  jwt="$(openssl rand -base64 48 2>/dev/null | tr -d '\n' || echo "dev-jwt-secret-change-me-$(date +%s)")"
  if command -v python3 >/dev/null 2>&1; then
    JWT_SECRET="$jwt" python3 - <<PY2
from pathlib import Path
import os, re
path = Path("$POSTIZ_DIR/.env")
text = re.sub(r'^JWT_SECRET=.*$', f'JWT_SECRET="{os.environ["JWT_SECRET"]}"', path.read_text(), count=1, flags=re.M)
path.write_text(text)
PY2
  else
    echo "Warning: python3 unavailable; leave JWT_SECRET from .env.example and replace it." >&2
  fi
  echo "Wrote .env (compose still uses docker-compose.yaml + override for the container)."
}

ensure_network() {
  if ! docker network inspect "$NETWORK_NAME" >/dev/null 2>&1; then
    echo "Creating external Docker network '$NETWORK_NAME'..."
    docker network create "$NETWORK_NAME" >/dev/null
  fi
}

preflight() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Error: docker is not installed or not in PATH." >&2
    exit 1
  fi
  ensure_env
  if [ ! -f "$POSTIZ_DIR/.env" ]; then
    echo "Error: $POSTIZ_DIR/.env not found after ensure step." >&2
    exit 1
  fi
  if [ ! -f "$COMPOSE_FILE" ]; then
    echo "Error: $COMPOSE_FILE not found." >&2
    exit 1
  fi
  if [ ! -f "$OVERRIDE_FILE" ]; then
    echo "Error: $OVERRIDE_FILE not found." >&2
    exit 1
  fi
  ensure_network
}

compose() {
  docker compose \
    -f "$COMPOSE_FILE" \
    -f "$OVERRIDE_FILE" \
    --project-directory "$POSTIZ_DIR" \
    --env-file "$POSTIZ_DIR/.env" \
    "$@"
}

maybe_start_sidecar() {
  if [ "${WITH_SIDECAR:-0}" != "1" ]; then
    return 0
  fi
  if [ -z "${SIDECAR_DIR:-}" ] || [ ! -f "$SIDECAR_DIR/run.sh" ]; then
    echo "Error: --with-sidecar requested but $POSTIZ_DIR/../sidecar/run.sh is missing." >&2
    exit 1
  fi
  chmod +x "$SIDECAR_DIR/run.sh" 2>/dev/null || true
  if [ ! -f "$SIDECAR_DIR/.env" ]; then
    echo "Error: $SIDECAR_DIR/.env not found. Copy sidecar/.env.example and set SIDECAR_SERVICE_TOKEN to match postiz-app." >&2
    exit 1
  fi
  echo "Starting sidecar ($SIDECAR_DIR/run.sh up)..."
  "$SIDECAR_DIR/run.sh" up
}

port_check() {
  local port="$1"
  local label="$2"
  if (echo >/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1; then
    echo "  $label :$port — open"
  else
    echo "  $label :$port — closed"
  fi
}

CMD="${1:-up}"
shift || true

WITH_SIDECAR=0
ARGS=()
for arg in "$@"; do
  case "$arg" in
    --with-sidecar) WITH_SIDECAR=1 ;;
    *) ARGS+=("$arg") ;;
  esac
done
set -- "${ARGS[@]+"${ARGS[@]}"}"

case "$CMD" in
  up)
    preflight
    echo "Building/rebuilding postiz-app:local from local sources (Dockerfile.dev)..."
    compose up -d --build --force-recreate "$@"
    compose ps
    echo "Postiz UI: http://localhost:4007 (local build — Brand Automation included)"
    maybe_start_sidecar
    ;;
  up-logs)
    preflight
    echo "Building/rebuilding postiz-app:local from local sources (Dockerfile.dev)..."
    compose up -d --build --force-recreate
    compose ps
    echo "Postiz UI: http://localhost:4007 (local build — Brand Automation included)"
    maybe_start_sidecar
    compose logs -f "$@"
    ;;
  fg)
    preflight
    maybe_start_sidecar
    echo "Building/rebuilding postiz-app:local from local sources (Dockerfile.dev)..."
    compose up --build --force-recreate "$@"
    ;;
  check)
    preflight
    echo "Preflight OK (Mode B / local Docker build)."
    echo "  compose $COMPOSE_FILE"
    echo "  override $OVERRIDE_FILE (build: Dockerfile.dev → postiz-app:local)"
    echo "  network $NETWORK_NAME"
    echo "  .env $POSTIZ_DIR/.env"
    ;;
  down)
    if ! command -v docker >/dev/null 2>&1; then
      echo "Error: docker is not installed or not in PATH." >&2
      exit 1
    fi
    compose down "$@"
    ;;
  restart)
    preflight
    echo "Building/rebuilding postiz-app:local from local sources (Dockerfile.dev)..."
    compose up -d --build --force-recreate "$@"
    compose ps
    ;;
  logs)
    compose logs -f "$@"
    ;;
  status)
    if ! command -v docker >/dev/null 2>&1; then
      echo "Error: docker is not installed or not in PATH." >&2
      exit 1
    fi
    echo "=== Postiz containers ==="
    compose ps || true
    echo ""
    echo "=== Local ports ==="
    port_check 4007 "postiz UI"
    port_check 7233 "temporal"
    port_check 8080 "temporal-ui"
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    echo "Unknown command: $CMD" >&2
    usage
    exit 1
    ;;
esac
