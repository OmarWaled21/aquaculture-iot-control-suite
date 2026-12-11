from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, status

from app.core.config import Settings, get_settings
from app.core.dependencies import get_simulator_service
from app.core.exceptions import (
    AeratorNotFoundError,
    InvalidPresetError,
    PondNotFoundError,
)
from app.schemas.aqua import (
    AeratorModeRequest,
    AquaSnapshot,
    CostCreateRequest,
    CycleStageRequest,
    FeederDispenseRequest,
    HealthResponse,
    SimulatorStepRequest,
    TelemetryUpdateRequest,
)
from app.services.simulator import AquaSimulatorService

router = APIRouter(prefix="/api", tags=["Aquaculture IoT Control API"])


@router.get("/health", response_model=HealthResponse)
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Service liveness and identity endpoint."""
    return HealthResponse(status="ok", service=settings.service_name)


@router.get("/aqua/state", response_model=AquaSnapshot)
def get_aqua_state(
    simulator: AquaSimulatorService = Depends(get_simulator_service),
) -> AquaSnapshot:
    """Return current aquaculture snapshot including cycle, ponds, and active alerts."""
    return simulator.get_snapshot()


@router.post(
    "/aqua/ponds/{pond_id}/aerators/{aerator_id}/mode",
    response_model=AquaSnapshot,
)
def set_aerator_mode(
    pond_id: str,
    aerator_id: str,
    payload: AeratorModeRequest,
    simulator: AquaSimulatorService = Depends(get_simulator_service),
) -> AquaSnapshot:
    """Set aerator control mode and synchronize dual aerators on manual mode entry/exit."""
    try:
        return simulator.set_aerator_mode(pond_id, aerator_id, payload)
    except (PondNotFoundError, AeratorNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc


@router.post(
    "/aqua/ponds/{pond_id}/feeder/dispense",
    response_model=AquaSnapshot,
)
def dispense_feed(
    pond_id: str,
    payload: FeederDispenseRequest,
    simulator: AquaSimulatorService = Depends(get_simulator_service),
) -> AquaSnapshot:
    """Command pond fish feeder dispense with hopper, water-quality, and 90% verification."""
    try:
        return simulator.dispense_feed(pond_id, payload)
    except PondNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc


@router.post(
    "/aqua/ponds/{pond_id}/telemetry",
    response_model=AquaSnapshot,
)
def update_pond_telemetry(
    pond_id: str,
    payload: TelemetryUpdateRequest,
    simulator: AquaSimulatorService = Depends(get_simulator_service),
) -> AquaSnapshot:
    """Update pond water quality / hardware feedback telemetry and re-evaluate interlocks."""
    try:
        return simulator.update_telemetry(pond_id, payload)
    except (PondNotFoundError, AeratorNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc


@router.post("/aqua/cycle/stage", response_model=AquaSnapshot)
def set_cycle_stage(
    payload: CycleStageRequest,
    simulator: AquaSimulatorService = Depends(get_simulator_service),
) -> AquaSnapshot:
    """Load species and growth-stage biological presets and re-evaluate all pond interlocks."""
    try:
        return simulator.set_cycle_stage(payload)
    except InvalidPresetError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc


@router.post("/aqua/cycle/costs", response_model=AquaSnapshot)
def record_cycle_cost(
    payload: CostCreateRequest,
    simulator: AquaSimulatorService = Depends(get_simulator_service),
) -> AquaSnapshot:
    """Record an operational cost in relational storage and recalculate cycle economics."""
    return simulator.record_cost(payload)


@router.post("/aqua/simulator/step", response_model=AquaSnapshot)
def step_simulator(
    payload: Optional[SimulatorStepRequest] = Body(default=None),
    simulator: AquaSimulatorService = Depends(get_simulator_service),
) -> AquaSnapshot:
    """Advance physics, trapezoidal kWh, slab billing, manual timeout, and phase-loss checks."""
    seconds = payload.seconds if payload is not None else 1.0
    try:
        return simulator.step_simulation(seconds=seconds)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
