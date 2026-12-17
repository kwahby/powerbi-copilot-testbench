# Deployment reference

The [README](../README.md) shows the shortest path. This page has the full
option list, how schedules behave, and how to run the local checks.

## Deployment options

Run `python deploy\deploy.py --help` for all options.

| Option | Default / effect |
|---|---|
| `--workspace NAME` / `--workspace-id ID` | Required target. A name is created when missing and `--capacity-id` is supplied. |
| `--capacity-id ID` | Required for a new workspace or an unassigned workspace. A different existing assignment is rejected. |
| `--tenant-id ID` | Defaults to the Azure CLI account's tenant; Rayfin must match it. |
| `--app-name NAME` | `Copilot Test Bench`. One deployment per workspace; notebook names are fixed within it. |
| `--catalog all` | All accessible ordinary workspaces with semantic models. Empty or inaccessible workspaces are not selectable. |
| `--catalog workspace` / `--catalog ID,ID` | Limit the runner's shared model catalog. |
| `--with-sample` | Generate and load Contoso Media data and create/update the two sample models. Optional verified answers remain manual. |
| `--poll business-hours` | Weekdays, every five minutes, 08:00-18:00 inclusive. |
| `--poll always` / `--poll none` | Around-the-clock pickup, or manual runner start only. |
| `--poll-minutes`, `--poll-hours`, `--time-zone` | Change frequency, window and Windows time-zone ID. Windows defaults to its local zone; other systems default to UTC. Pass the zone explicitly for portability. |
| `--no-start-runner` | Skip the initial runner start. Otherwise submission is reported and the app heartbeat confirms readiness. |
| `--skip-app` | Update notebooks and schedules against an existing app database. Does **not** rebuild the frontend or its sample/schedule display settings. |
| `--yes` | Accept Rayfin deployment prompts; does not resume a paused capacity. |

The script discovers the app database and injects its settings into the deployed
notebooks. It also writes ignored, build-time app configuration automatically.
Do not edit the source with your tenant or workspace IDs.

## Schedules and redeploying

Schedules expire after one year; redeploy to renew them. Redeployment replaces
the **poller notebook's** schedules. Pause those schedules and wait for active
runs to finish before upgrading. The script refuses to overwrite active runner
or poller notebooks and does not cancel user work.

Existing items with the app, notebook and sample names are updated, and
`--with-sample` reloads the sample tables. Use a new disposable workspace first.

## Repository layout

| Folder | Contents |
|---|---|
| `app` | React/TypeScript frontend, shared types, SQL entities and Rayfin configuration |
| `notebooks` | Python runner and scheduled queue poller |
| `deploy` | Deployment CLI, pure configuration helpers and pinned Python dependencies |
| `sample` | Deterministic Parquet generator and two equivalent TMDL models |
| `tests` | Runner/scorer, deployment, sample and repository hygiene checks |
| `docs` | Operations, access boundaries and live verification procedure |

## Local checks

```powershell
python tests\test_deploy.py
python tests\test_deploy_runtime.py
python tests\test_runner.py
python tests\test_sample.py
python tests\check_repository.py

Push-Location app
npm ci
npm run typecheck
npm run lint
npm test
npm run build
Pop-Location
```

These checks do not call Copilot, deploy resources, need Fabric credentials or
start a server. CI runs the same checks; a green offline build is **not** a live
deployment certification. For local app development, run `npm run dev` in `app`;
that uses Rayfin's development/authentication flow and may prompt for sign-in.

## Limitations and cost

The sample and its dates are intentionally fixed; environment IDs are not.
Rules for suggestions and table comparisons are heuristics, not semantic proof.
Answer previews are bounded; repeat prompts can be faster because of service
caching or warm-up, and are not guaranteed independent trials. MCP behavior is
not guaranteed identical to the interactive Copilot UI.

The default sample Full run asks 8 cases x 3 wordings x 3 repeats x 2 models =
**144 generated-query attempts**, plus schema, reference-DAX and execution calls.
Fabric notebooks, SQL, storage, Apps and Copilot can consume capacity. Start
small, monitor usage, and pause your capacity explicitly when appropriate.
Turning off the poller or closing the app does **not** stop capacity billing.
