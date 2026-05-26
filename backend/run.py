"""
run.py
Development server entry point.
  python run.py
"""
import uvicorn
from app.core.config import settings
if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host    = "0.0.0.0",
        port    = 8002,
        reload  = False,
        workers = 1,
    )
