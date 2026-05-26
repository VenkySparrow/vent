"""
services/aws_service.py
boto3 sessions — supports both Access Key and IAM Role (STS AssumeRole).
"""
import uuid
import boto3
from botocore.exceptions import ClientError, NoCredentialsError
from app.utils.logger import logger


# ── Session builders ──────────────────────────────────────────

def get_session(access_key: str, secret_key: str, region: str) -> boto3.Session:
    """Return a boto3.Session using Access Key + Secret Key."""
    return boto3.Session(
        aws_access_key_id     = access_key,
        aws_secret_access_key = secret_key,
        region_name           = region,
    )


def get_role_session(role_arn: str, region: str, external_id: str = "") -> boto3.Session:
    """
    Assume an IAM Role via STS and return a temporary-credential Session.
    Uses the ambient credentials of the machine running this server
    (instance role, env vars, or ~/.aws/credentials) to call AssumeRole.
    """
    sts = boto3.client("sts", region_name="us-east-1")
    kwargs = {
        "RoleArn":         role_arn,
        "RoleSessionName": f"iha-finops-{uuid.uuid4().hex[:8]}",
        "DurationSeconds": 3600,
    }
    if external_id:
        kwargs["ExternalId"] = external_id
    resp  = sts.assume_role(**kwargs)
    creds = resp["Credentials"]
    return boto3.Session(
        aws_access_key_id     = creds["AccessKeyId"],
        aws_secret_access_key = creds["SecretAccessKey"],
        aws_session_token     = creds["SessionToken"],
        region_name           = region,
    )


def get_account_session(account) -> boto3.Session:
    """
    Return the right Session for a given AWSAccount ORM object.
    Handles both 'key' and 'role' access types.
    """
    if getattr(account, "access_type", "key") == "role":
        return get_role_session(
            role_arn    = account.role_arn,
            region      = account.region,
            external_id = account.external_id or "",
        )
    return get_session(account.access_key, account.secret_key, account.region)


# ── Verification ──────────────────────────────────────────────

def _sts_identity(session: boto3.Session) -> dict:
    """Call sts:GetCallerIdentity and return account_id / arn / user_id."""
    try:
        identity = session.client("sts").get_caller_identity()
        return {
            "account_id": identity["Account"],
            "arn":        identity["Arn"],
            "user_id":    identity["UserId"],
        }
    except ClientError as e:
        code = e.response["Error"]["Code"]
        msg  = e.response["Error"]["Message"]
        logger.error(f"STS identity check failed [{code}]: {msg}")
        if code in ("InvalidClientTokenId", "AuthFailure"):
            raise ValueError("Invalid Access Key ID or Secret Key.")
        if code == "AccessDenied":
            raise ValueError(f"Access denied: {msg}")
        raise ValueError(f"AWS error [{code}]: {msg}")
    except NoCredentialsError:
        raise ValueError("No credentials provided.")


def verify_aws_connection(access_key: str, secret_key: str, region: str) -> dict:
    """Verify Access Key credentials via STS."""
    return _sts_identity(get_session(access_key, secret_key, region))


def verify_role_connection(role_arn: str, region: str, external_id: str = "") -> dict:
    """Verify IAM Role ARN by assuming it and calling STS GetCallerIdentity."""
    try:
        session = get_role_session(role_arn, region, external_id)
        return _sts_identity(session)
    except ClientError as e:
        code = e.response["Error"]["Code"]
        msg  = e.response["Error"]["Message"]
        logger.error(f"verify_role_connection failed [{code}]: {msg}")
        if code == "AccessDenied":
            raise ValueError(f"Cannot assume role: {msg}")
        raise ValueError(f"AWS error [{code}]: {msg}")
