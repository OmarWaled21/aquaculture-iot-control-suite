from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional

from pydantic import BaseModel, Field


class AeratorMode(str, Enum):
    """5-tier aerator control priority hierarchy (Tier 1 highest -> Tier 5 lowest)."""

    MANUAL_CLASSIC = "MANUAL_CLASSIC"
    MANUAL_SMART = "MANUAL_SMART"
    TIMER = "TIMER"
    LUX = "LUX"
    AUTO = "AUTO"


class FeederState(str, Enum):
    """Fish feeder operational state machine."""

    OFF = "OFF"
    ON = "ON"
    STOPPED = "STOPPED"
    ERROR = "ERROR"


class Species(str, Enum):
    """Supported aquaculture species."""

    TILAPIA = "Tilapia"
    SEA_BASS = "Sea Bass"


class GrowthStage(str, Enum):
    """Supported biological growth stages."""

    FINGERLING = "Fingerling"
    JUVENILE = "Juvenile"
    GROW_OUT = "Grow-Out"


class AlertSeverity(str, Enum):
    """Severity levels for system and safety interlock alerts."""

    INFO = "INFO"
    WARNING = "WARNING"
    CRITICAL = "CRITICAL"


class HealthResponse(BaseModel):
    """Response model for service health check."""

    status: str = "ok"
    service: str = "aquaculture-iot-control-suite"


class WaterQualityTelemetry(BaseModel):
    """Water quality and ambient sensor telemetry for a pond."""

    dissolved_oxygen_mg_l: float = Field(default=6.2, ge=0.0, le=25.0)
    ammonia_mg_l: float = Field(default=0.02, ge=0.0, le=10.0)
    temperature_c: float = Field(default=26.5, ge=0.0, le=50.0)
    ph: float = Field(default=7.4, ge=0.0, le=14.0)
    ec_ms_cm: float = Field(default=1.4, ge=0.0, le=100.0)
    lux: float = Field(default=450.0, ge=0.0, le=150000.0)
    sensor_valid: bool = True


class AeratorState(BaseModel):
    """Runtime and interlock state of a single pond paddlewheel aerator."""

    aerator_id: str
    pond_id: str
    mode: AeratorMode = AeratorMode.AUTO
    active_mode: AeratorMode = AeratorMode.AUTO
    relay_on: bool = False
    ac_detected: bool = False
    is_on: bool = False
    ac_fault_injected: bool = False
    rated_power_watts: float = Field(default=1500.0, ge=0.0)
    power_watts: float = Field(default=0.0, ge=0.0)
    daily_runtime_seconds: float = Field(default=0.0, ge=0.0)
    manual_elapsed_seconds: float = Field(default=0.0, ge=0.0)
    manual_timeout_seconds: float = Field(default=7200.0, gt=0.0)
    phase_loss_elapsed_seconds: float = Field(default=0.0, ge=0.0)
    phase_loss_threshold_seconds: float = Field(default=15.0, gt=0.0)
    phase_loss_fault: bool = False
    timer_start_minute: int = Field(default=1320, ge=0, le=1439)
    timer_end_minute: int = Field(default=300, ge=0, le=1439)
    current_minute_of_day: int = Field(default=720, ge=0, le=1439)
    day_clock_seconds: float = Field(default=43200.0, ge=0.0, lt=86400.0)
    lux_on_threshold: float = Field(default=150.0, ge=0.0)
    lux_off_threshold: float = Field(default=300.0, ge=0.0)


class FeederStatus(BaseModel):
    """Fish feeder state machine and hopper inventory."""

    state: FeederState = FeederState.OFF
    food_weight_kg: float = Field(default=250.0, ge=0.0)
    weight_threshold_kg: float = Field(default=100.0, ge=0.0)
    manual_override: bool = False
    dispense_fault: bool = False
    last_target_kg: float = Field(default=0.0, ge=0.0)
    last_actual_kg: float = Field(default=0.0, ge=0.0)
    total_dispensed_kg: float = Field(default=0.0, ge=0.0)
    fault_reason: Optional[str] = None


class FertigationStatus(BaseModel):
    """EC/pH periodic pulse dosing and safety interlock status."""

    ec_dosing_active: bool = False
    ph_dosing_active: bool = False
    ec_target_min: float = Field(default=1.0, ge=0.0)
    ec_target_max: float = Field(default=2.5, ge=0.0)
    ph_target_min: float = Field(default=6.8, ge=0.0, le=14.0)
    ph_target_max: float = Field(default=8.0, ge=0.0, le=14.0)
    pulse_duration_seconds: float = Field(default=5.0, gt=0.0)
    cooldown_seconds: float = Field(default=30.0, ge=0.0)
    cooldown_remaining_seconds: float = Field(default=0.0, ge=0.0)
    pulse_elapsed_seconds: float = Field(default=0.0, ge=0.0)
    total_pulses: int = Field(default=0, ge=0)
    safety_cutoff: bool = False
    cutoff_reason: Optional[str] = None


class PondState(BaseModel):
    """Complete operational and telemetry state of an aquaculture pond."""

    pond_id: str
    name: str
    volume_m3: float = Field(default=500.0, gt=0.0)
    telemetry: WaterQualityTelemetry = Field(default_factory=WaterQualityTelemetry)
    aerators: List[AeratorState] = Field(default_factory=list)
    feeder: FeederStatus = Field(default_factory=FeederStatus)
    fertigation: FertigationStatus = Field(default_factory=FertigationStatus)
    water_quality_safe: bool = True
    energy_kwh: float = Field(default=0.0, ge=0.0)
    current_power_watts: float = Field(default=0.0, ge=0.0)
    electricity_cost: float = Field(default=0.0, ge=0.0)


class BiologicalPreset(BaseModel):
    """Species and growth-stage biological target envelope."""

    species: Species
    growth_stage: GrowthStage
    do_min_mg_l: float
    do_target_mg_l: float
    nh3_max_mg_l: float
    nh3_safe_mg_l: float
    temp_min_c: float
    temp_max_c: float
    ph_min: float
    ph_max: float
    ec_min_ms_cm: float
    ec_max_ms_cm: float
    feeding_rate_pct_bw: float
    target_weight_g: float
    market_price_per_kg: float


class CostEntrySchema(BaseModel):
    """Recorded operational expenditure item."""

    id: int
    category: str
    amount: float
    description: str
    created_at: datetime


class EconomicsSummary(BaseModel):
    """Financial projection, energy slab billing, and break-even metrics."""

    total_kwh: float = Field(default=0.0, ge=0.0)
    electricity_cost: float = Field(default=0.0, ge=0.0)
    operational_costs_total: float = Field(default=0.0, ge=0.0)
    total_cost: float = Field(default=0.0, ge=0.0)
    expected_biomass_kg: float = Field(default=0.0, ge=0.0)
    projected_revenue: float = Field(default=0.0, ge=0.0)
    projected_profit: float = 0.0
    cost_per_kg: float = Field(default=0.0, ge=0.0)
    roi_pct: float = 0.0
    break_even_weight_kg: float = Field(default=0.0, ge=0.0)
    cost_breakdown: Dict[str, float] = Field(default_factory=dict)


class CycleState(BaseModel):
    """Production cycle metadata, biological targets, and economics."""

    cycle_id: str = "CYCLE-2026-01"
    species: Species = Species.TILAPIA
    growth_stage: GrowthStage = GrowthStage.JUVENILE
    days_elapsed: int = Field(default=0, ge=0)
    cycle_week: int = Field(default=1, ge=1)
    fingerlings_count: int = Field(default=20000, gt=0)
    mortality_pct: float = Field(default=5.0, ge=0.0, le=100.0)
    target_weight_g: float = Field(default=200.0, gt=0.0)
    market_price_per_kg: float = Field(default=4.20, gt=0.0)
    presets: BiologicalPreset
    economics: EconomicsSummary = Field(default_factory=EconomicsSummary)
    costs: List[CostEntrySchema] = Field(default_factory=list)


class AlertItem(BaseModel):
    """System or pond-level alert notification."""

    id: str
    pond_id: Optional[str] = None
    source: str
    severity: AlertSeverity
    code: str
    message: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class AquaSnapshot(BaseModel):
    """Root state snapshot returned by REST endpoints and streamed via WS /ws/aqua."""

    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    simulation_seconds: float = Field(default=0.0, ge=0.0)
    cycle: CycleState
    ponds: List[PondState]
    alerts: List[AlertItem] = Field(default_factory=list)


# --- Request DTOs ---


class AeratorModeRequest(BaseModel):
    """Command payload to change aerator operating mode and optional manual state."""

    mode: AeratorMode
    is_on: Optional[bool] = None
    timer_start_minute: Optional[int] = Field(default=None, ge=0, le=1439)
    timer_end_minute: Optional[int] = Field(default=None, ge=0, le=1439)


class FeederDispenseRequest(BaseModel):
    """Command payload to dispense feed and verify auger output."""

    target_kg: float = Field(..., gt=0.0, le=1000.0)
    actual_kg: Optional[float] = Field(default=None, ge=0.0, le=1000.0)
    manual_override: bool = False


class TelemetryUpdateRequest(BaseModel):
    """Partial telemetry and hardware feedback update for a pond."""

    dissolved_oxygen_mg_l: Optional[float] = Field(default=None, ge=0.0, le=25.0)
    ammonia_mg_l: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    temperature_c: Optional[float] = Field(default=None, ge=0.0, le=50.0)
    ph: Optional[float] = Field(default=None, ge=0.0, le=14.0)
    ec_ms_cm: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    lux: Optional[float] = Field(default=None, ge=0.0, le=150000.0)
    sensor_valid: Optional[bool] = None
    food_weight_kg: Optional[float] = Field(default=None, ge=0.0, le=10000.0)
    current_minute_of_day: Optional[int] = Field(default=None, ge=0, le=1439)
    ac_detected: Optional[bool] = None
    aerator_ac_detected: Optional[Dict[str, bool]] = None
    aerator_relay_on: Optional[Dict[str, bool]] = None


class CycleStageRequest(BaseModel):
    """Command payload to switch biological species and growth stage presets."""

    species: str = Field(..., min_length=1, max_length=64)
    growth_stage: str = Field(..., min_length=1, max_length=64)


class CostCreateRequest(BaseModel):
    """Command payload to record an operational cycle cost."""

    category: str = Field(..., min_length=1, max_length=64)
    amount: float = Field(..., gt=0.0, le=10000000.0)
    description: str = Field(default="", max_length=256)


class SimulatorStepRequest(BaseModel):
    """Command payload to advance the physics and control simulator."""

    seconds: float = Field(default=1.0, gt=0.0, le=86400.0)
