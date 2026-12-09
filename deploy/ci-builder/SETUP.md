# Separate GitHub Actions Builder Setup Guide

This setup offloads Docker image builds for `postiz-backend` and `postiz-orchestrator` (`linux/amd64`) to a **separate GitHub account/repository**. Pushes to `1-ken/postiz-app` (`main`) trigger a 5-second relay workflow that dispatches the build to the builder repo, which pushes prebuilt images to GHCR so Dokploy deploys in seconds without building on the VPS.

## Files involved

- **In `1-ken/postiz-app` (already in this repo):**
  - `.github/workflows/trigger-docker-build.yml` — tiny relay workflow.
  - `apps/backend/Dockerfile` & `apps/orchestrator/Dockerfile` — layer-cached so `pnpm install` is skipped on source-only edits.
- **In your separate builder repo (copy from here):**
  - `deploy/ci-builder/.github/workflows/build-postiz.yml` → place at `.github/workflows/build-postiz.yml` in the builder repo.

---

## Step 1 — Create the separate builder repository

On your **builder GitHub account** (e.g., `builder-acct`):

1. Create a new repository, e.g. `builder-acct/postiz-builder` (can be **private** or **public** — note public repos get unlimited free Actions minutes, private repos get 2,000 free minutes/month).
2. Add `.github/workflows/build-postiz.yml` by copying `deploy/ci-builder/.github/workflows/build-postiz.yml` into that repo on its default branch (`main`).
3. In the builder repo go to **Settings → Actions → General → Workflow permissions** and confirm **Read and write permissions** is enabled (or rely on the workflow's `packages: write` permission).

---

## Step 2 — Create the two Personal Access Tokens (PATs)

You need two fine-grained PATs — one on each account.

### 2A. `SOURCE_REPO_TOKEN` (created on `1-ken` account)

Allows the builder repo to clone private `1-ken/postiz-app`:

1. Logged into **`1-ken`**: GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Repository access:** Only select repositories → `1-ken/postiz-app`.
3. **Repository permissions:**
   - **Contents:** `Read-only`
4. Generate and copy the token.

Add it to the **builder repo** (`builder-acct/postiz-builder`):
- **Settings → Secrets and variables → Actions → Secrets → New repository secret**
  - Name: `SOURCE_REPO_TOKEN`
  - Value: *(token from 2A)*
- *(Optional)* Under **Variables**, set `SOURCE_REPO` if your source repo is not `1-ken/postiz-app` (defaults to `1-ken/postiz-app`).

### 2B. `BUILDER_DISPATCH_TOKEN` (created on `builder-acct` account)

Allows `1-ken/postiz-app` to trigger `repository_dispatch` on the builder repo:

1. Logged into **`builder-acct`**: GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Repository access:** Only select repositories → `builder-acct/postiz-builder`.
3. **Repository permissions:**
   - **Contents:** `Read and write` *(required by GitHub's `repository_dispatch` API)*
4. Generate and copy the token.

Add these to **`1-ken/postiz-app`**:
- **Settings → Secrets and variables → Actions → Secrets → New repository secret**
  - Name: `BUILDER_DISPATCH_TOKEN`
  - Value: *(token from 2B)*
- **Settings → Secrets and variables → Actions → Variables → New repository variable**
  - Name: `BUILDER_REPO`
  - Value: `builder-acct/postiz-builder` *(replace with your real owner/repo)*

---

## Step 3 — Run your first manual build

Before touching Dokploy, verify the images build and publish:

1. Open `builder-acct/postiz-builder` → **Actions → Build Postiz Images → Run workflow**.
2. Keep `ref: main` and `service: all`, click **Run workflow**.
3. Wait for both `backend` and `orchestrator` jobs to turn green.
   - First run populates the GHA BuildKit cache (~5–8 min).
   - Subsequent code-only runs reuse the cached `pnpm install` layer (~2–3 min).
4. Check `builder-acct` → **Packages**. You should see:
   - `ghcr.io/<builder-acct>/postiz-backend:latest`
   - `ghcr.io/<builder-acct>/postiz-orchestrator:latest`

---

## Step 4 — Switch Dokploy to pull from GHCR

Do this for both **`postiz-backend`** and **`postiz-orchestrator`** in Dokploy (keep all your existing Environment variables, Domains, and Networks unchanged).

### 4A. Create a GHCR pull token (if the packages are private)

On **`builder-acct`**:
1. GitHub → **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)**.
   *(Classic token with `read:packages` is required for GHCR pulls; fine-grained PATs do not yet support GHCR package scopes.)*
2. Check **`read:packages`** only, generate, and copy.

*(Alternatively, you can open each package under `builder-acct` → Packages → Package settings → Change visibility to Public, in which case Dokploy needs no pull credentials.)*

### 4B. Configure `postiz-backend` in Dokploy

1. Open your `postiz-backend` application → **General → Provider**.
2. Switch provider from **GitHub** to **Docker**.
3. Fill in:
   - **Docker Image:** `ghcr.io/<builder-acct>/postiz-backend:latest` *(all lowercase)*
   - **Registry URL:** `ghcr.io`
   - **Username:** `<builder-acct>` *(leave blank if package is public)*
   - **Password:** *(the `read:packages` classic PAT from 4A; leave blank if public)*
4. Click **Save**, then **Deploy**. It should pull and start in ~20–30 seconds.

### 4C. Configure `postiz-orchestrator` in Dokploy

Same steps, with:
- **Docker Image:** `ghcr.io/<builder-acct>/postiz-orchestrator:latest`
- Same Registry URL / Username / Password.
- **Save** → **Deploy**.

---

## Step 5 — Optional: Auto-redeploy Dokploy after every build

To make pushes to `1-ken/postiz-app` automatically redeploy Dokploy once the new image finishes pushing:

1. In Dokploy, open `postiz-backend` → **Deployments** (or **General → Webhook URL**) and copy the **Webhook URL**.
2. Do the same for `postiz-orchestrator`.
3. In `builder-acct/postiz-builder` → **Settings → Secrets and variables → Actions → Secrets**, add:
   - `DOKPLOY_BACKEND_WEBHOOK` = *(backend webhook URL)*
   - `DOKPLOY_ORCHESTRATOR_WEBHOOK` = *(orchestrator webhook URL)*

Now pushing a backend or orchestrator change to `1-ken/postiz-app` (`main`) will:
1. Trigger the 5-second relay in `1-ken/postiz-app`.
2. Build and push the updated `linux/amd64` image(s) on `builder-acct`.
3. Call Dokploy's webhook to pull `:latest` and restart the container.

---

## Troubleshooting

- **`403` / `404` on `repository_dispatch`:** Check that `BUILDER_REPO` is `owner/repo` (no `https://`) and `BUILDER_DISPATCH_TOKEN` has **Contents: Read and write** on that exact repo.
- **`Repository not found` during checkout in builder:** Check `SOURCE_REPO_TOKEN` has **Contents: Read-only** on `1-ken/postiz-app` and hasn't expired.
- **Dokploy `unauthorized` pulling image:** Make sure the Docker image name is completely lowercase and the password is a **classic** PAT with `read:packages` (or set the GHCR package visibility to Public).
- **Building a non-`main` branch:** Run **Actions → Build Postiz Images → Run workflow** in the builder repo and type your branch name (e.g. `hama`) in the `ref` field.
