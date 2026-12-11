from datetime import datetime, timezone
from typing import List, Optional, Tuple

from sqlalchemy import create_engine, delete, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.models.aqua import (
    AeratorRecord,
    AlertRecord,
    Base,
    CostRecord,
    CycleRecord,
    PondRecord,
)
from app.repositories.interfaces import IAquaRepository
from app.schemas.aqua import (
    AeratorState,
    AlertItem,
    AlertSeverity,
    BiologicalPreset,
    CostEntrySchema,
    CycleState,
    FeederStatus,
    FertigationStatus,
    GrowthStage,
    PondState,
    Species,
    WaterQualityTelemetry,
)
from app.services.presets import get_biological_preset


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


class SQLAlchemyAquaRepository(IAquaRepository):
    """SQLAlchemy 2.0 repository supporting SQLite and PostgreSQL backends."""

    def __init__(self, database_url: str) -> None:
        self._database_url = database_url
        connect_args = {}
        engine_kwargs: dict = {"future": True}
        if database_url.startswith("sqlite"):
            connect_args["check_same_thread"] = False
        else:
            engine_kwargs["pool_pre_ping"] = True

        self._engine: Engine = create_engine(
            database_url, connect_args=connect_args, **engine_kwargs
        )
        self._session_factory = sessionmaker(
            bind=self._engine, autoflush=False, expire_on_commit=False
        )

    def init_schema(self) -> None:
        """Create all ORM tables if missing."""
        Base.metadata.create_all(self._engine)

    def _get_session(self) -> Session:
        return self._session_factory()

    def load_state(
        self,
    ) -> Optional[Tuple[float, CycleState, List[PondState], List[AlertItem]]]:
        with self._get_session() as session:
            cycle_row = session.execute(select(CycleRecord)).scalar_one_or_none()
            if cycle_row is None:
                return None

            pond_rows = (
                session.execute(select(PondRecord).order_by(PondRecord.pond_id))
                .scalars()
                .all()
            )
            aerator_rows = (
                session.execute(
                    select(AeratorRecord).order_by(
                        AeratorRecord.pond_id, AeratorRecord.aerator_id
                    )
                )
                .scalars()
                .all()
            )
            alert_rows = (
                session.execute(
                    select(AlertRecord).order_by(AlertRecord.timestamp.desc())
                )
                .scalars()
                .all()
            )
            cost_rows = (
                session.execute(select(CostRecord).order_by(CostRecord.id.asc()))
                .scalars()
                .all()
            )

            aerators_by_pond: dict[str, List[AeratorState]] = {}
            for aer_row in aerator_rows:
                aer_state = AeratorState.model_validate_json(aer_row.state_json)
                aerators_by_pond.setdefault(aer_row.pond_id, []).append(aer_state)

            ponds: List[PondState] = []
            for p_row in pond_rows:
                telemetry = WaterQualityTelemetry.model_validate_json(
                    p_row.telemetry_json
                )
                feeder = FeederStatus.model_validate_json(p_row.feeder_json)
                fertigation = FertigationStatus.model_validate_json(
                    p_row.fertigation_json
                )
                ponds.append(
                    PondState(
                        pond_id=p_row.pond_id,
                        name=p_row.name,
                        volume_m3=p_row.volume_m3,
                        telemetry=telemetry,
                        aerators=aerators_by_pond.get(p_row.pond_id, []),
                        feeder=feeder,
                        fertigation=fertigation,
                        energy_kwh=p_row.energy_kwh,
                    )
                )

            species = Species(cycle_row.species)
            growth_stage = GrowthStage(cycle_row.growth_stage)
            preset = get_biological_preset(species, growth_stage)

            costs = [
                CostEntrySchema(
                    id=c.id,
                    category=c.category,
                    amount=c.amount,
                    description=c.description,
                    created_at=_ensure_utc(c.created_at),
                )
                for c in cost_rows
            ]

            cycle = CycleState(
                cycle_id=cycle_row.cycle_id,
                species=species,
                growth_stage=growth_stage,
                days_elapsed=cycle_row.days_elapsed,
                cycle_week=max(1, (cycle_row.days_elapsed // 7) + 1),
                fingerlings_count=cycle_row.fingerlings_count,
                mortality_pct=cycle_row.mortality_pct,
                target_weight_g=cycle_row.target_weight_g,
                market_price_per_kg=cycle_row.market_price_per_kg,
                presets=preset,
                costs=costs,
            )

            alerts = [
                AlertItem(
                    id=a.id,
                    pond_id=a.pond_id,
                    source=a.source,
                    severity=AlertSeverity(a.severity),
                    code=a.code,
                    message=a.message,
                    timestamp=_ensure_utc(a.timestamp),
                )
                for a in alert_rows
            ]

            return cycle_row.simulation_seconds, cycle, ponds, alerts

    def save_state(
        self,
        simulation_seconds: float,
        cycle: CycleState,
        ponds: List[PondState],
        alerts: List[AlertItem],
    ) -> None:
        now = datetime.now(timezone.utc)
        with self._get_session() as session:
            with session.begin():
                cycle_row = session.execute(
                    select(CycleRecord).where(CycleRecord.cycle_id == cycle.cycle_id)
                ).scalar_one_or_none()
                if cycle_row is None:
                    cycle_row = CycleRecord(
                        cycle_id=cycle.cycle_id,
                        species=cycle.species.value,
                        growth_stage=cycle.growth_stage.value,
                        days_elapsed=cycle.days_elapsed,
                        fingerlings_count=cycle.fingerlings_count,
                        mortality_pct=cycle.mortality_pct,
                        target_weight_g=cycle.target_weight_g,
                        market_price_per_kg=cycle.market_price_per_kg,
                        simulation_seconds=simulation_seconds,
                        updated_at=now,
                    )
                    session.add(cycle_row)
                else:
                    cycle_row.species = cycle.species.value
                    cycle_row.growth_stage = cycle.growth_stage.value
                    cycle_row.days_elapsed = cycle.days_elapsed
                    cycle_row.fingerlings_count = cycle.fingerlings_count
                    cycle_row.mortality_pct = cycle.mortality_pct
                    cycle_row.target_weight_g = cycle.target_weight_g
                    cycle_row.market_price_per_kg = cycle.market_price_per_kg
                    cycle_row.simulation_seconds = simulation_seconds
                    cycle_row.updated_at = now

                for pond in ponds:
                    pond_row = session.get(PondRecord, pond.pond_id)
                    if pond_row is None:
                        pond_row = PondRecord(
                            pond_id=pond.pond_id,
                            name=pond.name,
                            volume_m3=pond.volume_m3,
                            energy_kwh=pond.energy_kwh,
                            telemetry_json=pond.telemetry.model_dump_json(),
                            feeder_json=pond.feeder.model_dump_json(),
                            fertigation_json=pond.fertigation.model_dump_json(),
                            updated_at=now,
                        )
                        session.add(pond_row)
                    else:
                        pond_row.name = pond.name
                        pond_row.volume_m3 = pond.volume_m3
                        pond_row.energy_kwh = pond.energy_kwh
                        pond_row.telemetry_json = pond.telemetry.model_dump_json()
                        pond_row.feeder_json = pond.feeder.model_dump_json()
                        pond_row.fertigation_json = pond.fertigation.model_dump_json()
                        pond_row.updated_at = now

                    session.flush()
                    for aerator in pond.aerators:
                        pk = f"{pond.pond_id}:{aerator.aerator_id}"
                        aer_row = session.get(AeratorRecord, pk)
                        if aer_row is None:
                            aer_row = AeratorRecord(
                                id=pk,
                                pond_id=pond.pond_id,
                                aerator_id=aerator.aerator_id,
                                state_json=aerator.model_dump_json(),
                                updated_at=now,
                            )
                            session.add(aer_row)
                        else:
                            aer_row.state_json = aerator.model_dump_json()
                            aer_row.updated_at = now

                session.execute(delete(AlertRecord))
                for alert in alerts[:50]:
                    session.add(
                        AlertRecord(
                            id=alert.id,
                            pond_id=alert.pond_id,
                            source=alert.source,
                            severity=alert.severity.value,
                            code=alert.code,
                            message=alert.message,
                            timestamp=alert.timestamp,
                        )
                    )

    def add_cost(
        self, category: str, amount: float, description: str
    ) -> CostEntrySchema:
        now = datetime.now(timezone.utc)
        with self._get_session() as session:
            with session.begin():
                row = CostRecord(
                    category=category.strip().upper(),
                    amount=round(amount, 4),
                    description=description.strip(),
                    created_at=now,
                )
                session.add(row)
            session.refresh(row)
            return CostEntrySchema(
                id=row.id,
                category=row.category,
                amount=row.amount,
                description=row.description,
                created_at=_ensure_utc(row.created_at),
            )

    def list_costs(self) -> List[CostEntrySchema]:
        with self._get_session() as session:
            rows = (
                session.execute(select(CostRecord).order_by(CostRecord.id.asc()))
                .scalars()
                .all()
            )
            return [
                CostEntrySchema(
                    id=r.id,
                    category=r.category,
                    amount=r.amount,
                    description=r.description,
                    created_at=_ensure_utc(r.created_at),
                )
                for r in rows
            ]

    def seed_default_costs(
        self, defaults: List[Tuple[str, float, str]]
    ) -> List[CostEntrySchema]:
        existing = self.list_costs()
        if existing:
            return existing
        now = datetime.now(timezone.utc)
        with self._get_session() as session:
            with session.begin():
                for category, amount, description in defaults:
                    session.add(
                        CostRecord(
                            category=category.strip().upper(),
                            amount=amount,
                            description=description.strip(),
                            created_at=now,
                        )
                    )
        return self.list_costs()

    def update_preset_resolver(self, preset: BiologicalPreset) -> None:
        return None
