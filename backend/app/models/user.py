import uuid
from sqlalchemy import Column, String, Boolean, DateTime, ForeignKey
from sqlalchemy.sql import func
from app.db.database import Base


class User(Base):
    """
    Users belong to a customer.
    Roles: owner (full access) | admin | member (read-only).
    """
    __tablename__ = "users"

    id            = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    customer_id   = Column(String(36),
                           ForeignKey("customers.id", ondelete="CASCADE"),
                           nullable=False, index=True)
    email         = Column(String(255), unique=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    full_name     = Column(String(120))
    role          = Column(String(20), default="owner")
    is_active     = Column(Boolean, default=True)
    last_login_at = Column(DateTime)
    created_at    = Column(DateTime, server_default=func.now())

    def __repr__(self):
        return f"<User {self.email}>"
