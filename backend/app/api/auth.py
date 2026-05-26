"""
api/auth.py
Signup, login, refresh, logout, /me endpoints.
"""
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, field_validator
from sqlalchemy.orm import Session

from app.core.security import (
    hash_password, verify_password,
    create_access_token, create_refresh_token,
    decode_token, get_current_user, require_role,
)
from app.db.database import get_db
from app.models.customer import Customer
from app.models.user import User
from app.utils.helpers import slugify

router = APIRouter(prefix="/api/auth", tags=["auth"])


# ── Request schemas ───────────────────────────────────────────

class SignupRequest(BaseModel):
    full_name:    str
    email:        EmailStr
    password:     str
    company_name: str

    @field_validator("password")
    def strong_password(cls, v):
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters")
        return v


class LoginRequest(BaseModel):
    email:    EmailStr
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


# ── Helpers ───────────────────────────────────────────────────

def _unique_slug(db: Session, name: str) -> str:
    base = slugify(name)
    slug, i = base, 1
    while db.query(Customer).filter(Customer.slug == slug).first():
        slug = f"{base}-{i}"
        i += 1
    return slug


def _token_response(user: User, customer: Customer) -> dict:
    return {
        "access_token":  create_access_token(str(user.id), str(customer.id), user.role),
        "refresh_token": create_refresh_token(str(user.id)),
        "token_type":    "bearer",
        "user": {
            "id":    str(user.id),
            "email": user.email,
            "name":  user.full_name,
            "role":  user.role,
        },
        "customer": {
            "id":   str(customer.id),
            "name": customer.name,
            "plan": customer.plan,
        },
    }


# ── Routes ────────────────────────────────────────────────────

@router.post("/signup", status_code=201)
def signup(req: SignupRequest, db: Session = Depends(get_db)):
    """
    Create a new customer account + owner user.
    Returns JWT tokens immediately (no email verification for now).
    """
    if db.query(User).filter(User.email == req.email.lower()).first():
        raise HTTPException(400, "Email already registered")

    customer = Customer(
        name = req.company_name.strip(),
        slug = _unique_slug(db, req.company_name),
    )
    db.add(customer)
    db.flush()   # get customer.id without full commit

    user = User(
        customer_id   = customer.id,
        email         = req.email.lower(),
        password_hash = hash_password(req.password),
        full_name     = req.full_name.strip(),
        role          = "owner",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    db.refresh(customer)

    return _token_response(user, customer)


@router.post("/login")
def login(req: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(
        User.email     == req.email.lower(),
        User.is_active == True,
    ).first()

    if not user or not verify_password(req.password, user.password_hash):
        raise HTTPException(401, "Invalid email or password")

    user.last_login_at = datetime.utcnow()
    db.commit()

    customer = db.query(Customer).filter(Customer.id == user.customer_id).first()
    return _token_response(user, customer)


@router.post("/refresh")
def refresh(req: RefreshRequest, db: Session = Depends(get_db)):
    payload = decode_token(req.refresh_token)
    if payload.get("type") != "refresh":
        raise HTTPException(401, "Invalid refresh token")

    user = db.query(User).filter(
        User.id        == payload["sub"],
        User.is_active == True,
    ).first()
    if not user:
        raise HTTPException(401, "User not found")

    customer = db.query(Customer).filter(Customer.id == user.customer_id).first()
    return {
        "access_token": create_access_token(str(user.id), str(user.customer_id)),
        "token_type":   "bearer",
    }


@router.get("/me")
def me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    customer = db.query(Customer).filter(Customer.id == current_user.customer_id).first()
    return {
        "user": {
            "id":    str(current_user.id),
            "email": current_user.email,
            "name":  current_user.full_name,
            "role":  current_user.role,
        },
        "customer": {
            "id":   str(customer.id),
            "name": customer.name,
            "plan": customer.plan,
        },
    }


@router.post("/logout")
def logout(current_user: User = Depends(get_current_user)):
    return {"message": "Logged out successfully"}


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str

    @field_validator("new_password")
    def strong(cls, v):
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters")
        return v


@router.post("/change-password")
def change_password(
    req: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Change password — requires authentication and current password verification."""
    if not verify_password(req.current_password, current_user.password_hash):
        raise HTTPException(400, "Current password is incorrect")
    current_user.password_hash = hash_password(req.new_password)
    db.commit()
    return {"message": "Password changed successfully"}


@router.post("/reset-password")
def reset_password_admin(
    req_data: dict,
    current_user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
):
    """Admin-only: reset any team member's password by email."""
    from pydantic import EmailStr as _EmailStr
    email        = (req_data.get("email") or "").strip().lower()
    new_password = req_data.get("new_password") or req_data.get("password") or ""
    if not email or not new_password:
        raise HTTPException(400, "email and new_password are required")
    if len(new_password) < 8:
        raise HTTPException(400, "Password must be at least 8 characters")
    user = db.query(User).filter(
        User.email       == email,
        User.customer_id == current_user.customer_id,
    ).first()
    if not user:
        raise HTTPException(404, "No account found with that email")
    user.password_hash = hash_password(new_password)
    db.commit()
    return {"message": "Password reset successfully"}


class CreateUserRequest(BaseModel):
    full_name:    str
    email:        EmailStr
    password:     str
    role:         str = "member"

    @field_validator("password")
    def strong(cls, v):
        if len(v) < 6:
            raise ValueError("Password must be at least 6 characters")
        return v

    @field_validator("role")
    def valid_role(cls, v):
        if v not in ("owner", "admin", "member"):
            raise ValueError("Role must be owner, admin or member")
        return v


@router.get("/users")
def list_users(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List all team members for this customer. Owner/admin only."""
    if current_user.role not in ("owner", "admin"):
        raise HTTPException(403, "Not allowed")
    users = db.query(User).filter(
        User.customer_id == current_user.customer_id,
        User.is_active   == True,
    ).all()
    return [
        {
            "id":           str(u.id),
            "email":        u.email,
            "full_name":    u.full_name,
            "role":         u.role,
            "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
            "created_at":   u.created_at.isoformat() if u.created_at else None,
            "is_self":      u.id == current_user.id,
        }
        for u in users
    ]


class UpdateRoleRequest(BaseModel):
    role: str

    @field_validator("role")
    def valid_role(cls, v):
        if v not in ("owner", "admin", "member"):
            raise ValueError("Role must be owner, admin or member")
        return v


@router.put("/users/{user_id}/role")
def update_user_role(
    user_id: str,
    req: UpdateRoleRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Change a team member's role. Owner only."""
    if current_user.role != "owner":
        raise HTTPException(403, "Only owners can change roles")
    if user_id == str(current_user.id):
        raise HTTPException(400, "Cannot change your own role")
    user = db.query(User).filter(
        User.id          == user_id,
        User.customer_id == current_user.customer_id,
        User.is_active   == True,
    ).first()
    if not user:
        raise HTTPException(404, "User not found")
    user.role = req.role
    db.commit()
    return {"id": str(user.id), "email": user.email, "role": user.role}


@router.delete("/users/{user_id}")
def deactivate_user(
    user_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Deactivate (remove) a team member. Owner only."""
    if current_user.role != "owner":
        raise HTTPException(403, "Only owners can remove users")
    if user_id == str(current_user.id):
        raise HTTPException(400, "Cannot remove yourself")
    user = db.query(User).filter(
        User.id          == user_id,
        User.customer_id == current_user.customer_id,
        User.is_active   == True,
    ).first()
    if not user:
        raise HTTPException(404, "User not found")
    user.is_active = False
    db.commit()
    return {"message": f"User {user.email} removed"}


@router.post("/create-user", status_code=201)
def create_user(
    req: CreateUserRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role not in ("owner", "admin"):
        raise HTTPException(403, "Only admins can create users")
    if db.query(User).filter(User.email == req.email.lower()).first():
        raise HTTPException(400, "Email already registered")
    user = User(
        customer_id   = current_user.customer_id,
        email         = req.email.lower(),
        password_hash = hash_password(req.password),
        full_name     = req.full_name.strip(),
        role          = req.role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"id": str(user.id), "email": user.email, "role": user.role, "message": "User created"}
