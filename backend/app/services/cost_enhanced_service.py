"""
services/cost_enhanced_service.py
Enhanced Cost Explorer, Forecasting, RI/SP Utilization, and Recommendations.
All functions return safe empty structures on API failure — caller never crashes.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import List, Dict, Optional

import boto3
from dateutil.relativedelta import relativedelta

from app.utils.logger import logger


# ── Helpers ───────────────────────────────────────────────────────────────────

def _ce(session: boto3.Session):
    return session.client("ce", region_name="us-east-1")


def _month_label(iso: str) -> str:
    """'2026-03' → 'Mar 2026'"""
    return datetime.strptime(iso[:7], "%Y-%m").strftime("%b %Y")


def _normalize_service(svc: str) -> str:
    s = svc.lower()
    if "ec2" in s or "elastic compute" in s:     return "EC2"
    if "lightsail" in s:                         return "Lightsail"
    if "rds" in s or "relational database" in s: return "RDS"
    if "simple storage" in s or s == "amazon s3": return "S3"
    if "cloudfront" in s:                        return "CloudFront"
    if "lambda" in s:                            return "Lambda"
    if "firewall" in s:                          return "Network Firewall"
    if "directory" in s:                         return "Directory Service"
    if "data transfer" in s:                     return "Data Transfer"
    if "support" in s or "tax" in s:             return "Support/Tax"
    return "Other"


# ── Section 1: Cost trend ─────────────────────────────────────────────────────

def fetch_cost_trend(session: boto3.Session, months: int = 12) -> Dict:
    """
    Returns monthly cost totals + per-service breakdown for last N months.
    Safe: returns empty structure on any failure.
    """
    empty = {"months": [], "totals": [], "services": {}, "summary": []}
    try:
        ce    = _ce(session)
        today = datetime.today()
        start = (today.replace(day=1) - relativedelta(months=months - 1)).strftime("%Y-%m-01")
        end   = (today.replace(day=1) + relativedelta(months=1)).strftime("%Y-%m-01")

        # -- Totals (no group-by) ------------------------------------------
        total_rows = ce.get_cost_and_usage(
            TimePeriod  = {"Start": start, "End": end},
            Granularity = "MONTHLY",
            Metrics     = ["UnblendedCost"],
        ).get("ResultsByTime", [])

        months_list: List[str] = []
        totals: List[float]    = []
        for row in total_rows:
            months_list.append(_month_label(row["TimePeriod"]["Start"]))
            totals.append(round(float(row["Total"]["UnblendedCost"]["Amount"]), 2))

        if not months_list:
            return empty

        # -- By service -------------------------------------------------------
        svc_rows = ce.get_cost_and_usage(
            TimePeriod  = {"Start": start, "End": end},
            Granularity = "MONTHLY",
            Metrics     = ["UnblendedCost"],
            GroupBy     = [{"Type": "DIMENSION", "Key": "SERVICE"}],
        ).get("ResultsByTime", [])

        # Build { svc_key: {month_label: amount} }
        svc_map: Dict[str, Dict[str, float]] = {}
        for row in svc_rows:
            mlabel = _month_label(row["TimePeriod"]["Start"])
            for grp in row.get("Groups", []):
                key = _normalize_service(grp["Keys"][0])
                amt = round(float(grp["Metrics"]["UnblendedCost"]["Amount"]), 2)
                if amt < 0.01:
                    continue
                svc_map.setdefault(key, {m: 0.0 for m in months_list})
                svc_map[key][mlabel] = svc_map[key].get(mlabel, 0.0) + amt

        services_by_month = {k: [v.get(m, 0.0) for m in months_list] for k, v in svc_map.items()}

        # -- Summary table row ------------------------------------------------
        summary = []
        n = len(totals)
        if n >= 2:
            last_m  = totals[-2]
            this_m  = totals[-1]
            mom     = round((this_m - last_m) / last_m * 100, 1) if last_m else 0
            avg_3m  = round(sum(totals[max(0, n - 3):n]) / min(3, n), 2)
            summary.append({
                "account":    "All",
                "last_month": last_m,
                "this_month": this_m,
                "mom_change": mom,
                "avg_3m":     avg_3m,
            })

        return {"months": months_list, "totals": totals,
                "services": services_by_month, "summary": summary}

    except Exception as exc:
        logger.warning(f"[CostEnhanced] fetch_cost_trend: {exc}")
        return empty


# ── Section 2: Forecast ───────────────────────────────────────────────────────

def fetch_cost_forecast(session: boto3.Session) -> Dict:
    """
    Returns MTD actual spend (daily), EOM forecast (daily), and totals.
    """
    empty = {"actual_mtd": 0.0, "forecast_eom": 0.0,
             "daily_actual": [], "forecast_daily": []}
    try:
        ce    = _ce(session)
        today = datetime.today()
        month_start = today.replace(day=1).strftime("%Y-%m-%d")
        today_str   = today.strftime("%Y-%m-%d")

        # MTD actual (daily)
        daily_actual: List[Dict] = []
        actual_total = 0.0
        if month_start < today_str:
            for row in ce.get_cost_and_usage(
                TimePeriod  = {"Start": month_start, "End": today_str},
                Granularity = "DAILY",
                Metrics     = ["UnblendedCost"],
            ).get("ResultsByTime", []):
                amt = round(float(row["Total"]["UnblendedCost"]["Amount"]), 2)
                daily_actual.append({"date": row["TimePeriod"]["Start"], "actual": amt})
                actual_total += amt

        # EOM forecast
        forecast_daily: List[Dict] = []
        forecast_total = actual_total
        if today.day < 27:
            month_end = (today.replace(day=1) + relativedelta(months=1)).strftime("%Y-%m-%d")
            tomorrow  = (today + timedelta(days=1)).strftime("%Y-%m-%d")
            if tomorrow < month_end:
                try:
                    for row in ce.get_cost_forecast(
                        TimePeriod  = {"Start": tomorrow, "End": month_end},
                        Granularity = "DAILY",
                        Metric      = "UNBLENDED_COST",
                    ).get("ForecastResultsByTime", []):
                        amt = round(float(row["MeanValue"]), 2)
                        forecast_daily.append({"date": row["TimePeriod"]["Start"], "forecast": amt})
                        forecast_total += amt
                except Exception as fe:
                    logger.warning(f"[CostEnhanced] GetCostForecast: {fe}")

        return {
            "actual_mtd":     round(actual_total, 2),
            "forecast_eom":   round(forecast_total, 2),
            "daily_actual":   daily_actual,
            "forecast_daily": forecast_daily,
        }

    except Exception as exc:
        logger.warning(f"[CostEnhanced] fetch_cost_forecast: {exc}")
        return empty


# ── Section 3: RI + SP utilization ───────────────────────────────────────────

def fetch_reservation_utilization(session: boto3.Session) -> Dict:
    """
    Returns RI utilization/coverage + Savings Plan utilization/coverage.
    Any sub-call that fails returns zeros — never crashes the caller.
    """
    result: Dict = {
        "ri_utilization":  {"pct": 0.0, "used_hrs": 0, "total_hrs": 0, "unused_cost": 0.0},
        "ri_coverage":     {"pct": 0.0, "covered_hrs": 0, "total_hrs": 0, "on_demand_cost": 0.0},
        "sp_utilization":  {"pct": 0.0, "used_commitment": 0.0, "total_commitment": 0.0, "unused_cost": 0.0},
        "sp_coverage":     {"pct": 0.0},
        "ri_details":      [],
    }
    try:
        ce    = _ce(session)
        today = datetime.today()
        start = (today.replace(day=1) - relativedelta(months=2)).strftime("%Y-%m-01")
        end   = today.replace(day=1).strftime("%Y-%m-01")
        if start >= end:
            end = today.strftime("%Y-%m-%d")

        tp = {"Start": start, "End": end}

        # RI Utilization
        try:
            resp = ce.get_reservation_utilization(TimePeriod=tp, Granularity="MONTHLY")
            tot  = resp.get("Total", {})
            if tot:
                unused = (float(tot.get("UnusedAmortizedUpfrontCostForRI", 0)) +
                          float(tot.get("UnusedRecurringFeeForRI", 0)))
                result["ri_utilization"] = {
                    "pct":        round(float(tot.get("UtilizationPercentage", 0)), 1),
                    "used_hrs":   round(float(tot.get("PurchasedHours", 0)), 0),
                    "total_hrs":  round(float(tot.get("TotalActualHours", 0)), 0),
                    "unused_cost": round(unused, 2),
                }
        except Exception as e:
            logger.warning(f"[CostEnhanced] GetReservationUtilization: {e}")

        # RI Coverage
        try:
            resp = ce.get_reservation_coverage(TimePeriod=tp, Granularity="MONTHLY")
            tot  = resp.get("Total", {}).get("CoverageHours", {})
            if tot:
                result["ri_coverage"] = {
                    "pct":           round(float(tot.get("CoverageHoursPercentage", 0)), 1),
                    "covered_hrs":   round(float(tot.get("ReservedHours", 0)), 0),
                    "total_hrs":     round(float(tot.get("TotalRunningHours", 0)), 0),
                    "on_demand_cost": round(float(resp.get("Total", {}).get("OnDemandCost", 0)), 2),
                }
        except Exception as e:
            logger.warning(f"[CostEnhanced] GetReservationCoverage: {e}")

        # SP Utilization
        try:
            resp = ce.get_savings_plans_utilization(TimePeriod=tp)
            util = resp.get("Total", {}).get("Utilization", {})
            if util:
                result["sp_utilization"] = {
                    "pct":              round(float(util.get("UtilizationPercentage", 0)), 1),
                    "used_commitment":  round(float(util.get("UsedCommitment", 0)), 2),
                    "total_commitment": round(float(util.get("TotalCommitment", 0)), 2),
                    "unused_cost":      round(float(util.get("UnusedCommitment", 0)), 2),
                }
        except Exception as e:
            logger.warning(f"[CostEnhanced] GetSavingsPlanUtilization: {e}")

        # SP Coverage
        try:
            resp = ce.get_savings_plans_coverage(TimePeriod=tp, Granularity="MONTHLY")
            pct  = resp.get("Total", {}).get("CoveragePercentage", 0)
            result["sp_coverage"] = {"pct": round(float(pct), 1)}
        except Exception as e:
            logger.warning(f"[CostEnhanced] GetSavingsPlansCoverage: {e}")

    except Exception as exc:
        logger.warning(f"[CostEnhanced] fetch_reservation_utilization: {exc}")

    return result


# ── Section 4: Recommendations ───────────────────────────────────────────────

def fetch_compute_optimizer_recs(session: boto3.Session) -> List[Dict]:
    """Compute Optimizer EC2 rightsizing recs. Returns [] on failure."""
    recs: List[Dict] = []
    try:
        co   = session.client("compute-optimizer", region_name="us-east-1")
        resp = co.get_ec2_instance_recommendations(MaxResults=20)
        for rec in resp.get("instanceRecommendations", []):
            if rec.get("finding") == "OPTIMIZED":
                continue
            opts = rec.get("recommendationOptions", [])
            if not opts:
                continue
            best   = opts[0]
            saving = 0.0
            opp    = best.get("savingsOpportunity", {})
            for v in opp.get("estimatedMonthlySavings", {}).values():
                try:   saving += float(v)
                except Exception: pass
            recs.append({
                "instance_id":      rec.get("instanceArn", "").split("/")[-1],
                "instance_name":    rec.get("instanceName", ""),
                "current_type":     rec.get("currentInstanceType", ""),
                "recommended_type": best.get("instanceType", ""),
                "finding":          rec.get("finding", ""),
                "estimated_savings": round(saving, 2),
                "risk":             "Low" if rec.get("finding") == "OVER_PROVISIONED" else "Medium",
            })
    except Exception as e:
        logger.warning(f"[CostEnhanced] ComputeOptimizer: {e}")
    return recs


def fetch_trusted_advisor_idle(session: boto3.Session) -> List[Dict]:
    """
    Trusted Advisor idle/unused resource checks.
    Requires AWS Business/Enterprise Support.  Returns [] gracefully if not available.
    """
    CHECKS = {
        "Qch7DwouX1": "Low Utilization EC2",
        "hjLMh88uM8": "Idle Load Balancers",
        "DAvU99Dc4C": "Underutilized EBS Volumes",
        "Z4AUBRNSmz": "Unassociated Elastic IPs",
    }
    results: List[Dict] = []
    try:
        support = session.client("support", region_name="us-east-1")
        for check_id, check_name in CHECKS.items():
            try:
                resp  = support.describe_trusted_advisor_check_result(
                    checkId=check_id, language="en"
                )
                for flag in resp.get("result", {}).get("flaggedResources", []):
                    meta = flag.get("metadata", [])
                    results.append({
                        "check":       check_name,
                        "region":      meta[0] if len(meta) > 0 else "",
                        "resource_id": meta[1] if len(meta) > 1 else "",
                        "detail":      meta[-1] if meta else "",
                        "status":      flag.get("status", "warning"),
                    })
            except Exception as ce:
                logger.debug(f"[CostEnhanced] TA {check_name}: {ce}")
    except Exception as e:
        logger.warning(f"[CostEnhanced] Trusted Advisor unavailable: {e}")
    return results
