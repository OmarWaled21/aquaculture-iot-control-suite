"""Repository abstractions following ISP and DIP principles."""

from abc import ABC, abstractmethod
from typing import List, Optional, Tuple

from app.schemas.aqua import (
    AlertItem,
    BiologicalPreset,
    CostEntrySchema,
    CycleState,
    PondState,
)


class IAquaRepository(ABC):
    """Persistence contract for aquaculture cycle, ponds, costs, and alerts."""

    @abstractmethod
    def init_schema(self) -> None:
        """Create database schema if it does not already exist."""

    @abstractmethod
    def load_state(
        self,
    ) -> Optional[Tuple[float, CycleState, List[PondState], List[AlertItem]]]:
        """Load persisted simulation clock, cycle, ponds, and alerts if present."""

    @abstractmethod
    def save_state(
        self,
        simulation_seconds: float,
        cycle: CycleState,
        ponds: List[PondState],
        alerts: List[AlertItem],
    ) -> None:
        """Persist current simulation clock, cycle, ponds, and alerts atomically."""

    @abstractmethod
    def add_cost(
        self, category: str, amount: float, description: str
    ) -> CostEntrySchema:
        """Insert a new operational cost entry and return the stored record."""

    @abstractmethod
    def list_costs(self) -> List[CostEntrySchema]:
        """Return all persisted operational cost entries ordered chronologically."""

    @abstractmethod
    def seed_default_costs(
        self, defaults: List[Tuple[str, float, str]]
    ) -> List[CostEntrySchema]:
        """Seed initial demo costs if ledger is empty and return all costs."""

    @abstractmethod
    def update_preset_resolver(self, preset: BiologicalPreset) -> None:
        """Hook or store latest preset if needed (optional no-op for relational store)."""
