"""
core/config.py
All configuration from environment variables.
Never hard-code secrets — use .env file locally, env vars in production.
"""
from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # ── App ──────────────────────────────────────────────────
    APP_NAME: str = "IHA FinOps SaaS"
    ENVIRONMENT: str = "development"            # development | production
    DEBUG: bool = True

    # ── Database ─────────────────────────────────────────────
    DATABASE_URL: str = "mysql+pymysql://iha_user:changeme@localhost:3306/iha_finops"

    # ── JWT ──────────────────────────────────────────────────
    SECRET_KEY: str = "CHANGE-THIS-TO-A-LONG-RANDOM-STRING-IN-PRODUCTION"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    # ── CORS ─────────────────────────────────────────────────
    # Comma-separated list of allowed frontend origins
    ALLOWED_ORIGINS: str = "http://localhost,http://127.0.0.1,http://localhost:8080"

    # ── Field-level encryption (AWS secret keys stored in DB) ───
    # Generate with: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    ENCRYPTION_KEY: str = ""

    # ── AWS (OUR service account — used to AssumeRole into customers) ──
    # These are OUR platform credentials, NOT customer credentials.
    # Can be left empty if running on an EC2 instance with an instance role.
    AWS_PLATFORM_ACCESS_KEY: str = ""
    AWS_PLATFORM_SECRET_KEY: str = ""
    AWS_PLATFORM_REGION: str = "ap-south-1"

    # ── Sync ─────────────────────────────────────────────────
    SYNC_MONTHS_BACK: int = 13          # 13 = full year + current month

    # ── Daily billing cron ────────────────────────────────────
    # Hour (UTC, 0-23) at which the daily billing job fires.
    # Default 8 = 08:00 UTC (1:30 PM IST).  Set to -1 to disable.
    BILLING_CRON_HOUR: int = 8
    BILLING_CRON_MINUTE: int = 0

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"

    @property
    def allowed_origins_list(self) -> list[str]:
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",")]


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
