#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "$0")"
SECONDS=0

die() { echo "Error: $*" >&2; exit 1; }
usage() {
  echo "Usage: ./deploy.sh backend|orchestrator|all [--build-only|--push-only|--rollback <12-char-sha>] [--dry-run]"
}
case ${1:-} in
  backend|orchestrator) services=("$1") ;;
  all) services=(backend orchestrator) ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
shift
mode=deploy
dry=false
while (($#)); do
  case $1 in
    --dry-run) dry=true ;;
    --build-only|--push-only|--rollback)
      [[ $mode == deploy ]] || die "Choose only one release mode."
      mode=${1#--}
      if [[ $mode == rollback ]]; then
        [[ ${2:-} =~ ^[0-9a-f]{12}$ ]] || die "Supply the 12-character lowercase release SHA."
        tag=$2
        shift
      fi ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

# Read literal settings only. Never source production files or execute config.
GHCR_USERNAME=1-ken
GHCR_REGISTRY=ghcr.io
DOCKER_PLATFORM=linux/amd64
DOKPLOY_URL='' DOKPLOY_API_KEY='' DOKPLOY_BACKEND_APP_ID='' DOKPLOY_ORCHESTRATOR_APP_ID=''
if [[ -f .env.deploy ]]; then
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    case $line in
      ''|'#'*) continue ;;
      GHCR_USERNAME=*|GHCR_REGISTRY=*|DOCKER_PLATFORM=*|DOKPLOY_URL=*|DOKPLOY_API_KEY=*|DOKPLOY_BACKEND_APP_ID=*|DOKPLOY_ORCHESTRATOR_APP_ID=*)
        printf -v "${line%%=*}" '%s' "${line#*=}" ;;
      *) die "Invalid .env.deploy entry. See .env.deploy.example." ;;
    esac
  done < .env.deploy
fi
[[ $GHCR_REGISTRY == ghcr.io && $GHCR_USERNAME =~ ^[a-z0-9-]+$ ]] || die "Expected ghcr.io and a lowercase GitHub owner."
[[ $DOCKER_PLATFORM == linux/amd64 ]] || die "Expected linux/amd64."
base="$GHCR_REGISTRY/$GHCR_USERNAME/postiz"
declare -A ids=([backend]="$DOKPLOY_BACKEND_APP_ID" [orchestrator]="$DOKPLOY_ORCHESTRATOR_APP_ID")
deploy=false
if [[ $mode == deploy || $mode == rollback ]]; then deploy=true; fi
if [[ $mode != rollback ]]; then
  commit=$(git rev-parse --verify HEAD)
  tag=${commit:0:12}
fi
if $dry; then
  echo "Dry run ($mode, $DOCKER_PLATFORM). Credentials and connectivity are not checked."
  for service in "${services[@]}"; do
    image="$base-$service"
    case $mode in
      build-only) echo "Build apps/$service/Dockerfile and load $image:local" ;;
      rollback) echo "Verify $image:$tag and restore $image:latest" ;;
      *) echo "Build apps/$service/Dockerfile, push $image:$tag and promote to :latest" ;;
    esac
  done
  if $deploy; then
    echo "Request Dokploy deployment for ${services[*]} in order."
    if ((${#services[@]} == 2)); then echo "Wait for backend health confirmation between requests."; fi
  fi
  exit 0
fi

exec 9>"$(git rev-parse --git-path postiz-release.lock)"
flock -n 9 || die "Another local release is running."
if [[ $mode == deploy || $mode == push-only ]]; then
  changes=$(git status --porcelain --untracked-files=normal)
  [[ -z $changes ]] || die "Commit or stash pending changes before publishing. Use --build-only for local tests."
fi
if $deploy; then
  command -v curl >/dev/null || die "Install curl."
  DOKPLOY_URL=${DOKPLOY_URL%/}
  [[ $DOKPLOY_URL =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ && $DOKPLOY_API_KEY =~ ^[[:graph:]]+$ ]] ||
    die "Set DOKPLOY_URL (HTTPS origin) and DOKPLOY_API_KEY in .env.deploy."
  for service in "${services[@]}"; do
    [[ ${ids[$service]} =~ ^[a-zA-Z0-9_-]+$ ]] || die "Set the $service application ID in .env.deploy."
  done
  if ((${#services[@]} == 2)); then
    [[ ${ids[backend]} != "${ids[orchestrator]}" ]] || die "Set distinct application IDs."
    [[ -t 0 ]] || die "Deploying both services requires an interactive terminal."
  fi
fi
docker buildx version >/dev/null && docker info >/dev/null || die "Check Docker Desktop and WSL integration with ./deploy/setup.sh."

# Resolve registry digests so promotion never rebuilds an image.
digest_of() {
  local manifest digest
  manifest=$(docker buildx imagetools inspect "$1") || die "Cannot inspect $1. Check registry access and tag."
  digest=$(awk '$1 == "Digest:" {print $2; exit}' <<<"$manifest")
  digest=${digest%$'\r'}
  [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]] || die "No registry digest for $1."
  echo "$digest"
}

declare -A digests
for service in "${services[@]}"; do
  image="$base-$service"
  if [[ $mode != rollback ]]; then
    start=$SECONDS
    args=(--platform "$DOCKER_PLATFORM" -f "apps/$service/Dockerfile")
    if [[ $mode == build-only ]]; then
      args+=(--load -t "$image:local")
    else
      args+=(--push -t "$image:$tag")
    fi
    docker buildx build "${args[@]}" . || die "$service build failed. Check Docker output and GHCR login."
    echo "$service build completed in $((SECONDS-start))s."
    if [[ $mode == build-only ]]; then continue; fi
  fi
  digests[$service]=$(digest_of "$image:$tag")
  echo "Verified $image:$tag (${digests[$service]})"
done

if [[ $mode != build-only ]]; then
  for service in "${services[@]}"; do
    image="$base-$service"
    docker buildx imagetools create --prefer-index=false -t "$image:latest" "$image@${digests[$service]}" ||
      die "Could not promote $image. Check latest tags before retrying."
    latest=$(digest_of "$image:latest")
    [[ $latest == "${digests[$service]}" ]] || die "Digest mismatch for $image:latest. Deployment stopped."
    echo "Published $image:latest from :$tag"
  done
fi

request_deploy() {
  local service=$1 status
  # Pass credentials via stdin. Suppress API response bodies and redirects.
  status=$(printf 'x-api-key: %s\n' "$DOKPLOY_API_KEY" |
    curl -q -sS --connect-timeout 10 --max-time 60 -o /dev/null -w '%{http_code}' \
      -H @- -H 'Content-Type: application/json' \
      --data "{\"applicationId\":\"${ids[$service]}\"}" "$DOKPLOY_URL/api/application.deploy") ||
    die "Dokploy request failed. Check deployments before retrying."
  [[ $status == 2[0-9][0-9] ]] || die "Dokploy returned HTTP $status for $service. Check API access and app ID."
  echo "Dokploy accepted $service deployment. Verify rollout and health in Dokploy."
}

if $deploy; then
  for service in "${services[@]}"; do
    if [[ $service == orchestrator && ${#services[@]} == 2 ]]; then
      read -r -p "Check the new backend deployment, Prisma logs and API. Type healthy to deploy orchestrator: " answer ||
        die "No confirmation. Orchestrator deployment skipped."
      [[ $answer == healthy ]] || die "Orchestrator deployment skipped. Its latest tag is already updated."
    fi
    request_deploy "$service"
  done
fi
echo "Finished $mode in ${SECONDS}s."
