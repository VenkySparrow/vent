"""
utils/logger.py
Centralised logging setup.
"""
import logging
import sys
from app.core.config import settings

def _setup_logger() -> logging.Logger:
    log = logging.getLogger("finops")
    log.setLevel(logging.DEBUG if settings.DEBUG else logging.INFO)

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter(
        fmt="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    ))
    if not log.handlers:
        log.addHandler(handler)
    return log

logger = _setup_logger()
