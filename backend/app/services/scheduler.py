"""APScheduler (in-process) for automatic courier-wise dispute emails.

Jobs (both no-ops unless ScheduleSetting.enabled is true; real sending additionally needs EMAIL_SENDING_ENABLED):
  * monthly_disputes : cron on ScheduleSetting.day_of_month/hour/minute -> email every run in status ready_to_dispute
  * ready_poll       : every 5 minutes when ScheduleSetting.send_on_ready -> same, so a run marked ready goes out soon

Seam for Celery + Redis: replace `scheduler.add_job(...)` with celery beat entries and make `run_scheduled_send`
a Celery task; the function body is already request-free and opens its own DB session.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import select

from app.config import get_settings
from app.db import SessionLocal
from app.models import ReconRun, ScheduleSetting
from app.models.base import utcnow
from app.services.email import dispatch, drafts_for_run

log = logging.getLogger(__name__)
scheduler = BackgroundScheduler()
MONTHLY_JOB = "monthly_disputes"
READY_JOB = "ready_poll"


def get_schedule(db) -> ScheduleSetting:
    s = db.get(ScheduleSetting, 1)
    if s is None:
        s = ScheduleSetting(id=1, enabled=False, day_of_month=5, hour=10, minute=0, send_on_ready=False)
        db.add(s)
        db.flush()
    return s


def run_scheduled_send(reason: str = "scheduled") -> dict[str, int]:
    """Send (or skip-log) per-courier emails for every run that is ready_to_dispute. Safe to call any time."""
    settings = get_settings()
    counts = {"runs": 0, "sent": 0, "skipped": 0, "failed": 0, "dry_run": 0}
    with SessionLocal() as db:
        sched = get_schedule(db)
        if not sched.enabled:
            sched.last_result = f"{reason}: schedule disabled, nothing sent"
            db.commit()
            return counts
        runs = db.scalars(select(ReconRun).where(ReconRun.status == "ready_to_dispute").order_by(ReconRun.id)).all()
        for run in runs:
            counts["runs"] += 1
            if run.is_test_data:
                log.info("scheduler: run %s is TEST DATA, skipping", run.id)
                continue
            any_sent = False
            for draft in drafts_for_run(db, run):
                entry = asyncio.run(dispatch(db, draft, dry_run=not settings.email_sending_enabled, trigger="scheduled", settings=settings))
                counts[entry.status] = counts.get(entry.status, 0) + 1
                any_sent = any_sent or entry.status == "sent"
            if any_sent:
                run.status = "disputed"
        sched.last_run_at = utcnow()
        sched.last_result = f"{reason}: {counts}"
        db.commit()
    log.info("scheduled send: %s", counts)
    return counts


def apply_schedule() -> dict[str, str]:
    """(Re)register jobs from the ScheduleSetting row. Returns a description of what is scheduled."""
    with SessionLocal() as db:
        s = get_schedule(db)
        enabled, day, hour, minute, tz, on_ready = s.enabled, s.day_of_month, s.hour, s.minute, s.timezone, s.send_on_ready
        db.commit()
    for job_id in (MONTHLY_JOB, READY_JOB):
        if scheduler.get_job(job_id):
            scheduler.remove_job(job_id)
    out = {"monthly": "off", "ready_poll": "off"}
    if not enabled:
        return out
    try:
        scheduler.add_job(run_scheduled_send, CronTrigger(day=min(max(day, 1), 28), hour=hour, minute=minute, timezone=tz), id=MONTHLY_JOB, kwargs={"reason": "monthly"}, replace_existing=True, misfire_grace_time=3600)
        out["monthly"] = f"day {day} at {hour:02d}:{minute:02d} {tz}"
    except Exception as e:  # bad tz etc.
        out["monthly"] = f"error: {e}"
    if on_ready:
        scheduler.add_job(run_scheduled_send, IntervalTrigger(minutes=5), id=READY_JOB, kwargs={"reason": "ready_poll"}, replace_existing=True)
        out["ready_poll"] = "every 5 minutes"
    return out


def next_run_times() -> dict[str, datetime | None]:
    return {j.id: j.next_run_time for j in scheduler.get_jobs()}


def start() -> None:
    settings = get_settings()
    if not settings.scheduler_enabled:
        log.info("scheduler disabled by SCHEDULER_ENABLED=false")
        return
    if not scheduler.running:
        scheduler.start()
    try:
        log.info("scheduler jobs: %s", apply_schedule())
    except Exception:  # DB not migrated yet, etc.
        log.exception("could not apply schedule")


def shutdown() -> None:
    if scheduler.running:
        scheduler.shutdown(wait=False)
