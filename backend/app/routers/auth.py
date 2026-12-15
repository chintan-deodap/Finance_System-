from __future__ import annotations

from fastapi import APIRouter, Form, Request, status
from fastapi.responses import HTMLResponse, RedirectResponse

from app.deps import DB, Config
from app.services.login_guard import LoginRefused, check_login
from app.services.security import sign_session
from app.templating import templates

router = APIRouter(tags=["auth"])


@router.get("/login", response_class=HTMLResponse)
def login_form(request: Request, next: str = "/"):
    return templates.TemplateResponse(request, "login.html", {"next": next, "error": None})


@router.post("/login")
def login(request: Request, db: DB, settings: Config, email: str = Form(...), password: str = Form(...), next: str = Form("/")):
    try:
        user = check_login(db, request, email, password)
    except LoginRefused as e:
        return templates.TemplateResponse(request, "login.html", {"next": next, "error": str(e)}, status_code=e.status)
    safe_next = next if (next.startswith("/") and not next.startswith("//") and "\\" not in next) else "/"
    resp = RedirectResponse(safe_next, status_code=status.HTTP_303_SEE_OTHER)
    resp.set_cookie(
        settings.session_cookie_name,
        sign_session(user.id),
        max_age=settings.session_max_age_seconds,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure_effective,
    )
    return resp


@router.post("/logout")
@router.get("/logout")
def logout(settings: Config):
    resp = RedirectResponse("/login", status_code=status.HTTP_303_SEE_OTHER)
    resp.delete_cookie(settings.session_cookie_name)
    return resp
