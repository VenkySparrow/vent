import uuid
from sqlalchemy import Column, String, Boolean, DateTime, Text, ForeignKey
from sqlalchemy.sql import func
from app.db.database import Base


class ServerSchedule(Base):
    """
    A scheduled Start/Stop action for one EC2 instance.
    Executed by the APScheduler per-minute job in scheduler.py.
    """
    __tablename__ = "server_schedules"

    id             = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    customer_id    = Column(String(36), ForeignKey("customers.id", ondelete="CASCADE"),
                            nullable=False, index=True)

    name           = Column(String(120), nullable=False)
    instance_id    = Column(String(50),  nullable=False)
    server_name    = Column(String(120))
    aws_account_id = Column(String(36),  ForeignKey("aws_accounts.id", ondelete="SET NULL"),
                            nullable=True)
    account_label  = Column(String(80))
    region         = Column(String(40),  nullable=False)

    action         = Column(String(10),  nullable=False)    # "start" | "stop"
    frequency      = Column(String(20),  nullable=False)    # "once"|"daily"|"weekdays"|"weekly"|"custom"
    run_time       = Column(String(5))                      # "HH:MM"  (local)
    run_day        = Column(String(10))                     # weekday name for weekly, e.g. "monday"
    run_date       = Column(DateTime,    nullable=True)     # absolute datetime for "once"
    cron_expr      = Column(String(100))                    # raw cron for "custom"
    timezone       = Column(String(60),  default="Asia/Kolkata")

    enabled        = Column(Boolean,     default=True)
    created_at     = Column(DateTime,    server_default=func.now())
    last_run_at    = Column(DateTime,    nullable=True)
    next_run_at    = Column(DateTime,    nullable=True)     # pre-computed

    def __repr__(self):
        return f"<ServerSchedule {self.name} ({self.action})>"
