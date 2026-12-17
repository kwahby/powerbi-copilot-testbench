"""Generate the TMDL definition of the Contoso Media Direct Lake semantic model in two variants.

baseline: deliberately minimal metadata (no descriptions, synonyms or AI instructions).
tuned:    same tables, columns, measures and relationships (names are identical so the same reference DAX
          works against both) plus descriptions on tables, columns and measures, and the "Prep data for AI"
          settings that live in the model definition:
          - AI instructions and synonyms are stored in the en-US culture (linguisticMetadata, including
            CustomInstructions). model/tuned-culture-en-US.tmdl was captured from the service with
            getDefinition after applying Prep data for AI; build() copies it into the tuned definition.
          - Verified answers are stored by the service outside the item definition, so they cannot be
            deployed from source. model/tuned-ai-instructions.md describes how to add them by hand.

deploy/deploy.py --with-sample calls build(); to write a definition folder on its own:
  python sample/build_model.py --workspace-id <id> --lakehouse-id <id> --variant tuned --out <folder>
"""

import argparse
import json
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
TUNED_CULTURE = HERE / "model" / "tuned-culture-en-US.tmdl"

VARIANTS = {
    "baseline": {"database": "Contoso_Media_Baseline", "displayName": "Contoso Media - Baseline"},
    "tuned": {"database": "Contoso_Media_Tuned", "displayName": "Contoso Media - Tuned"},
}

# Descriptions front-load the disambiguation because Copilot only reads roughly the first 200 characters.
DESCRIPTIONS = {
    ("Date",): "Calendar table for all time filtering and grouping by year, quarter, month and day. Covers 2024-2026. Q4 (Oct-Dec) is the peak season.",
    ("Date", "Date"): "Calendar date. Use for day-level filtering and trends.",
    ("Date", "Year"): "Calendar year (2024, 2025, 2026).",
    ("Date", "Quarter"): "Calendar quarter label Q1-Q4 (Q1 Jan-Mar, Q2 Apr-Jun, Q3 Jul-Sep, Q4 Oct-Dec). Combine with Year; use Year Quarter for a specific quarter.",
    ("Date", "Year Quarter"): "Calendar year and quarter together, for example 2026 Q3. Use for 'last quarter' and quarter-over-quarter trends.",
    ("Date", "Month"): "Month name (Jan-Dec). Combine with Year; use Year Month for a specific month.",
    ("Date", "Year Month"): "Calendar year and month together, for example 2026-03. Use for monthly trends.",
    ("Date", "Day of Week"): "Day name (Mon-Sun). Use for weekday patterns.",
    ("Date", "Is Weekend"): "True for Saturday and Sunday.",
    ("Region",): "Geography for subscribers and viewing: 12 countries grouped into 4 sales regions.",
    ("Region", "Country"): "Country name, for example United States, Germany, Japan.",
    ("Region", "Region"): "Sales region: North America, Europe, Asia Pacific or Latin America. Each country belongs to one region.",
    ("Plan",): "Subscription plan tiers: Basic with Ads, Standard and Premium. Relates to billing only, not to viewing.",
    ("Plan", "Plan Name"): "Subscription plan name: Basic with Ads, Standard or Premium.",
    ("Plan", "Has Ads"): "True if the plan is ad-supported (Basic with Ads).",
    ("Plan", "Video Quality"): "Maximum streaming video quality of the plan.",
    ("Plan", "Monthly List Price"): "Monthly list price of the plan in USD before discounts. A plan attribute, not revenue; for revenue use Net Revenue.",
    ("Customer",): "Subscribers, one row per customer. Relates to billing only, not to viewing.",
    ("Customer", "Customer ID"): "Business identifier of the subscriber. Use Active Customers to count subscribers.",
    ("Customer", "Signup Date"): "Date the customer first subscribed.",
    ("Customer", "Signup Year"): "Year the customer first subscribed. Use for cohort analysis.",
    ("Customer", "Age Band"): "Age group of the customer: 18-24, 25-34, 35-44, 45-54 or 55+.",
    ("Customer", "Acquisition Channel"): "Marketing channel that brought in the customer: Organic, Search, Paid Social, Referral or Partner Bundle.",
    ("Title",): "Catalog of movies, series and other content with genre and origin. Relates to viewing only, not to billing.",
    ("Title", "Title Name"): "Name of the movie, series or show. Use for top titles by Streams or Hours Watched.",
    ("Title", "Content Type"): "Format of the title: Movie, Series, Documentary, Reality, Kids & Family or Live Sports.",
    ("Title", "Genre"): "Genre of the title, for example Drama, Comedy, Sci-Fi, Crime.",
    ("Title", "Origin"): "Original (produced by the company) or Licensed (acquired from third parties).",
    ("Title", "Release Date"): "Date the title was released on the service.",
    ("Title", "Release Year"): "Year the title was released on the service.",
    ("Title", "Maturity Rating"): "Age rating of the title, for example PG, PG-13, R, TV-MA.",
    ("Title", "Original Language"): "Original language of the title.",
    ("Subscription Billing",): "Monthly subscription billing, one row per customer per billing month. Source of Net Revenue, Gross Revenue, Discounts, Refunds and Active Customers. No ad revenue.",
    ("Subscription Billing", "Promo Type"): "Promotion applied to the billing: None, Introductory, Retention or Partner Bundle.",
    ("Subscription Billing", "Gross Revenue"): "Subscription list-price billings before discounts and refunds, in USD. Use only when asked for gross, list or before-discount revenue. For plain 'revenue' use Net Revenue. Excludes ad revenue.",
    ("Subscription Billing", "Discounts"): "Total promotional discounts given on subscription billings, in USD.",
    ("Subscription Billing", "Refunds"): "Total refunds issued on subscription billings, in USD.",
    ("Subscription Billing", "Net Revenue"): "Subscription revenue after discounts and refunds (Gross Revenue - Discounts - Refunds), in USD. Default measure for 'revenue'. Excludes ad revenue, which is the separate Ad Revenue measure.",
    ("Subscription Billing", "Active Customers"): "Number of distinct paying subscribers billed in the selected period.",
    ("Subscription Billing", "Billed Subscriptions"): "Number of subscription billing transactions (customer-months) in the period. Not the same as Active Customers.",
    ("Subscription Billing", "ARPU"): "Average revenue per user: Net Revenue divided by Active Customers, in USD.",
    ("Subscription Billing", "Discount Rate"): "Share of Gross Revenue given away as discounts (Discounts / Gross Revenue).",
    ("Viewing Activity",): "Daily viewing by title and region. Source of Streams, Hours Watched, Completion Rate, Ad Impressions and Ad Revenue. No subscription revenue; no plan or customer link.",
    ("Viewing Activity", "Streams"): "Number of playback sessions (streams) started. The measure for 'views', 'plays' and 'viewing volume'.",
    ("Viewing Activity", "Completion Rate"): "Share of streams watched to completion (completed streams / Streams).",
    ("Viewing Activity", "Hours Watched"): "Total viewing time in hours.",
    ("Viewing Activity", "Ad Impressions"): "Number of advertisements served during viewing.",
    ("Viewing Activity", "Ad Revenue"): "Advertising revenue in USD earned from ad impressions. Separate from subscription Net Revenue and not included in it.",
    ("Viewing Activity", "Ad CPM"): "Ad revenue per 1,000 ad impressions, in USD (Ad Revenue / Ad Impressions x 1000).",
}


def quoted(name):
    return "'" + name.replace("'", "''") + "'"


def doc(desc, indent):
    return [f"{indent}/// {desc}"] if desc else []


def column(name, source, kind, hidden=False, is_key=False, fmt=None, sort_by=None, category=None, desc=None):
    lines = doc(desc, "\t") + [f"\tcolumn {quoted(name)}", f"\t\tdataType: {kind}"]
    if fmt:
        lines.append(f"\t\tformatString: {fmt}")
    if hidden:
        lines.append("\t\tisHidden")
    if is_key:
        lines.append("\t\tisKey")
    if category:
        lines.append(f"\t\tdataCategory: {category}")
    if sort_by:
        lines.append(f"\t\tsortByColumn: {quoted(sort_by)}")
    lines += ["\t\tsummarizeBy: none", f"\t\tsourceColumn: {source}"]
    return "\n".join(lines)


def measure(name, expression, fmt, desc=None):
    lines = doc(desc, "\t") + [f"\tmeasure {quoted(name)} = ```"]
    lines.extend("\t\t\t" + line for line in expression.strip().splitlines())
    lines += ["\t\t\t```", f"\t\tformatString: {fmt}"]
    return "\n".join(lines)


def build(workspace_id, lakehouse_id, out_root, variant="baseline"):
    tuned = variant == "tuned"
    definition = out_root / "definition"
    (definition / "tables").mkdir(parents=True, exist_ok=True)
    tables = {}

    def add(name, entity, cols, measures=(), date_table=False):
        tables[name] = (entity, cols, measures, date_table)

    # column tuple: (name, source, type, kwargs)
    def c(name, source, kind, **kw):
        return (name, source, kind, kw)

    add("Date", "dim_date", [
        c("Date", "date", "dateTime", is_key=True, fmt="yyyy-MM-dd"),
        c("Year", "year", "int64", fmt="0"),
        c("Quarter Number", "quarter_number", "int64", hidden=True),
        c("Quarter", "quarter", "string", sort_by="Quarter Number"),
        c("Year Quarter", "year_quarter", "string"),
        c("Month Number", "month_number", "int64", hidden=True),
        c("Month", "month", "string", sort_by="Month Number"),
        c("Year Month", "year_month", "string"),
        c("Day of Week Number", "day_of_week_number", "int64", hidden=True),
        c("Day of Week", "day_of_week", "string", sort_by="Day of Week Number"),
        c("Is Weekend", "is_weekend", "boolean"),
    ], date_table=True)

    add("Region", "dim_region", [
        c("Region Key", "region_key", "int64", hidden=True, is_key=True),
        c("Country", "country", "string"),
        c("Region", "region", "string"),
    ])

    add("Plan", "dim_plan", [
        c("Plan Key", "plan_key", "int64", hidden=True, is_key=True),
        c("Plan Name", "plan_name", "string"),
        c("Has Ads", "has_ads", "boolean"),
        c("Video Quality", "video_quality", "string"),
        c("Monthly List Price", "monthly_list_price", "double", fmt="$#,##0.00"),
    ])

    add("Customer", "dim_customer", [
        c("Customer Key", "customer_key", "int64", hidden=True, is_key=True),
        c("Customer ID", "customer_id", "string"),
        c("Signup Date", "signup_date", "dateTime", fmt="yyyy-MM-dd"),
        c("Signup Year", "signup_year", "int64", fmt="0"),
        c("Age Band", "age_band", "string"),
        c("Acquisition Channel", "acquisition_channel", "string"),
    ])

    add("Title", "dim_title", [
        c("Title Key", "title_key", "int64", hidden=True, is_key=True),
        c("Title Name", "title_name", "string"),
        c("Content Type", "content_type", "string"),
        c("Genre", "genre", "string"),
        c("Origin", "origin", "string"),
        c("Release Date", "release_date", "dateTime", fmt="yyyy-MM-dd"),
        c("Release Year", "release_year", "int64", fmt="0"),
        c("Maturity Rating", "maturity_rating", "string"),
        c("Original Language", "original_language", "string"),
    ])

    add("Subscription Billing", "fact_subscription_billing", [
        c("Billing ID", "billing_id", "int64", hidden=True, is_key=True),
        c("Billing Date", "billing_date", "dateTime", hidden=True, fmt="yyyy-MM-dd"),
        c("Customer Key", "customer_key", "int64", hidden=True),
        c("Plan Key", "plan_key", "int64", hidden=True),
        c("Region Key", "region_key", "int64", hidden=True),
        c("Gross Amount", "gross_amount", "double", hidden=True, fmt="$#,##0.00"),
        c("Discount Amount", "discount_amount", "double", hidden=True, fmt="$#,##0.00"),
        c("Refund Amount", "refund_amount", "double", hidden=True, fmt="$#,##0.00"),
        c("Promo Type", "promo_type", "string"),
    ], measures=[
        ("Gross Revenue", "SUM('Subscription Billing'[Gross Amount])", "$#,##0"),
        ("Discounts", "SUM('Subscription Billing'[Discount Amount])", "$#,##0"),
        ("Refunds", "SUM('Subscription Billing'[Refund Amount])", "$#,##0"),
        ("Net Revenue", "[Gross Revenue] - [Discounts] - [Refunds]", "$#,##0"),
        ("Active Customers", "DISTINCTCOUNT('Subscription Billing'[Customer Key])", "#,##0"),
        ("Billed Subscriptions", "COUNTROWS('Subscription Billing')", "#,##0"),
        ("ARPU", "DIVIDE([Net Revenue], [Active Customers])", "$#,##0.00"),
        ("Discount Rate", "DIVIDE([Discounts], [Gross Revenue])", "0.0%"),
    ])

    add("Viewing Activity", "fact_viewing_daily", [
        c("Viewing Date", "viewing_date", "dateTime", hidden=True, fmt="yyyy-MM-dd"),
        c("Title Key", "title_key", "int64", hidden=True),
        c("Region Key", "region_key", "int64", hidden=True),
        c("Stream Count", "streams", "int64", hidden=True),
        c("Completed Stream Count", "completed_streams", "int64", hidden=True),
        c("Minutes Watched", "minutes_watched", "int64", hidden=True),
        c("Ad Impression Count", "ad_impressions", "int64", hidden=True),
        c("Ad Revenue Amount", "ad_revenue", "double", hidden=True, fmt="$#,##0.00"),
    ], measures=[
        ("Streams", "SUM('Viewing Activity'[Stream Count])", "#,##0"),
        ("Completion Rate", "DIVIDE(SUM('Viewing Activity'[Completed Stream Count]), [Streams])", "0.0%"),
        ("Hours Watched", "DIVIDE(SUM('Viewing Activity'[Minutes Watched]), 60)", "#,##0"),
        ("Ad Impressions", "SUM('Viewing Activity'[Ad Impression Count])", "#,##0"),
        ("Ad Revenue", "SUM('Viewing Activity'[Ad Revenue Amount])", "$#,##0"),
        ("Ad CPM", "DIVIDE([Ad Revenue], [Ad Impressions]) * 1000", "$#,##0.00"),
    ])

    for name, (entity, cols, measures, date_table) in tables.items():
        lines = (doc(DESCRIPTIONS.get((name,)), "") if tuned else []) + [f"table {quoted(name)}"]
        if date_table:
            lines.append("\tdataCategory: Time")
        for item in measures:
            desc = DESCRIPTIONS.get((name, item[0])) if tuned else None
            lines += ["", measure(*item, desc=desc)]
        for cname, source, kind, kw in cols:
            desc = DESCRIPTIONS.get((name, cname)) if tuned else None
            lines += ["", column(cname, source, kind, desc=desc, **kw)]
        lines += ["", f"\tpartition {quoted(name)} = entity", "\t\tmode: directLake", "\t\tsource",
                  f"\t\t\tentityName: {entity}", "\t\t\texpressionSource: DL_Lakehouse"]
        (definition / "tables" / f"{name}.tmdl").write_text("\n".join(lines) + "\n", encoding="utf-8")

    relationships = []

    def relate(fact, fk, dim, pk, date_only=False):
        lines = [f"relationship {quoted(f'{fact} to {dim}')}", "\tfromCardinality: many", "\ttoCardinality: one",
                 "\tcrossFilteringBehavior: oneDirection", f"\tfromColumn: {quoted(fact)}.{quoted(fk)}",
                 f"\ttoColumn: {quoted(dim)}.{quoted(pk)}"]
        if date_only:
            lines.append("\tjoinOnDateBehavior: datePartOnly")
        relationships.append("\n".join(lines))

    relate("Subscription Billing", "Billing Date", "Date", "Date", date_only=True)
    relate("Subscription Billing", "Customer Key", "Customer", "Customer Key")
    relate("Subscription Billing", "Plan Key", "Plan", "Plan Key")
    relate("Subscription Billing", "Region Key", "Region", "Region Key")
    relate("Viewing Activity", "Viewing Date", "Date", "Date", date_only=True)
    relate("Viewing Activity", "Title Key", "Title", "Title Key")
    relate("Viewing Activity", "Region Key", "Region", "Region Key")
    (definition / "relationships.tmdl").write_text("\n\n".join(relationships) + "\n", encoding="utf-8")

    uri = f"https://onelake.dfs.fabric.microsoft.com/{workspace_id}/{lakehouse_id}"
    (definition / "expressions.tmdl").write_text(
        f'expression DL_Lakehouse = AzureStorage.DataLake("{uri}", [HierarchicalNavigation=true])\n', encoding="utf-8")

    refs = "\n".join(f"ref table {quoted(name)}" for name in tables)
    if tuned:
        (definition / "cultures").mkdir(exist_ok=True)
        shutil.copyfile(TUNED_CULTURE, definition / "cultures" / "en-US.tmdl")
        refs += "\n\nref cultureInfo en-US"
    (definition / "model.tmdl").write_text(
        "model Model\n\tculture: en-US\n\tdefaultPowerBIDataSourceVersion: powerBI_V3\n"
        "\tsourceQueryCulture: en-US\n\tdiscourageImplicitMeasures\n\n" + refs + "\n", encoding="utf-8")
    (definition / "database.tmdl").write_text(
        f"database {VARIANTS[variant]['database']}\n\tcompatibilityLevel: 1702\n\tcompatibilityMode: powerBI\n",
        encoding="utf-8")
    (out_root / "definition.pbism").write_text(json.dumps({
        "$schema": "https://developer.microsoft.com/json-schemas/fabric/item/semanticModel/definitionProperties/1.0.0/schema.json",
        "version": "4.2", "settings": {"qnaEnabled": True},
    }, indent=2) + "\n", encoding="utf-8")

    return {"variant": variant, "tables": len(tables), "relationships": len(relationships),
            "measures": sum(len(t[2]) for t in tables.values()),
            "descriptions": sum(p.read_text(encoding="utf-8").count("/// ") for p in definition.rglob("*.tmdl")),
            "definition": str(out_root)}


def main():
    parser = argparse.ArgumentParser(description="Write the TMDL definition of a Contoso Media sample model.")
    parser.add_argument("--workspace-id", required=True)
    parser.add_argument("--lakehouse-id", required=True)
    parser.add_argument("--variant", choices=sorted(VARIANTS), required=True)
    parser.add_argument("--out", type=Path, help="definition folder (default: sample/out/<variant>.SemanticModel)")
    args = parser.parse_args()
    root = args.out or HERE / "out" / f"{args.variant}.SemanticModel"
    print(json.dumps(build(args.workspace_id, args.lakehouse_id, root, args.variant)))


if __name__ == "__main__":
    main()
