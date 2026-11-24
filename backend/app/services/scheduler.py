"""Interval scheduler for the supported single-worker deployment."""

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from app.config import settings
from app.db import RadarRepository
from app.services.pipeline import run_fetch


def create_scheduler(repo: RadarRepository) -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler()
    scheduler.add_job(
        run_fetch,
        "interval",
        minutes=settings.fetch_interval_minutes,
        args=[repo],
        id="fetch",
        max_instances=1,
        coalesce=True,
    )
    return scheduler
