# AI instructions and verified answers for "Contoso Media - Tuned"

`deploy/deploy.py --with-sample` applies the **AI instructions** automatically.
**Verified answers** are an optional manual step (see the end of this page).

- **AI instructions** (Prep data for AI > Add AI instructions) are stored in the
  model definition as `linguisticMetadata.CustomInstructions` in
  `definition/cultures/en-US.tmdl`. `sample/build_model.py` copies
  `model/tuned-culture-en-US.tmdl` (captured from the service) into the Tuned
  model, together with the synonyms Copilot uses.
- **Verified answers** are not stored in the model or report definition, so they
  cannot be deployed from source. The Power BI MCP `GetSemanticModelSchema` tool
  returns them (`schema.VerifiedAnswers`) along with `schema.CustomInstructions`.

Every claim in the instructions below is checked against the model and the
generated data. This is the stored text (1,395 characters):

```
Contoso Media is a streaming and advertising company. Data covers January 2024 to
November 2026 (the latest date is 30 November 2026).

TERMINOLOGY
- "Revenue", "sales" or "turnover" without a qualifier means [Net Revenue]
  (table 'Subscription Billing'). Use [Gross Revenue] only when the user says
  gross, list price, or before discounts and refunds.
- [Net Revenue] is subscription revenue only. Advertising revenue is the
  separate measure [Ad Revenue] in 'Viewing Activity'. "Total revenue" or
  "all revenue" means [Net Revenue] + [Ad Revenue].
- "Subscribers" or "customers" means [Active Customers].
- "Peak season" or "busy season" means October to December, that is
  Date[Quarter] = "Q4". "Peak season by year" means Q4 of each year.

TIME
- Resolve relative dates against the data, not the calendar: "this year" is
  2026, "last year" is 2025, "last quarter" is Q3 2026 (the last complete
  quarter). Q4 2026 is incomplete because data ends on 30 November 2026.

LIMITS
- Streams, Hours Watched, Completion Rate, Ad Impressions, Ad Revenue and Ad CPM
  live in 'Viewing Activity', which relates only to Date, Title and Region. They
  cannot be split by Plan, by customer attributes (age band, acquisition
  channel) or by Promo Type. Say so instead of guessing.
- Revenue measures in 'Subscription Billing' can be split by Date, Region, Plan,
  Customer attributes and Promo Type.
```

## Verified answers (optional, manual)

To add them, create a report on the Tuned model with the three visuals below.
Select each visual, then choose **More options > Set up a verified answer
(preview)**, add the trigger phrases and apply the filter shown. The stored
filter is what Power BI keeps; the MCP `GetSemanticModelSchema` tool shows it.

| Visual | Stored filter | Trigger phrases |
|---|---|---|
| Card: Net revenue last quarter (Q3 2026), $270K | `'Date'[Year Quarter] in ('2026 Q3')` | What was net revenue last quarter? · Net revenue last quarter · Revenue last quarter · How much net revenue did we make last quarter? · Net revenue for the most recent complete quarter |
| Table: Gross and net subscription revenue 2025, $820,907 / $751,308 | `'Date'[Year] in (2025L)` | In 2025, what were gross and net subscription revenue? · Gross and net revenue for 2025 · 2025 gross vs net revenue |
| Column chart: Net revenue in peak season (Q4) by year | `'Date'[Quarter] in ('Q4')` | What was net revenue during peak season by year? · Peak season net revenue by year · Net revenue in Q4 each year · How much revenue did we make in peak season each year? |

Some phrases are the same as test-case prompts, which makes those cases easier.
The test variants were deliberately not added, so they check semantic matching.
The simple and negative cases have no verified answer. Only the instructions and
descriptions affect them. Without verified answers, the sample still shows the
effect of descriptions, synonyms and AI instructions.
