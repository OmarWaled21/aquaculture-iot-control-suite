from functools import lru_cache
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables with zero-config SQLite defaults."""

    app_name: str = "Aquaculture IoT Control Suite"
    service_name: str = "aquaculture-iot-control-suite"
    app_version: str = "1.0.0"
    environment: str = "demo"
    cors_origins: List[str] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://localhost:5173"]
    )
    database_url: str = "sqlite:///./aquaculture_demo.db"
    simulation_tick_seconds: float = Field(default=1.0, gt=0.0, le=3600.0)
    ws_broadcast_interval_seconds: float = Field(default=1.0, ge=0.1, le=60.0)
    manual_override_timeout_minutes: float = Field(default=120.0, gt=0.0, le=1440.0)
    phase_loss_fault_seconds: float = Field(default=15.0, gt=0.0, le=300.0)
    feeder_weight_threshold_kg: float = Field(default=100.0, ge=0.0, le=10000.0)
    fertigation_pulse_cooldown_seconds: float = Field(default=30.0, ge=1.0, le=600.0)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings singleton."""
    return Settings()
