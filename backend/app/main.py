"""
app/main.py
FastAPI application entry point.
"""
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
import traceback

from app.api import auth, aws, sync, dashboard, monitoring, actions, cost_enhanced
from app.db.database import create_tables
from app.services.scheduler import start_scheduler, stop_scheduler
from app.utils.logger import logger


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting IHA FinOps API…")
    create_tables()
    logger.info("Database tables verified.")
    start_scheduler()          # daily billing cron starts here
    yield
    stop_scheduler()           # clean shutdown
    logger.info("Shutting down.")


app = FastAPI(
    title       = "IHA FinOps SaaS API",
    version     = "1.0.0",
    description = "Multi-tenant AWS FinOps dashboard backend",
    lifespan    = lifespan,
)


# ── CORS — manual middleware (works with all origins) ─────────
@app.middleware("http")
async def cors_middleware(request: Request, call_next):
    if request.method == "OPTIONS":
        response = Response(status_code=200)
        response.headers["Access-Control-Allow-Origin"]  = request.headers.get("origin", "*")
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS, PATCH"
        response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, Accept"
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers["Access-Control-Max-Age"] = "600"
        return response

    response = await call_next(request)
    origin = request.headers.get("origin", "*")
    response.headers["Access-Control-Allow-Origin"]      = origin
    response.headers["Access-Control-Allow-Credentials"] = "true"
    response.headers["Access-Control-Allow-Headers"]     = "Authorization, Content-Type, Accept"
    return response


# ── Routers ───────────────────────────────────────────────────
app.include_router(auth.router)
app.include_router(aws.router)
app.include_router(sync.router)
app.include_router(dashboard.router)
app.include_router(monitoring.router)
app.include_router(actions.router)
app.include_router(cost_enhanced.router)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    tb = traceback.format_exc()
    logger.error(f"Unhandled error on {request.url}: {tb}")
    return JSONResponse(status_code=500, content={"detail": str(exc), "traceback": tb})


@app.get("/health")
def health():
    return {"status": "ok", "version": app.version}
