"""
services/pricing_service.py
Fetch real EC2 / Lightsail monthly costs from AWS Pricing API.
Falls back to hardcoded table if Pricing API is unavailable.
"""
from __future__ import annotations
import json
from typing import Optional
import boto3
from app.utils.logger import logger

# ── AWS region → Pricing API location name ────────────────────
REGION_TO_LOCATION = {
    "ap-south-1":     "Asia Pacific (Mumbai)",
    "ap-south-2":     "Asia Pacific (Hyderabad)",
    "ap-southeast-1": "Asia Pacific (Singapore)",
    "ap-southeast-2": "Asia Pacific (Sydney)",
    "ap-northeast-1": "Asia Pacific (Tokyo)",
    "ap-northeast-2": "Asia Pacific (Seoul)",
    "us-east-1":      "US East (N. Virginia)",
    "us-east-2":      "US East (Ohio)",
    "us-west-1":      "US West (N. California)",
    "us-west-2":      "US West (Oregon)",
    "eu-west-1":      "Europe (Ireland)",
    "eu-west-2":      "Europe (London)",
    "eu-west-3":      "Europe (Paris)",
    "eu-central-1":   "Europe (Frankfurt)",
    "eu-north-1":     "Europe (Stockholm)",
    "ca-central-1":   "Canada (Central)",
    "sa-east-1":      "South America (Sao Paulo)",
    "me-south-1":     "Middle East (Bahrain)",
    "af-south-1":     "Africa (Cape Town)",
}

# ── Fallback: hardcoded on-demand Linux monthly prices (USD) ──
# Source: https://aws.amazon.com/ec2/pricing/on-demand/ (ap-south-1)
EC2_FALLBACK_PRICES: dict[str, float] = {
    # t2
    "t2.nano": 4.25,    "t2.micro": 8.47,    "t2.small": 16.94,
    "t2.medium": 33.87, "t2.large": 67.74,   "t2.xlarge": 135.49,  "t2.2xlarge": 270.98,
    # t3
    "t3.nano": 3.80,    "t3.micro": 7.59,    "t3.small": 15.18,
    "t3.medium": 30.37, "t3.large": 60.74,   "t3.xlarge": 121.47,  "t3.2xlarge": 242.95,
    # t3a
    "t3a.nano": 3.42,   "t3a.micro": 6.83,   "t3a.small": 13.67,
    "t3a.medium": 27.34,"t3a.large": 54.68,  "t3a.xlarge": 109.36, "t3a.2xlarge": 218.72,
    # m5
    "m5.large": 84.68,  "m5.xlarge": 169.36, "m5.2xlarge": 338.71,
    "m5.4xlarge": 677.43,"m5.8xlarge": 1354.86,
    # m6i
    "m6i.large": 83.95, "m6i.xlarge": 167.90,"m6i.2xlarge": 335.81,
    "m6i.4xlarge": 671.62,
    # m6a
    "m6a.large": 75.56, "m6a.xlarge": 151.12,"m6a.2xlarge": 302.24,
    # c5
    "c5.large": 78.11,  "c5.xlarge": 156.22, "c5.2xlarge": 312.44,
    "c5.4xlarge": 624.88,"c5.9xlarge": 1405.98,
    # c6i
    "c6i.large": 74.46, "c6i.xlarge": 148.92,"c6i.2xlarge": 297.84,
    # r5
    "r5.large": 110.59, "r5.xlarge": 221.18, "r5.2xlarge": 442.37,
    "r5.4xlarge": 884.74,
    # r6i
    "r6i.large": 116.36,"r6i.xlarge": 232.71,"r6i.2xlarge": 465.43,
}

# ── Lightsail pricing by (ram_gb, vcpu, disk_gb) ─────────────
# Source: https://aws.amazon.com/lightsail/pricing/
# Keys: (ram_gb, vcpu, disk_gb)  →  (linux_price, windows_price)

LIGHTSAIL_HW_PRICES: dict[tuple, tuple] = {
    # General Purpose
    (0.5,  2,   20):  (5.00,    9.50),
    (1,    2,   40):  (7.00,   14.00),
    (2,    2,   60):  (12.00,  22.00),
    (4,    2,   80):  (24.00,  44.00),
    (8,    2,  160):  (44.00,  74.00),
    (16,   4,  320):  (84.00,  124.00),
    (32,   8,  640):  (164.00, 244.00),
    (64,  16, 1280):  (384.00, 574.00),
    (128, 32, 1280):  (884.00, 1254.00),
    (192, 48, 1280):  (1324.00,1884.00),
    (256, 64, 1280):  (1764.00,2504.00),
    # Memory Optimised
    (16,   2,  160):  (74.00,  134.00),
    (32,   4,  320):  (144.00, 264.00),
    (64,   8,  640):  (294.00, 524.00),
    (128, 16, 1280):  (584.00, 1044.00),
    (256, 32, 1280):  (1174.00,2104.00),
    (384, 48, 1280):  (1764.00,3164.00),
    (512, 64, 1280):  (2344.00,4204.00),
}

# Legacy bundle-ID fallback (old generations)
LIGHTSAIL_BUNDLE_PRICES: dict[str, float] = {
    "nano_2_0": 5.00,    "micro_2_0": 7.00,    "small_2_0": 12.00,
    "medium_2_0": 24.00, "large_2_0": 44.00,   "xlarge_2_0": 84.00,
    "2xlarge_2_0": 164.00,
    "nano_1_0": 5.00,    "micro_1_0": 7.00,    "small_1_0": 12.00,
    "medium_1_0": 24.00, "large_1_0": 44.00,   "xlarge_1_0": 84.00,
    "2xlarge_1_0": 164.00,
}


def get_ec2_monthly_cost(
    session: boto3.Session,
    instance_type: str,
    region: str,
    os: str = "Linux",
) -> float:
    """
    Returns estimated monthly cost (USD) for an EC2 instance.
    Tries AWS Pricing API first; falls back to hardcoded table.
    """
    # Try live Pricing API
    try:
        cost = _fetch_from_pricing_api(session, instance_type, region, os)
        if cost and cost > 0:
            return round(cost, 2)
    except Exception as e:
        logger.debug(f"Pricing API unavailable for {instance_type}: {e}")

    # Fallback — hardcoded table (multiply by region factor)
    base = EC2_FALLBACK_PRICES.get(instance_type.lower(), 0.0)
    return round(base * _region_factor(region), 2)


def get_lightsail_monthly_cost(
    bundle_id: str,
    ram_gb: float = 0,
    vcpu: int = 0,
    disk_gb: int = 0,
    os: str = "Linux",
) -> float:
    """
    Return monthly price for a Lightsail instance.
    Matches on (ram_gb, vcpu, disk_gb) first (most accurate),
    then falls back to bundle_id string match.
    """
    is_windows = "windows" in os.lower()
    col = 1 if is_windows else 0   # (linux, windows) tuple index

    # 1 — exact hardware match
    if ram_gb and vcpu and disk_gb:
        key = (float(ram_gb), int(vcpu), int(disk_gb))
        if key in LIGHTSAIL_HW_PRICES:
            return LIGHTSAIL_HW_PRICES[key][col]

        # Try with ram rounded to nearest int (API may return 0.5 as float)
        key2 = (round(ram_gb * 2) / 2, int(vcpu), int(disk_gb))
        if key2 in LIGHTSAIL_HW_PRICES:
            return LIGHTSAIL_HW_PRICES[key2][col]

    # 2 — bundle ID string match (legacy)
    bundle = bundle_id.lower()
    for bid, price in LIGHTSAIL_BUNDLE_PRICES.items():
        if bid in bundle:
            return price

    return 5.0


# ── Internal ──────────────────────────────────────────────────

def _fetch_from_pricing_api(
    session: boto3.Session,
    instance_type: str,
    region: str,
    os: str,
) -> Optional[float]:
    """
    Query AWS Pricing API (us-east-1 only) for on-demand hourly price.
    Returns monthly cost = hourly * 730.
    """
    location = REGION_TO_LOCATION.get(region)
    if not location:
        return None

    os_map = {
        "windows": "Windows",
        "linux":   "Linux",
        "rhel":    "RHEL",
        "suse":    "SUSE",
    }
    os_key = "Linux"
    for k, v in os_map.items():
        if k in os.lower():
            os_key = v
            break

    pricing = session.client("pricing", region_name="us-east-1")
    resp = pricing.get_products(
        ServiceCode="AmazonEC2",
        Filters=[
            {"Type": "TERM_MATCH", "Field": "instanceType",     "Value": instance_type},
            {"Type": "TERM_MATCH", "Field": "location",         "Value": location},
            {"Type": "TERM_MATCH", "Field": "operatingSystem",  "Value": os_key},
            {"Type": "TERM_MATCH", "Field": "tenancy",          "Value": "Shared"},
            {"Type": "TERM_MATCH", "Field": "preInstalledSw",   "Value": "NA"},
            {"Type": "TERM_MATCH", "Field": "capacitystatus",   "Value": "Used"},
        ],
        MaxResults=1,
    )

    if not resp.get("PriceList"):
        return None

    price_item = json.loads(resp["PriceList"][0])
    od = price_item.get("terms", {}).get("OnDemand", {})
    for term in od.values():
        for dim in term.get("priceDimensions", {}).values():
            usd_per_hour = float(dim["pricePerUnit"].get("USD", 0))
            if usd_per_hour > 0:
                return usd_per_hour * 730   # monthly hours

    return None


def _region_factor(region: str) -> float:
    """Rough multiplier vs ap-south-1 base prices."""
    factors = {
        "us-east-1": 1.05, "us-east-2": 1.05,
        "us-west-1": 1.12, "us-west-2": 1.05,
        "eu-west-1": 1.10, "eu-west-2": 1.12,
        "eu-central-1": 1.12,
        "ap-southeast-1": 1.08, "ap-northeast-1": 1.10,
    }
    return factors.get(region, 1.0)
