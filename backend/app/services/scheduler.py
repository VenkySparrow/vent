"""
services/scheduler.py
─────────────────────────────────────────────────────────────────
Daily billing cron — fires once per day (default 08:00 UTC).

Architecture
────────────
  ┌──────────────────────────────────────────────────────┐
  │  APScheduler (BackgroundScheduler)                   │
  │  Fires daily at BILLING_CRON_HOUR:BILLING_CRON_MINUTE │
  └────────────────┬─────────────────────────────────────┘
                   │
                   ▼
  For each active AWS account (all customers):
    1. Check — was billing already fetched today? → skip if yes
    2. Call AWS Cost Explorer  (ce:GetCostAndUsage)
    3. Fetch credits applied   (RECORD_TYPE = Credit)
    4. Upsert MonthlyBill rows in DB
    5. Update credits_applied + net_total on matching rows
    6. Log result

Frontend reads only from DB — zero live AWS calls on page load.
"""
from __future__ import annotations

from datetime import datetime, date, timezone

from apscheduler.schedulers.background import BackgroundScheduler

from app.core.config import settings
from app.db.database import SessionLocal
from app.models.aws_account import AWSAccount
from app.models.billing import MonthlyBill
from app.services.aws_service import get_session
from app.services.cost_service import (
    fetch_monthly_bills,
    fetch_credits_applied,
    save_bills,
    save_credits_to_bills,
)
from app.utils.logger import logger

# ── Singleton scheduler instance ─────────────────────────────

_scheduler = BackgroundScheduler(timezone="UTC")


# ── Core job ──────────────────────────────────────────────────

def daily_billing_job() -> None:
    """
    Fetch billing data for every active AWS account across all customers.
    Skips any account whose billing was already fetched today.
    Called automatically by APScheduler — also callable manually via the API.
    """
    logger.info("[Scheduler] daily_billing_job started")
    db = SessionLocal()
    try:
        accounts = db.query(AWSAccount).filter(AWSAccount.is_active == True).all()
        if not accounts:
            logger.info("[Scheduler] No active AWS accounts found — skipping")
            return

        synced, skipped, errors = 0, 0, 0

        for acct in accounts:
            try:
                if _already_synced_today(db, acct):
                    logger.info(
                        f"[Scheduler] {acct.label} (cid={acct.customer_id}) "
                        f"billing already fetched today — skipping"
                    )
                    skipped += 1
                    continue

                logger.info(f"[Scheduler] Fetching billing for {acct.label} ...")
                session = get_session(acct.access_key, acct.secret_key, acct.region)

                # Monthly bills
                bills = fetch_monthly_bills(session, months_back=settings.SYNC_MONTHS_BACK)
                save_bills(db, acct.customer_id, acct, bills)

                # Credits applied
                credits = fetch_credits_applied(session, months_back=settings.SYNC_MONTHS_BACK)
                if credits:
                    save_credits_to_bills(db, acct.customer_id, acct, credits)

                synced += 1
                logger.info(
                    f"[Scheduler] {acct.label} done — "
                    f"{len(bills)} bill months, {len(credits)} credit months"
                )

            except Exception as exc:
                errors += 1
                logger.error(f"[Scheduler] {acct.label} failed: {exc}")

        logger.info(
            f"[Scheduler] daily_billing_job finished — "
            f"synced={synced}, skipped={skipped}, errors={errors}"
        )

    finally:
        db.close()


# ── Helper ────────────────────────────────────────────────────

def _already_synced_today(db, acct: AWSAccount) -> bool:
    """
    Return True if a MonthlyBill row for this account was written today.
    Prevents duplicate API calls if the job fires more than once in a day.
    """
    today_start = datetime.combine(date.today(), datetime.min.time())
    return db.query(MonthlyBill).filter(
        MonthlyBill.customer_id    == acct.customer_id,
        MonthlyBill.aws_account_id == acct.id,
        MonthlyBill.synced_at      >= today_start,
    ).first() is not None


# ── Scheduler lifecycle ───────────────────────────────────────

def run_server_schedules_job() -> None:
    """
    Runs every minute — executes any ServerSchedule whose next_run_at has passed.
    After execution, advances next_run_at to the next occurrence (or None for "once").
    """
    from app.models.server_schedule import ServerSchedule
    from app.models.aws_account import AWSAccount as AWSAcc
    from app.services.aws_service import get_account_session
    from app.services.actions_service import ec2_start, ec2_stop, compute_next_run

    db  = SessionLocal()
    now = datetime.now(timezone.utc)
    try:
        due = db.query(ServerSchedule).filter(
            ServerSchedule.enabled     == True,
            ServerSchedule.next_run_at <= now,
        ).all()

        for sched in due:
            try:
                acct = db.query(AWSAcc).filter(AWSAcc.id == sched.aws_account_id).first()
                if not acct:
                    logger.warning(f"[Schedules] account not found for schedule {sched.id}")
                    continue

                session = get_account_session(acct)
                if sched.action == "start":
                    ec2_start(session, sched.instance_id, sched.region)
                elif sched.action == "stop":
                    ec2_stop(session, sched.instance_id, sched.region)

                sched.last_run_at = now
                logger.info(f"[Schedules] executed {sched.action} on {sched.instance_id}")

                # Advance or disable
                if sched.frequency == "once":
                    sched.enabled    = False
                    sched.next_run_at = None
                else:
                    sched.next_run_at = compute_next_run(
                        sched.frequency, sched.run_time, sched.run_day,
                        sched.run_date, sched.cron_expr, sched.timezone,
                    )

            except Exception as e:
                logger.error(f"[Schedules] failed for {sched.instance_id}: {e}")

        db.commit()
    finally:
        db.close()


def start_scheduler() -> None:
    """
    Register the daily cron job and start the scheduler.
    Called once from main.py lifespan on app startup.
    Set BILLING_CRON_HOUR = -1 in .env to disable auto-billing.
    """
    if settings.BILLING_CRON_HOUR < 0:
        logger.info("[Scheduler] Auto-billing disabled (BILLING_CRON_HOUR = -1)")
        return

    _scheduler.add_job(
        daily_billing_job,
        trigger           = "cron",
        hour              = settings.BILLING_CRON_HOUR,
        minute            = settings.BILLING_CRON_MINUTE,
        id                = "daily_billing",
        replace_existing  = True,
        misfire_grace_time = 3600,
    )
    # Server schedule executor — runs every minute
    _scheduler.add_job(
        run_server_schedules_job,
        trigger          = "interval",
        minutes          = 1,
        id               = "server_schedules",
        replace_existing = True,
    )
    _scheduler.start()
    logger.info(
        f"[Scheduler] Started — daily billing at "
        f"{settings.BILLING_CRON_HOUR:02d}:{settings.BILLING_CRON_MINUTE:02d} UTC"
    )


def stop_scheduler() -> None:
    """Graceful shutdown — called from main.py lifespan teardown."""
    if _scheduler.running:
        _scheduler.shutdown(wait=False)
        logger.info("[Scheduler] Stopped")


def trigger_now() -> None:
    """
    Force-run the billing job immediately.
    Used by POST /api/sync/billing — bypasses the already-synced-today check.
    """
    logger.info("[Scheduler] Manual trigger — running daily_billing_job now")
    daily_billing_job()
