import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.config import settings
from app.db import RadarRepository
from app.services.scheduler import create_scheduler


def create_app(repo: RadarRepository | None = None, *, seed_defaults: bool = True) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        repository = repo if repo is not None else RadarRepository(settings.database_path)
        repository.init_db(seed_defaults=seed_defaults)
        application.state.repo = repository
        scheduler = create_scheduler(repository)
        application.state.scheduler = scheduler
        scheduler.start()
        try:
            yield
        finally:
            scheduler.shutdown(wait=False)
            # APScheduler schedules shutdown on the loop; let it cancel running jobs.
            await asyncio.sleep(0)

    application = FastAPI(title="Info Radar", version="0.1.0", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173"],
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["*"],
    )
    application.include_router(router)
    return application


app = create_app()
