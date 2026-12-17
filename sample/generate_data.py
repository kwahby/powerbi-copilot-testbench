"""Synthetic data for a fictional streaming + advertising company ("Contoso Media").

Star schema written as typed Parquet files (loaded to Lakehouse Delta tables later):
  dim_date, dim_region, dim_plan, dim_customer, dim_title,
  fact_subscription_billing (customer x billing month),
  fact_viewing_daily (date x title x region, incl. ad impressions + ad revenue)

Deterministic (fixed seed). All data is synthetic. deploy/deploy.py --with-sample runs it; to run it
on its own:
  python sample/generate_data.py [--out <folder>]   (default: sample/out)
"""

from __future__ import annotations

import argparse
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

SEED = 20261204
rng = np.random.default_rng(SEED)

START = date(2024, 1, 1)   # first day with facts
END = date(2026, 11, 30)   # last day with facts
DATE_DIM_END = date(2026, 12, 31)
SIGNUP_START = date(2022, 1, 1)
N_SIGNUPS = 16000
_parser = argparse.ArgumentParser(description="Write the Contoso Media sample tables as Parquet files.")
_parser.add_argument("--out", type=Path, default=Path(__file__).parent / "out")
OUT = _parser.parse_args().out
OUT.mkdir(parents=True, exist_ok=True)


def month_starts(first: date, last: date) -> list[date]:
    out, y, m = [], first.year, first.month
    while date(y, m, 1) <= last:
        out.append(date(y, m, 1))
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def month_index(d: date) -> int:
    return (d.year - START.year) * 12 + d.month - START.month


# ---------------------------------------------------------------- dim_region
REGIONS = [
    # country, region, customer weight, price index, ad CPM (USD)
    ("United States", "North America", 30, 1.00, 24.0),
    ("Canada", "North America", 5, 0.95, 18.0),
    ("Mexico", "Latin America", 6, 0.50, 5.0),
    ("Brazil", "Latin America", 8, 0.45, 5.5),
    ("United Kingdom", "Europe", 10, 0.95, 17.0),
    ("Germany", "Europe", 9, 0.90, 15.0),
    ("France", "Europe", 7, 0.90, 13.0),
    ("Spain", "Europe", 4, 0.80, 9.0),
    ("Italy", "Europe", 4, 0.80, 9.0),
    ("Australia", "Asia Pacific", 4, 0.95, 16.0),
    ("Japan", "Asia Pacific", 7, 0.85, 12.0),
    ("India", "Asia Pacific", 6, 0.30, 3.5),
]
R = len(REGIONS)
region_w = np.array([r[2] for r in REGIONS], float)
region_w /= region_w.sum()
price_idx = np.array([r[3] for r in REGIONS])
cpm_region = np.array([r[4] for r in REGIONS])
dim_region = pa.table({
    "region_key": pa.array(range(1, R + 1), pa.int64()),
    "country": [r[0] for r in REGIONS],
    "region": [r[1] for r in REGIONS],
})

# ------------------------------------------------------------------ dim_plan
PLANS = [  # name, has_ads, quality, current list price, price by year
    ("Basic with Ads", True, "HD", {2022: 7.99, 2023: 7.99, 2024: 7.99, 2025: 8.99, 2026: 9.99}),
    ("Standard", False, "HD", {2022: 13.99, 2023: 13.99, 2024: 13.99, 2025: 15.49, 2026: 16.99}),
    ("Premium", False, "4K", {2022: 19.99, 2023: 19.99, 2024: 19.99, 2025: 21.99, 2026: 22.99}),
]
dim_plan = pa.table({
    "plan_key": pa.array([1, 2, 3], pa.int64()),
    "plan_name": [p[0] for p in PLANS],
    "has_ads": [p[1] for p in PLANS],
    "video_quality": [p[2] for p in PLANS],
    "monthly_list_price": [p[3][2026] for p in PLANS],
})

# ------------------------------------------------------------------ dim_date
dates, d = [], date(2024, 1, 1)
while d <= DATE_DIM_END:
    dates.append(d)
    d += timedelta(days=1)
MONTHS_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
dim_date = pa.table({
    "date": pa.array(dates, pa.date32()),
    "year": pa.array([x.year for x in dates], pa.int64()),
    "quarter_number": pa.array([(x.month - 1) // 3 + 1 for x in dates], pa.int64()),
    "quarter": [f"Q{(x.month - 1) // 3 + 1}" for x in dates],
    "year_quarter": [f"{x.year} Q{(x.month - 1) // 3 + 1}" for x in dates],
    "month_number": pa.array([x.month for x in dates], pa.int64()),
    "month": [MONTHS_ABBR[x.month - 1] for x in dates],
    "year_month": [f"{x.year}-{x.month:02d}" for x in dates],
    "day_of_week_number": pa.array([x.weekday() + 1 for x in dates], pa.int64()),
    "day_of_week": [DAYS[x.weekday()] for x in dates],
    "is_weekend": pa.array([x.weekday() >= 5 for x in dates], pa.bool_()),
})
date_index = {x: i for i, x in enumerate(dates)}

# ----------------------------------------------------------------- dim_title
ADJ = ["Silent", "Crimson", "Hollow", "Golden", "Midnight", "Broken", "Distant", "Electric", "Paper", "Glass",
       "Iron", "Velvet", "Northern", "Last", "Hidden", "Burning", "Frozen", "Quiet", "Wild", "Lonely", "Savage",
       "Bright", "Dark", "Forgotten", "Fallen", "Secret", "Final", "Neon", "Scarlet", "Amber"]
NOUN = ["Harbor", "Orchard", "Signal", "Crown", "Garden", "Empire", "Horizon", "Lantern", "Archive", "Compass",
        "Tide", "Station", "Kingdom", "Mirror", "Frontier", "Engine", "Shadow", "Harvest", "Bridge", "Voyage",
        "Citadel", "Meridian", "Cascade", "Atlas", "Embers", "Eclipse", "Thunder", "Valley", "Covenant", "Witness"]
PLACE = ["Lisbon", "Osaka", "Marseille", "Austin", "Dublin", "Valencia", "Cape Town", "Vancouver", "Naples", "Pune"]
SPORTS = ["Contoso Sunday Football", "Contoso Prime Basketball", "Grand Court Tennis Live", "Continental Cup Soccer",
          "Ice Line Hockey Night", "Apex Motorsport Live", "Premier Rugby Weekend", "Fairway Golf Classic",
          "Diamond Park Baseball", "Winter Peaks Skiing", "Velocity Cycling Tour", "Harbor Sailing Cup",
          "Arena Boxing Night", "Marathon World Series", "Summer Track Championship"]
GENRES = {
    "Series": ["Drama", "Comedy", "Thriller", "Sci-Fi", "Crime", "Fantasy", "Romance"],
    "Movie": ["Action", "Comedy", "Drama", "Horror", "Thriller", "Sci-Fi", "Romance"],
    "Documentary": ["Nature", "True Crime", "History", "Music", "Science"],
    "Reality": ["Competition", "Dating", "Lifestyle"],
    "Kids & Family": ["Animation", "Adventure", "Educational"],
    "Live Sports": ["Sports"],
}
COUNTS = {"Series": 40, "Movie": 45, "Documentary": 15, "Reality": 10, "Kids & Family": 15, "Live Sports": 15}
RATINGS = {"Series": ["TV-MA", "TV-14", "TV-14", "TV-PG"], "Movie": ["R", "PG-13", "PG-13", "PG"],
           "Documentary": ["TV-14", "TV-PG", "TV-MA"], "Reality": ["TV-14", "TV-PG"],
           "Kids & Family": ["TV-Y7", "TV-G", "TV-Y"], "Live Sports": ["TV-PG"]}
LANGS = ["English"] * 12 + ["Spanish", "German", "French", "Japanese", "Hindi", "Portuguese", "Italian"]
LANG_HOME = {"Spanish": ["Spain", "Mexico"], "German": ["Germany"], "French": ["France"], "Japanese": ["Japan"],
             "Hindi": ["India"], "Portuguese": ["Brazil"], "Italian": ["Italy"]}


def make_name(ctype: str, used: set[str]) -> str:
    if ctype == "Live Sports":
        raise RuntimeError
    while True:
        a, n = rng.choice(ADJ), rng.choice(NOUN)
        t = rng.integers(0, 3)
        if ctype == "Series":
            name = [f"The {a} {n}", f"{n} of the {a}", f"{a} {n}"][t]
        elif ctype == "Movie":
            name = [f"{a} {n}", f"{n} Rising", f"Return to {n}"][t]
        elif ctype == "Documentary":
            name = [f"Inside the {n}", f"{n}: The Untold Story", f"Chasing the {a} {n}"][t]
        elif ctype == "Reality":
            name = [f"{n} Island", f"{rng.choice(PLACE)} Real Estate", f"Race to the {n}"][t]
        else:
            name = [f"Captain Pip and the {n}", f"{a} Friends of {n} Cove", f"Little {n} Adventures"][t]
        if name not in used:
            used.add(name)
            return name


titles = []
used_names: set[str] = set()
for ctype, n in COUNTS.items():
    for i in range(n):
        name = SPORTS[i] if ctype == "Live Sports" else make_name(ctype, used_names)
        is_original = ctype == "Live Sports" or rng.random() < 0.6
        # release (availability on the service)
        if is_original:
            lo, hi = date(2022, 6, 1), date(2026, 10, 15)
        else:
            lo, hi = date(2023, 1, 1), date(2026, 9, 15)
        if ctype == "Live Sports":
            lo, hi = date(2022, 6, 1), date(2023, 12, 1)  # sports are on the platform from the start
        release = lo + timedelta(days=int(rng.integers(0, (hi - lo).days)))
        lang = str(rng.choice(LANGS)) if ctype != "Live Sports" else "English"
        titles.append(dict(
            title_name=name, content_type=ctype, genre=str(rng.choice(GENRES[ctype])),
            origin="Original" if is_original else "Licensed", release_date=release,
            maturity_rating=str(rng.choice(RATINGS[ctype])), original_language=lang))
T = len(titles)
original_idx = [i for i, t in enumerate(titles) if t["origin"] == "Original" and t["content_type"] in ("Series", "Movie")
                and t["release_date"] >= date(2024, 1, 1)]
tentpoles = set(rng.choice(original_idx, size=10, replace=False).tolist())
dim_title = pa.table({
    "title_key": pa.array(range(1, T + 1), pa.int64()),
    "title_name": [t["title_name"] for t in titles],
    "content_type": [t["content_type"] for t in titles],
    "genre": [t["genre"] for t in titles],
    "origin": [t["origin"] for t in titles],
    "release_date": pa.array([t["release_date"] for t in titles], pa.date32()),
    "release_year": pa.array([t["release_date"].year for t in titles], pa.int64()),
    "maturity_rating": [t["maturity_rating"] for t in titles],
    "original_language": [t["original_language"] for t in titles],
})

# -------------------------------------------- customers + subscription billing
CHANNELS = ["Organic", "Paid Social", "Search", "Referral", "Partner Bundle"]
CHANNEL_P = [0.30, 0.22, 0.20, 0.10, 0.18]
AGE_BANDS = ["18-24", "25-34", "35-44", "45-54", "55+"]
AGE_P = [0.17, 0.30, 0.24, 0.16, 0.13]
PLAN_P = [0.35, 0.40, 0.25]
BASE_CHURN = {0: 0.050, 1: 0.034, 2: 0.022}

signup_months = month_starts(SIGNUP_START, END)
sw = []
for i, ms in enumerate(signup_months):
    seas = 1.4 if ms.month in (10, 11, 12) else 0.8 if ms.month in (6, 7, 8) else 1.0
    sw.append((1 + 0.045 * i) * seas)
sw = np.array(sw) / sum(sw)
su_month = rng.choice(len(signup_months), size=N_SIGNUPS, p=sw)
su_day = rng.integers(1, 29, size=N_SIGNUPS)
n_bill_months = month_index(END) + 1  # months Jan 2024 .. Nov 2026

bill = {k: [] for k in ("date", "customer", "plan", "region", "gross", "discount", "refund", "promo")}
cust_rows = []
for c in range(N_SIGNUPS):
    ms = signup_months[su_month[c]]
    day = int(su_day[c])
    region = int(rng.choice(R, p=region_w))
    plan = int(rng.choice(3, p=PLAN_P))
    channel = str(rng.choice(CHANNELS, p=CHANNEL_P))
    age = str(rng.choice(AGE_BANDS, p=AGE_P))
    disc_pct, disc_left, promo = 0.0, 0, "None"
    if channel == "Partner Bundle":
        disc_pct, disc_left, promo = 0.20, 999, "Partner Bundle"
    elif rng.random() < 0.45:
        disc_pct, disc_left, promo = 0.50, 3, "Introductory"
    y, m, tenure = ms.year, ms.month, 0
    emitted = False
    while date(y, m, 1) <= END:
        bd = date(y, m, day)
        if bd > END:
            break
        if bd >= START:
            list_price = PLANS[plan][3][y]
            gross = round(list_price * price_idx[region], 2)
            disc = round(gross * disc_pct, 2) if disc_left > 0 else 0.0
            refund = 0.0
            if rng.random() < 0.012:
                refund = round((gross - disc) * rng.uniform(0.5, 1.0), 2)
            bill["date"].append(bd)
            bill["customer"].append(c)
            bill["plan"].append(plan + 1)
            bill["region"].append(region + 1)
            bill["gross"].append(gross)
            bill["discount"].append(disc)
            bill["refund"].append(refund)
            bill["promo"].append(promo if disc_left > 0 else "None")
            emitted = True
        if disc_left > 0 and promo != "Partner Bundle":
            disc_left -= 1
            if disc_left == 0:
                disc_pct, promo = 0.0, "None"
        elif promo != "Partner Bundle" and tenure >= 3 and rng.random() < 0.015:
            disc_pct, disc_left, promo = 0.30, 3, "Retention"
        # churn / plan change
        hazard = BASE_CHURN[plan] * (1.8 if tenure < 3 else 1.0)
        if rng.random() < hazard:
            break
        if rng.random() < 0.015:
            plan = max(0, min(2, plan + int(rng.choice([-1, 1]))))
        tenure += 1
        m += 1
        if m == 13:
            y, m = y + 1, 1
    if emitted:
        cust_rows.append((c, date(ms.year, ms.month, day), age, channel))

# re-key customers that have at least one billing row
old_to_new = {old: i + 1 for i, (old, *_rest) in enumerate(cust_rows)}
dim_customer = pa.table({
    "customer_key": pa.array(range(1, len(cust_rows) + 1), pa.int64()),
    "customer_id": [f"CUST-{i + 1:06d}" for i in range(len(cust_rows))],
    "signup_date": pa.array([r[1] for r in cust_rows], pa.date32()),
    "signup_year": pa.array([r[1].year for r in cust_rows], pa.int64()),
    "age_band": [r[2] for r in cust_rows],
    "acquisition_channel": [r[3] for r in cust_rows],
})
fact_billing = pa.table({
    "billing_id": pa.array(range(1, len(bill["date"]) + 1), pa.int64()),
    "billing_date": pa.array(bill["date"], pa.date32()),
    "customer_key": pa.array([old_to_new[c] for c in bill["customer"]], pa.int64()),
    "plan_key": pa.array(bill["plan"], pa.int64()),
    "region_key": pa.array(bill["region"], pa.int64()),
    "gross_amount": pa.array(bill["gross"], pa.float64()),
    "discount_amount": pa.array(bill["discount"], pa.float64()),
    "refund_amount": pa.array(bill["refund"], pa.float64()),
    "promo_type": bill["promo"],
})

# active subscribers + ad-tier share per region-month (drives viewing volume)
b_month = np.array([month_index(x) for x in bill["date"]])
b_region = np.array(bill["region"]) - 1
b_plan = np.array(bill["plan"]) - 1
active = np.zeros((R, n_bill_months))
ad_share = np.zeros((R, n_bill_months))
np.add.at(active, (b_region, b_month), 1)
ad_cnt = np.zeros((R, n_bill_months))
np.add.at(ad_cnt, (b_region[b_plan == 0], b_month[b_plan == 0]), 1)
ad_share = np.divide(ad_cnt, active, out=np.zeros_like(active), where=active > 0) * 0.9

# --------------------------------------------------------- fact_viewing_daily
D = (END - START).days + 1
days = [START + timedelta(days=i) for i in range(D)]
rel = np.array([(t["release_date"] - START).days for t in titles])
d_idx = np.arange(D)
age = d_idx[None, :] - rel[:, None]  # T x D
released = age >= 0
base = rng.lognormal(0.0, 0.85, size=T)
is_orig = np.array([t["origin"] == "Original" for t in titles])
ctype = np.array([t["content_type"] for t in titles])
base = base * np.where(is_orig, 1.6, 1.0)
for i in tentpoles:
    base[i] *= 3.0
age_c = np.clip(age, 0, None)
launch = np.where(is_orig[:, None], 1 + 4.0 * np.exp(-age_c / 40.0), 1 + 1.0 * np.exp(-age_c / 20.0))
slow = np.where(is_orig[:, None], np.exp(-age_c / 600.0), np.exp(-age_c / 1200.0))
w = base[:, None] * launch * slow * released
w = np.where((ctype == "Live Sports")[:, None], base[:, None] * 2.0 * np.ones((T, D)), w)
months_arr = np.array([x.month for x in days])
weekend = np.array([x.weekday() >= 5 for x in days])
sports_season = np.isin(months_arr, [9, 10, 11, 12, 1])
kids_season = np.isin(months_arr, [6, 7, 8, 12])
w = w * np.where((ctype == "Live Sports")[:, None], np.where(sports_season, 2.4, 1.0)[None, :], 1.0)
w = w * np.where((ctype == "Kids & Family")[:, None], np.where(kids_season, 1.5, 1.0)[None, :], 1.0)
w = w * np.where(np.isin(ctype, ["Movie", "Live Sports"])[:, None], np.where(weekend, 1.35, 1.0)[None, :], 1.0)
w = w * np.where(np.isin(ctype, ["Series", "Reality"])[:, None], np.where(np.isin(months_arr, [10, 11, 12, 1, 2]), 1.15, 1.0)[None, :], 1.0)

aff = np.ones((T, R))
avail = np.ones((T, R))
country = [r[0] for r in REGIONS]
for i, t in enumerate(titles):
    lang = t["original_language"]
    for r, c in enumerate(country):
        if lang == "English":
            aff[i, r] = 1.2 if c in ("United States", "United Kingdom", "Canada", "Australia") else 1.0
        else:
            aff[i, r] = 2.5 if c in LANG_HOME[lang] else 0.4
    if not is_orig[i] and t["content_type"] != "Live Sports":
        keep = rng.choice(R, size=int(rng.integers(5, 9)), replace=False)
        avail[i, :] = 0
        avail[i, keep] = 1

AVG_MIN = {"Series": 42, "Movie": 96, "Documentary": 55, "Reality": 44, "Kids & Family": 28, "Live Sports": 120}
COMPLETION = {"Series": 0.72, "Movie": 0.78, "Documentary": 0.70, "Reality": 0.66, "Kids & Family": 0.80, "Live Sports": 0.55}
TYPE_CPM = {"Live Sports": 1.6, "Series": 1.1, "Movie": 1.0, "Reality": 0.9, "Kids & Family": 0.7, "Documentary": 0.95}
STREAMS_PER_SUB_DAY = 1.35

rows = {k: [] for k in ("d", "t", "r", "streams")}
for di, day in enumerate(days):
    mi = month_index(day)
    season = 1.2 if day.month in (10, 11, 12) else 1.1 if day.month in (1, 2) else 0.92 if day.month in (6, 7, 8) else 1.0
    wk = 1.25 if day.weekday() >= 5 else 1.0
    for r in range(R):
        lam = active[r, mi] * STREAMS_PER_SUB_DAY * season * wk
        if lam <= 0:
            continue
        p = w[:, di] * aff[:, r] * avail[:, r]
        s = p.sum()
        if s <= 0:
            continue
        counts = rng.multinomial(int(rng.poisson(lam)), p / s)
        nz = np.nonzero(counts)[0]
        rows["d"].append(np.full(nz.size, di))
        rows["t"].append(nz)
        rows["r"].append(np.full(nz.size, r))
        rows["streams"].append(counts[nz])
v_d = np.concatenate(rows["d"])
v_t = np.concatenate(rows["t"])
v_r = np.concatenate(rows["r"])
v_s = np.concatenate(rows["streams"]).astype(np.int64)
v_ctype = ctype[v_t]
avg_min = np.array([AVG_MIN[c] for c in v_ctype])
minutes = np.round(v_s * avg_min * rng.lognormal(0, 0.12, size=v_s.size)).astype(np.int64)
completion = np.array([COMPLETION[c] for c in v_ctype])
completed = rng.binomial(v_s, completion).astype(np.int64)
v_month = np.array([month_index(days[i]) for i in range(D)])[v_d]
ad_minutes = minutes * ad_share[v_r, v_month]
impressions = rng.poisson(ad_minutes * 0.14).astype(np.int64)
season_cpm = np.where(np.isin(months_arr[v_d], [10, 11, 12]), 1.35, np.where(np.isin(months_arr[v_d], [1, 2]), 0.85, 1.0))
cpm = cpm_region[v_r] * np.array([TYPE_CPM[c] for c in v_ctype]) * season_cpm * rng.lognormal(0, 0.05, size=v_s.size)
ad_revenue = np.round(impressions * cpm / 1000.0, 4)
fact_viewing = pa.table({
    "viewing_date": pa.array([days[i] for i in v_d], pa.date32()),
    "title_key": pa.array(v_t + 1, pa.int64()),
    "region_key": pa.array(v_r + 1, pa.int64()),
    "streams": pa.array(v_s, pa.int64()),
    "completed_streams": pa.array(completed, pa.int64()),
    "minutes_watched": pa.array(minutes, pa.int64()),
    "ad_impressions": pa.array(impressions, pa.int64()),
    "ad_revenue": pa.array(ad_revenue, pa.float64()),
})

# ------------------------------------------------------------------- write
tables = {
    "dim_date": dim_date, "dim_region": dim_region, "dim_plan": dim_plan,
    "dim_customer": dim_customer, "dim_title": dim_title,
    "fact_subscription_billing": fact_billing, "fact_viewing_daily": fact_viewing,
}
for name, tbl in tables.items():
    pq.write_table(tbl, OUT / f"{name}.parquet", compression="snappy")

net = np.array(bill["gross"]) - np.array(bill["discount"]) - np.array(bill["refund"])
summary = {name: tbl.num_rows for name, tbl in tables.items()}
summary["_checks"] = {
    "gross_revenue_total": round(float(np.sum(bill["gross"])), 2),
    "net_revenue_total": round(float(net.sum()), 2),
    "ad_revenue_total": round(float(ad_revenue.sum()), 2),
    "streams_total": int(v_s.sum()),
    "active_subscribers_2024_01": int(active[:, 0].sum()),
    "active_subscribers_2026_11": int(active[:, -1].sum()),
    "tentpole_titles": sorted(titles[i]["title_name"] for i in tentpoles),
}
(OUT / "_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
print(json.dumps(summary, indent=2))
