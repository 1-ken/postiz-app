# Postiz production deploy (Dokploy + Vercel + Cloudflare R2)

Step-by-step guide matching how Sidecar was deployed (database first, then apps).  
**Backend + orchestrator + Temporal + databases** live on Dokploy. **Frontend** lives on Vercel. **Media** lives on Cloudflare R2.

**Do not build the backend or orchestrator on the VPS.** Dokploy should pull a finished image, the same way Temporal does. A GitHub/Dockerfile deploy compiles on the server and takes the better part of an hour. Follow [../ci-builder/SETUP.md](../ci-builder/SETUP.md) Step 4: provider **Docker**, images `ghcr.io/<builder>/postiz-backend:latest` and `ghcr.io/<builder>/postiz-orchestrator:latest`.

Assumes Sidecar (`sidecar-api`, `sidecar-worker`, Postgres, `google.json` file mounts) is already on the same Dokploy project / `dokploy-network`.

Replace `example.com` with your domain everywhere.

## Critical domain rule

`app.` and `api.` **must** share the same registrable domain (e.g. `app.yourdomain.com` + `api.yourdomain.com`). Auth cookies will not work on a bare `*.vercel.app` URL.

| Host | Where | Purpose |
|------|--------|---------|
| `app.example.com` | Vercel | Next.js frontend |
| `api.example.com` | Dokploy `postiz-backend` | Nest API (port 3000) |
| `media.fuelhull.com` | Cloudflare R2 | Public media |
| (internal) | Dokploy | `postiz-postgres`, `postiz-redis`, `temporal`, `postiz-orchestrator`, sidecar |

Env templates:

- [postiz.env.example](./postiz.env.example) — Dokploy backend + orchestrator
- [frontend.vercel.env.example](./frontend.vercel.env.example) — Vercel
- Temporal compose: [../../docker-compose.temporal.yaml](../../docker-compose.temporal.yaml)
- Sidecar prod env: [../../../sidecar/deploy/dokploy/sidecar.env.example](../../../sidecar/deploy/dokploy/sidecar.env.example)

---

## Step 0 — Checklist before you click

1. DNS plan: `app.`, `api.`, `media.` on your domain.
2. Generate and store:
   - `JWT_SECRET` (32+ random characters)
   - `SIDECAR_SERVICE_TOKEN` — **must match** the token already on sidecar
3. Confirm Postiz services will join the **same** Dokploy network as sidecar (usually `dokploy-network`) so names like `sidecar-api` and `postiz-backend` resolve.

---

## Step 1 — Cloudflare R2 (media)

### 1.1 Select the bucket

For an existing deployment, reuse the bucket that serves `media.applawn.com` and keep that domain connected. For a new deployment, create a bucket as follows.

1. Cloudflare Dashboard → **R2 Object Storage** → **Create bucket**.
2. Name: e.g. `postiz-media`.
3. Create the bucket.

### 1.2 Public custom domain

1. Open the bucket → **Settings** → **Custom Domains**.
2. Connect `media.fuelhull.com` (follow Cloudflare DNS prompts).
3. Wait until the domain status is active. Public object URLs will look like `https://media.fuelhull.com/...`.
4. Test a known image and video over HTTPS before switching services. Use the same URL without a trailing slash on the backend, orchestrator and Vercel. No database rewrite is needed.

### 1.3 API token

1. R2 overview → **Manage R2 API Tokens** → **Create API token**.
2. Permissions: **Object Read & Write** (limit to `postiz-media` if offered).
3. Save permanently:
   - Cloudflare **Account ID** (R2 overview sidebar)
   - **Access Key ID**
   - **Secret Access Key**

### 1.4 CORS

Bucket → **Settings** → **CORS policy** → edit to allow your Vercel origin:

```json
[
  {
    "AllowedOrigins": ["https://app.example.com"],
    "AllowedMethods": ["GET", "PUT", "POST", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

You will paste these into Dokploy / Vercel in later steps:

| Env var | Value |
|---------|--------|
| `STORAGE_PROVIDER` | `cloudflare` |
| `CLOUDFLARE_ACCOUNT_ID` | from R2 overview |
| `CLOUDFLARE_ACCESS_KEY` | Access Key ID |
| `CLOUDFLARE_SECRET_ACCESS_KEY` | Secret Access Key |
| `CLOUDFLARE_BUCKETNAME` | `postiz-media` |
| `CLOUDFLARE_BUCKET_URL` | `https://media.fuelhull.com` |
| `CLOUDFLARE_REGION` | `auto` |

---

## Step 2 — Dokploy databases

Same pattern as Sidecar: **create data stores before apps**. Same Dokploy project as Sidecar.

### 2.1 Postgres 17 — `postiz-postgres`

1. Dokploy → create a **PostgreSQL 17** database (or Postgres service).
2. Prefer App Name / hostname: `postiz-postgres`.
3. Do **not** publish a public domain.
4. Create database + user + password.
5. Save connection string, e.g.:

```text
postgresql://postiz:YOUR_PASSWORD@postiz-postgres:5432/postiz
```

Use the **exact** internal hostname Dokploy shows if it differs.

### 2.2 Redis 7 — `postiz-redis`

1. Create a **Redis 7** service named `postiz-redis`.
2. Do **not** publish publicly.
3. Save URL matching Dokploy auth, e.g.:

```text
redis://default:YOUR_PASSWORD@postiz-redis:6379
```

**Order so far:** R2 ready → `postiz-postgres` → `postiz-redis`.

---

## Step 3 — Temporal (Dokploy Compose)

Scheduling / publishing needs Temporal at `temporal:7233`.

1. Dokploy → **Create** → **Docker Compose**.
2. Source: your `postiz-app` repository / branch used for production.
3. Compose file path: `./docker-compose.temporal.yaml`.
4. Environment:

```text
TEMPORAL_DB_PASSWORD=<strong-random-password>
TEMPORAL_DB_USER=temporal
```

5. Confirm the compose joins `dokploy-network` with alias **`temporal`** (already in the file).
6. Deploy and wait until healthy.
7. Optional: Temporal UI with `COMPOSE_PROFILES=ui` and basic auth on port 8080 — **not required** for posting.

This compose uses **Postgres SQL visibility only** (no Elasticsearch).

The compose also runs a one-shot `temporal-init` service. It removes the unused default search attributes (`CustomStringField`, `CustomTextField`) that `temporalio/auto-setup` creates. SQL visibility allows only 3 custom Text attributes, and Postiz needs two more. `temporal-init` is idempotent and exits after it finishes, so it showing as "exited (0)" is normal. The backend also repairs this itself on startup, so no VPS terminal work is needed.

---

## Step 4 — Dokploy application: `postiz-backend`

Set `DISABLE_AI=true` on the backend, orchestrator and Vercel and redeploy them together to turn off Copilot and post generation. Existing AI-dependent RSS rules skip execution while disabled. Manual posts and non-AI rules continue to run. Unset the flag to restore the previous behavior.

Same idea as `sidecar-api`: Dockerfile app + public HTTPS domain + env.

### 4.1 Create the app

1. Dokploy → **Application** → Build type **Dockerfile**.
2. Dockerfile path: `apps/backend/Dockerfile`.
3. Build context: `.` (repository root).
4. App / service name: **`postiz-backend`** (other services call this hostname).
5. Attach to `dokploy-network`.
6. Build machine should have **~8 GB RAM** (or build in CI and deploy a registry image).

### 4.2 Environment

Paste and fill [postiz.env.example](./postiz.env.example). Minimum required:

```text
MAIN_URL=https://app.example.com
FRONTEND_URL=https://app.example.com
NEXT_PUBLIC_BACKEND_URL=https://api.example.com
BACKEND_INTERNAL_URL=http://postiz-backend:3000

JWT_SECRET=<your-long-secret>
DATABASE_URL=postgresql://postiz:PASSWORD@postiz-postgres:5432/postiz
REDIS_URL=redis://default:PASSWORD@postiz-redis:6379
TEMPORAL_ADDRESS=temporal:7233
TEMPORAL_NAMESPACE=default
IS_GENERAL=true
DISABLE_REGISTRATION=false
API_LIMIT=30
NX_ADD_PLUGINS=false
RUN_DB_PUSH=true

STORAGE_PROVIDER=cloudflare
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_ACCESS_KEY=
CLOUDFLARE_SECRET_ACCESS_KEY=
CLOUDFLARE_BUCKETNAME=postiz-media
CLOUDFLARE_BUCKET_URL=https://media.fuelhull.com
DISABLE_AI=true
CLOUDFLARE_REGION=auto

SIDECAR_BASE_URL=http://sidecar-api:8000/api/v1
SIDECAR_SERVICE_TOKEN=<same-as-sidecar>
```

Add only the social provider keys you use.

Notes:

- `RUN_DB_PUSH=true` makes the backend run Prisma `db push` on start (see `var/docker/backend-entrypoint.sh`).
- `SIDECAR_BASE_URL` must use your real Sidecar API service name on the Dokploy network.

### 4.3 Domain

1. Domain: `api.example.com` → container port **3000**.
2. Enable HTTPS / Let’s Encrypt.
3. Deploy.
4. Check logs: Prisma OK, Nest listening. Probe `https://api.example.com`.

---

## Step 5 — Dokploy application: `postiz-orchestrator`

Same idea as `sidecar-worker`: internal worker, **no** public domain.

1. Application → Dockerfile `apps/orchestrator/Dockerfile`, context `.`.
2. App name: **`postiz-orchestrator`**.
3. Same env as backend, except set `RUN_DB_PUSH=false` (or omit; orchestrator ignores it).
4. Same `dokploy-network`. No domain.
5. Deploy **after** Temporal + `postiz-backend` are healthy.
6. Logs should show Temporal worker connected to `temporal:7233`.

**Dokploy deploy order:**

1. `postiz-postgres` + `postiz-redis`
2. Temporal compose
3. `postiz-backend`
4. `postiz-orchestrator`

---

## Step 6 — Vercel frontend

1. Vercel → Import the `postiz-app` project.
2. **Root Directory:** `apps/frontend`.
3. Enable **Include source files outside of the Root Directory** (monorepo).
4. Node.js version: **22.x**.
5. Install / build: use repo [`apps/frontend/vercel.json`](../../apps/frontend/vercel.json) (already sets monorepo `pnpm` install + frontend build).
6. Environment variables — from [frontend.vercel.env.example](./frontend.vercel.env.example):

```text
MAIN_URL=https://app.example.com
FRONTEND_URL=https://app.example.com
NEXT_PUBLIC_BACKEND_URL=https://api.example.com
BACKEND_INTERNAL_URL=https://api.example.com
IS_GENERAL=true
STORAGE_PROVIDER=cloudflare
CLOUDFLARE_BUCKET_URL=https://media.fuelhull.com
DISABLE_AI=true
```

`NEXT_PUBLIC_*` are inlined at **build** time. Changing them requires a **redeploy**.

7. Add custom domain `app.example.com`.
8. Deploy and open the site.

---

## Step 7 — Wire Sidecar to production Postiz

Update **both** `sidecar-api` and `sidecar-worker` on Dokploy (then redeploy both).

Recommended internal URL (same network — preferred):

```text
POSTIZ_BASE_URL=http://postiz-backend:3000/public/v1
POSTIZ_UI_URL=https://app.example.com
POSTIZ_API_KEY=<paste-after-creating-in-Postiz-UI>
SIDECAR_SERVICE_TOKEN=<same-as-postiz-backend>
GOOGLE_CREDENTIALS_FILE=/run/secrets/google.json
```

Keep your existing **File Mount** of the Google service-account JSON to `/run/secrets/google.json` on both Sidecar apps.

How to get `POSTIZ_API_KEY`:

1. Log in at `https://app.example.com`.
2. Open Settings → Agents (or API keys) and copy the organization **Public API key**.
3. Set it on both Sidecar apps and redeploy.

---

## Step 8 — Cutover checks

1. Register / log in on `https://app.example.com`. Confirm the auth cookie is on `.example.com`.
2. Upload an image; the URL should be under `https://media.fuelhull.com/...`.
3. Settings → **Brand Automation** is visible.
4. Connect a channel (Bluesky is simplest), schedule a post a few minutes out; confirm orchestrator / Temporal activity in logs.
5. Sidecar health:

```bash
curl -sS https://sidecar.example.com/api/v1/health
curl -sS https://sidecar.example.com/api/v1/ready
```

6. For each social provider you enable, set OAuth redirect URI to:

```text
https://app.example.com/integrations/social/<provider>
```

---

## Troubleshooting

### Backend returns 502 and never listens

Check the backend logs. If you see:

```text
Unable to create search attributes: cannot have more than 3 search attribute of type Text
```

Temporal still has its default Text search attributes. Normally `temporal-init` and the backend fix this automatically. If you are on an older deploy, run once on the VPS (use your Temporal container name), then force-restart the backend service:

```bash
docker exec <temporal-container> temporal operator search-attribute remove \
  --namespace default --name CustomStringField --name CustomTextField --yes
docker service update --force <backend-service>
```

---

## What not to deploy in this architecture

- Do **not** use the all-in-one local `docker-compose.yaml` / `postiz` image for this split deploy.
- Do **not** require Spotlight, Temporal UI, or Elasticsearch.
- Local `./run.sh` (Mode B) is for WSL / laptop only.

---

## Quick order summary

1. Cloudflare R2 bucket + API token + CORS + `media.` domain  
2. Dokploy `postiz-postgres` + `postiz-redis`  
3. Dokploy Temporal (`docker-compose.temporal.yaml`)  
4. Dokploy `postiz-backend` + `api.` domain  
5. Dokploy `postiz-orchestrator`  
6. Vercel frontend + `app.` domain  
7. Point Sidecar at Postiz (`POSTIZ_BASE_URL` + `POSTIZ_API_KEY`); smoke-test  
