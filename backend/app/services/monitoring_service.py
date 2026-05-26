"""
services/monitoring_service.py
CloudWatch & Cost Explorer calls for the Monitoring & Alerts section.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import List, Dict, Optional

import boto3
from app.utils.logger import logger

_METRIC_WINDOW_SECS = 3600       # 1-hour window for current health metrics
_UPTIME_DAYS        = 30
_SLA_TARGET         = 99.9       # SLA threshold %


# ── Server Health (CPU / Memory / Disk) ──────────────────────────────────────

def fetch_server_health(
    session: boto3.Session,
    account_label: str,
    servers: List[Dict],
) -> List[Dict]:
    """
    Fetch CPUUtilization (AWS/EC2), mem_used_percent and disk_used_percent
    (CWAgent) for a list of EC2 servers.  Groups calls by region.
    Returns one dict per server.
    """
    now   = datetime.now(timezone.utc)
    start = now - timedelta(seconds=_METRIC_WINDOW_SECS)

    # Only EC2 supports CloudWatch dimension InstanceId
    ec2_servers = [s for s in servers if s.get("type") == "EC2" and s.get("instance_id")]

    # Group by region
    by_region: Dict[str, List[Dict]] = {}
    for s in ec2_servers:
        by_region.setdefault(s.get("region", "unknown"), []).append(s)

    # metric_results[instance_id] = {"cpu": float|None, "memory": float|None, "disk": float|None}
    metric_results: Dict[str, Dict] = {}

    for region, r_servers in by_region.items():
        try:
            cw      = session.client("cloudwatch", region_name=region)
            id_map  = {}   # query_id -> instance_id
            queries = []

            for idx, s in enumerate(r_servers):
                iid = s["instance_id"]
                id_map[f"cpu{idx}"] = iid
                id_map[f"mem{idx}"] = iid
                id_map[f"dsk{idx}"] = iid
                queries += [
                    {
                        "Id": f"cpu{idx}",
                        "MetricStat": {
                            "Metric": {
                                "Namespace":  "AWS/EC2",
                                "MetricName": "CPUUtilization",
                                "Dimensions": [{"Name": "InstanceId", "Value": iid}],
                            },
                            "Period": _METRIC_WINDOW_SECS,
                            "Stat":   "Average",
                        },
                        "ReturnData": True,
                    },
                    {
                        "Id": f"mem{idx}",
                        "MetricStat": {
                            "Metric": {
                                "Namespace":  "CWAgent",
                                "MetricName": "mem_used_percent",
                                "Dimensions": [{"Name": "InstanceId", "Value": iid}],
                            },
                            "Period": _METRIC_WINDOW_SECS,
                            "Stat":   "Average",
                        },
                        "ReturnData": True,
                    },
                    {
                        "Id": f"dsk{idx}",
                        "MetricStat": {
                            "Metric": {
                                "Namespace":  "CWAgent",
                                "MetricName": "disk_used_percent",
                                "Dimensions": [
                                    {"Name": "InstanceId", "Value": iid},
                                    {"Name": "path",       "Value": "/"},
                                ],
                            },
                            "Period": _METRIC_WINDOW_SECS,
                            "Stat":   "Average",
                        },
                        "ReturnData": True,
                    },
                ]

            # GetMetricData allows max 500 queries per call — chunk if needed
            for chunk_start in range(0, len(queries), 300):
                chunk = queries[chunk_start:chunk_start + 300]
                try:
                    resp = cw.get_metric_data(
                        MetricDataQueries=chunk,
                        StartTime=start,
                        EndTime=now,
                    )
                    for r in resp.get("MetricDataResults", []):
                        qid  = r["Id"]
                        vals = r.get("Values", [])
                        val  = round(vals[0], 1) if vals else None
                        iid  = id_map.get(qid)
                        if not iid:
                            continue
                        if iid not in metric_results:
                            metric_results[iid] = {"cpu": None, "memory": None, "disk": None}
                        if qid.startswith("cpu"):
                            metric_results[iid]["cpu"]    = val
                        elif qid.startswith("mem"):
                            metric_results[iid]["memory"] = val
                        elif qid.startswith("dsk"):
                            metric_results[iid]["disk"]   = val
                except Exception as e:
                    logger.error(f"[Monitoring] GetMetricData chunk error in {region}: {e}")

        except Exception as e:
            logger.error(f"[Monitoring] Health fetch error for {account_label}/{region}: {e}")

    # Build output — include ALL servers (EC2 + Lightsail), just no metrics for Lightsail
    result = []
    for s in servers:
        iid = s.get("instance_id", "")
        m   = metric_results.get(iid, {})
        result.append({
            "instance_id": iid,
            "name":        s.get("name", ""),
            "account":     account_label,
            "region":      s.get("region", ""),
            "type":        s.get("type", "EC2"),
            "state":       s.get("state", ""),
            "ip":          s.get("ip_address", ""),
            "cpu":         m.get("cpu"),
            "memory":      m.get("memory"),
            "disk":        m.get("disk"),
        })
    return result


# ── CloudWatch Alarms ────────────────────────────────────────────────────────

def fetch_cloudwatch_alarms(
    session: boto3.Session,
    account_label: str,
    regions: List[str],
) -> List[Dict]:
    """
    Fetch all MetricAlarms for an account across the provided regions.
    """
    alarms = []
    for region in regions:
        try:
            cw        = session.client("cloudwatch", region_name=region)
            paginator = cw.get_paginator("describe_alarms")
            for page in paginator.paginate(AlarmTypes=["MetricAlarm"]):
                for alarm in page.get("MetricAlarms", []):
                    ts = alarm.get("StateUpdatedTimestamp")
                    alarms.append({
                        "alarm_name":  alarm.get("AlarmName", ""),
                        "account":     account_label,
                        "region":      region,
                        "state":       alarm.get("StateValue", ""),
                        "metric_name": alarm.get("MetricName", ""),
                        "namespace":   alarm.get("Namespace", ""),
                        "threshold":   alarm.get("Threshold"),
                        "comparison":  alarm.get("ComparisonOperator", ""),
                        "description": alarm.get("AlarmDescription", ""),
                        "updated_at":  ts.isoformat() if ts else "",
                    })
        except Exception as e:
            logger.error(f"[Monitoring] DescribeAlarms error for {account_label}/{region}: {e}")
    return alarms


# ── Uptime & SLA ─────────────────────────────────────────────────────────────

def fetch_uptime_data(
    session: boto3.Session,
    account_label: str,
    servers: List[Dict],
) -> Dict:
    """
    Calculate uptime % per server using StatusCheckFailed (last 30 days, 5-min period).
    Returns account-level summary + per-server breakdown + 30-day sparklines.
    """
    now    = datetime.now(timezone.utc)
    start  = now - timedelta(days=_UPTIME_DAYS)
    period = 300  # 5 minutes
    total_intervals = (_UPTIME_DAYS * 24 * 3600) // period

    ec2_servers = [s for s in servers if s.get("type") == "EC2" and s.get("instance_id")]

    by_region: Dict[str, List[Dict]] = {}
    for s in ec2_servers:
        by_region.setdefault(s.get("region", "unknown"), []).append(s)

    uptime_map:    Dict[str, float] = {}   # instance_id -> uptime %
    downtime_map:  Dict[str, int]   = {}   # instance_id -> downtime minutes
    sparkline_map: Dict[str, List]  = {}   # instance_id -> 30-day list

    for region, r_servers in by_region.items():
        try:
            cw      = session.client("cloudwatch", region_name=region)
            id_map  = {}
            queries = []
            for idx, s in enumerate(r_servers):
                iid = s["instance_id"]
                qid = f"sc{idx}"
                id_map[qid] = iid
                queries.append({
                    "Id": qid,
                    "MetricStat": {
                        "Metric": {
                            "Namespace":  "AWS/EC2",
                            "MetricName": "StatusCheckFailed",
                            "Dimensions": [{"Name": "InstanceId", "Value": iid}],
                        },
                        "Period": period,
                        "Stat":   "Maximum",
                    },
                    "ReturnData": True,
                })

            for chunk_start in range(0, len(queries), 100):
                chunk = queries[chunk_start:chunk_start + 100]
                try:
                    resp = cw.get_metric_data(
                        MetricDataQueries=chunk,
                        StartTime=start,
                        EndTime=now,
                        ScanBy="TimestampAscending",
                    )
                    for r in resp.get("MetricDataResults", []):
                        qid  = r["Id"]
                        iid  = id_map.get(qid)
                        if not iid:
                            continue
                        vals  = r.get("Values", [])
                        tss   = r.get("Timestamps", [])
                        failed = sum(1 for v in vals if v > 0)
                        uptime_pct   = round(((total_intervals - failed) / total_intervals) * 100, 3) if total_intervals > 0 else 100.0
                        downtime_min = int(failed * period / 60)
                        uptime_map[iid]    = uptime_pct
                        downtime_map[iid]  = downtime_min
                        sparkline_map[iid] = _daily_uptime_sparkline(tss, vals, period)
                except Exception as e:
                    logger.error(f"[Monitoring] StatusCheckFailed GetMetricData error: {e}")

        except Exception as e:
            logger.error(f"[Monitoring] Uptime fetch error for {account_label}/{region}: {e}")

    # Build per-server list
    server_list = []
    all_uptimes, total_downtime = [], 0
    for s in ec2_servers:
        iid  = s["instance_id"]
        upct = uptime_map.get(iid)
        dmin = downtime_map.get(iid, 0)
        if upct is not None:
            all_uptimes.append(upct)
        total_downtime += dmin
        server_list.append({
            "instance_id":  iid,
            "name":         s.get("name", ""),
            "uptime_pct":   upct,
            "downtime_min": dmin,
            "sparkline":    sparkline_map.get(iid, [100.0] * _UPTIME_DAYS),
        })

    avg_uptime = round(sum(all_uptimes) / len(all_uptimes), 3) if all_uptimes else None
    account_sparkline = _merge_sparklines(list(sparkline_map.values()))

    return {
        "account":      account_label,
        "uptime_pct":   avg_uptime,
        "sla_target":   _SLA_TARGET,
        "sla_breach":   avg_uptime is not None and avg_uptime < _SLA_TARGET,
        "downtime_min": total_downtime,
        "server_count": len(server_list),
        "servers":      server_list,
        "sparkline":    account_sparkline,
    }


def _daily_uptime_sparkline(timestamps: list, values: list, period: int) -> List[float]:
    """Collapse 5-min status-check data into 30 daily uptime-% values."""
    daily: Dict = defaultdict(lambda: {"total": 0, "failed": 0})
    for ts, val in zip(timestamps, values):
        day = ts.date() if hasattr(ts, "date") else str(ts)[:10]
        daily[day]["total"] += 1
        if val > 0:
            daily[day]["failed"] += 1

    now    = datetime.now(timezone.utc)
    result = []
    for i in range(_UPTIME_DAYS):
        d  = (now - timedelta(days=_UPTIME_DAYS - 1 - i)).date()
        dc = daily.get(d, {"total": 0, "failed": 0})
        if dc["total"] > 0:
            result.append(round((1 - dc["failed"] / dc["total"]) * 100, 2))
        else:
            result.append(100.0)
    return result


def _merge_sparklines(sparklines: List[List[float]]) -> List[float]:
    """Average N sparklines (all length _UPTIME_DAYS) into one account-level line."""
    if not sparklines:
        return [100.0] * _UPTIME_DAYS
    out = []
    for i in range(_UPTIME_DAYS):
        vals = [s[i] for s in sparklines if i < len(s)]
        out.append(round(sum(vals) / len(vals), 2) if vals else 100.0)
    return out


# ── Cost Anomalies ───────────────────────────────────────────────────────────

def fetch_cost_anomalies(
    session: boto3.Session,
    account_label: str,
) -> List[Dict]:
    """
    Fetch cost anomalies from AWS Cost Explorer for the last 30 days.
    """
    anomalies = []
    try:
        ce    = session.client("ce", region_name="us-east-1")
        now   = datetime.now(timezone.utc)
        start = (now - timedelta(days=30)).strftime("%Y-%m-%d")
        end   = now.strftime("%Y-%m-%d")

        resp = ce.get_anomalies(
            DateInterval={"StartDate": start, "EndDate": end},
            MaxResults=50,
        )
        for a in resp.get("Anomalies", []):
            impact   = a.get("Impact", {})
            actual   = float(impact.get("TotalActualSpend",   0))
            expected = float(impact.get("TotalExpectedSpend", 0))
            diff     = round(actual - expected, 2)

            severity = "HIGH" if diff >= 500 else ("MEDIUM" if diff >= 100 else "LOW")
            root     = a.get("RootCauses", [{}])[0] if a.get("RootCauses") else {}

            anomalies.append({
                "anomaly_id":  a.get("AnomalyId", ""),
                "account":     account_label,
                "service":     root.get("Service", "Unknown"),
                "region":      root.get("Region", ""),
                "expected":    round(expected, 2),
                "actual":      round(actual, 2),
                "impact":      diff,
                "severity":    severity,
                "detected_at": a.get("AnomalyStartDate", ""),
                "status":      "RESOLVED" if a.get("AnomalyEndDate") else "OPEN",
            })
    except Exception as e:
        logger.error(f"[Monitoring] GetAnomalies error for {account_label}: {e}")
    return anomalies
