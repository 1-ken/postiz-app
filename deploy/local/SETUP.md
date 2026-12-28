# Publish Postiz from WSL and deploy with Dokploy

Use Docker Desktop on the PC for builds. Dokploy pulls private images from GHCR. The local script calls [Dokploy's deployment API](https://docs.dokploy.com/docs/core/auto-deploy) directly. Disable any separate automatic redeploy triggers for these two applications so a registry push cannot bypass the health check. The external GitHub Actions relay is manual only.

## 1. Prepare the PC

Confirm the VPS reports `x86_64` for `uname -m`. These builds target Linux AMD64.
Start Docker Desktop with WSL integration enabled for this distribution. Use a current Buildx with `imagetools create --prefer-index=false`, Bash, Git, curl and flock.

```bash
cd /home/h/social/postiz-app
./deploy/setup.sh
./deploy.sh all --dry-run
```

Setup creates a private `.env.deploy` if missing and restricts the production files to the current user. It preserves existing contents. If Docker reports a WSL socket error, confirm `docker info` and `docker buildx version` work in the same WSL terminal before continuing.

Create two [GitHub classic tokens](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) as `1-ken`. Use [write:packages](https://github.com/settings/tokens/new?scopes=write:packages) locally and a separate `read:packages` token in Dokploy. Enter the publisher token at the password prompt.

```bash
docker login ghcr.io -u 1-ken
git status --short
./deploy.sh all --push-only
```

Commit the intended release first. Publishing requires a clean checkout, including untracked files. Both images use the current checkout regardless of branch. Each build reuses the local BuildKit cache. Check GitHub Packages for both private packages with `latest` and the printed 12-character commit tag. Record the last known working tags before each upgrade. Publishing the same commit again can replace its tags.

## 2. Configure Dokploy once

Back up PostgreSQL and verify that you can restore it before starting the backend. Its entrypoint runs Prisma db push when `RUN_DB_PUSH=true`.

For each existing application select **Docker Image**. Set the registry to `ghcr.io`, username to `1-ken`, and password to the pull token. Preserve existing domain, network, storage and service settings. Keep PostgreSQL, Redis, Temporal and Sidecar running.

| Application | Docker image | Internal port | Import in Environment |
|---|---|---|---|
| postiz-backend | `ghcr.io/1-ken/postiz-backend:latest` | 3000 | `.env.prod.backend` |
| postiz-orchestrator | `ghcr.io/1-ken/postiz-orchestrator:latest` | 3002 | `.env.prod.orchastrator` |

The orchestrator filename uses the existing spelling. Review each file against the application's current variables before saving. Keep database synchronization enabled only for the backend. The script never reads these files or synchronizes later edits. Update Dokploy manually when variables change. Keep the orchestrator internal.

Deploy the backend in Dokploy. Confirm the new image pulled, Prisma completed, and the API responds normally. Then deploy the orchestrator and confirm the worker connects to Temporal. See [service configuration](../dokploy/DEPLOY.md) for details.

## 3. Enable scripted releases

Create a Dokploy API token in profile settings with access to both applications. Obtain each applicationId from the application URL or the authenticated `GET /api/project.all` response. Edit the ignored `.env.deploy` locally. Set `DOKPLOY_URL` to the HTTPS origin without `/api`, then set `DOKPLOY_API_KEY`, `DOKPLOY_BACKEND_APP_ID` and `DOKPLOY_ORCHESTRATOR_APP_ID`. Use literal values without quotes. Never commit or share this file.

```bash
./deploy.sh backend
./deploy.sh orchestrator
./deploy.sh all
```

Use one command per release. For `all`, both commit tags are verified before updating either latest tag. Both latest tags are verified before the first API request. Check the new backend rollout and logs in Dokploy, then type `healthy` to continue. A successful API request means Dokploy accepted the deployment. Verify the running image and application health after each rollout.

- `--dry-run` previews operations without Docker, network calls or credential checks.
- `--build-only` loads a local `:local` image and allows uncommitted changes.
- `--push-only` publishes both tags for each selected service without contacting Dokploy.
- `./deploy/local/test.sh` exercises the release flow offline with fake Docker and curl in an isolated Git repository.

## 4. Recover or roll back

Avoid concurrent publishers. Tag changes across two packages are sequential. If promotion fails midway or you stop at the health prompt, inspect both latest tags and Dokploy's deployments before retrying. A timeout may mean a rollout is already underway. If the backend is healthy and the orchestrator image was already promoted, deploy the orchestrator directly in Dokploy.

To restore a previously published version, substitute its 12-character tag below. For `all`, the tag must exist for both images.

```bash
./deploy.sh backend --rollback abcdef123456
./deploy.sh orchestrator --rollback abcdef123456
./deploy.sh all --rollback abcdef123456 --dry-run
```

Rollback retags the registry image as latest and requests a deployment without building. It does not undo database changes. Check schema compatibility and the backup before rolling back a backend with database synchronization enabled.
