# AWS Setup Guide — IHA Dashboard Sync

## Step 1 — Install dependencies

```bash
pip install boto3 python-dateutil
```

---

## Step 2 — Create IAM User (Read-Only) in each AWS account

Go to **AWS Console → IAM → Users → Create User** for each account.

Attach these **read-only policies**:

| Policy | What it allows |
|---|---|
| `ReadOnlyAccess` | General read access |
| `AWSCostExplorerReadOnlyAccess` | Monthly bills, credits |
| `CloudTrailReadOnlyAccess` | Server change history |

Or create a **custom policy** with minimum permissions:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "ec2:DescribeInstances",
        "ec2:DescribeRegions",
        "ec2:DescribeVolumes",
        "lightsail:GetInstances",
        "ce:GetCostAndUsage",
        "cloudtrail:LookupEvents"
      ],
      "Resource": "*"
    }
  ]
}
```

After creating the user, go to **Security Credentials → Create Access Key** (choose "Local code" use case).

---

## Step 3 — Configure AWS CLI profiles

Install AWS CLI: https://aws.amazon.com/cli/

Then run for **each account**:

```bash
aws configure --profile iha-profile
# AWS Access Key ID: AKIA...
# AWS Secret Access Key: ....
# Default region: ap-south-1
# Default output format: json

aws configure --profile india-profile
# ...

aws configure --profile usa-profile
# ...

aws configure --profile woofly-profile
# ...
```

This saves credentials to `~/.aws/credentials` like:

```ini
[iha-profile]
aws_access_key_id = AKIAIOSFODNN7EXAMPLE
aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
region = ap-south-1

[india-profile]
aws_access_key_id = ...
aws_secret_access_key = ...
region = ap-south-1

[usa-profile]
aws_access_key_id = ...
aws_secret_access_key = ...
region = us-east-1

[woofly-profile]
aws_access_key_id = ...
aws_secret_access_key = ...
region = us-east-1
```

---

## Step 4 — Edit sync_aws.py (profile names)

Open `sync_aws.py` and confirm the profile names match:

```python
ACCOUNTS = [
    { "label": "IHA",    "profile": "iha-profile"    },
    { "label": "India",  "profile": "india-profile"  },
    { "label": "USA",    "profile": "usa-profile"    },
    { "label": "Woofly", "profile": "woofly-profile" },
]
```

---

## Step 5 — Run the sync

```bash
cd "IHA-Dashboard"
python sync_aws.py
```

Output:
```
🔄 AWS Sync starting...

📡 Fetching IHA (profile: iha-profile)...
   → EC2 instances...
      Found 12 EC2 instances
   → Lightsail instances...
      Found 4 Lightsail instances
   → Monthly bills (last 6 months)...
      Found 6 billing periods
   ...

✅ Sync complete!
   Servers : 38
   Bills   : 18
   Credits : 3
   Changes : 47
   Saved to: data/data.json
```

Then refresh your dashboard browser tab.

---

## What gets pulled

| Data | Source API | Where it shows |
|---|---|---|
| EC2 servers | `ec2:DescribeInstances` | IHA / India / USA / Woofly tabs |
| Lightsail servers | `lightsail:GetInstances` | Same tabs |
| Monthly bills | `ce:GetCostAndUsage` | Monthly Bills tab |
| AWS Credits | `ce:GetCostAndUsage` (Credit filter) | Saved in data.json |
| Server changes | `cloudtrail:LookupEvents` | Saved in data.json (future use) |

---

## Notes

- **Cost data**: Cost Explorer data has a **24-48 hour delay** — yesterday's costs appear today
- **Cost per server**: AWS bills by service (EC2, Lightsail) not per-instance. You still need to manually set per-server costs in the dashboard, or calculate from your bill ÷ number of instances
- **Deleted bin**: Sync never touches your deleted bin — it's always preserved
- **Manual edits preserved**: If you manually set a cost or category on a server, sync keeps it if AWS doesn't provide one
- **Cost Explorer must be enabled**: Go to AWS Billing Console → Cost Explorer → Enable (first time only, takes 24h)
