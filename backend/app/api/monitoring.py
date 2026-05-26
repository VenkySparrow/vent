"""
api/monitoring.py
Monitoring & Alerts endpoints:
  GET /api/monitoring/health    — Server CPU / Memory / Disk
  GET /api/monitoring/alarms    — CloudWatch alarm history
  GET /api/monitoring/uptime    — Uptime & SLA (StatusCheckFailed, 30 days)
  GET /api/monitoring/anomalies — Cost Explorer anomaly detection
"""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy import func as sqlfunc
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.database import get_db
from app.models.aws_account import AWSAccount
from app.models.server import Server
from app.models.user import User
from app.services.aws_service import get_account_session
from app.services.monitoring_service import (
    fetch_server_health,
    fetch_cloudwatch_alarms,
    fetch_uptime_data,
    fetch_cost_anomalies,
)
from app.utils.logger import logger

router = APIRouter(prefix="/api/monitoring", tags=["monitoring"])


# ── Helpers ───────────────────────────────────────────────────────────────────

def _get_accounts(db: Session, customer_id) -> list[AWSAccount]:
    return db.query(AWSAccount).filter(
        AWSAccount.customer_id == customer_id,
        AWSAccount.is_active   == True,
    ).all()


def _latest_servers(db: Session, customer_id, account: AWSAccount) -> list[dict]:
    """Return the most-recent-snapshot servers for a given account as plain dicts."""
    latest_date = db.query(sqlfunc.max(Server.snapshot_date)).filter(
        Server.customer_id    == str(customer_id),
        Server.aws_account_id == str(account.id),
    ).scalar()
    if not latest_date:
        return []
    rows = db.query(Server).filter(
        Server.customer_id    == str(customer_id),
        Server.aws_account_id == str(account.id),
        Server.snapshot_date  == latest_date,
    ).all()
    return [
        {
            "instance_id": r.instance_id,
            "name":        r.name or "",
            "region":      r.region or "",
            "type":        r.type or "EC2",
            "state":       r.state or "",
            "ip_address":  r.ip_address or "",
        }
        for r in rows
    ]


def _regions_for_account(db: Session, customer_id, account: AWSAccount) -> list[str]:
    """Return the distinct regions used by servers in this account (latest snapshot)."""
    latest_date = db.query(sqlfunc.max(Server.snapshot_date)).filter(
        Server.customer_id    == str(customer_id),
        Server.aws_account_id == str(account.id),
    ).scalar()
    if not latest_date:
        return [account.region or "ap-south-1"]
    rows = (
        db.query(Server.region)
        .filter(
            Server.customer_id    == str(customer_id),
            Server.aws_account_id == str(account.id),
            Server.snapshot_date  == latest_date,
        )
        .distinct()
        .all()
    )
    regions = list({r[0] for r in rows if r[0]})
    return regions or [account.region or "ap-south-1"]


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("/health")
def get_server_health(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """
    CPU / Memory / Disk metrics for every tracked server.
    Memory and Disk require CloudWatch Agent installed on the instance.
    """
    cid      = current_user.customer_id
    accounts = _get_accounts(db, cid)
    result   = []

    for acct in accounts:
        servers = _latest_servers(db, cid, acct)
        if not servers:
            continue
        try:
            session = get_account_session(acct)
            health  = fetch_server_health(session, acct.label, servers)
            result.extend(health)
        except Exception as e:
            logger.error(f"[Monitoring/health] {acct.label}: {e}")
            # Return servers with null metrics so UI still shows the row
            for s in servers:
                result.append({
                    "instance_id": s["instance_id"],
                    "name":        s["name"],
                    "account":     acct.label,
                    "region":      s["region"],
                    "type":        s["type"],
                    "state":       s["state"],
                    "ip":          s["ip_address"],
                    "cpu":         None,
                    "memory":      None,
                    "disk":        None,
                    "error":       str(e),
                })

    return {"servers": result, "total": len(result)}


@router.get("/alarms")
def get_alarms(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """
    All CloudWatch MetricAlarms across every connected account and their server regions.
    """
    cid      = current_user.customer_id
    accounts = _get_accounts(db, cid)
    all_alarms: list[dict] = []

    for acct in accounts:
        regions = _regions_for_account(db, cid, acct)
        try:
            session = get_account_session(acct)
            alarms  = fetch_cloudwatch_alarms(session, acct.label, regions)
            all_alarms.extend(alarms)
        except Exception as e:
            logger.error(f"[Monitoring/alarms] {acct.label}: {e}")

    # Sort: ALARM first, then INSUFFICIENT_DATA, then OK
    order = {"ALARM": 0, "INSUFFICIENT_DATA": 1, "OK": 2}
    all_alarms.sort(key=lambda a: (order.get(a["state"], 3), a["account"], a["alarm_name"]))

    return {"alarms": all_alarms, "total": len(all_alarms)}


@router.get("/uptime")
def get_uptime(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """
    30-day uptime % and SLA status per account (EC2 StatusCheckFailed metric).
    """
    cid      = current_user.customer_id
    accounts = _get_accounts(db, cid)
    summaries: list[dict] = []

    for acct in accounts:
        servers = _latest_servers(db, cid, acct)
        if not servers:
            summaries.append({
                "account":      acct.label,
                "uptime_pct":   None,
                "sla_target":   99.9,
                "sla_breach":   False,
                "downtime_min": 0,
                "server_count": 0,
                "servers":      [],
                "sparkline":    [100.0] * 30,
            })
            continue
        try:
            session = get_account_session(acct)
            summary = fetch_uptime_data(session, acct.label, servers)
            summaries.append(summary)
        except Exception as e:
            logger.error(f"[Monitoring/uptime] {acct.label}: {e}")
            summaries.append({
                "account":      acct.label,
                "uptime_pct":   None,
                "sla_target":   99.9,
                "sla_breach":   False,
                "downtime_min": 0,
                "server_count": len(servers),
                "servers":      [],
                "sparkline":    [100.0] * 30,
                "error":        str(e),
            })

    return {"accounts": summaries}


@router.get("/anomalies")
def get_anomalies(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """
    Cost anomalies from AWS Cost Explorer (last 30 days) per account.
    """
    cid      = current_user.customer_id
    accounts = _get_accounts(db, cid)
    all_anomalies: list[dict] = []

    for acct in accounts:
        try:
            session   = get_account_session(acct)
            anomalies = fetch_cost_anomalies(session, acct.label)
            all_anomalies.extend(anomalies)
        except Exception as e:
            logger.error(f"[Monitoring/anomalies] {acct.label}: {e}")

    # Sort by impact descending
    all_anomalies.sort(key=lambda a: a.get("impact", 0), reverse=True)

    return {"anomalies": all_anomalies, "total": len(all_anomalies)}
