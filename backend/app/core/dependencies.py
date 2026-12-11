from functools import lru_cache

from app.core.config import Settings, get_settings
from app.repositories.aqua_repo import SQLAlchemyAquaRepository
from app.repositories.interfaces import IAquaRepository
from app.services.simulator import AquaSimulatorService


@lru_cache
def get_repository() -> IAquaRepository:
    """Return cached repository singleton configured from environment settings."""
    settings: Settings = get_settings()
    repo = SQLAlchemyAquaRepository(database_url=settings.database_url)
    repo.init_schema()
    return repo


@lru_cache
def get_simulator_service() -> AquaSimulatorService:
    """Return cached simulator service singleton."""
    settings: Settings = get_settings()
    repo = get_repository()
    return AquaSimulatorService(repository=repo, settings=settings)
