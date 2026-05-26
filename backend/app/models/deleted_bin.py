import uuid
from sqlalchemy import Column, String, DateTime, ForeignKey, Numeric, Boolean, JSON
from sqlalchemy.sql import func
from app.db.database import Base


class DeletedServer(Base):
    """
    Servers moved to the bin (soft delete).
    Admins can restore or permanently delete from here.
    """
    __tablename__ = "deleted_servers"

    id                   = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    customer_id          = Column(String(36),
                                  ForeignKey("customers.id", ondelete="CASCADE"),
                                  nullable=False, index=True)
    aws_account_id       = Column(String(36),
                                  ForeignKey("aws_accounts.id"),
                                  nullable=True)
    account_label        = Column(String(80))

    original_instance_id = Column(String(50))
    name                 = Column(String(120))
    ip_address           = Column(String(45))
    spec                 = Column(String(80))
    os                   = Column(String(80))
    region               = Column(String(40))
    type                 = Column(String(20))
    monthly_cost         = Column(Numeric(10, 2))
    state                = Column(String(20))
    server_data          = Column(JSON)

    deleted_by           = Column(String(36), ForeignKey("users.id"), nullable=True)
    deleted_at           = Column(DateTime, server_default=func.now())
    is_permanent         = Column(Boolean, default=False)

    def __repr__(self):
        return f"<DeletedServer {self.name}>"
