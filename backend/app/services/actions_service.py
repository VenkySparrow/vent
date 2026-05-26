"""
services/actions_service.py
EC2 control actions and tag management called by api/actions.py.
"""
from __future__ import annotations

from datetime import datetime, timezone, timedelta
from typing import List, Dict, Optional

import boto3
from botocore.exceptions import ClientError

from app.utils.logger import logger


# ── EC2 Instance Control ──────────────────────────────────────────────────────

def ec2_start(session: boto3.Session, instance_id: str, region: str) -> Dict:
    ec2  = session.client("ec2", region_name=region)
    resp = ec2.start_instances(InstanceIds=[instance_id])
    info = resp["StartingInstances"][0]
    return {
        "instance_id": instance_id,
        "previous":    info["PreviousState"]["Name"],
        "current":     info["CurrentState"]["Name"],
    }


def ec2_stop(session: boto3.Session, instance_id: str, region: str) -> Dict:
    ec2  = session.client("ec2", region_name=region)
    resp = ec2.stop_instances(InstanceIds=[instance_id])
    info = resp["StoppingInstances"][0]
    return {
        "instance_id": instance_id,
        "previous":    info["PreviousState"]["Name"],
        "current":     info["CurrentState"]["Name"],
    }


def ec2_reboot(session: boto3.Session, instance_id: str, region: str) -> Dict:
    ec2 = session.client("ec2", region_name=region)
    ec2.reboot_instances(InstanceIds=[instance_id])
    return {"instance_id": instance_id, "current": "rebooting"}


def ec2_terminate(session: boto3.Session, instance_id: str, region: str) -> Dict:
    ec2  = session.client("ec2", region_name=region)
    resp = ec2.terminate_instances(InstanceIds=[instance_id])
    info = resp["TerminatingInstances"][0]
    return {
        "instance_id": instance_id,
        "previous":    info["PreviousState"]["Name"],
        "current":     info["CurrentState"]["Name"],
    }


def ec2_get_state(session: boto3.Session, instance_id: str, region: str) -> Dict:
    """Return current state + public IP for one instance."""
    ec2  = session.client("ec2", region_name=region)
    resp = ec2.describe_instances(InstanceIds=[instance_id])
    inst = resp["Reservations"][0]["Instances"][0]
    return {
        "instance_id": instance_id,
        "state":       inst["State"]["Name"],
        "ip":          inst.get("PublicIpAddress") or inst.get("PrivateIpAddress", ""),
    }


# ── Tag Management ────────────────────────────────────────────────────────────

def ec2_create_tags(
    session: boto3.Session,
    instance_id: str,
    region: str,
    tags: List[Dict],          # [{key, value}, ...]
) -> None:
    ec2 = session.client("ec2", region_name=region)
    ec2.create_tags(
        Resources=[instance_id],
        Tags=[{"Key": t["key"], "Value": t["value"]} for t in tags],
    )


def ec2_delete_tags(
    session: boto3.Session,
    instance_id: str,
    region: str,
    tag_keys: List[str],       # ["KeyName", ...]
) -> None:
    ec2 = session.client("ec2", region_name=region)
    ec2.delete_tags(
        Resources=[instance_id],
        Tags=[{"Key": k} for k in tag_keys],
    )


def ec2_get_tags(session: boto3.Session, instance_id: str, region: str) -> List[Dict]:
    """Return current tags as list of {key, value}."""
    ec2  = session.client("ec2", region_name=region)
    resp = ec2.describe_instances(InstanceIds=[instance_id])
    inst = resp["Reservations"][0]["Instances"][0]
    return [{"key": t["Key"], "value": t["Value"]} for t in inst.get("Tags", [])]


# ── Schedule next_run_at computation ─────────────────────────────────────────

def compute_next_run(
    frequency: str,
    run_time:  Optional[str],   # "HH:MM"
    run_day:   Optional[str],   # e.g. "monday"
    run_date:  Optional[datetime],
    cron_expr: Optional[str],
    tz_name:   str = "Asia/Kolkata",
) -> Optional[datetime]:
    """
    Compute the next UTC datetime for a schedule.
    All returned datetimes are timezone-aware (UTC).
    """
    from zoneinfo import ZoneInfo
    try:
        tz  = ZoneInfo(tz_name)
    except Exception:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo("Asia/Kolkata")

    now_local = datetime.now(tz)

    if frequency == "once":
        if not run_date:
            return None
        # run_date stored as UTC-naive from DB; assume it is local if no tz
        if run_date.tzinfo is None:
            run_date = run_date.replace(tzinfo=tz)
        return run_date.astimezone(timezone.utc) if run_date > now_local else None

    if not run_time:
        return None

    try:
        h, m = [int(x) for x in run_time.split(":")]
    except Exception:
        return None

    if frequency == "daily":
        candidate = now_local.replace(hour=h, minute=m, second=0, microsecond=0)
        if candidate <= now_local:
            candidate += timedelta(days=1)
        return candidate.astimezone(timezone.utc)

    if frequency == "weekdays":
        candidate = now_local.replace(hour=h, minute=m, second=0, microsecond=0)
        if candidate <= now_local:
            candidate += timedelta(days=1)
        # Advance past weekends
        for _ in range(7):
            if candidate.weekday() < 5:   # 0=Mon … 4=Fri
                break
            candidate += timedelta(days=1)
        return candidate.astimezone(timezone.utc)

    if frequency == "weekly":
        day_map = {"monday":0,"tuesday":1,"wednesday":2,"thursday":3,
                   "friday":4,"saturday":5,"sunday":6}
        target_dow = day_map.get((run_day or "monday").lower(), 0)
        candidate  = now_local.replace(hour=h, minute=m, second=0, microsecond=0)
        days_ahead = (target_dow - candidate.weekday()) % 7
        if days_ahead == 0 and candidate <= now_local:
            days_ahead = 7
        candidate += timedelta(days=days_ahead)
        return candidate.astimezone(timezone.utc)

    if frequency == "custom" and cron_expr:
        try:
            from croniter import croniter
            itr = croniter(cron_expr, now_local)
            nxt = itr.get_next(datetime)
            if nxt.tzinfo is None:
                nxt = nxt.replace(tzinfo=tz)
            return nxt.astimezone(timezone.utc)
        except Exception as e:
            logger.warning(f"[Actions] croniter failed: {e}")
            return None

    return None
