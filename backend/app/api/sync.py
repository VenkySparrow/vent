"""
api/sync.py
Trigger data sync + poll job status.
Sync runs as a FastAPI BackgroundTask (no Celery needed at this stage).
"""
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from sqlalchemy.orm import Session

from app.core.security import get_current_user, require_role, decrypt_field
from app.db.database import get_db, SessionLocal
from app.models.aws_account import AWSAccount
from app.models.user import User
from app.services.aws_service import get_session, get_role_session
from app.services.server_service import fetch_ec2_instances, fetch_lightsail_instances, save_servers, move_terminated_to_bin
from app.services.cost_service import fetch_monthly_bills, fetch_credits_applied, save_bills, save_credits_to_bills
from app.services.scheduler import trigger_now
from app.core.config import settings
from app.utils.logger import logger

router = APIRouter(prefix="/api/sync", tags=["sync"])

# ── In-memory job store ───────────────────────────────────────
_jobs: dict[str, dict] = {}

# All EC2 regions to scan
_ALL_REGIONS = [
    "us-east-1", "us-east-2", "us-west-1", "us-west-2",
    "ap-south-1", "ap-south-2", "ap-southeast-1", "ap-southeast-2",
    "ap-northeast-1", "ap-northeast-2", "ap-northeast-3",
    "eu-west-1", "eu-west-2", "eu-west-3", "eu-central-1", "eu-north-1",
    "ca-central-1", "sa-east-1", "me-south-1", "af-south-1",
]

# All Lightsail regions
_LS_REGIONS = [
    "us-east-1", "us-east-2", "us-west-2",
    "eu-west-1", "eu-west-2", "eu-west-3", "eu-central-1", "eu-north-1",
    "ap-northeast-1", "ap-northeast-2", "ap-northeast-3",
    "ap-south-1", "ap-southeast-1", "ap-southeast-2",
    "ca-central-1", "sa-east-1",
]


# ── Session builder from snapshot dict ───────────────────────

def _build_session(acct: dict, region: str) -> object:
    """Build boto3 Session from account snapshot — supports both key and role auth."""
    if acct.get("access_type") == "role":
        return get_role_session(
            role_arn    = acct["role_arn"],
            region      = region,
            external_id = acct.get("external_id") or "",
        )
    return get_session(acct["access_key"], acct["secret_key"], region)


# ── Routes ────────────────────────────────────────────────────

@router.post("/run")
def run_sync(
    background_tasks: BackgroundTasks,
    current_user: User    = Depends(require_role("owner", "admin")),
    db:           Session = Depends(get_db),
):
    """
    Queue a full sync for all connected AWS accounts.
    Returns job_id immediately — poll /sync/status/{job_id} for progress.
    """
    accounts = db.query(AWSAccount).filter(
        AWSAccount.customer_id == current_user.customer_id,
        AWSAccount.is_active   == True,
    ).all()

    if not accounts:
        raise HTTPException(400, "No AWS accounts connected. Connect an account first.")

    # Prevent concurrent syncs for the same customer
    running = [j for j in _jobs.values()
               if j.get("customer_id") == str(current_user.customer_id)
               and j.get("status") == "running"]
    if running:
        raise HTTPException(409, "A sync is already running. Please wait.")

    job_id = str(uuid.uuid4())
    _jobs[job_id] = {
        "job_id":      job_id,
        "customer_id": str(current_user.customer_id),
        "status":      "queued",
        "started_at":  datetime.now(timezone.utc).isoformat(),
        "finished_at": None,
        "stats":       {},
        "error":       None,
    }

    # Snapshot all credential fields — background task runs after DB session is closed
    account_snapshots = [
        {
            "id":          str(a.id),
            "label":       a.label,
            "access_type": a.access_type or "key",
            "access_key":  a.access_key  or "",
            "secret_key":  decrypt_field(a.secret_key or ""),
            "role_arn":    getattr(a, "role_arn", None) or "",
            "external_id": getattr(a, "external_id", None) or "",
            "region":      a.region or "ap-south-1",
        }
        for a in accounts
    ]

    background_tasks.add_task(
        _execute_sync,
        job_id      = job_id,
        customer_id = str(current_user.customer_id),
        accounts    = account_snapshots,
    )

    return {"job_id": job_id, "status": "queued", "accounts": len(accounts)}


@router.get("/status/{job_id}")
def sync_status(job_id: str, current_user: User = Depends(get_current_user)):
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    if job.get("customer_id") != str(current_user.customer_id):
        raise HTTPException(403, "Not your job")
    return job


@router.get("/jobs")
def list_jobs(current_user: User = Depends(get_current_user)):
    """Return the last 20 sync jobs for this customer."""
    customer_jobs = [
        j for j in _jobs.values()
        if j.get("customer_id") == str(current_user.customer_id)
    ]
    customer_jobs.sort(key=lambda j: j["started_at"], reverse=True)
    return customer_jobs[:20]


@router.post("/billing")
def trigger_billing_sync(
    background_tasks: BackgroundTasks,
    current_user: User = Depends(require_role("owner", "admin")),
):
    """Manually trigger the daily billing fetch right now."""
    background_tasks.add_task(trigger_now)
    return {
        "message":      "Billing sync triggered",
        "triggered_at": datetime.now(timezone.utc).isoformat(),
    }


# ── Background task ───────────────────────────────────────────

def _execute_sync(job_id: str, customer_id: str, accounts: list[dict]):
    """
    Runs after the HTTP response is sent.
    Opens its own DB session (the request session is already closed).
    """
    db = SessionLocal()
    _jobs[job_id]["status"] = "running"

    stats = {
        "accounts_synced": 0,
        "servers_found":   0,
        "servers_binned":  0,
        "bills_updated":   0,
        "errors":          [],
    }

    try:
        for acct in accounts:
            db_account = None
            try:
                label = acct["label"]
                logger.info(f"[Sync] {label} starting…")

                db_account = db.query(AWSAccount).filter(AWSAccount.id == acct["id"]).first()
                if db_account:
                    db_account.sync_status = "running"
                    db.commit()

                # ── Build sessions using the correct auth method ──────────
                session         = _build_session(acct, acct["region"])
                pricing_session = _build_session(acct, "us-east-1")

                # ── Discover enabled EC2 regions ──────────────────────────
                try:
                    ec2_client  = session.client("ec2", region_name=acct["region"])
                    all_regions = [
                        r["RegionName"]
                        for r in ec2_client.describe_regions(
                            Filters=[{"Name": "opt-in-status",
                                      "Values": ["opt-in-not-required", "opted-in"]}]
                        )["Regions"]
                    ]
                    if not all_regions:
                        all_regions = _ALL_REGIONS
                except Exception as e:
                    logger.warning(f"[Sync] describe_regions failed ({label}): {e} — using default list")
                    all_regions = _ALL_REGIONS

                # ── Fetch all EC2 instances across all regions ────────────
                all_servers = []
                for reg in all_regions:
                    all_servers += fetch_ec2_instances(session, reg, pricing_session)

                # ── Fetch all Lightsail instances across all LS regions ───
                ls_errors = 0
                for reg in _LS_REGIONS:
                    before = len(all_servers)
                    all_servers += fetch_lightsail_instances(session, reg)
                    # fetch_lightsail_instances returns [] on error — detect via logger
                    # We track errors via a separate check below

                # Detect if Lightsail fetch had widespread errors by comparing
                # Lightsail server count to zero when previous snapshot had some.
                ls_count_now = sum(1 for s in all_servers if s.get("type") == "Lightsail")
                if ls_count_now == 0:
                    from app.models.server import Server as _Server
                    from sqlalchemy import func as _func
                    prev_ls_count = db.query(_Server).filter(
                        _Server.customer_id   == customer_id,
                        _Server.aws_account_id == db_account.id if db_account else None,
                        _Server.type          == "Lightsail",
                    ).count() if db_account else 0
                    if prev_ls_count > 0:
                        ls_errors = prev_ls_count
                        logger.warning(
                            f"[Sync] {label} — Lightsail fetch returned 0 servers but DB has "
                            f"{prev_ls_count} previous Lightsail entries. "
                            f"Skipping snapshot save to avoid overwriting valid data. "
                            f"Check IAM permission: lightsail:GetInstances"
                        )

                # ── Persist servers (only if Lightsail did not fail) ──────
                if db_account and ls_errors == 0:
                    saved = save_servers(db, customer_id, db_account, all_servers)
                    stats["servers_found"] += saved

                    # ── Auto-bin terminated servers ───────────────────────
                    current_ids = {s["instance_id"] for s in all_servers}
                    binned = move_terminated_to_bin(db, customer_id, db_account, current_ids)
                    if binned:
                        stats["servers_binned"] += binned
                        logger.info(f"[Sync] {label} — {binned} terminated server(s) moved to deleted bin")
                elif db_account and ls_errors > 0:
                    stats["errors"].append({"account": label, "error": f"Lightsail fetch returned 0 results (was {ls_errors}). Snapshot skipped."})

                # ── Fetch & persist monthly bills (full Cost Explorer) ────
                months = settings.SYNC_MONTHS_BACK
                bills  = fetch_monthly_bills(session, months_back=months)
                if db_account:
                    save_bills(db, customer_id, db_account, bills)
                    stats["bills_updated"] += len(bills)

                # ── Fetch & apply credits ─────────────────────────────────
                credits = fetch_credits_applied(session, months_back=months)
                if db_account and credits:
                    save_credits_to_bills(db, customer_id, db_account, credits)

                # ── Mark success ──────────────────────────────────────────
                if db_account:
                    db_account.sync_status    = "success"
                    db_account.sync_error     = None
                    db_account.last_synced_at = datetime.now(timezone.utc)
                    db.commit()

                stats["accounts_synced"] += 1
                logger.info(
                    f"[Sync] {label} done — "
                    f"{len(all_servers)} servers, {len(bills)} bill months"
                )

            except Exception as e:
                logger.error(f"[Sync] {acct['label']} failed: {e}", exc_info=True)
                stats["errors"].append({"account": acct["label"], "error": str(e)})

                if db_account:
                    db_account.sync_status = "error"
                    db_account.sync_error  = str(e)
                    db.commit()

        final_status = "success" if not stats["errors"] else (
            "partial" if stats["accounts_synced"] > 0 else "error"
        )
        _jobs[job_id].update({
            "status":      final_status,
            "finished_at": datetime.now(timezone.utc).isoformat(),
            "stats":       stats,
        })
        logger.info(f"[Sync] job {job_id} finished — {final_status}: {stats}")

    except Exception as e:
        logger.error(f"[Sync] job {job_id} crashed: {e}", exc_info=True)
        _jobs[job_id].update({
            "status":      "error",
            "finished_at": datetime.now(timezone.utc).isoformat(),
            "error":       str(e),
        })
    finally:
        db.close()
