#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077

if [[ ! -e .env.deploy ]]; then
  (set -C; cat .env.deploy.example > .env.deploy)
  echo "Created .env.deploy. Fill in Dokploy settings before deploying."
fi
for file in .env.deploy .env.prod.backend .env.prod.orchastrator; do
  if [[ -L $file ]]; then echo "Refusing symlink $file" >&2; exit 1; fi
  if [[ ! -f $file ]]; then echo "Optional runtime file $file is absent."; continue; fi
  chmod 600 "$file"
  git check-ignore -q "$file" || { echo "$file must be ignored and untracked." >&2; exit 1; }
done

for tool in git docker curl flock; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
docker buildx version && docker info >/dev/null || {
  echo "Start Docker Desktop, enable WSL integration and check docker buildx version and docker info." >&2
  exit 1
}
echo "Ready. Run docker login ghcr.io -u 1-ken and follow deploy/local/SETUP.md."
