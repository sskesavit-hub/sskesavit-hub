# Setup (2 minutes)

1. Create a **public** repo named exactly like your username (e.g. `yourname/yourname`).
2. Upload everything in this folder (keep `.github/`, `scripts/`, `assets/`).
3. Repo → **Settings → Actions → General → Workflow permissions** → choose **Read and write permissions** → Save.
4. Repo → **Actions → Update profile → Run workflow**.

It then refreshes every 6 hours. The username is read from the repo owner, so nothing is hardcoded.

Optional overrides (edit `.github/workflows/update.yml`): PROFILE_NAME, PROFILE_BIO, PROJECT_COUNT.
Local test: `PROFILE_USERNAME=yourname GITHUB_TOKEN=ghp_xxx node scripts/generate.mjs`
