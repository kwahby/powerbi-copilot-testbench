# Contoso Media sample

A fictional streaming/subscription and advertising business. The sample is
optional; the generic app can test any pair of accessible semantic models in
one workspace. No tenant IDs or credentials are required.

## Automated setup

Use `--with-sample` with the root deployment command. It generates Parquet,
uploads it to `Files/raw` in `lh_contoso_media`, loads seven Delta tables, builds
two Direct Lake semantic models and refreshes them:

| Model | Difference |
|---|---|
| Contoso Media - Baseline | Minimal metadata |
| Contoso Media - Tuned | Same calculations/data/relationships, plus descriptions, synonyms and AI instructions |

The deployment builds sample IDs into the app's ignored local configuration.
The **Create the sample project** button only appears when those settings are
present. Creating the project adds eight reviewed sample cases and queues
schema/expected-answer checks; it does not automatically run Copilot prompts.

Re-running `--with-sample` **overwrites sample tables and updates sample model
definitions**, including manual prep edits. Omit the option for a normal app
upgrade. Do not use these sample item names for unrelated production artifacts.

## Data and expected totals

`generate_data.py` uses seed `20261204`. Facts span January 2024 through
November 2026. The Date dimension spans through December 2026; it includes
dates without facts. Fixed dates are part of the test fixture, not deployment
configuration. Relative-date questions use the sample's documented data context,
not today's date.

| Table | Grain |
|---|---|
| dim_date | Calendar day |
| dim_region | Country mapped to a sales region |
| dim_plan | Subscription plan |
| dim_customer | Synthetic subscriber |
| dim_title | Synthetic content title |
| fact_subscription_billing | Customer and billing month |
| fact_viewing_daily | Date, title and country/region key |

| Full-data check | Value |
|---|---:|
| Gross subscription revenue | 2,379,839.11 USD |
| Net subscription revenue | 2,180,101.98 USD |
| Streams | 8,298,838 |
| Distinct billed customers | 14,427 |

Viewing deliberately has **no Plan or Customer relationship**. A request to
break down streams by subscription plan is a negative test: a good answer
explains that the breakdown is unsupported. Do not add a relationship merely
to make that test return numbers.

The eight cases cover customers by plan, gross versus net, revenue by region,
last quarter, "peak season", streams by region/year and the unsupported
breakdown. Each has two additional wordings and three attempts by default.
They live in `app/packages/frontend/src/data/sample-project.json`.

## Optional verified answers

The automated Tuned model includes AI instructions and synonyms from its
checked-in culture definition. Verified answers require an additional manual
step; they are **not** installed by the deployment script.
See [AI instructions and verified answers](model/tuned-ai-instructions.md).
Record whether you added them when comparing results, because prompt overlap
can materially affect the apparent improvement.

## Local generation and checks

After installing `deploy/requirements.txt` from the repository root:

```powershell
python sample\generate_data.py
python tests\test_sample.py
```

The generator writes to ignored `sample/out/` by default; `--out` changes the
destination. The test uses an automatically removed temporary directory and
checks generated totals, model source columns, reference measure names and the
equivalence of both variants' calculations and relationships.
It does not prove that the Fabric APIs will load the output successfully.
