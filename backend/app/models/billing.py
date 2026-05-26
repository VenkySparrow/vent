import uuid
from sqlalchemy import (Column, String, DateTime, ForeignKey,
                        Numeric, SmallInteger, UniqueConstraint, Index, JSON)
from sqlalchemy.sql import func
from app.db.database import Base


class MonthlyBill(Base):
    """
    One row = one account's bill for one calendar month.
    services JSON: [{service, amount}, ...]
    """
    __tablename__ = "monthly_bills"
    __table_args__ = (
        UniqueConstraint("customer_id", "aws_account_id", "month", "year",
                         name="uq_bill_account_month"),
        Index("idx_bills_customer", "customer_id", "year", "month"),
    )

    id             = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    customer_id    = Column(String(36),
                            ForeignKey("customers.id", ondelete="CASCADE"),
                            nullable=False)
    aws_account_id = Column(String(36),
                            ForeignKey("aws_accounts.id", ondelete="CASCADE"),
                            nullable=False)
    account_label  = Column(String(80))

    month          = Column(SmallInteger, nullable=False)
    year           = Column(SmallInteger, nullable=False)

    services       = Column(JSON)
    total          = Column(Numeric(12, 2))
    credits_applied= Column(Numeric(12, 2), default=0)
    net_total      = Column(Numeric(12, 2))

    synced_at      = Column(DateTime, server_default=func.now())

    def __repr__(self):
        return f"<Bill {self.account_label} {self.month}/{self.year} ${self.total}>"
