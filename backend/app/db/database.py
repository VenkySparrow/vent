"""
db/database.py
SQLAlchemy engine, session factory, Base, and get_db dependency.
"""
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker, declarative_base
from app.core.config import settings

engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,     # verify connections before use
    pool_size=10,           # connection pool size
    max_overflow=20,        # extra connections under load
    echo=settings.DEBUG,    # log SQL in debug mode
)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)

Base = declarative_base()


def get_db():
    """FastAPI dependency — yields a DB session and always closes it."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def create_tables():
    """
    Create all tables from models.
    Called on app startup.
    In production, use Alembic migrations instead.
    """
    # Import all models so Base knows about them
    from app.models import (  # noqa: F401
        customer, user, aws_account, server, billing, deleted_bin, server_schedule
    )
    Base.metadata.create_all(bind=engine)
