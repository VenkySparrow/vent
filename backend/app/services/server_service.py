"""
services/server_service.py
Fetch EC2 + Lightsail instances from AWS and persist them.
"""
from __future__ import annotations
from collections import Counter
from datetime import date
from typing import List, Dict, Set
import re

import boto3
from sqlalchemy import func as sql_func
from sqlalchemy.orm import Session

from app.models.server import Server
from app.models.aws_account import AWSAccount
from app.models.deleted_bin import DeletedServer
from app.utils.logger import logger
from app.services.pricing_service import get_ec2_monthly_cost, get_lightsail_monthly_cost


# ── EC2 ───────────────────────────────────────────────────────

def fetch_ec2_instances(session: boto3.Session, region: str, pricing_session: boto3.Session = None) -> List[Dict]:
    servers = []
    try:
        ec2 = session.client("ec2", region_name=region)

        # Paginate through ALL instances (handles >1000 per region)
        instances = []
        ami_ids   = set()
        kwargs: dict = {
            "Filters": [{"Name": "instance-state-name",
                         "Values": ["running", "stopped", "pending", "stopping"]}]
        }
        while True:
            resp = ec2.describe_instances(**kwargs)
            for reservation in resp.get("Reservations", []):
                for inst in reservation.get("Instances", []):
                    instances.append(inst)
                    if inst.get("ImageId"):
                        ami_ids.add(inst["ImageId"])
            next_token = resp.get("NextToken")
            if not next_token:
                break
            kwargs["NextToken"] = next_token

        # Batch-lookup AMI names for accurate OS detection
        ami_names: Dict[str, str] = {}
        if ami_ids:
            try:
                imgs = ec2.describe_images(ImageIds=list(ami_ids))
                for img in imgs.get("Images", []):
                    ami_names[img["ImageId"]] = img.get("Name", "")
            except Exception:
                pass

        # Batch-lookup all EBS volumes across all instances in one API call
        all_vol_ids = [
            v["Ebs"]["VolumeId"]
            for inst in instances
            for v in inst.get("BlockDeviceMappings", [])
            if v.get("Ebs", {}).get("VolumeId")
        ]
        volume_sizes: Dict[str, int] = {}
        if all_vol_ids:
            try:
                resp = ec2.describe_volumes(VolumeIds=all_vol_ids)
                for vol in resp.get("Volumes", []):
                    volume_sizes[vol["VolumeId"]] = vol["Size"]
            except Exception:
                pass

        for inst in instances:
            tags     = {t["Key"]: t["Value"] for t in inst.get("Tags", [])}
            name     = tags.get("Name", inst["InstanceId"])
            ami_name = ami_names.get(inst.get("ImageId", ""), "")
            os_name  = _detect_os(inst, ami_name)
            inst_region = inst.get("Placement", {}).get("AvailabilityZone", region)[:-1]

            servers.append({
                "instance_id":  inst["InstanceId"],
                "name":         name,
                "ip_address":   (inst.get("PublicIpAddress")
                                 or inst.get("PrivateIpAddress", "")),
                "spec":         inst.get("InstanceType", ""),
                "ebs":          _summarise_volumes(inst, volume_sizes),
                "os":           os_name,
                "region":       inst_region,
                "type":         "EC2",
                "state":        inst["State"]["Name"],
                "category":     tags.get("Category", tags.get("Project", "")),
                "domain":       tags.get("Domain", ""),
                "monthly_cost": get_ec2_monthly_cost(
                    pricing_session or session,
                    inst.get("InstanceType", ""),
                    inst_region,
                    os_name,
                ),
                "raw_tags":     {**tags, "__key_pair": inst.get("KeyName", "")},
            })

    except Exception as e:
        logger.error(f"EC2 fetch error in {region}: {e}")

    logger.info(f"  EC2: {len(servers)} instances in {region}")
    return servers


# ── Lightsail ─────────────────────────────────────────────────

def fetch_lightsail_instances(session: boto3.Session, region: str) -> List[Dict]:
    servers = []
    try:
        ls = session.client("lightsail", region_name=region)
        # Paginate through all instances
        instances = []
        kwargs = {}
        while True:
            resp = ls.get_instances(**kwargs)
            instances.extend(resp.get("instances", []))
            next_token = resp.get("nextPageToken")
            if not next_token:
                break
            kwargs = {"pageToken": next_token}

        for inst in instances:
            hw       = inst.get("hardware", {})
            disks    = hw.get("disks", [])
            disk_gb  = disks[0].get("sizeInGb", 0) if disks else 0
            ram_gb   = hw.get("ramSizeInGb", 0)
            cpu_cnt  = hw.get("cpuCount", 0)
            ls_tags  = {t["key"]: t["value"] for t in inst.get("tags", [])}

            spec_str = f"{ram_gb} GB RAM, {cpu_cnt} vCPUs, {disk_gb} GB SSD"

            servers.append({
                "instance_id": inst["name"],
                "name":        inst["name"],
                "ip_address":  inst.get("publicIpAddress", ""),
                "spec":        spec_str,
                "ebs":         "",
                "os":          inst.get("blueprintName", ""),
                "region":      inst.get("location", {}).get("regionName", region),
                "type":        "Lightsail",
                "state":       inst.get("state", {}).get("name", ""),
                "category":    ls_tags.get("Category", ""),
                "domain":      ls_tags.get("Domain", ""),
                "monthly_cost": get_lightsail_monthly_cost(
                    inst.get("bundleId", ""),
                    ram_gb=ram_gb,
                    vcpu=cpu_cnt,
                    disk_gb=disk_gb,
                    os=inst.get("blueprintName", "Linux"),
                ),
                "raw_tags":    ls_tags,
            })

    except Exception as e:
        logger.error(f"Lightsail fetch error in {region}: {e}")

    logger.info(f"  Lightsail: {len(servers)} instances in {region}")
    return servers


# ── Persist ───────────────────────────────────────────────────

def save_servers(
    db: Session,
    customer_id,
    aws_account: AWSAccount,
    servers: List[Dict],
) -> int:
    """
    Upsert today's server snapshot.
    Returns count of servers saved.
    """
    today = date.today()
    saved = 0

    existing_rows = db.query(Server).filter(
        Server.customer_id   == customer_id,
        Server.snapshot_date == today,
    ).all()
    existing_map = {s.instance_id: s for s in existing_rows}

    for s in servers:
        existing = existing_map.get(s["instance_id"])

        if existing:
            # Update mutable fields
            for field in ("name", "ip_address", "spec", "ebs", "os",
                          "region", "state", "category", "domain", "monthly_cost"):
                if field in s:
                    setattr(existing, field, s[field])
            existing.raw_tags = s.get("raw_tags", {})
        else:
            db.add(Server(
                customer_id    = customer_id,
                aws_account_id = aws_account.id,
                account_label  = aws_account.label,
                snapshot_date  = today,
                instance_id    = s["instance_id"],
                name           = s.get("name"),
                ip_address     = s.get("ip_address"),
                spec           = s.get("spec"),
                ebs            = s.get("ebs"),
                os             = s.get("os"),
                region         = s.get("region"),
                type           = s.get("type", "EC2"),
                state          = s.get("state"),
                category       = s.get("category"),
                domain         = s.get("domain"),
                monthly_cost   = s.get("monthly_cost", 0),
                raw_tags       = s.get("raw_tags", {}),
            ))
        saved += 1

    db.commit()
    return saved


# ── Private helpers ───────────────────────────────────────────

def _summarise_volumes(inst: dict, volume_sizes: Dict[str, int]) -> str:
    """Return grouped EBS summary like '10 GB x2, 20 GB x3'."""
    vols = inst.get("BlockDeviceMappings", [])
    if not vols:
        return ""

    sizes = [
        volume_sizes[v["Ebs"]["VolumeId"]]
        for v in vols
        if v.get("Ebs", {}).get("VolumeId") in volume_sizes
    ]

    if not sizes:
        return f"{len(vols)} vol(s)"

    counts = Counter(sizes)
    parts = [f"{sz} GB x{cnt}" if cnt > 1 else f"{sz} GB"
             for sz, cnt in sorted(counts.items())]
    return ", ".join(parts)


def move_terminated_to_bin(
    db: Session,
    customer_id: str,
    aws_account: AWSAccount,
    current_instance_ids: Set[str],
) -> int:
    """
    Detect servers that existed in the previous snapshot but are missing from
    the current AWS sync (i.e. they were terminated).  Move each one to the
    deleted_servers bin if it isn't already there.

    Must be called AFTER save_servers() so that today's snapshot is already
    committed.  We compare against the most recent snapshot whose date is
    strictly before today to avoid comparing today's data against itself.

    Returns the number of servers moved to the bin.
    """
    today = date.today()

    # Latest snapshot date BEFORE today for this account
    latest_prev_date = db.query(sql_func.max(Server.snapshot_date)).filter(
        Server.customer_id    == str(customer_id),
        Server.aws_account_id == str(aws_account.id),
        Server.snapshot_date  <  today,
    ).scalar()

    if not latest_prev_date:
        return 0  # First ever sync — nothing to compare

    # All servers seen in that previous snapshot
    prev_servers = db.query(Server).filter(
        Server.customer_id    == str(customer_id),
        Server.aws_account_id == str(aws_account.id),
        Server.snapshot_date  == latest_prev_date,
    ).all()

    moved = 0
    for srv in prev_servers:
        if srv.instance_id in current_instance_ids:
            continue  # Still alive in AWS

        # Skip if already in the bin (don't create duplicates)
        already_binned = db.query(DeletedServer).filter(
            DeletedServer.customer_id          == str(customer_id),
            DeletedServer.aws_account_id       == str(aws_account.id),
            DeletedServer.original_instance_id == srv.instance_id,
        ).first()
        if already_binned:
            continue

        db.add(DeletedServer(
            customer_id          = str(customer_id),
            aws_account_id       = str(aws_account.id),
            account_label        = aws_account.label,
            original_instance_id = srv.instance_id,
            name                 = srv.name,
            ip_address           = srv.ip_address,
            spec                 = srv.spec,
            os                   = srv.os,
            region               = srv.region,
            type                 = srv.type,
            monthly_cost         = srv.monthly_cost,
            state                = "terminated",
            server_data          = srv.raw_tags or {},
            deleted_by           = None,   # System-detected termination
            is_permanent         = False,
        ))
        moved += 1
        logger.info(
            f"[DeletedBin] {srv.name} ({srv.instance_id}) moved to bin "
            f"— last seen {latest_prev_date}"
        )

    if moved:
        db.commit()

    return moved


def _detect_os(inst: dict, ami_name: str = "") -> str:
    platform = (inst.get("Platform") or "").lower()
    if "windows" in platform:
        return "Windows"

    name = ami_name.lower()

    if "ubuntu" in name:
        ver = re.search(r"(\d{2}[.-]\d{2})", name)
        return f"Linux (Ubuntu {ver.group(1).replace('-','.')})" if ver else "Linux (Ubuntu)"
    if "debian" in name:
        ver = re.search(r"debian[^0-9]*(\d+)", name)
        return f"Linux (Debian {ver.group(1)})" if ver else "Linux (Debian)"
    if "amzn2" in name or "amazon-linux-2" in name:
        return "Linux (Amazon Linux 2)"
    if "amzn" in name or "amazon" in name:
        return "Linux (Amazon Linux)"
    if "centos" in name:
        ver = re.search(r"centos[^0-9]*(\d+)", name)
        return f"Linux (CentOS {ver.group(1)})" if ver else "Linux (CentOS)"
    if "rhel" in name or "red-hat" in name or "redhat" in name:
        return "Linux (RHEL)"
    if "suse" in name or "sles" in name:
        return "Linux (SUSE)"
    if "fedora" in name:
        return "Linux (Fedora)"
    if "windows" in name:
        return "Windows"

    # Fallback: check PlatformDetails field
    details = (inst.get("PlatformDetails") or "").lower()
    if "windows" in details:
        return "Windows"
    if "red hat" in details:
        return "Linux (RHEL)"
    if "suse" in details:
        return "Linux (SUSE)"

    return "Linux"
