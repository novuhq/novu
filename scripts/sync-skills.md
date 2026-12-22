# Syncing agent skills into the docs site

The Novu agent skills live in their own source-of-truth repository,
[`novuhq/skills`](https://github.com/novuhq/skills), and are published to AI agents
via `npx skills add novuhq/skills`. The Mintlify docs site (built from this
monorepo's [`docs/`](../docs) folder) also serves them at `/skill.md` and
`/.well-known/skills/*`.

To serve custom skills, Mintlify reads `docs/.mintlify/skills/<name>/SKILL.md`.
Because Mintlify **does not initialise git submodules** at build time, and only
resolves symlinks **within the same repo**, the skills must exist as real,
committed files. We therefore vendor them with an automated sync instead of a
submodule or symlink.

## How it works

- [`scripts/sync-skills.sh`](./sync-skills.sh) shallow-clones `novuhq/skills`,
  validates each `SKILL.md` has the YAML frontmatter Mintlify requires
  (`name` + `description`), and mirrors the valid skills into
  `docs/.mintlify/skills/` (removing any skill that no longer exists upstream).
- [`.github/workflows/sync-skills.yml`](../.github/workflows/sync-skills.yml)
  runs the script and opens/updates a PR whenever the vendored copy drifts.

> Do not edit `docs/.mintlify/skills/` by hand — it is regenerated on every sync.

### Run locally

```bash
scripts/sync-skills.sh
# Override the source ref or destination if needed:
SKILLS_REF=main DEST_DIR=docs/.mintlify/skills scripts/sync-skills.sh
# Fail the run if any skill is missing required frontmatter:
STRICT=true scripts/sync-skills.sh
```

## Triggers

The workflow runs on:

- `schedule` — a daily safety-net sync.
- `workflow_dispatch` — manual runs, with optional `ref` (source branch/tag/sha)
  and `base` (PR base branch) inputs.
- `repository_dispatch` (event type `skills-updated`) — for near-instant sync
  fired by `novuhq/skills` on push to `main`.

### Optional: instant sync from `novuhq/skills`

By default the daily schedule keeps things in sync. For instant updates, add the
following workflow to the **`novuhq/skills`** repository so a push to `main`
notifies this repo to sync. This requires a repo/PAT secret in `novuhq/skills`
(here `NOVU_REPO_DISPATCH_TOKEN`) with `contents: write` (or workflow) access to
`novuhq/novu`:

```yaml
# .github/workflows/notify-docs-sync.yml (in novuhq/skills)
name: Notify docs to sync skills
on:
  push:
    branches: [main]
    paths: ["skills/**"]
jobs:
  notify:
    runs-on: ubuntu-latest
    steps:
      - name: Dispatch sync to novuhq/novu
        env:
          GH_TOKEN: ${{ secrets.NOVU_REPO_DISPATCH_TOKEN }}
        run: |
          gh api repos/novuhq/novu/dispatches \
            -f event_type=skills-updated \
            -F client_payload[ref]="${GITHUB_SHA}"
```

## PR authorship token

The sync workflow pushes its branch and opens its PR with an installation token
from the release GitHub App (`actions/create-github-app-token`), not
`GITHUB_TOKEN`, so the PR triggers the usual pull request CI. It needs:

- A `release-bot` environment (Settings → Environments) whose deployment
  branches are limited to `next` and `main`, with administrator bypass turned
  off. The sync job runs in this environment, and scheduled and
  `repository_dispatch` runs use the default branch (`next`).
- Environment variable `RELEASE_APP_CLIENT_ID`: the App's Client ID.
- No private key. The job gets the token through workload federation: it
  exchanges its GitHub Actions OIDC token (`id-token: write`) for an
  installation token. The App has a workload federation policy that trusts
  `.github/workflows/sync-skills.yml` in `novuhq/novu` on `next`, for the
  `schedule`, `workflow_dispatch` and `repository_dispatch` events.
  `prepare-cloud-release.yaml` and `release-packages.yml` have their own
  policies (`workflow_dispatch` only, on `next` and on `main`).
- The App installed on `novuhq/novu` with **Contents** and **Pull requests**
  set to Read and write.

## Known issue: skills missing frontmatter

Mintlify requires custom skill files to begin with YAML frontmatter containing
`name` and `description`. Any skill that fails this check is **skipped** by the
sync (and listed in the job summary) so one malformed skill never blocks the
rest. As of this writing, `connect-agent/SKILL.md` in `novuhq/skills` has no
frontmatter and is skipped — fix it upstream in `novuhq/skills` to include it.
