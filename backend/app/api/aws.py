"""
api/aws.py
Connect, list, verify, and disconnect AWS accounts using access key + secret key.
"""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.security import get_current_user, require_role, encrypt_field, decrypt_field
from app.db.database import get_db
from app.models.aws_account import AWSAccount
from app.models.user import User
from app.services.aws_service import verify_aws_connection, verify_role_connection

router = APIRouter(prefix="/api/aws", tags=["aws"])


# ── Schemas ───────────────────────────────────────────────────

class ConnectRequest(BaseModel):
    label:       str
    region:      str = "ap-south-1"
    access_type: str = "key"          # "key" | "role"
    # Access Key fields (access_type = "key")
    access_key:  Optional[str] = None
    secret_key:  Optional[str] = None
    # IAM Role fields (access_type = "role")
    role_arn:    Optional[str] = None
    external_id: Optional[str] = None


class UpdateRequest(BaseModel):
    label:       Optional[str] = None
    region:      Optional[str] = None
    access_type: Optional[str] = None
    access_key:  Optional[str] = None
    secret_key:  Optional[str] = None
    role_arn:    Optional[str] = None
    external_id: Optional[str] = None


# ── Routes ────────────────────────────────────────────────────

@router.get("/accounts")
def list_accounts(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    accounts = db.query(AWSAccount).filter(
        AWSAccount.customer_id == current_user.customer_id,
        AWSAccount.is_active   == True,
    ).all()
    return [_format(a) for a in accounts]


@router.post("/accounts", status_code=201)
def connect_account(
    req:          ConnectRequest,
    current_user: User    = Depends(require_role("owner", "admin")),
    db:           Session = Depends(get_db),
):
    """
    Connect a new AWS account using Access Key + Secret Key.
    1. Calls sts:GetCallerIdentity to verify the credentials work.
    2. Saves the credentials to the database.
    """
    # Unique label per customer
    if db.query(AWSAccount).filter(
        AWSAccount.customer_id == current_user.customer_id,
        AWSAccount.label       == req.label,
        AWSAccount.is_active   == True,
    ).first():
        raise HTTPException(400, f"Account with label '{req.label}' already connected")

    # Verify credentials before saving
    try:
        if req.access_type == "role":
            if not req.role_arn:
                raise HTTPException(400, "role_arn is required for IAM role access type")
            info = verify_role_connection(req.role_arn, req.region, req.external_id or "")
        else:
            if not req.access_key or not req.secret_key:
                raise HTTPException(400, "access_key and secret_key are required for key access type")
            info = verify_aws_connection(req.access_key, req.secret_key, req.region)
    except ValueError as e:
        raise HTTPException(400, str(e))

    account = AWSAccount(
        customer_id = current_user.customer_id,
        label       = req.label,
        access_type = req.access_type,
        access_key  = req.access_key,
        secret_key  = encrypt_field(req.secret_key) if req.secret_key else None,
        role_arn    = req.role_arn,
        external_id = req.external_id,
        region      = req.region,
        account_id  = info["account_id"],
        sync_status = "never",
    )
    db.add(account)
    db.commit()
    db.refresh(account)

    return {**_format(account), "message": "AWS account connected successfully"}


@router.post("/accounts/{account_id}/verify")
def verify_account(
    account_id:   str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """Re-test credentials for an already-connected account."""
    account = _get_account(db, account_id, current_user.customer_id)
    try:
        if account.access_type == "role":
            info = verify_role_connection(account.role_arn, account.region, account.external_id or "")
        else:
            info = verify_aws_connection(account.access_key, decrypt_field(account.secret_key), account.region)
        return {
            "status":     "ok",
            "account_id": info["account_id"],
            "arn":        info["arn"],
        }
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.put("/accounts/{account_id}")
def update_account(
    account_id:   str,
    req:          UpdateRequest,
    current_user: User    = Depends(require_role("owner", "admin")),
    db:           Session = Depends(get_db),
):
    account = _get_account(db, account_id, current_user.customer_id)
    if req.label:      account.label      = req.label
    if req.access_key: account.access_key = req.access_key
    if req.secret_key: account.secret_key = encrypt_field(req.secret_key)
    if req.region:     account.region     = req.region
    db.commit()
    return _format(account)


@router.post("/accounts/{account_id}/sync")
def sync_account(
    account_id:   str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """Trigger a full sync (servers + billing) for one account in the background."""
    from fastapi import BackgroundTasks
    from app.db.database import SessionLocal
    from app.services.aws_service import get_session
    from app.services.server_service import fetch_ec2_instances, fetch_lightsail_instances, save_servers
    from app.models.server import Server
    from app.services.cost_service import fetch_monthly_bills, fetch_credits_applied, save_bills, save_credits_to_bills
    from app.core.config import settings as cfg
    from app.utils.logger import logger
    from datetime import datetime, timezone
    import threading

    account = _get_account(db, account_id, current_user.customer_id)
    snap = {
        "id": str(account.id), "label": account.label,
        "access_key": account.access_key,
        "secret_key": decrypt_field(account.secret_key),
        "region": account.region,
    }
    cid = str(current_user.customer_id)

    _LS_REGIONS = [
        "us-east-1", "us-east-2", "us-west-2",
        "eu-west-1", "eu-west-2", "eu-west-3", "eu-central-1", "eu-north-1",
        "ap-northeast-1", "ap-northeast-2", "ap-northeast-3",
        "ap-south-1", "ap-southeast-1", "ap-southeast-2",
        "ca-central-1", "sa-east-1",
    ]

    def _run():
        _db = SessionLocal()
        try:
            acc = _db.query(AWSAccount).filter(AWSAccount.id == snap["id"]).first()
            if acc:
                acc.sync_status = "running"; _db.commit()
            session         = get_session(snap["access_key"], snap["secret_key"], snap["region"])
            pricing_session = get_session(snap["access_key"], snap["secret_key"], "us-east-1")
            _ALL_REGIONS = [
                "us-east-1","us-east-2","us-west-1","us-west-2",
                "ap-south-1","ap-south-2","ap-southeast-1","ap-southeast-2",
                "ap-northeast-1","ap-northeast-2","ap-northeast-3",
                "eu-west-1","eu-west-2","eu-west-3","eu-central-1","eu-north-1",
                "ca-central-1","sa-east-1","me-south-1","af-south-1",
            ]
            ec2_client = session.client("ec2", region_name=snap["region"])
            try:
                all_regions = [r["RegionName"] for r in ec2_client.describe_regions(
                    Filters=[{"Name":"opt-in-status","Values":["opt-in-not-required","opted-in"]}]
                )["Regions"]] or _ALL_REGIONS
            except Exception:
                all_regions = _ALL_REGIONS
            servers = []
            for region in all_regions:
                servers += fetch_ec2_instances(session, region, pricing_session)
            for region in _LS_REGIONS:
                servers += fetch_lightsail_instances(session, region)
            acc2 = _db.query(AWSAccount).filter(AWSAccount.id == snap["id"]).first()
            # Guard: if Lightsail returned 0 but DB has previous Lightsail data,
            # skip save to avoid overwriting valid data with a partial snapshot.
            ls_now = sum(1 for s in servers if s.get("type") == "Lightsail")
            prev_ls = _db.query(Server).filter(
                Server.aws_account_id == snap["id"],
                Server.type           == "Lightsail",
            ).count() if acc2 else 0
            ls_fetch_ok = (ls_now > 0 or prev_ls == 0)
            if acc2 and servers and ls_fetch_ok:
                save_servers(_db, cid, acc2, servers)
            elif acc2 and not ls_fetch_ok:
                logger.warning(f"[SingleSync] {snap['label']} — Lightsail returned 0 but DB has {prev_ls}. Snapshot skipped. Check lightsail:GetInstances IAM permission.")
            bills = fetch_monthly_bills(session, months_back=cfg.SYNC_MONTHS_BACK)
            if bills and acc2:
                save_bills(_db, cid, acc2, bills)
                credits = fetch_credits_applied(session, months_back=cfg.SYNC_MONTHS_BACK)
                if credits:
                    save_credits_to_bills(_db, cid, acc2, credits)
            if acc2:
                acc2.sync_status = "success"
                acc2.last_synced_at = datetime.now(timezone.utc)
                acc2.sync_error = None
                _db.commit()
            logger.info(f"[SingleSync] {snap['label']} done — {len(servers)} servers, {len(bills)} bill months")
        except Exception as exc:
            logger.error(f"[SingleSync] {snap['label']} failed: {exc}")
            err_acc = _db.query(AWSAccount).filter(AWSAccount.id == snap["id"]).first()
            if err_acc:
                err_acc.sync_status = "error"; err_acc.sync_error = str(exc); _db.commit()
        finally:
            _db.close()

    threading.Thread(target=_run, daemon=True).start()
    return {"message": f"Sync started for {account.label}", "account_id": account_id}


@router.delete("/accounts/{account_id}")
def disconnect_account(
    account_id:   str,
    current_user: User    = Depends(require_role("owner")),
    db:           Session = Depends(get_db),
):
    account = _get_account(db, account_id, current_user.customer_id)
    account.is_active = False
    db.commit()
    return {"message": f"AWS account '{account.label}' disconnected"}


# ── Helpers ───────────────────────────────────────────────────

def _get_account(db: Session, account_id: str, customer_id) -> AWSAccount:
    account = db.query(AWSAccount).filter(
        AWSAccount.id          == account_id,
        AWSAccount.customer_id == customer_id,
        AWSAccount.is_active   == True,
    ).first()
    if not account:
        raise HTTPException(404, "AWS account not found")
    return account


def _format(a: AWSAccount) -> dict:
    return {
        "id":             str(a.id),
        "label":          a.label,
        "region":         a.region,
        "account_id":     a.account_id,
        "access_type":    a.access_type or "key",
        "sync_status":    a.sync_status,
        "last_synced_at": a.last_synced_at.isoformat() if a.last_synced_at else None,
        "sync_error":     a.sync_error,
        # Key mode — mask access key, never expose secret
        "access_key":     (a.access_key[:4] + "****" + a.access_key[-4:]) if a.access_key else None,
        # Role mode — show role ARN (not sensitive), hide external_id
        "role_arn":       a.role_arn or None,
    }
