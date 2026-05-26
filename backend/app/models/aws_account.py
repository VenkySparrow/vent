import uuid
from sqlalchemy import Column, String, Boolean, DateTime, Text, ForeignKey, UniqueConstraint
from sqlalchemy.sql import func
from app.db.database import Base


class AWSAccount(Base):
    """
    One row per AWS account connected by a customer.
    Access key + secret key stored (no IAM role needed).
    """
    __tablename__ = "aws_accounts"
    __table_args__ = (
        UniqueConstraint("customer_id", "label", name="uq_customer_account_label"),
    )

    id             = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    customer_id    = Column(String(36),
                            ForeignKey("customers.id", ondelete="CASCADE"),
                            nullable=False, index=True)

    label          = Column(String(80),  nullable=False)   # IHA | India | USA | Woofly
    access_type    = Column(String(10),  default="key")    # "key" | "role"
    access_key     = Column(String(128))                   # AWS Access Key ID (key mode)
    secret_key     = Column(String(255))                   # AWS Secret Access Key (key mode)
    role_arn       = Column(String(255))                   # arn:aws:iam::123:role/Name (role mode)
    external_id    = Column(String(255))                   # Optional external ID for role assumption
    region         = Column(String(30),  default="ap-south-1")
    account_id     = Column(String(20))                    # Resolved AWS Account ID

    is_active      = Column(Boolean, default=True)
    last_synced_at = Column(DateTime)
    sync_status    = Column(String(20), default="never")   # never|running|success|error|partial
    sync_error     = Column(Text)
    created_at     = Column(DateTime, server_default=func.now())

    def __repr__(self):
        return f"<AWSAccount {self.label} ({self.account_id})>"
