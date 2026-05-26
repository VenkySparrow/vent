"""
api/actions.py
Server Actions & Controls endpoints:
  POST /api/actions/ec2        — start / stop / reboot one instance
  GET  /api/actions/state      — refresh instance state
  GET  /api/actions/tags       — get current tags
  POST /api/actions/tags       — create/update tags
  DELETE /api/actions/tags     — delete tags
  GET  /api/actions/schedules  — list schedules for customer
  POST /api/actions/schedules  — create schedule
  PUT  /api/actions/schedules/{id} — update schedule
  DELETE /api/actions/schedules/{id} — delete schedule
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.database import get_db
from app.models.aws_account import AWSAccount
from app.models.server_schedule import ServerSchedule
from app.models.user import User
from app.services.aws_service import get_account_session
from app.models.deleted_bin import DeletedServer
from app.models.server import Server
from app.services.actions_service import (
    ec2_start, ec2_stop, ec2_reboot, ec2_terminate,
    ec2_get_state, ec2_get_tags,
    ec2_create_tags, ec2_delete_tags,
    compute_next_run,
)
from app.utils.logger import logger

router = APIRouter(prefix="/api/actions", tags=["actions"])


# ── Helpers ───────────────────────────────────────────────────────────────────

def _move_to_bin(db: Session, customer_id: str, acct: AWSAccount, instance_id: str) -> None:
    """Move a server record to deleted_servers after AWS termination."""
    srv = db.query(Server).filter(
        Server.customer_id == customer_id,
        Server.instance_id == instance_id,
    ).first()
    if not srv:
        return
    already = db.query(DeletedServer).filter(
        DeletedServer.customer_id          == customer_id,
        DeletedServer.original_instance_id == instance_id,
    ).first()
    if not already:
        db.add(DeletedServer(
            customer_id          = customer_id,
            aws_account_id       = str(acct.id),
            account_label        = acct.label,
            original_instance_id = instance_id,
            name                 = srv.name,
            ip_address           = srv.ip_address,
            spec                 = srv.spec,
            os                   = srv.os,
            region               = srv.region,
            type                 = srv.type,
            monthly_cost         = srv.monthly_cost,
            state                = "terminated",
            server_data          = srv.raw_tags or {},
            deleted_by           = None,
            is_permanent         = False,
        ))
        db.commit()


def _get_account(db: Session, account_id: str, customer_id) -> AWSAccount:
    acct = db.query(AWSAccount).filter(
        AWSAccount.id          == account_id,
        AWSAccount.customer_id == customer_id,
        AWSAccount.is_active   == True,
    ).first()
    if not acct:
        raise HTTPException(404, "AWS account not found")
    return acct


# ── Schemas ───────────────────────────────────────────────────────────────────

class EC2ActionRequest(BaseModel):
    action:     str           # "start" | "stop" | "reboot"
    instance_id: str
    account_id: str
    region:     str


class TagEntry(BaseModel):
    key:   str
    value: str


class TagRequest(BaseModel):
    instance_id: str
    account_id:  str
    region:      str
    add:         List[TagEntry]  = []
    remove:      List[str]       = []   # list of key names to delete


class ScheduleCreate(BaseModel):
    name:        str
    instance_id: str
    server_name: Optional[str] = ""
    account_id:  str
    region:      str
    action:      str            # "start" | "stop"
    frequency:   str            # "once"|"daily"|"weekdays"|"weekly"|"custom"
    run_time:    Optional[str]  = None   # "HH:MM"
    run_day:     Optional[str]  = None
    run_date:    Optional[datetime] = None
    cron_expr:   Optional[str]  = None
    timezone:    str            = "Asia/Kolkata"
    enabled:     bool           = True


class ScheduleUpdate(BaseModel):
    name:       Optional[str]  = None
    action:     Optional[str]  = None
    frequency:  Optional[str]  = None
    run_time:   Optional[str]  = None
    run_day:    Optional[str]  = None
    run_date:   Optional[datetime] = None
    cron_expr:  Optional[str]  = None
    timezone:   Optional[str]  = None
    enabled:    Optional[bool] = None


# ── Routes ────────────────────────────────────────────────────────────────────

@router.post("/ec2")
def ec2_action(
    req:          EC2ActionRequest,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """Start, stop, reboot, or terminate a single EC2 instance."""
    if req.action not in ("start", "stop", "reboot", "terminate"):
        raise HTTPException(400, f"Unknown action: {req.action}")

    acct    = _get_account(db, req.account_id, current_user.customer_id)
    session = get_account_session(acct)

    try:
        if req.action == "start":
            result = ec2_start(session, req.instance_id, req.region)
        elif req.action == "stop":
            result = ec2_stop(session, req.instance_id, req.region)
        elif req.action == "reboot":
            result = ec2_reboot(session, req.instance_id, req.region)
        else:  # terminate
            result = ec2_terminate(session, req.instance_id, req.region)
            _move_to_bin(db, str(current_user.customer_id), acct, req.instance_id)

        logger.info(f"[Actions] {req.action} {req.instance_id} by {current_user.email}")
        return {"ok": True, **result}

    except Exception as e:
        logger.error(f"[Actions] ec2_{req.action} failed: {e}")
        raise HTTPException(400, str(e))


@router.get("/state")
def get_state(
    instance_id: str,
    account_id:  str,
    region:      str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """Refresh the live state of one instance."""
    acct    = _get_account(db, account_id, current_user.customer_id)
    session = get_account_session(acct)
    try:
        return ec2_get_state(session, instance_id, region)
    except Exception as e:
        raise HTTPException(400, str(e))


@router.get("/tags")
def get_tags(
    instance_id: str,
    account_id:  str,
    region:      str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    acct    = _get_account(db, account_id, current_user.customer_id)
    session = get_account_session(acct)
    try:
        return {"tags": ec2_get_tags(session, instance_id, region)}
    except Exception as e:
        raise HTTPException(400, str(e))


@router.post("/tags")
def update_tags(
    req:          TagRequest,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    acct    = _get_account(db, req.account_id, current_user.customer_id)
    session = get_account_session(acct)
    try:
        if req.add:
            ec2_create_tags(session, req.instance_id, req.region,
                            [{"key": t.key, "value": t.value} for t in req.add])
        if req.remove:
            ec2_delete_tags(session, req.instance_id, req.region, req.remove)
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


# ── Schedules ─────────────────────────────────────────────────────────────────

@router.get("/schedules")
def list_schedules(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    rows = db.query(ServerSchedule).filter(
        ServerSchedule.customer_id == str(current_user.customer_id)
    ).order_by(ServerSchedule.next_run_at).all()
    return {"schedules": [_fmt_schedule(s) for s in rows]}


@router.post("/schedules", status_code=201)
def create_schedule(
    req:          ScheduleCreate,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    # Validate account belongs to customer
    acct = _get_account(db, req.account_id, current_user.customer_id)

    next_run = compute_next_run(
        req.frequency, req.run_time, req.run_day,
        req.run_date, req.cron_expr, req.timezone,
    )
    sched = ServerSchedule(
        customer_id    = str(current_user.customer_id),
        name           = req.name,
        instance_id    = req.instance_id,
        server_name    = req.server_name or "",
        aws_account_id = req.account_id,
        account_label  = acct.label,
        region         = req.region,
        action         = req.action,
        frequency      = req.frequency,
        run_time       = req.run_time,
        run_day        = req.run_day,
        run_date       = req.run_date,
        cron_expr      = req.cron_expr,
        timezone       = req.timezone,
        enabled        = req.enabled,
        next_run_at    = next_run,
    )
    db.add(sched)
    db.commit()
    db.refresh(sched)
    return _fmt_schedule(sched)


@router.put("/schedules/{schedule_id}")
def update_schedule(
    schedule_id:  str,
    req:          ScheduleUpdate,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    sched = db.query(ServerSchedule).filter(
        ServerSchedule.id          == schedule_id,
        ServerSchedule.customer_id == str(current_user.customer_id),
    ).first()
    if not sched:
        raise HTTPException(404, "Schedule not found")

    for field, val in req.model_dump(exclude_none=True).items():
        setattr(sched, field, val)

    # Recompute next_run_at
    sched.next_run_at = compute_next_run(
        sched.frequency, sched.run_time, sched.run_day,
        sched.run_date, sched.cron_expr, sched.timezone,
    )
    db.commit()
    db.refresh(sched)
    return _fmt_schedule(sched)


@router.delete("/schedules/{schedule_id}", status_code=204)
def delete_schedule(
    schedule_id:  str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    sched = db.query(ServerSchedule).filter(
        ServerSchedule.id          == schedule_id,
        ServerSchedule.customer_id == str(current_user.customer_id),
    ).first()
    if not sched:
        raise HTTPException(404, "Schedule not found")
    db.delete(sched)
    db.commit()


# ── Formatter ─────────────────────────────────────────────────────────────────

def _fmt_schedule(s: ServerSchedule) -> dict:
    def _iso(dt):
        return dt.isoformat() if dt else None
    return {
        "id":            s.id,
        "name":          s.name,
        "instance_id":   s.instance_id,
        "server_name":   s.server_name,
        "account_label": s.account_label,
        "region":        s.region,
        "action":        s.action,
        "frequency":     s.frequency,
        "run_time":      s.run_time,
        "run_day":       s.run_day,
        "cron_expr":     s.cron_expr,
        "timezone":      s.timezone,
        "enabled":       s.enabled,
        "created_at":    _iso(s.created_at),
        "last_run_at":   _iso(s.last_run_at),
        "next_run_at":   _iso(s.next_run_at),
    }
