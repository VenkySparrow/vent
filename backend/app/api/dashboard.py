"""
api/dashboard.py
Returns dashboard data in the SAME JSON shape as data.json.
app.js works unchanged — no frontend logic modifications needed.
"""
from datetime import date
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import func as sqlfunc

from app.core.security import get_current_user
from app.db.database import get_db
from app.models.aws_account import AWSAccount
from app.models.billing import MonthlyBill
from app.models.deleted_bin import DeletedServer
from app.models.server import Server
from app.models.user import User
from app.utils.helpers import month_name

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/summary")
def get_dashboard(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """
    Single endpoint — returns the full dashboard payload.
    Shape matches data.json exactly so existing app.js renders it without changes.
    """
    cid = current_user.customer_id

    # ── AWS accounts ──────────────────────────────────────────
    accounts = db.query(AWSAccount).filter(
        AWSAccount.customer_id == cid,
        AWSAccount.is_active   == True,
    ).all()

    # ── Latest servers (most recent snapshot date PER ACCOUNT) ──
    # Each account may have been synced on a different day, so we
    # query the latest snapshot_date independently per account_label.
    servers_by_label: dict[str, list] = {a.label: [] for a in accounts}

    for label in list(servers_by_label.keys()):
        latest = (
            db.query(sqlfunc.max(Server.snapshot_date))
            .filter(Server.customer_id == cid, Server.account_label == label)
            .scalar()
        )
        if not latest:
            continue
        rows = db.query(Server).filter(
            Server.customer_id   == cid,
            Server.account_label == label,
            Server.snapshot_date == latest,
        ).all()
        for s in rows:
            servers_by_label[label].append(_fmt_server(s))

    # ── Bills ─────────────────────────────────────────────────
    raw_bills = db.query(MonthlyBill).filter(
        MonthlyBill.customer_id == cid,
    ).order_by(MonthlyBill.year.desc(), MonthlyBill.month.desc()).all()

    # Build per-account sorted lists to compute month-over-month totalCompare
    _bills_by_acct: dict[str, list] = {}
    for b in raw_bills:
        _bills_by_acct.setdefault(b.account_label, []).append(b)
    for lst in _bills_by_acct.values():
        lst.sort(key=lambda x: (x.year, x.month))

    bills = []
    for b in raw_bills:
        acct_sorted = _bills_by_acct.get(b.account_label, [])
        idx = next((i for i, x in enumerate(acct_sorted) if x.id == b.id), -1)
        def _net(row):
            return float(row.net_total if row.net_total is not None else (row.total or 0))

        total_compare = round(_net(b) - _net(acct_sorted[idx - 1]), 2) if idx > 0 else 0

        bills.append({
            "key":          f"{b.account_label}-{month_name(b.month)}-{b.year}",
            "account":      b.account_label,
            "month":        month_name(b.month),
            "year":         b.year,
            "services":     [
                {
                    "name":    s.get("service") or s.get("name") or "",
                    "cost":    float(s.get("amount") or s.get("cost") or 0),
                    "compare": float(s.get("vs_last_month") or s.get("compare") or 0),
                }
                for s in (b.services or [])
                if s.get("service") or s.get("name")
            ],
            "total":        float(b.total or 0),      # gross usage (for credits remaining calc)
            "totalCompare": total_compare,
            "credits":      float(b.credits_applied or 0),
            "net_total":    _net(b),                  # actual billed amount (matches AWS console)
        })

    # ── Credits (from bills — credits_applied per account/month) ─
    credits = _build_credits(raw_bills)

    # ── Deleted bin ───────────────────────────────────────────
    deleted_rows = db.query(DeletedServer).filter(
        DeletedServer.customer_id  == cid,
        DeletedServer.is_permanent == False,
    ).order_by(DeletedServer.deleted_at.desc()).all()

    # ── Billing status per account ────────────────────────────
    billing_status = []
    for acct in accounts:
        latest_bill = (
            db.query(MonthlyBill)
            .filter(
                MonthlyBill.customer_id    == cid,
                MonthlyBill.aws_account_id == acct.id,
            )
            .order_by(MonthlyBill.year.desc(), MonthlyBill.month.desc())
            .first()
        )
        credits_applied_total = sum(
            float(b.credits_applied or 0)
            for b in raw_bills
            if b.account_label == acct.label
        )
        billing_status.append({
            "account":                   acct.label,
            "credits_remaining_balance": None,   # Set manually in settings
            "credits_applied_to_date":   round(credits_applied_total, 2),
            "latest_bill_total":         float(latest_bill.total) if latest_bill else 0,
            "net_after_bill":            float(latest_bill.net_total or latest_bill.total) if latest_bill else 0,
            "updated_at":                acct.last_synced_at.isoformat() if acct.last_synced_at else None,
        })

    # ── Sync timestamp ────────────────────────────────────────
    synced_at = "Never"
    if accounts:
        last_sync = max(
            (a.last_synced_at for a in accounts if a.last_synced_at),
            default=None,
        )
        if last_sync:
            synced_at = last_sync.strftime("%Y-%m-%d %H:%M UTC")

    return {
        "iha":            servers_by_label.get("IHA", []),
        "india":          servers_by_label.get("India", []),
        "usa":            servers_by_label.get("USA", []),
        "woofly":         servers_by_label.get("Woofly", []),
        "deleted":        [_fmt_deleted(d) for d in deleted_rows],
        "bills":          bills,
        "credits":        credits,
        "billing_status": billing_status,
        "changes":        [],
        "synced_at":      synced_at,
    }


# ── Servers endpoints ─────────────────────────────────────────

@router.get("/servers")
def list_servers(
    account:      str | None = None,
    state:        str | None = None,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    cid = current_user.customer_id

    # Get latest snapshot per account (or per specified account)
    labels_query = db.query(Server.account_label).filter(Server.customer_id == cid).distinct()
    if account:
        labels_query = labels_query.filter(Server.account_label == account)
    labels = [r[0] for r in labels_query.all()]

    results = []
    for lbl in labels:
        latest = (
            db.query(sqlfunc.max(Server.snapshot_date))
            .filter(Server.customer_id == cid, Server.account_label == lbl)
            .scalar()
        )
        if not latest:
            continue
        q = db.query(Server).filter(
            Server.customer_id   == cid,
            Server.account_label == lbl,
            Server.snapshot_date == latest,
        )
        if state: q = q.filter(Server.state == state)
        results.extend([_fmt_server(s) for s in q.all()])

    return results


@router.delete("/servers/{server_id}")
def delete_server(
    server_id:    str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """Move a server to the deleted bin (soft delete)."""
    cid = current_user.customer_id
    server = db.query(Server).filter(
        Server.id          == server_id,
        Server.customer_id == cid,
    ).first()
    if not server:
        raise HTTPException(404, "Server not found")

    db.add(DeletedServer(
        customer_id          = cid,
        aws_account_id       = server.aws_account_id,
        account_label        = server.account_label,
        original_instance_id = server.instance_id,
        name                 = server.name,
        ip_address           = server.ip_address,
        spec                 = server.spec,
        os                   = server.os,
        region               = server.region,
        type                 = server.type,
        monthly_cost         = server.monthly_cost,
        state                = server.state,
        server_data          = _fmt_server(server),
        deleted_by           = current_user.id,
    ))

    # Remove all snapshots of this instance for this customer
    db.query(Server).filter(
        Server.customer_id == cid,
        Server.instance_id == server.instance_id,
    ).delete()

    db.commit()
    return {"message": f"Server '{server.name}' moved to deleted bin"}


# ── Deleted bin endpoints ─────────────────────────────────────

@router.get("/deleted")
def list_deleted(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.query(DeletedServer).filter(
        DeletedServer.customer_id  == current_user.customer_id,
        DeletedServer.is_permanent == False,
    ).order_by(DeletedServer.deleted_at.desc()).all()
    return [_fmt_deleted(d) for d in rows]


@router.post("/deleted/{deleted_id}/restore")
def restore_server(
    deleted_id:   str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    row = db.query(DeletedServer).filter(
        DeletedServer.id          == deleted_id,
        DeletedServer.customer_id == current_user.customer_id,
    ).first()
    if not row:
        raise HTTPException(404, "Not found in deleted bin")

    row.is_permanent = True   # hide from bin (treat as restored)
    db.commit()
    return {"message": f"Server '{row.name}' restored"}


@router.delete("/deleted/{deleted_id}")
def permanent_delete(
    deleted_id:   str,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    row = db.query(DeletedServer).filter(
        DeletedServer.id          == deleted_id,
        DeletedServer.customer_id == current_user.customer_id,
    ).first()
    if not row:
        raise HTTPException(404, "Not found")
    db.delete(row)
    db.commit()
    return {"message": "Permanently deleted"}


# ── Billing endpoint ──────────────────────────────────────────

@router.get("/billing")
def list_billing(
    year:         int | None = None,
    account:      str | None = None,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    q = db.query(MonthlyBill).filter(MonthlyBill.customer_id == current_user.customer_id)
    if year:    q = q.filter(MonthlyBill.year == year)
    if account: q = q.filter(MonthlyBill.account_label == account)
    all_bills = q.order_by(MonthlyBill.year.desc(), MonthlyBill.month.desc()).all()
    # Build per-account sorted lists for totalCompare
    _by_acct: dict[str, list] = {}
    for b in all_bills:
        _by_acct.setdefault(b.account_label, []).append(b)
    for lst in _by_acct.values():
        lst.sort(key=lambda x: (x.year, x.month))

    result = []
    for b in all_bills:
        acct_sorted = _by_acct.get(b.account_label, [])
        idx = next((i for i, x in enumerate(acct_sorted) if x.id == b.id), -1)
        total_compare = round(float(b.total or 0) - float(acct_sorted[idx - 1].total or 0), 2) if idx > 0 else 0
        result.append({
            "key":          f"{b.account_label}-{month_name(b.month)}-{b.year}",
            "account":      b.account_label,
            "month":        month_name(b.month),
            "year":         b.year,
            "services":     [
                {
                    "name":    s.get("service") or s.get("name") or "",
                    "cost":    float(s.get("amount") or s.get("cost") or 0),
                    "compare": float(s.get("vs_last_month") or s.get("compare") or 0),
                }
                for s in (b.services or [])
                if s.get("service") or s.get("name")
            ],
            "total":        float(b.total or 0),
            "totalCompare": total_compare,
            "credits":      float(b.credits_applied or 0),
            "net_total":    float(b.net_total if b.net_total is not None else (b.total or 0)),
        })
    return result


# ── Formatters ────────────────────────────────────────────────

def _detect_service(name: str, tags: dict) -> str:
    """Infer the primary service from instance name and tags."""
    # Tag takes priority if set
    for key in ("Service", "service", "Application", "application", "App", "app", "Role", "role"):
        val = tags.get(key, "")
        if val:
            return val.strip()

    n = (name or "").lower()

    if any(x in n for x in ("mysql", "mariadb", "postgres", "pgsql", "mongo", "redis", "db-", "-db", "_db", "database")): return "Database"
    if any(x in n for x in ("wordpress", "-wp", "wp-", "_wp")):   return "WordPress"
    if any(x in n for x in ("woocommerce", "woo")):               return "WooCommerce"
    if any(x in n for x in ("3cx", "pbx", "voip", "telephony", "sip", "asterisk", "freeswitch", "kamailio")): return "VoIP / 3CX"
    if any(x in n for x in ("connect", "contact-center", "contactcenter")): return "Contact Center"
    if any(x in n for x in ("nginx", "apache", "httpd", "caddy", "haproxy")): return "Web Server"
    if any(x in n for x in ("api", "-api", "api-", "backend", "service", "microservice")): return "API / Backend"
    if any(x in n for x in ("ocr",)):                             return "OCR Service"
    if any(x in n for x in ("tracker", "tracking", "track")):     return "Tracking"
    if any(x in n for x in ("marketing", "campaign")):            return "Marketing"
    if any(x in n for x in ("trainer", "training", "supertrainer")): return "Training"
    if any(x in n for x in ("vpn", "openvpn", "wireguard")):      return "VPN"
    if any(x in n for x in ("proxy", "squid", "haproxy")):        return "Proxy"
    if any(x in n for x in ("monitor", "grafana", "prometheus", "zabbix", "nagios")): return "Monitoring"
    if any(x in n for x in ("jenkins", "gitlab", "ci", "cd", "devops", "build")): return "CI/CD"
    if any(x in n for x in ("mail", "smtp", "postfix", "mailserver")): return "Mail Server"
    if any(x in n for x in ("k8s", "kubernetes", "kube", "eks")): return "Kubernetes"
    if any(x in n for x in ("bastion", "jump", "jumpbox")):       return "Bastion / Jump"
    if any(x in n for x in ("node", "nodejs", "react", "next", "frontend")): return "Node.js / Frontend"
    if any(x in n for x in ("django", "flask", "fastapi", "python", "celery")): return "Python App"
    if any(x in n for x in ("java", "tomcat", "spring", "jboss")): return "Java App"
    if any(x in n for x in ("management", "mgmt", "admin")):      return "Management"
    if any(x in n for x in ("storage", "s3", "nfs", "backup", "archive")): return "Storage / Backup"
    if any(x in n for x in ("uat", "staging", "stage", "dev", "test", "sandbox")): return "Dev / Test"
    return ""


def _fmt_server(s: Server) -> dict:
    tags = s.raw_tags or {}
    return {
        "uid":         str(s.id),
        "name":        s.name        or "",
        "ip":          s.ip_address  or "",
        "spec":        s.spec        or "",
        "ebs":         s.ebs         or "",
        "os":          s.os          or "",
        "region":      s.region      or "",
        "type":        s.type        or "EC2",
        "category":    s.category    or "",
        "domain":      s.domain      or "",
        "cost":        float(s.monthly_cost or 0),
        "state":       s.state       or "running",
        "instance_id": s.instance_id or "",
        "account":     s.account_label or "",
        # Tag-based fields
        "env":         tags.get("Env") or tags.get("Environment") or tags.get("env") or "",
        "project":     tags.get("Project") or tags.get("project") or s.category or "",
        "owner":       tags.get("Owner") or tags.get("owner") or "",
        "purpose":     tags.get("Purpose") or tags.get("purpose") or "",
        "backup":      tags.get("Backup") or tags.get("backup") or "",
        "key_pair":    tags.get("__key_pair") or "",
        "service":     _detect_service(s.name or "", tags),
    }

def _fmt_deleted(d: DeletedServer) -> dict:
    data = d.server_data or {}
    return {
        "uid":       str(d.id),
        "name":      d.name      or data.get("name", ""),
        "ip":        d.ip_address or data.get("ip", ""),
        "os":        d.os        or data.get("os", ""),
        "region":    d.region    or data.get("region", ""),
        "type":      d.type      or data.get("type", "EC2"),
        "cost":      float(d.monthly_cost or 0),
        "state":     d.state     or "terminated",
        "account":   d.account_label or "",
        "deletedOn": d.deleted_at.strftime("%Y-%m-%d") if d.deleted_at else "",
    }

def _build_credits(bills: list) -> list:
    """Build credits array from MonthlyBill rows that have credits_applied > 0."""
    credits = []
    for b in bills:
        savings = float(b.credits_applied or 0)
        if savings <= 0:
            continue
        credits.append({
            "account":       b.account_label,
            "month":         month_name(b.month),
            "year":          b.year,
            "savings":       savings,
            "total":         -savings,
            "items":         [{"service": "AWS Credits", "amount": -savings, "savings": savings}],
            "total_value":   savings,
            "net_value":     -savings,
            "credits_remaining": None,
        })
    return credits
