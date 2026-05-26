"""
services/cost_service.py
Fetch billing data from AWS Cost Explorer and persist it.
"""
from __future__ import annotations
from datetime import datetime, timezone
from typing import List, Dict

import boto3
from dateutil.relativedelta import relativedelta
from sqlalchemy.orm import Session

from app.models.billing import MonthlyBill
from app.models.aws_account import AWSAccount
from app.utils.helpers import month_name
from app.utils.logger import logger


# ── CE pagination helper ──────────────────────────────────────

def _ce_pages(ce, kwargs: dict) -> list:
    """Collect all ResultsByTime rows from a paginated CE query."""
    rows = []
    while True:
        resp = ce.get_cost_and_usage(**kwargs)
        rows.extend(resp.get("ResultsByTime", []))
        npt = resp.get("NextPageToken")
        if not npt:
            break
        kwargs["NextPageToken"] = npt
    return rows


# ── Fetch monthly bills ───────────────────────────────────────

def fetch_monthly_bills(session: boto3.Session, months_back: int = 13) -> List[Dict]:
    """
    Fetch per-service cost breakdown for the last N months.
    Uses the true UnblendedCost total (no GROUP BY) as the authoritative
    monthly total so taxes, support fees, etc. are included.
    Returns list of {month, year, services, total}.
    """
    bills = []
    try:
        ce    = session.client("ce", region_name="us-east-1")
        today = datetime.today()
        start = (today.replace(day=1) - relativedelta(months=months_back)).strftime("%Y-%m-01")
        end   = (today.replace(day=1) + relativedelta(months=1)).strftime("%Y-%m-01")

        time_period = {"Start": start, "End": end}

        # Usage-only filter — gets gross spend before credits/refunds
        _usage_filter = {"Dimensions": {"Key": "RECORD_TYPE", "Values": ["Usage"]}}

        # ── 1a. Actual billed totals (no filter = net after credits) ──
        # This matches what AWS console shows as your real bill.
        actual_totals: Dict[str, float] = {}
        for row in _ce_pages(ce, dict(
            TimePeriod  = time_period,
            Granularity = "MONTHLY",
            Metrics     = ["UnblendedCost"],
        )):
            key   = row["TimePeriod"]["Start"][:7]
            total = float(row.get("Total", {})
                          .get("UnblendedCost", {})
                          .get("Amount", 0))
            actual_totals[key] = round(total, 2)

        # ── 1b. Gross usage totals per month (Usage only, no GROUP BY) ──
        # Filters to Usage records so we see service spend before credits.
        true_totals: Dict[str, float] = {}
        for row in _ce_pages(ce, dict(
            TimePeriod  = time_period,
            Granularity = "MONTHLY",
            Filter      = _usage_filter,
            Metrics     = ["UnblendedCost"],
        )):
            key   = row["TimePeriod"]["Start"][:7]   # "YYYY-MM"
            total = float(row.get("Total", {})
                          .get("UnblendedCost", {})
                          .get("Amount", 0))
            true_totals[key] = round(total, 2)

        # ── 2. Per-service breakdown (Usage only, with pagination) ─
        # Usage filter ensures we see actual service costs before credits.
        period_groups: Dict[str, list] = {}
        for row in _ce_pages(ce, dict(
            TimePeriod  = time_period,
            Granularity = "MONTHLY",
            Filter      = _usage_filter,
            GroupBy     = [{"Type": "DIMENSION", "Key": "SERVICE"}],
            Metrics     = ["UnblendedCost"],
        )):
            key = row["TimePeriod"]["Start"]
            period_groups.setdefault(key, []).extend(row.get("Groups", []))

        # ── 3. Build bill objects ─────────────────────────────────
        for period, groups in period_groups.items():
            yr    = int(period[:4])
            mo    = int(period[5:7])
            items = []

            for group in groups:
                svc  = group["Keys"][0]
                cost = round(float(group["Metrics"]["UnblendedCost"]["Amount"]), 2)
                if cost > 0.005:
                    items.append({"service": svc, "amount": cost, "vs_last_month": 0})

            items.sort(key=lambda x: x["amount"], reverse=True)

            # Use true total — falls back to sum of services if CE didn't return it
            true_total = true_totals.get(period[:7],
                                         round(sum(i["amount"] for i in items), 2))

            bills.append({
                "month":        mo,
                "year":         yr,
                "services":     items,
                "total":        true_total,                          # gross usage
                "actual_total": actual_totals.get(period[:7], true_total),  # actual billed (net)
            })

    except Exception as e:
        logger.error(f"Cost Explorer (bills) error: {e}")

    # ── 4. Compute vs_last_month delta per service ───────────────
    bills.sort(key=lambda b: (b["year"], b["month"]))
    for i in range(1, len(bills)):
        prev_svcs = {s["service"]: s["amount"] for s in bills[i - 1]["services"]}
        for s in bills[i]["services"]:
            s["vs_last_month"] = round(s["amount"] - prev_svcs.get(s["service"], 0), 2)

    logger.info(f"  Billing: {len(bills)} months fetched")
    return bills


# ── Fetch credits applied ─────────────────────────────────────

def fetch_credits_applied(session: boto3.Session, months_back: int = 13) -> List[Dict]:
    """
    Fetch monthly credits applied (RECORD_TYPE = Credit).
    Returns list of {month, year, items, total, savings}.
    """
    credits = []
    try:
        ce    = session.client("ce", region_name="us-east-1")
        today = datetime.today()
        start = (today.replace(day=1) - relativedelta(months=months_back)).strftime("%Y-%m-01")
        end   = (today.replace(day=1) + relativedelta(months=1)).strftime("%Y-%m-01")

        period_groups: Dict[str, list] = {}
        for row in _ce_pages(ce, dict(
            TimePeriod  = {"Start": start, "End": end},
            Granularity = "MONTHLY",
            Filter      = {"Dimensions": {"Key": "RECORD_TYPE", "Values": ["Credit"]}},
            GroupBy     = [{"Type": "DIMENSION", "Key": "SERVICE"}],
            Metrics     = ["UnblendedCost"],
        )):
            key = row["TimePeriod"]["Start"]
            period_groups.setdefault(key, []).extend(row.get("Groups", []))

        for period, groups in period_groups.items():
            yr      = int(period[:4])
            mo      = int(period[5:7])
            items   = []
            savings = 0.0

            for group in groups:
                svc    = group["Keys"][0]
                amount = abs(float(group["Metrics"]["UnblendedCost"]["Amount"]))
                if amount > 0:
                    items.append({"service": svc, "amount": -amount, "savings": amount})
                    savings += amount

            if items:
                credits.append({
                    "month":   mo,
                    "year":    yr,
                    "items":   items,
                    "total":   -round(savings, 2),
                    "savings": round(savings, 2),
                    "credits_remaining": None,
                })

    except Exception as e:
        logger.error(f"Cost Explorer (credits) error: {e}")

    return credits


# ── Persist ───────────────────────────────────────────────────

def save_credits_to_bills(
    db: Session,
    customer_id,
    aws_account: AWSAccount,
    credits: List[Dict],
) -> None:
    """
    Match fetched credits to existing MonthlyBill rows and store credits_applied.
    """
    existing = db.query(MonthlyBill).filter(
        MonthlyBill.customer_id    == customer_id,
        MonthlyBill.aws_account_id == aws_account.id,
    ).all()
    bill_map = {(b.month, b.year): b for b in existing}

    for credit in credits:
        mo      = int(credit.get("month") or 0)
        yr      = credit.get("year")
        savings = float(credit.get("savings") or abs(float(credit.get("total") or 0)))
        if not (mo and yr):
            continue
        bill = bill_map.get((mo, yr))
        if bill:
            bill.credits_applied = round(savings, 2)
            # net_total is already set from CE's unfiltered total (actual billed amount)
    db.commit()


def save_bills(
    db: Session,
    customer_id,
    aws_account: AWSAccount,
    bills: List[Dict],
) -> int:
    """Upsert monthly bills. Returns number of rows saved."""
    saved = 0
    now   = datetime.now(timezone.utc)

    existing_rows = db.query(MonthlyBill).filter(
        MonthlyBill.customer_id    == customer_id,
        MonthlyBill.aws_account_id == aws_account.id,
    ).all()
    existing_map = {(b.month, b.year): b for b in existing_rows}

    for bill in bills:
        existing = existing_map.get((bill["month"], bill["year"]))

        actual = bill.get("actual_total", bill["total"])
        if existing:
            existing.services       = list(bill["services"])  # new list → SQLAlchemy dirty-flag
            existing.total          = bill["total"]
            existing.net_total      = actual   # actual billed amount from CE (net of credits)
            existing.account_label  = aws_account.label
            existing.synced_at      = now
        else:
            db.add(MonthlyBill(
                customer_id    = customer_id,
                aws_account_id = aws_account.id,
                account_label  = aws_account.label,
                month          = bill["month"],
                year           = bill["year"],
                services       = bill["services"],
                total          = bill["total"],
                net_total      = actual,  # actual billed amount from CE
                synced_at      = now,
            ))
        saved += 1

    db.commit()
    return saved
