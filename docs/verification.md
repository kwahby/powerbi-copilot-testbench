# Verification and release gate

## Current status

**Verification level: one live deployment in a demo tenant plus offline checks;
not yet certified for general use.**

On 8 December 2026 a clean clone of an earlier revision (before the sample was
renamed Contoso Media and the custom npm registry file was removed) was deployed
to a new workspace on a paid Fabric capacity and exercised through the checklist
below, using `--with-sample --catalog all --poll always`. Verified live:

- The deployment created the app and its SQL database, both notebooks, the
  sample lakehouse (seven tables) and two Direct Lake models; refreshes
  completed, both models had identical calculations and relationships, and
  only the Tuned model had AI instructions. Notebook SQL settings pointed at the
  new database.
- The catalog listed every accessible workspace's models (68 models in 31
  workspaces in that tenant), not just the deployment workspace.
- All eight sample expected-answer checks passed, and raw totals matched the
  documented values on both models.
- One wording and one attempt per model were run through the real queue:
  Baseline 1/1 and Tuned 1/1 passed. This is a smoke test of the generated-query
  path, **not** a measurement of how much preparing a model for AI helps.
- Case create/edit/delete, expected-answer invalidation and re-check, wording
  preservation and JSON export/import worked through the app's real data
  operations against the authenticated service. Individual form buttons were not
  clicked, only rendering was inspected in Fabric.
- After the runner stopped on its idle timeout, the five-minute scheduled poller
  woke it and processed a queued request (about 4.4 minutes after queueing).
- Redeploying over a running poller is refused. Redeploying after it stopped
  updated the app and notebooks and preserved all projects, cases, runs and
  results.

Found and fixed during that run: Fabric rejects 100 time slots in a weekly
schedule (`InvalidConfiguration`) although its documentation says 100; the
default `business-hours` schedule used 100 and so failed. It now uses at most 99
(a 99 and a 22 slot schedule). The configuration check was verified against the
service, but the default schedule was **not** re-created end to end afterwards.

**Not verified:** a live run after the latest changes (Contoso rename, schedule
fix, removal of the npm registry override); the default business-hours schedule
firing; a full 144-attempt sample run or any prep-quality comparison in this
repository; behavior in another tenant, region or capacity size; and GitHub
Actions (CI has not yet run on GitHub-hosted runners, which is also the first
check of `npm ci` against the public npm registry). Do not label this release
"end-to-end verified" until the procedure below has passed on the current
revision.

Offline CI covers the app's type checks, lint, unit tests and production build;
runner/scorer checks; mocked deployment failure cases; generated sample data
and equivalent model calculations; and tracked-file hygiene.
CI does not sign in, allocate capacity, call Copilot or delete Fabric resources.

## Fresh deployment acceptance

Use a new empty workspace and a clean clone. Obtain approval before resuming or
using paid capacity. Keep existing demo/customer workspaces untouched.

1. Follow the root README prerequisites and "Deploy in 5 steps" from the clone using a
   new name such as `copilot-testbench-verify`, `--with-sample`, `--catalog all`
   and an explicitly selected active capacity/tenant.
2. Inspect the returned workspace: one app and its SQL database, two notebooks,
   one sample lakehouse with seven tables, and two semantic models.
   Confirm deployed notebook SQL settings match this new database.
3. Inspect sample models: both use this workspace/lakehouse; both have the same
   calculations and relationships; only Tuned has descriptions and its culture/
   AI instructions. Refresh must finish successfully for the **submitted**
   refresh request, not just an earlier successful refresh.
4. Open the app through its Fabric item URL and sign in. Confirm it does not
   refer to the original tenant, database or models.
5. Refresh the workspace list. Confirm models in more than one accessible
   workspace are listed where such workspaces exist. A selected model should
   still undergo a schema/permission check.
6. Create the sample project. Wait for schema and expected-answer checks.
   Review their status and confirm the project contains eight cases.
7. Select one simple case, main wording only, one repeat, **both models**.
   Queue the run and record its request/run IDs. Confirm progress updates and
   one stored generated-query result per model. Compare actual numeric results
   to reference DAX. A genuine Copilot failure is not automatically a deployment
   failure, but authentication/queue/reference errors must be resolved.
8. Add/edit/delete a disposable case; save/import should queue expected-answer
   checks. Export/import JSON and inspect the preserved prompts, DAX and options.
   Add a suggested wording and verify it becomes a new variant rather than
   rewriting the original.
9. After the runner sleeps, queue a harmless catalog refresh and confirm the
   scheduled poller wakes it. Read back schedule owner, enabled state, interval,
   time zone and expiry. Verify both split schedules if using business hours.
10. Disable schedules, let active jobs finish, then redeploy without
    `--with-sample`. Confirm no duplicate app/notebooks are created and existing
    test records and sample models remain available.

Record the commit SHA, tool versions, time, tenant/region/capacity SKU, item
counts, reference totals, request status and any deviations in a private local
verification record. Keep tenant IDs, result data and receipts out of public
source. `verification-output/` is ignored for this purpose.

## Cleanup

Delete **only** the temporary verification workspace after checking its identity
and contents. Confirm it is no longer listed. If capacity was temporarily
resumed for this check, pause it again and verify its state.
Never delete or change an existing workspace to make the check pass.

Once every step is complete, update this page with an honest verification
summary and commit SHA. Keep any limitations and skipped checks explicit.
