"""
api/cost_enhanced.py
Enhanced cost analytics:
  GET /api/costopt/trend            — 12-month trend by service
  GET /api/costopt/forecast         — current-month forecast per account
  GET /api/costopt/reservations     — RI + Savings Plan utilization
  GET /api/costopt/recommendations  — Compute Optimizer + Trusted Advisor
"""
from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.database import get_db
from app.models.aws_account import AWSAccount
from app.models.user import User
from app.services.aws_service import get_account_session
from app.services.cost_enhanced_service import (
    fetch_cost_trend,
    fetch_cost_forecast,
    fetch_reservation_utilization,
    fetch_compute_optimizer_recs,
    fetch_trusted_advisor_idle,
)
from app.utils.logger import logger

router = APIRouter(prefix="/api/costopt", tags=["costopt"])


# ── Helpers ───────────────────────────────────────────────────────────────────

def _accounts(db: Session, customer_id) -> List[AWSAccount]:
    return db.query(AWSAccount).filter(
        AWSAccount.customer_id == str(customer_id),
        AWSAccount.is_active   == True,
    ).all()


def _filter(accounts: List[AWSAccount], label: Optional[str]) -> List[AWSAccount]:
    if not label or label.lower() == "all":
        return accounts
    return [a for a in accounts if a.label.lower() == label.lower()]


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("/trend")
def cost_trend(
    months:        int             = 12,
    account_label: Optional[str]   = None,
    current_user:  User    = Depends(get_current_user),
    db:            Session = Depends(get_db),
):
    """Cost trend for last N months — totals + per-service breakdown."""
    accounts = _filter(_accounts(db, current_user.customer_id), account_label)

    combined = {
        "months":     [],
        "totals":     [],
        "by_account": {},
        "services":   {},
        "summary":    [],
    }

    for acct in accounts:
        try:
            data = fetch_cost_trend(get_account_session(acct), months)
            if not combined["months"] and data["months"]:
                combined["months"] = data["months"]
                combined["totals"] = data["totals"][:]
            elif data["totals"]:
                for i, v in enumerate(data["totals"]):
                    if i < len(combined["totals"]):
                        combined["totals"][i] = round(combined["totals"][i] + v, 2)
                    else:
                        combined["totals"].append(v)

            combined["by_account"][acct.label] = data.get("totals", [])

            # Merge services
            for svc, vals in data.get("services", {}).items():
                if svc not in combined["services"]:
                    combined["services"][svc] = vals[:]
                else:
                    base = combined["services"][svc]
                    combined["services"][svc] = [
                        round((base[i] if i < len(base) else 0) + (vals[i] if i < len(vals) else 0), 2)
                        for i in range(max(len(base), len(vals)))
                    ]

            # Per-account summary row
            tots = data.get("totals", [])
            n    = len(tots)
            if n >= 2:
                last_m = tots[-2]
                this_m = tots[-1]
                mom    = round((this_m - last_m) / last_m * 100, 1) if last_m else 0
                avg_3m = round(sum(tots[max(0, n - 3):n]) / min(3, n), 2)
                combined["summary"].append({
                    "account":    acct.label,
                    "last_month": last_m,
                    "this_month": this_m,
                    "mom_change": mom,
                    "avg_3m":     avg_3m,
                })
        except Exception as e:
            logger.error(f"[CostOptAPI] trend {acct.label}: {e}")

    return combined


@router.get("/forecast")
def cost_forecast(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """Current-month MTD + EOM forecast per account."""
    result = []
    for acct in _accounts(db, current_user.customer_id):
        try:
            data            = fetch_cost_forecast(get_account_session(acct))
            data["account"] = acct.label
            result.append(data)
        except Exception as e:
            logger.error(f"[CostOptAPI] forecast {acct.label}: {e}")
    return {"accounts": result}


@router.get("/reservations")
def reservations(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """RI + Savings Plan utilization per account."""
    result = []
    for acct in _accounts(db, current_user.customer_id):
        try:
            data            = fetch_reservation_utilization(get_account_session(acct))
            data["account"] = acct.label
            result.append(data)
        except Exception as e:
            logger.error(f"[CostOptAPI] reservations {acct.label}: {e}")
    return {"accounts": result}


@router.get("/recommendations")
def recommendations(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """Rightsizing (Compute Optimizer) + idle resources (Trusted Advisor)."""
    rightsizing:    List[dict] = []
    idle_resources: List[dict] = []

    for acct in _accounts(db, current_user.customer_id):
        try:
            session = get_account_session(acct)
            for r in fetch_compute_optimizer_recs(session):
                r["account"] = acct.label
                rightsizing.append(r)
            for r in fetch_trusted_advisor_idle(session):
                r["account"] = acct.label
                idle_resources.append(r)
        except Exception as e:
            logger.error(f"[CostOptAPI] recommendations {acct.label}: {e}")

    total_savings = round(sum(r.get("estimated_savings", 0) for r in rightsizing), 2)
    return {
        "rightsizing":    rightsizing,
        "idle_resources": idle_resources,
        "total_savings":  total_savings,
    }
