import uuid
from datetime import date
from sqlalchemy import (Column, String, DateTime, Date, ForeignKey,
                        Numeric, UniqueConstraint, Index, JSON)
from sqlalchemy.sql import func
from app.db.database import Base


class Server(Base):
    """
    One row = one server snapshot on one date.
    """
    __tablename__ = "servers"
    __table_args__ = (
        UniqueConstraint("customer_id", "instance_id", "snapshot_date",
                         name="uq_server_snapshot"),
        Index("idx_servers_customer_date", "customer_id", "snapshot_date"),
        Index("idx_servers_account",       "aws_account_id"),
    )

    id             = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    customer_id    = Column(String(36),
                            ForeignKey("customers.id", ondelete="CASCADE"),
                            nullable=False)
    aws_account_id = Column(String(36),
                            ForeignKey("aws_accounts.id", ondelete="CASCADE"),
                            nullable=False)
    account_label  = Column(String(80))

    instance_id    = Column(String(50), nullable=False)
    name           = Column(String(120))
    ip_address     = Column(String(45))
    spec           = Column(String(80))
    ebs            = Column(String(80))
    os             = Column(String(80))
    region         = Column(String(40))
    type           = Column(String(20))
    category       = Column(String(80))
    domain         = Column(String(160))
    monthly_cost   = Column(Numeric(10, 2), default=0)
    state          = Column(String(20))

    raw_tags       = Column(JSON)
    snapshot_date  = Column(Date, nullable=False, default=date.today)
    created_at     = Column(DateTime, server_default=func.now())

    def __repr__(self):
        return f"<Server {self.name} ({self.state})>"
