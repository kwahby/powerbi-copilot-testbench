# Trust boundary and sharing

## Shared runner identity

The web app authenticates users through Fabric/Rayfin. The notebooks do **not**
exchange that sign-in for a delegated Power BI user token. Each notebook runs as
the identity that starts it, or the owner of its schedule. Power BI permissions,
RLS/OLS and any administrator/member exemptions therefore apply to that identity,
not the person who queued the request.

With the default `--catalog all`, any app user can ask the runner to query models
across the ordinary workspaces that identity can access. Query and result data,
model metadata, failure messages and projects are stored in the shared app
database. Entity policies allow authenticated access; there is no per-user or
per-customer row ownership implemented here.

Do not treat a project name, app sign-in, or model picker as tenant isolation.
Use a dedicated least-privilege runner identity and restrict who can access the
app and its database. Use separate deployments for different audiences.
For a narrower catalog, deploy with `--catalog workspace` or explicit workspace
IDs. Restriction changes require the old runner to stop before the new definition
takes effect; refresh the cached catalog afterward.

The deployment is intentionally not a production security boundary for
untrusted users. Adding per-user model access would require a different
authentication and authorization design, not just hiding workspaces in the UI.

## Data sent and retained

The runner sends prompts and selected semantic model schema to Microsoft's
Power BI consumption MCP endpoint, executes the generated/reference DAX, and
stores bounded answer/DAX previews, scores and error details in the app SQL
database. Fabric and Copilot service processing follows the organization's
settings and applicable service terms. This repository does not send prompts
to an additional third-party LLM.

Expected-answer DAX is user supplied. Give app access only to trusted test
authors; limit their intended data and capacity use. Reviews, negative tests,
or a passed score are not a guarantee that a model is safe to expose.

## Before publishing the repository

- Commit source only. Never commit tokens, passwords, real customer prompts,
  run exports, generated Parquet, notebook outputs or deployment receipts.
- Keep `.env*`, `rayfin/.deployments.json`, local function settings, build output,
  caches, virtual environments and generated model definitions ignored.
- Remove tenant-specific redirect URIs that Rayfin appended to `rayfin.yml`.
  The checked-in defaults are localhost development URLs only.
- Run `python tests\check_repository.py`. It checks tracked configuration for
  deployment literals and common credential patterns without printing matches.
  To also search for your own identifiers, set the environment variable
  `TESTBENCH_PRIVATE_TERMS` to a comma-separated list (tenant ID, workspace IDs,
  your e-mail address, customer names) before running it; matches are reported
  by file and line only. Git history is not scanned, so publish from a fresh
  history or inspect it yourself (`git log --all -S "<term>"`).
  It is a hygiene guard, **not** a comprehensive secret/security audit.
- Review `git diff --cached` yourself before the first push. Keep the GitHub
  repository private until your organization's sharing/licensing review is done.

The Contoso Media dataset is synthetic. Preserve upstream license notices in the
app and the generated third-party notices when distributing builds.

## Credential lifecycle

Use Azure CLI and Rayfin sign-in rather than embedding secrets in notebooks.
The deployer checks tenant agreement but cannot prove two separate CLI logins
use the same account; inspect both before deploying. Fabric schedules retain
their owner context, so check that owner after creating or recreating a schedule.
Do not share a personal admin identity as a production runner.

If a credential is accidentally committed, revoke/rotate it and remove it from
history before sharing; adding the file to `.gitignore` is not sufficient.
