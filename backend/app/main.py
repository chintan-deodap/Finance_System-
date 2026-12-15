"""FastAPI application factory."""
from __future__ import annotations

import logging

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.admin import mount_admin
from app.config import get_settings
from app.db import SessionLocal
from app.deps import Forbidden, NotAuthenticated, is_local_request
from app.models import User
from app.services.security import unsign_session
from app.routers import api, api_email, api_finance, auth, config, dashboard, disputes, emails, extract, ops, pages, results, upload
from app.services import scheduler
from app.templating import templates

settings = get_settings()
_WEAK_SECRETS = {"change-me-to-a-long-random-string", "dev-only-insecure-secret"}
if not settings.debug and (settings.session_secret in _WEAK_SECRETS or len(settings.session_secret) < 32):
    raise RuntimeError("SESSION_SECRET is the example/default value or shorter than 32 chars; set a long random secret (DEBUG=false)")
STATIC_DIR = Path(__file__).parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI):
    # The admin login in backend/.env (ADMIN_EMAIL / ADMIN_PASSWORD) always works: created or repaired at start.
    try:
        from app.services.users import ensure_env_admin

        with SessionLocal() as db:
            done = ensure_env_admin(db)
        if done:
            logging.getLogger(__name__).info("Admin login from backend/.env %s", done)
    except Exception:  # never stop the app from starting because of this
        logging.getLogger(__name__).exception("Could not apply the admin login from backend/.env")
    # In-process APScheduler for scheduled dispute emails (jobs only exist when ScheduleSetting.enabled).
    # Celery seam: see app/services/scheduler.py.
    scheduler.start()
    from app.services import backup

    backup.start()  # daily database backup (BACKUP_ENABLED)
    try:
        yield
    finally:
        backup.shutdown()
        scheduler.shutdown()


# The API documentation pages list every route: only with DEBUG on.
app = FastAPI(title=settings.app_name, lifespan=lifespan, debug=settings.debug,
              docs_url="/docs" if settings.debug else None, redoc_url="/redoc" if settings.debug else None, openapi_url="/openapi.json" if settings.debug else None)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
mount_admin(app)
app.include_router(api.router)  # JSON API for the React frontend
app.include_router(api_email.router)  # JSON API for the React email pages
app.include_router(api_finance.router)  # JSON API for payments, disputes, refunds, settings, rate cards, backups
app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(extract.router)
app.include_router(upload.router)
app.include_router(results.router)
app.include_router(disputes.router)
app.include_router(emails.router)
app.include_router(config.router)
app.include_router(ops.router)
app.include_router(pages.router)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Browser protections on every answer: no framing by other sites, no content-type guessing, no referrer to other sites."""
    resp = await call_next(request)
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    resp.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/"):
        resp.headers.setdefault("Cache-Control", "no-store")
    return resp


@app.middleware("http")
async def viewer_read_only(request: Request, call_next):
    """Users with role 'viewer' may only read: every state-changing request is refused.
    Exception: the user API from this PC, which needs no sign-in at all (app/deps.py users_admin)."""
    local_users_api = request.url.path.startswith("/api/users") and is_local_request(request)
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path not in ("/login", "/logout", "/api/auth/login", "/api/auth/logout") and not local_users_api:
        uid = unsign_session(request.cookies.get(settings.session_cookie_name))
        if uid is not None:
            with SessionLocal() as db:
                user = db.get(User, uid)
            if user is not None and user.role == "viewer":
                return JSONResponse({"detail": "Read-only account"}, status_code=403)
    return await call_next(request)


@app.exception_handler(NotAuthenticated)
async def _not_authenticated(request: Request, exc: NotAuthenticated):
    if request.url.path.startswith("/api/") or request.headers.get("HX-Request"):
        return JSONResponse({"detail": "Not authenticated"}, status_code=401, headers={"HX-Redirect": "/login"})
    return RedirectResponse(f"/login?next={request.url.path}", status_code=303)


@app.exception_handler(Forbidden)
async def _forbidden(request: Request, exc: Forbidden):
    return JSONResponse({"detail": "Forbidden"}, status_code=403)


@app.get("/healthz")
def healthz():
    return {"ok": True, "email_sending_enabled": settings.email_sending_enabled}
