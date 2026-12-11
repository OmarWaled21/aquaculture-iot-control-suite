from datetime import datetime, timezone
import threading
from typing import List, Optional
from uuid import uuid4

from app.core.config import Settings
from app.core.exceptions import (
    AeratorNotFoundError,
    PondNotFoundError,
)
from app.repositories.interfaces import IAquaRepository
from app.schemas.aqua import (
    AeratorMode,
    AeratorModeRequest,
    AeratorState,
    AlertItem,
    AlertSeverity,
    AquaSnapshot,
    BiologicalPreset,
    CostCreateRequest,
    CycleStageRequest,
    CycleState,
    FeederDispenseRequest,
    FeederState,
    FeederStatus,
    FertigationStatus,
    GrowthStage,
    PondState,
    Species,
    TelemetryUpdateRequest,
    WaterQualityTelemetry,
)
from app.services.aerator_service import AeratorService
from app.services.feeder_service import FeederService
from app.services.fertigation_service import FertigationService
from app.services.finance_service import FinanceService
from app.services.presets import get_biological_preset, resolve_species_and_stage


class AquaSimulatorService:
    """
    Central orchestrator for aquaculture pond physics, 5-tier aerator control,
    feeder state machine, EC/pH fertigation pulses, cycle economics, and SQLite/DB persistence.
    """

    def __init__(
        self,
        repository: IAquaRepository,
        settings: Settings,
        aerator_service: Optional[AeratorService] = None,
        feeder_service: Optional[FeederService] = None,
        finance_service: Optional[FinanceService] = None,
        fertigation_service: Optional[FertigationService] = None,
    ) -> None:
        self._repo = repository
        self._settings = settings
        self._aerator_svc = aerator_service or AeratorService()
        self._feeder_svc = feeder_service or FeederService()
        self._finance_svc = finance_service or FinanceService()
        self._fertigation_svc = fertigation_service or FertigationService()
        self._lock = threading.RLock()

        self._repo.init_schema()
        loaded = self._repo.load_state()
        if loaded is not None:
            self._simulation_seconds, self._cycle, self._ponds, self._alerts = loaded
            self._recompute_derived_state(event_alerts=[])
        else:
            self._simulation_seconds = 0.0
            self._alerts: List[AlertItem] = []
            self._init_default_state()
            self._recompute_derived_state(event_alerts=[])
            self._persist()

    def _init_default_state(self) -> None:
        species = Species.TILAPIA
        stage = GrowthStage.JUVENILE
        preset = get_biological_preset(species, stage)

        default_costs = self._repo.seed_default_costs(
            [
                ("FINGERLINGS", 3200.0, "Initial fingerling stocking batch"),
                ("FEED", 1850.0, "Starter and grower pelleted feed inventory"),
            ]
        )

        self._cycle = CycleState(
            cycle_id="CYCLE-2026-01",
            species=species,
            growth_stage=stage,
            days_elapsed=14,
            cycle_week=self._finance_svc.calculate_cycle_week(14),
            fingerlings_count=20000,
            mortality_pct=5.0,
            target_weight_g=preset.target_weight_g,
            market_price_per_kg=preset.market_price_per_kg,
            presets=preset,
            costs=default_costs,
        )

        self._ponds = [
            self._build_default_pond("POND-01", "North Nursery Pond", preset),
            self._build_default_pond("POND-02", "South Grow-Out Pond", preset),
        ]

    def _build_default_pond(
        self, pond_id: str, name: str, preset: BiologicalPreset
    ) -> PondState:
        manual_timeout_s = self._settings.manual_override_timeout_minutes * 60.0
        phase_loss_s = self._settings.phase_loss_fault_seconds
        aerators = [
            AeratorState(
                aerator_id=aer_id,
                pond_id=pond_id,
                mode=AeratorMode.AUTO,
                active_mode=AeratorMode.AUTO,
                manual_timeout_seconds=manual_timeout_s,
                phase_loss_threshold_seconds=phase_loss_s,
            )
            for aer_id in ("AER-1", "AER-2")
        ]
        return PondState(
            pond_id=pond_id,
            name=name,
            volume_m3=500.0,
            telemetry=WaterQualityTelemetry(
                dissolved_oxygen_mg_l=6.2,
                ammonia_mg_l=0.02,
                temperature_c=26.5,
                ph=7.4,
                ec_ms_cm=1.4,
                lux=450.0,
                sensor_valid=True,
            ),
            aerators=aerators,
            feeder=FeederStatus(
                state=FeederState.OFF,
                food_weight_kg=250.0,
                weight_threshold_kg=self._settings.feeder_weight_threshold_kg,
            ),
            fertigation=FertigationStatus(
                ec_target_min=preset.ec_min_ms_cm,
                ec_target_max=preset.ec_max_ms_cm,
                ph_target_min=preset.ph_min,
                ph_target_max=preset.ph_max,
                cooldown_seconds=self._settings.fertigation_pulse_cooldown_seconds,
            ),
        )

    def _get_pond(self, pond_id: str) -> PondState:
        pond = next((p for p in self._ponds if p.pond_id == pond_id), None)
        if pond is None:
            raise PondNotFoundError(f"Pond '{pond_id}' not found")
        return pond

    @staticmethod
    def _get_aerator(pond: PondState, aerator_id: str) -> AeratorState:
        aerator = next(
            (a for a in pond.aerators if a.aerator_id == aerator_id), None
        )
        if aerator is None:
            raise AeratorNotFoundError(
                f"Aerator '{aerator_id}' not found in pond '{pond.pond_id}'"
            )
        return aerator

    def _build_alerts(self, event_alerts: List[AlertItem]) -> List[AlertItem]:
        now = datetime.now(timezone.utc)
        alerts: List[AlertItem] = list(event_alerts)
        preset = self._cycle.presets

        for pond in self._ponds:
            if not pond.water_quality_safe:
                alerts.append(
                    AlertItem(
                        id=f"wq-{pond.pond_id}-{uuid4().hex[:8]}",
                        pond_id=pond.pond_id,
                        source="water_quality",
                        severity=AlertSeverity.CRITICAL,
                        code="WATER_QUALITY_UNSAFE",
                        message=(
                            f"{pond.pond_id} water quality unsafe "
                            f"(DO={pond.telemetry.dissolved_oxygen_mg_l:.2f} mg/L, "
                            f"NH3={pond.telemetry.ammonia_mg_l:.3f} mg/L, "
                            f"sensor_valid={pond.telemetry.sensor_valid})"
                        ),
                        timestamp=now,
                    )
                )

            for aer in pond.aerators:
                if aer.phase_loss_fault:
                    alerts.append(
                        AlertItem(
                            id=f"pl-{pond.pond_id}-{aer.aerator_id}",
                            pond_id=pond.pond_id,
                            source=aer.aerator_id,
                            severity=AlertSeverity.CRITICAL,
                            code="PHASE_LOSS_FAULT",
                            message=(
                                f"{pond.pond_id} {aer.aerator_id} phase-loss fault: "
                                f"relay commanded ON with no AC feedback for "
                                f"{aer.phase_loss_elapsed_seconds:.1f}s"
                            ),
                            timestamp=now,
                        )
                    )
                elif aer.active_mode == AeratorMode.MANUAL_CLASSIC:
                    alerts.append(
                        AlertItem(
                            id=f"mc-{pond.pond_id}-{aer.aerator_id}",
                            pond_id=pond.pond_id,
                            source=aer.aerator_id,
                            severity=AlertSeverity.WARNING,
                            code="MANUAL_CLASSIC_BYPASS",
                            message=(
                                f"{pond.pond_id} {aer.aerator_id} running under "
                                f"MANUAL_CLASSIC hardware bypass (AC detected with relay OFF)"
                            ),
                            timestamp=now,
                        )
                    )

            if pond.feeder.state == FeederState.ERROR:
                alerts.append(
                    AlertItem(
                        id=f"fe-{pond.pond_id}",
                        pond_id=pond.pond_id,
                        source="feeder",
                        severity=AlertSeverity.CRITICAL,
                        code="FEEDER_ERROR",
                        message=pond.feeder.fault_reason
                        or f"{pond.pond_id} feeder in ERROR state",
                        timestamp=now,
                    )
                )
            elif pond.feeder.state == FeederState.STOPPED:
                alerts.append(
                    AlertItem(
                        id=f"fs-{pond.pond_id}",
                        pond_id=pond.pond_id,
                        source="feeder",
                        severity=AlertSeverity.WARNING,
                        code="FEEDER_INTERLOCK_STOPPED",
                        message=pond.feeder.fault_reason
                        or f"{pond.pond_id} feeder STOPPED by water quality interlock",
                        timestamp=now,
                    )
                )

            if pond.fertigation.safety_cutoff:
                alerts.append(
                    AlertItem(
                        id=f"fg-{pond.pond_id}",
                        pond_id=pond.pond_id,
                        source="fertigation",
                        severity=AlertSeverity.WARNING,
                        code="FERTIGATION_SENSOR_CUTOFF",
                        message=pond.fertigation.cutoff_reason
                        or f"{pond.pond_id} fertigation safety cutoff active",
                        timestamp=now,
                    )
                )

        # Keep most recent preset context visible if thresholds are tight
        _ = preset
        return alerts[:50]

    def _recompute_derived_state(self, event_alerts: List[AlertItem]) -> None:
        preset = self._cycle.presets
        total_kwh = 0.0

        for pond in self._ponds:
            pond.water_quality_safe = self._feeder_svc.is_water_quality_safe(
                pond.telemetry, preset
            )
            pond.current_power_watts = round(
                sum(a.power_watts for a in pond.aerators), 4
            )
            pond.electricity_cost = self._finance_svc.calculate_slab_electricity_cost(
                pond.energy_kwh
            )
            total_kwh += pond.energy_kwh

        self._cycle.cycle_week = self._finance_svc.calculate_cycle_week(
            self._cycle.days_elapsed
        )
        self._cycle.economics = self._finance_svc.calculate_economics(
            total_kwh=total_kwh,
            costs=self._cycle.costs,
            fingerlings_count=self._cycle.fingerlings_count,
            mortality_pct=self._cycle.mortality_pct,
            target_weight_g=self._cycle.target_weight_g,
            market_price_per_kg=self._cycle.market_price_per_kg,
        )
        self._alerts = self._build_alerts(event_alerts)

    def _persist(self) -> None:
        self._repo.save_state(
            simulation_seconds=self._simulation_seconds,
            cycle=self._cycle,
            ponds=self._ponds,
            alerts=self._alerts,
        )

    def get_snapshot(self) -> AquaSnapshot:
        """Return a deep-copied snapshot of the complete aquaculture control suite."""
        with self._lock:
            return AquaSnapshot(
                timestamp=datetime.now(timezone.utc),
                simulation_seconds=round(self._simulation_seconds, 3),
                cycle=self._cycle.model_copy(deep=True),
                ponds=[p.model_copy(deep=True) for p in self._ponds],
                alerts=[a.model_copy(deep=True) for a in self._alerts],
            )

    def set_aerator_mode(
        self, pond_id: str, aerator_id: str, req: AeratorModeRequest
    ) -> AquaSnapshot:
        """Change aerator operating mode with dual-aerator synchronization on manual modes."""
        with self._lock:
            pond = self._get_pond(pond_id)
            self._get_aerator(pond, aerator_id)

            # Clear injected AC fault when explicitly switching into healthy manual mode
            if req.mode in (AeratorMode.MANUAL_SMART, AeratorMode.MANUAL_CLASSIC):
                for aer in pond.aerators:
                    aer.ac_fault_injected = False

            self._aerator_svc.set_mode_and_sync(
                aerators=pond.aerators,
                target_aerator_id=aerator_id,
                requested_mode=req.mode,
                is_on=req.is_on,
                timer_start_minute=req.timer_start_minute,
                timer_end_minute=req.timer_end_minute,
                telemetry=pond.telemetry,
                preset=self._cycle.presets,
            )
            self._recompute_derived_state(event_alerts=[])
            self._persist()
            return self.get_snapshot()

    def dispense_feed(
        self, pond_id: str, req: FeederDispenseRequest
    ) -> AquaSnapshot:
        """Execute fish feeder dispense command with safety interlocks and verification."""
        with self._lock:
            pond = self._get_pond(pond_id)
            self._feeder_svc.dispense(
                feeder=pond.feeder,
                telemetry=pond.telemetry,
                preset=self._cycle.presets,
                target_kg=req.target_kg,
                actual_kg=req.actual_kg,
                manual_override=req.manual_override,
            )
            self._recompute_derived_state(event_alerts=[])
            self._persist()
            return self.get_snapshot()

    def update_telemetry(
        self, pond_id: str, req: TelemetryUpdateRequest
    ) -> AquaSnapshot:
        """Update pond telemetry / hardware feedback and immediately re-evaluate all interlocks."""
        with self._lock:
            pond = self._get_pond(pond_id)
            t = pond.telemetry

            if req.dissolved_oxygen_mg_l is not None:
                t.dissolved_oxygen_mg_l = req.dissolved_oxygen_mg_l
            if req.ammonia_mg_l is not None:
                t.ammonia_mg_l = req.ammonia_mg_l
            if req.temperature_c is not None:
                t.temperature_c = req.temperature_c
            if req.ph is not None:
                t.ph = req.ph
            if req.ec_ms_cm is not None:
                t.ec_ms_cm = req.ec_ms_cm
            if req.lux is not None:
                t.lux = req.lux
            if req.sensor_valid is not None:
                t.sensor_valid = req.sensor_valid
            if req.food_weight_kg is not None:
                pond.feeder.food_weight_kg = req.food_weight_kg

            if req.current_minute_of_day is not None:
                for aer in pond.aerators:
                    aer.current_minute_of_day = req.current_minute_of_day
                    aer.day_clock_seconds = float(req.current_minute_of_day * 60)

            if req.aerator_relay_on is not None:
                for aer_id, relay_val in req.aerator_relay_on.items():
                    aer = self._get_aerator(pond, aer_id)
                    aer.relay_on = relay_val

            if req.ac_detected is not None:
                for aer in pond.aerators:
                    aer.ac_detected = req.ac_detected
                    aer.ac_fault_injected = not req.ac_detected and (
                        aer.relay_on or aer.is_on
                    )

            if req.aerator_ac_detected is not None:
                for aer_id, ac_val in req.aerator_ac_detected.items():
                    aer = self._get_aerator(pond, aer_id)
                    aer.ac_detected = ac_val
                    aer.ac_fault_injected = not ac_val and (aer.relay_on or aer.is_on)

            self._aerator_svc.evaluate_pond_aerators(
                aerators=pond.aerators,
                telemetry=pond.telemetry,
                preset=self._cycle.presets,
                dt_seconds=0.0,
                couple_healthy_contactor=False,
            )

            # Ensure explicit ac_detected=False persists if AUTO/LUX/TIMER turned relay ON
            for aer in pond.aerators:
                explicit_ac = None
                if req.aerator_ac_detected and aer.aerator_id in req.aerator_ac_detected:
                    explicit_ac = req.aerator_ac_detected[aer.aerator_id]
                elif req.ac_detected is not None:
                    explicit_ac = req.ac_detected
                if explicit_ac is False and (aer.relay_on or aer.is_on):
                    aer.ac_fault_injected = True
                elif explicit_ac is True:
                    aer.ac_fault_injected = False
            self._feeder_svc.evaluate_interlocks(
                feeder=pond.feeder,
                telemetry=pond.telemetry,
                preset=self._cycle.presets,
            )
            self._fertigation_svc.evaluate_and_step(
                fertigation=pond.fertigation,
                telemetry=pond.telemetry,
                dt_seconds=0.0,
            )

            self._recompute_derived_state(event_alerts=[])
            self._persist()
            return self.get_snapshot()

    def set_cycle_stage(self, req: CycleStageRequest) -> AquaSnapshot:
        """Load biological presets for species and growth stage and re-evaluate interlocks."""
        with self._lock:
            species, stage = resolve_species_and_stage(
                req.species, req.growth_stage
            )
            preset = get_biological_preset(species, stage)

            self._cycle.species = species
            self._cycle.growth_stage = stage
            self._cycle.target_weight_g = preset.target_weight_g
            self._cycle.market_price_per_kg = preset.market_price_per_kg
            self._cycle.presets = preset

            for pond in self._ponds:
                pond.fertigation.ec_target_min = preset.ec_min_ms_cm
                pond.fertigation.ec_target_max = preset.ec_max_ms_cm
                pond.fertigation.ph_target_min = preset.ph_min
                pond.fertigation.ph_target_max = preset.ph_max

                self._aerator_svc.evaluate_pond_aerators(
                    aerators=pond.aerators,
                    telemetry=pond.telemetry,
                    preset=preset,
                    dt_seconds=0.0,
                    couple_healthy_contactor=True,
                )
                self._feeder_svc.evaluate_interlocks(
                    feeder=pond.feeder,
                    telemetry=pond.telemetry,
                    preset=preset,
                )
                self._fertigation_svc.evaluate_and_step(
                    fertigation=pond.fertigation,
                    telemetry=pond.telemetry,
                    dt_seconds=0.0,
                )

            self._recompute_derived_state(event_alerts=[])
            self._persist()
            return self.get_snapshot()

    def record_cost(self, req: CostCreateRequest) -> AquaSnapshot:
        """Persist an operational cost entry and recalculate cycle economics."""
        with self._lock:
            entry = self._repo.add_cost(
                category=req.category,
                amount=req.amount,
                description=req.description,
            )
            self._cycle.costs.append(entry)
            self._recompute_derived_state(event_alerts=[])
            self._persist()
            return self.get_snapshot()

    def step_simulation(self, seconds: float = 1.0) -> AquaSnapshot:
        """
        Advance simulation by `seconds`:
          - DO / NH3 physics
          - Aerator 5-tier control, 120-min manual expiration, 15s phase-loss fault, daily runtime
          - Feeder & fertigation interlocks / 30s pulse cooldown
          - Trapezoidal kWh integration and commercial slab billing
        """
        if seconds <= 0.0:
            raise ValueError("Simulation step seconds must be positive")

        with self._lock:
            preset = self._cycle.presets
            self._simulation_seconds += seconds
            event_alerts: List[AlertItem] = []
            now = datetime.now(timezone.utc)

            # Check day rollover based on pond clock
            any_day_rollover = False

            for pond in self._ponds:
                w_old = sum(a.power_watts for a in pond.aerators)

                # Advance pond clock per aerator with sub-minute precision
                for aer in pond.aerators:
                    new_clock = aer.day_clock_seconds + seconds
                    if new_clock >= 86400.0:
                        any_day_rollover = True
                        aer.daily_runtime_seconds = 0.0
                        new_clock = new_clock % 86400.0
                    aer.day_clock_seconds = new_clock
                    aer.current_minute_of_day = int(new_clock // 60.0) % 1440

                # Gentle DO / NH3 pond physics
                active_aerators = sum(
                    1 for a in pond.aerators if a.is_on and (a.ac_detected or a.active_mode == AeratorMode.MANUAL_CLASSIC)
                )
                do_delta = (-0.0004 + 0.0014 * active_aerators) * seconds
                nh3_delta = (0.000008 - 0.000012 * active_aerators) * seconds
                pond.telemetry.dissolved_oxygen_mg_l = round(
                    max(0.5, min(14.0, pond.telemetry.dissolved_oxygen_mg_l + do_delta)),
                    4,
                )
                pond.telemetry.ammonia_mg_l = round(
                    max(0.001, min(2.0, pond.telemetry.ammonia_mg_l + nh3_delta)),
                    5,
                )

                # Evaluate aerator 5-tier control, manual expiration, phase-loss fault
                events = self._aerator_svc.evaluate_pond_aerators(
                    aerators=pond.aerators,
                    telemetry=pond.telemetry,
                    preset=preset,
                    dt_seconds=seconds,
                    couple_healthy_contactor=True,
                )
                for ev in events:
                    if ev == "MANUAL_SMART_EXPIRED":
                        event_alerts.append(
                            AlertItem(
                                id=f"me-{pond.pond_id}-{uuid4().hex[:8]}",
                                pond_id=pond.pond_id,
                                source="aerator",
                                severity=AlertSeverity.INFO,
                                code="MANUAL_OVERRIDE_EXPIRED",
                                message=(
                                    f"{pond.pond_id} MANUAL_SMART 120-minute override expired; "
                                    "dual aerators synchronized back to AUTO"
                                ),
                                timestamp=now,
                            )
                        )

                # Evaluate feeder & fertigation
                self._feeder_svc.evaluate_interlocks(
                    feeder=pond.feeder,
                    telemetry=pond.telemetry,
                    preset=preset,
                )
                self._fertigation_svc.evaluate_and_step(
                    fertigation=pond.fertigation,
                    telemetry=pond.telemetry,
                    dt_seconds=seconds,
                )

                w_new = sum(a.power_watts for a in pond.aerators)
                kwh_delta = self._finance_svc.integrate_kwh_trapezoidal(
                    watts_old=w_old, watts_new=w_new, dt_seconds=seconds
                )
                pond.energy_kwh = round(pond.energy_kwh + kwh_delta, 6)

            if any_day_rollover:
                self._cycle.days_elapsed += 1

            self._recompute_derived_state(event_alerts=event_alerts)
            self._persist()
            return self.get_snapshot()
