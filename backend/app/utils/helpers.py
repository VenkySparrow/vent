"""
utils/helpers.py
Small utility functions used across the app.
"""
import re
import uuid


def make_uid() -> str:
    """Generate a short URL-safe unique ID."""
    return str(uuid.uuid4())


def slugify(text: str) -> str:
    """Convert a string to a URL-safe slug."""
    text = text.lower().strip()
    text = re.sub(r"[^\w\s-]", "", text)
    text = re.sub(r"[\s_-]+", "-", text)
    return text[:60]


MONTH_NAMES = [
    "", "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
]

def month_name(n: int) -> str:
    return MONTH_NAMES[n] if 1 <= n <= 12 else str(n)
