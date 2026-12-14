# Fork Deployment & Guard Notice (`Sci-QH-fork`)

**Important:** The original competition repository (`Sci-QH`) and the `sciqh` (`https://sciqh.vercel.app`) Vercel project are **frozen and untouched**. Pushing to `Sci-QH-fork` must never trigger a deployment to `sciqh.vercel.app`.

## Vercel Automatic Deployment Guard

- `vercel.json` sets `"git": { "deploymentEnabled": false }`, disabling automatic Git-triggered Vercel deployments across all branches in this fork.
- `git.deploymentEnabled: false` blocks automatic Git deployments only — it does **not** block manual Vercel dashboard/CLI deploys or deploy hooks. Never link or deploy this fork to the original `sciqh` Vercel project, and never commit a `.vercel/` directory (`.gitignore` excludes `.vercel/`).

## Separate Fork Deployment Policy (Only With Explicit User Approval)

If `Sci-QH-fork` is ever deployed on its own:
1. Create a **separate** Vercel project connected **only** to `Sci-QH-fork`.
2. Set separate Quran Foundation (QF) and app environment variables directly in the Vercel dashboard only — QF credentials live in Vercel env only and must never appear in the repo, chat, or patches.
3. Only after that separate project is configured and the user explicitly approves may `"git": { "deploymentEnabled": false }` be removed in the fork.
