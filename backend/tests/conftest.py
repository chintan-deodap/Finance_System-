import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
_TMP = Path(tempfile.mkdtemp(prefix="crf-tests-"))
# CRF_TEST_DATABASE_URL lets scripts/verify_postgres.py run the same suite against PostgreSQL
os.environ["DATABASE_URL"] = os.environ.get("CRF_TEST_DATABASE_URL") or f"sqlite:///{(_TMP / 'test.db').as_posix()}"
os.environ["SESSION_SECRET"] = "test-secret-test-secret"
# The short test secret is only accepted with DEBUG=true; set it here so the suite does not depend on a local .env
os.environ["DEBUG"] = "true"
os.environ["EMAIL_SENDING_ENABLED"] = "false"
os.environ["UPLOAD_DIR"] = str(_TMP / "uploads")
os.environ["EXPORT_DIR"] = str(_TMP / "exports")
os.environ["ATTACHMENT_DIR"] = str(_TMP / "attachments")
os.environ["BACKUP_DIR"] = str(_TMP / "backups")
os.environ["BACKUP_ENABLED"] = "false"  # tests make their backups by hand
os.environ.pop("COOKIE_SECURE", None)
# The admin login in a local backend/.env (ADMIN_EMAIL / ADMIN_PASSWORD) must not change the test accounts
os.environ["ADMIN_EMAIL"] = "admin@example.com"
os.environ["ADMIN_PASSWORD"] = "admin123"

import pytest  # noqa: E402


@pytest.fixture
def db():
    """Fresh schema per test on a temp SQLite file; seeded couriers + rate cards."""
    from app.db import SessionLocal, engine
    from app.models import Base
    from app.services.seed import seed

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with SessionLocal() as session:
        seed(session)
        yield session
        session.rollback()


@pytest.fixture(autouse=True)
def _local_no_signin_on(monkeypatch):
    """Most API tests act as 'this PC' with no sign-in, so they turn LOCAL_NO_SIGNIN on. The real default is off:
    tests/test_login.py checks that default and turns it off again."""
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "local_no_signin", True)


@pytest.fixture(autouse=True)
def _fresh_login_guard():
    """The per-computer wrong-password counter lives in memory: start every test with it empty."""
    from app.services.login_guard import reset_for_tests

    reset_for_tests()
    yield
    reset_for_tests()
