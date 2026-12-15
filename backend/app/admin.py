"""sqladmin: CRUD for config tables. Guarded by the same signed cookie as the main app (admin role only)."""
from __future__ import annotations

from fastapi import FastAPI
from sqladmin import Admin, ModelView
from sqladmin.authentication import AuthenticationBackend
from starlette.requests import Request

from app.config import get_settings
from app.db import SessionLocal, engine
from app.models import (
    AuditLog,
    Courier,
    Dispute,
    EmailConfig,
    EmailLog,
    RateCard,
    ReconRun,
    ScheduleSetting,
    Shipment,
    UploadBatch,
    User,
    VendorPayment,
)
from app.services.security import unsign_session


class CookieAuth(AuthenticationBackend):
    async def login(self, request: Request) -> bool:
        form = await request.form()
        email, password = str(form.get("username", "")).strip().lower(), str(form.get("password", ""))
        from app.services.login_guard import LoginRefused, check_login

        with SessionLocal() as db:  # same wrong-password limits and audit entries as the app's sign-in
            try:
                user = check_login(db, request, email, password)
            except LoginRefused:
                return False
            if user.role == "admin":
                request.session.update({"uid": user.id})
                return True
        return False

    async def logout(self, request: Request) -> bool:
        request.session.clear()
        return True

    async def authenticate(self, request: Request) -> bool:
        settings = get_settings()
        uid = request.session.get("uid") or unsign_session(request.cookies.get(settings.session_cookie_name))
        if uid is None:
            return False
        with SessionLocal() as db:
            user = db.get(User, uid)
            return bool(user and user.is_active and user.role == "admin")


class _ReadOnly(ModelView):
    """sqladmin is a read-only browser. All changes go through the audited app pages, so rate-card verification and
    the email schedule cannot bypass their typed confirmations, and nothing can be deleted with cascades."""

    can_create = False
    can_edit = False
    can_delete = False
    can_export = True


class UserAdmin(_ReadOnly, model=User):
    column_list = [User.id, User.email, User.name, User.role, User.is_active]
    column_details_exclude_list = [User.password_hash]
    column_export_exclude_list = [User.password_hash]
    form_excluded_columns = [User.created_at, User.updated_at]
    icon = "fa-solid fa-user"


class CourierAdmin(_ReadOnly, model=Courier):
    column_list = [Courier.id, Courier.code, Courier.name, Courier.is_active]
    form_excluded_columns = [Courier.created_at, Courier.updated_at, Courier.rate_cards, Courier.email_config]
    icon = "fa-solid fa-truck"


class RateCardAdmin(_ReadOnly, model=RateCard):
    column_list = [RateCard.id, RateCard.courier, RateCard.name, RateCard.price_model, RateCard.is_active, RateCard.effective_from]
    form_excluded_columns = [RateCard.created_at, RateCard.updated_at]
    icon = "fa-solid fa-table"


class EmailConfigAdmin(_ReadOnly, model=EmailConfig):
    column_list = [EmailConfig.id, EmailConfig.courier, EmailConfig.contact_name, EmailConfig.to_addresses, EmailConfig.is_enabled]
    form_excluded_columns = [EmailConfig.created_at, EmailConfig.updated_at]
    icon = "fa-solid fa-envelope"


class ScheduleAdmin(_ReadOnly, model=ScheduleSetting):
    column_list = [ScheduleSetting.id, ScheduleSetting.enabled, ScheduleSetting.day_of_month, ScheduleSetting.hour, ScheduleSetting.send_on_ready, ScheduleSetting.last_run_at]
    icon = "fa-solid fa-clock"


class ShipmentAdmin(_ReadOnly, model=Shipment):
    column_list = [Shipment.awb, Shipment.courier_code, Shipment.booked_weight_kg, Shipment.dest_pincode, Shipment.zone, Shipment.is_rto]
    column_searchable_list = [Shipment.awb, Shipment.order_no]
    icon = "fa-solid fa-box"




class UploadAdmin(_ReadOnly, model=UploadBatch):
    column_list = [UploadBatch.id, UploadBatch.filename, UploadBatch.status, UploadBatch.row_count, UploadBatch.couriers_detected, UploadBatch.created_at]


class RunAdmin(_ReadOnly, model=ReconRun):
    column_list = [ReconRun.id, ReconRun.period, ReconRun.status, ReconRun.total_rows, ReconRun.total_overbilled]


class DisputeAdmin(_ReadOnly, model=Dispute):
    column_list = [Dispute.id, Dispute.awb, Dispute.courier_id, Dispute.dispute_type, Dispute.disputed_amount, Dispute.status]


class EmailLogAdmin(_ReadOnly, model=EmailLog):
    column_list = [EmailLog.id, EmailLog.created_at, EmailLog.courier_code, EmailLog.run_id, EmailLog.status, EmailLog.dry_run, EmailLog.recipients]


class VendorPaymentAdmin(_ReadOnly, model=VendorPayment):
    column_list = [VendorPayment.id, VendorPayment.courier_id, VendorPayment.invoice_no, VendorPayment.invoice_amount, VendorPayment.paid_amount, VendorPayment.status]


class AuditAdmin(_ReadOnly, model=AuditLog):
    column_list = [AuditLog.id, AuditLog.created_at, AuditLog.user_email, AuditLog.action, AuditLog.entity_type, AuditLog.entity_id]
    column_default_sort = ("created_at", True)


def mount_admin(app: FastAPI) -> Admin:
    admin = Admin(app, engine, base_url="/admin", title="CRF Admin", authentication_backend=CookieAuth(secret_key=get_settings().session_secret))
    for view in (UserAdmin, CourierAdmin, RateCardAdmin, EmailConfigAdmin, ScheduleAdmin, ShipmentAdmin, UploadAdmin, RunAdmin, DisputeAdmin, EmailLogAdmin, VendorPaymentAdmin, AuditAdmin):
        admin.add_view(view)
    return admin
