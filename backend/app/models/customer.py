import uuid
from sqlalchemy import Column, String, Boolean, DateTime
from sqlalchemy.sql import func
from app.db.database import Base


class Customer(Base):
    """
    One row per paying customer / company.
    All other data belongs to a customer via customer_id FK.
    """
    __tablename__ = "customers"

    id         = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name       = Column(String(120), nullable=False)
    slug       = Column(String(60), unique=True, nullable=False)
    plan       = Column(String(20), default="starter")
    is_active  = Column(Boolean, default=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, onupdate=func.now())

    def __repr__(self):
        return f"<Customer {self.slug}>"
