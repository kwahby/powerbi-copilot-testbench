# Power BI Copilot Test Bench

Check whether Power BI Copilot gives the **right answers** on your semantic models,
and see how much **Prep data for AI** improves them.

You write business questions together with the answer you know is correct (as DAX).
The test bench asks Copilot those questions on two versions of a semantic model,
compares the results with your expected answers, and shows what passed, what failed
and why.

> **Built with GitHub Copilot.** This repository was created with the help of
> GitHub Copilot and reviewed by a person. It is a reference sample, provided as is,
> not a supported Microsoft product. Review it and test it in a non-production
> workspace before you rely on it. Offline checks run automatically; see
> [Verification](docs/verification.md) for what has been tested live.

## See it in action

The overview shows how many answers Copilot got right on each model, so you can see
the effect of Prep data for AI at a glance. These screenshots use the Contoso Media sample.

![Overview: Baseline model compared with the Tuned model](docs/images/app-overview.png)

Test cases hold each business question and the DAX query that returns the right answer.

![Test cases: business questions with expected DAX answers](docs/images/app-test-cases.png)

Every run is kept, so you can compare runs over time and open the individual answers.

![Runs: requests and results for each full or focused run](docs/images/app-runs.png)

## What you get

- A web app in your Fabric workspace where you create test projects and test cases.
- Two notebooks that run the tests: a **runner** and a small **poller** that starts it.
- An optional sample (a fictional company, **Contoso Media**) with synthetic data and
  two models: **Baseline** and **Tuned** (prepared for AI). Use it to see the tool
  working before pointing it at your own models.

## How it works

```mermaid
flowchart LR
    You[You in the app] -->|questions and expected DAX| DB[(App database)]
    DB --> Runner[Runner notebook]
    Runner -->|asks Copilot| Models[Model A and Model B]
    Runner -->|results| DB
    DB --> You
```

1. **Define** test cases: a question, other ways to ask it, and the expected DAX.
2. **Run** them. Each question is asked several times on both models.
3. **Compare.** Returned tables are compared with your expected answer, with a tolerance
   you choose for numbers. The app shows the generated DAX, timings and failure reasons.

## What you need

| You need | Details |
|---|---|
| A Fabric capacity | Active, with permission to create items in a workspace. The deployment does not create, resume or resize capacity. |
| A Power BI identity | Build permission on the semantic models you want to test. |
| Tenant settings | Fabric Apps, the Power BI MCP endpoint and Copilot enabled for your tenant and region. |
| Tools on your computer | Git, Azure CLI, Node.js 22 or 24, Python 3.12 or later. |

## Deploy in 5 steps (PowerShell)

Use a **new, empty workspace** the first time.

**1. Get the code and install the Python packages**

```powershell
git clone <this-repository-url>
cd <repository-folder>
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r deploy\requirements.txt
```

**2. Sign in to Azure** (use the same tenant and account for every step)

```powershell
$tenantId = "<your-tenant-id>"
az login --tenant $tenantId --allow-no-subscriptions
```

**3. Find your Fabric capacity ID**

```powershell
az rest --resource https://api.fabric.microsoft.com --url https://api.fabric.microsoft.com/v1/capacities --query "value[].{name:displayName,id:id,sku:sku,state:state}" --output table
```

Pick an **Active** capacity and copy its `id`.

**4. Sign in to the Rayfin CLI**

```powershell
Push-Location app
npm ci
npx rayfin login --tenant $tenantId
Pop-Location
```

**5. Deploy**

```powershell
$capacityId = "<your-capacity-id>"
python deploy\deploy.py --workspace "Copilot Test Bench" --capacity-id $capacityId --tenant-id $tenantId --with-sample
```

The script creates the workspace, the app, the notebooks and (because of `--with-sample`)
the Contoso Media models. When it finishes it prints a **Fabric app link**. Open that link.

To test **your own models** instead of the sample, leave out `--with-sample`.
All options are listed in the [deployment reference](docs/deployment.md).

## Your first test

1. Open the app link from the deployment output.
2. Choose **New project**, then **Refresh list**. The first refresh can take a few
   minutes while the runner starts.
3. Pick a workspace and two semantic models. With the sample, choose
   **Contoso Media - Baseline** and **Contoso Media - Tuned**.
4. Add or import test cases, then start with a **small run**.

A full run of the sample sends 144 questions to Copilot, so start small and watch your
capacity usage.

The runner starts at the end of the deployment and stays awake for about 20 minutes after
your last request. After that, a scheduled poller wakes it when work is waiting (weekdays
08:00-18:00 by default; add `--poll always` to the deploy command for around-the-clock
pickup).

## Things to know

- **The runner uses its own identity.** Everyone using the app sees the same model list
  and results, and queries run with the runner's permissions, not each user's. Only share
  the app with people who are allowed to see the same data. Read the
  [security notes](docs/security.md) before sharing.
- **This tests the Power BI MCP endpoint, not the Copilot chat window.** Microsoft
  documents that endpoint as a
  [preview](https://learn.microsoft.com/power-bi/developer/mcp/remote-mcp-server-get-started),
  so the results can differ from the Copilot experience in Power BI, and the endpoint
  can change.
- **Capacity costs money while it runs.** Closing the app does not pause the capacity.
  Pause it yourself when you are done.
- **Suggestions are rule-based.** They are ideas to try, not verified fixes, and they
  never change your models.

## Learn more

| Page | What is in it |
|---|---|
| [Deployment reference](docs/deployment.md) | All options, schedules, local checks, limitations and cost |
| [Running the bench](docs/operations.md) | Daily use, test cases, scoring and troubleshooting |
| [Security notes](docs/security.md) | Who can see what, data retained, sharing checklist |
| [Verification](docs/verification.md) | What has been tested and how to check your own deployment |
| [Sample data](sample/README.md) | The fictional Contoso Media dataset and the two models |

Microsoft documentation:
[Prep data for AI](https://learn.microsoft.com/power-bi/create-reports/copilot-prepare-data-ai),
[Copilot in Fabric](https://learn.microsoft.com/fabric/fundamentals/copilot-enable-fabric),
[Fabric Apps](https://learn.microsoft.com/fabric/apps/overview).

## About this repository

This repository was prepared with the help of **GitHub Copilot**. Contoso is a fictional
company used by Microsoft in examples; the sample data is synthetic and does not
describe a real organization.

Licensed under the [MIT License](LICENSE).
