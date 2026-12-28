#!/usr/bin/env bash
# Offline integration tests. Run in a disposable repository with fake Docker and curl.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp deploy.sh .env.deploy.example .gitignore "$work/"
mkdir "$work/deploy"
cp deploy/setup.sh "$work/deploy/"
cd "$work"
git init -q
git add .
git -c user.name=Test -c user.email=test@example.org commit -qm test
export PATH="$work/bin:$PATH" LOG="$work/.git/log"
mkdir bin
cat > bin/docker <<'MOCK'
#!/usr/bin/env bash
echo "$*" >> "$LOG"
case "$*" in
  "buildx build "*orchestrator*) [[ ${FAIL:-} != build ]] ;;
  "buildx imagetools inspect "*)
    [[ ${FAIL:-} != inspect ]] || exit 1
    if [[ ${FAIL:-} == mismatch && $4 == *:latest ]]; then
      printf 'Digest: sha256:%064d\n' 1
    else
      printf 'Digest: sha256:%064d\n' 0
    fi ;;
esac
MOCK
cat > bin/curl <<'MOCK'
#!/usr/bin/env bash
read -r header
[[ $header == 'x-api-key: test-secret' ]] || exit 1
echo "request $*" >> "$LOG"
if [[ ${FAIL:-} == api ]]; then echo 403; else echo 200; fi
MOCK
chmod +x bin/*
echo /bin/ >> .git/info/exclude
touch .env.prod.backend .env.prod.orchastrator
./deploy/setup.sh
./deploy.sh all --dry-run
reject() {
  if "$@" > .git/output 2>&1; then echo "Unexpected success: $*" >&2; exit 1; fi
}
absent() { if grep -q "$1" "$LOG"; then echo "Unexpected call: $1" >&2; exit 1; fi; }
reject ./deploy.sh backend
reject ./deploy.sh all --rollback latest
reject ./deploy.sh backend --build-only --push-only
cat >> .env.deploy <<'CONFIG'
DOKPLOY_URL=https://panel.example.org
DOKPLOY_API_KEY=test-secret
DOKPLOY_BACKEND_APP_ID=api-1
DOKPLOY_ORCHESTRATOR_APP_ID=worker-2
CONFIG
./deploy/setup.sh
grep -q test-secret .env.deploy
for file in .env.deploy .env.prod.*; do
  [[ $(stat -c %a "$file") == 600 ]]
  git check-ignore -q "$file"
done
: > "$LOG"
touch untracked
reject ./deploy.sh backend --push-only
./deploy.sh orchestrator --build-only
grep -q -- '--load -t ghcr.io/1-ken/postiz-orchestrator:local' "$LOG"
absent 'request\|--push'
rm untracked
FAIL=build reject ./deploy.sh all --push-only
FAIL=inspect reject ./deploy.sh backend
absent 'imagetools create\|request'
FAIL=mismatch reject ./deploy.sh backend
absent request
: > "$LOG"
./deploy.sh all --push-only
[[ $(grep -c -- '--push' "$LOG") == 2 ]]
[[ $(grep -c 'imagetools create' "$LOG") == 2 ]]
absent request
: > "$LOG"
./deploy.sh orchestrator --rollback abcdef123456
grep -q 'postiz-orchestrator:abcdef123456' "$LOG"
grep -q 'worker-2.*api/application.deploy' "$LOG"
absent 'buildx build\|test-secret'
: > "$LOG"
FAIL=api reject script -qec './deploy.sh all' /dev/null </dev/null
grep -q 'HTTP 403' .git/output
absent worker-2
: > "$LOG"
reject script -qec './deploy.sh all' /dev/null <<<no
grep -q 'api-1' "$LOG"
absent worker-2
: > "$LOG"
script -qec './deploy.sh all' /dev/null <<<healthy
[[ $(grep -c '^request ' "$LOG") == 2 ]]
grep -q 'api-1' <(tail -2 "$LOG" | head -1)
grep -q 'worker-2' <(tail -1 "$LOG")
absent test-secret
echo "Offline release tests passed."
