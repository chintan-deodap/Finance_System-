"""Import all models so Base.metadata is complete for Alembic and create_all."""
from app.models.base import (
    Base,
    DisputeStatus,
    DisputeType,
    EmailStatus,
    EmailTrigger,
    PaymentStatus,
    PriceModel,
    RunStatus,
    Severity,
    UploadStatus,
    Zone,
)
from app.models.courier import Courier, EmailConfig, RateCard
from app.models.email import EmailLog, ScheduleSetting
from app.models.finance import AuditLog, VendorPayment
from app.models.records import Attachment, FinanceRecord
from app.models.recon import Dispute, DisputeFollowUp, ReconRow, ReconRun, UploadBatch
from app.models.shipment import Shipment
from app.models.sync import SyncRun
from app.models.user import User

__all__ = [
    "Base", "Zone", "PriceModel", "DisputeType", "Severity", "DisputeStatus", "UploadStatus", "RunStatus",
    "EmailStatus", "EmailTrigger", "PaymentStatus",
    "User", "Courier", "RateCard", "EmailConfig", "Shipment",
    "UploadBatch", "ReconRun", "ReconRow", "Dispute", "DisputeFollowUp",
    "EmailLog", "ScheduleSetting", "VendorPayment", "AuditLog", "SyncRun", "FinanceRecord", "Attachment",
]
