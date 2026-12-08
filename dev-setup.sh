#!/usr/bin/env bash
set -euo pipefail

POSTIZ_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_SH="$POSTIZ_DIR/run.sh"

usage() {
  cat <<EOF
Usage: $(basename "$0") [flags]

Compatibility wrapper around ./run.sh for Mode B (full Docker Postiz on :4007).

Flags:
  --check-only          Preflight + ensure .env / network; do not start services
  --all                 Start Postiz Docker stack (same as ./run.sh up)
  --all-queues          Same as --all
  --with-sidecar        Also start ../sidecar/run.sh up (requires sidecar/.env)
  --help                Show this help

Unsupported:
  --prod, --pm2, --install-apt-deps, --deps
EOF
}

if [ ! -f "$RUN_SH" ]; then
  echo "Error: $RUN_SH not found." >&2
  exit 1
fi
chmod +x "$RUN_SH" 2>/dev/null || true

CHECK_ONLY=0
DO_ALL=0
WITH_SIDECAR=0

if [ "$#" -eq 0 ]; then
  usage
  exit 1
fi

for arg in "$@"; do
  case "$arg" in
    --help|-h)
      usage
      exit 0
      ;;
    --check-only)
      CHECK_ONLY=1
      ;;
    --all|--all-queues)
      DO_ALL=1
      ;;
    --with-sidecar)
      WITH_SIDECAR=1
      ;;
    --deps)
      echo "Note: --deps is not used in Mode B (full stack). Use ./run.sh up." >&2
      ;;
    --prod|--pm2|--install-apt-deps)
      echo "Note: $arg is not supported by this Docker runner." >&2
      ;;
    *)
      echo "Unknown flag: $arg" >&2
      usage
      exit 1
      ;;
  esac
done

if [ "$CHECK_ONLY" = "1" ]; then
  exec "$RUN_SH" check
fi

EXTRA=()
if [ "$WITH_SIDECAR" = "1" ]; then
  EXTRA+=(--with-sidecar)
fi

if [ "$DO_ALL" = "1" ]; then
  exec "$RUN_SH" up "${EXTRA[@]}"
fi

if [ "$WITH_SIDECAR" = "1" ]; then
  echo "Error: --with-sidecar requires --all or --all-queues." >&2
  exit 1
fi

usage
exit 1
