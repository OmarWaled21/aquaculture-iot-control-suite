import pytest

from app.schemas.aqua import (
    FeederState,
    FeederStatus,
    GrowthStage,
    Species,
    WaterQualityTelemetry,
)
from app.services.feeder_service import FeederService
from app.services.presets import get_biological_preset


def test_feeder_low_hopper_weight_triggers_error() -> None:
    svc = FeederService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    telemetry = WaterQualityTelemetry(dissolved_oxygen_mg_l=6.5, ammonia_mg_l=0.01)
    feeder = FeederStatus(food_weight_kg=95.0, weight_threshold_kg=100.0)

    svc.evaluate_interlocks(feeder, telemetry, preset)
    assert feeder.state == FeederState.ERROR

    # Even manual_override cannot dispense when hopper < 100 kg
    svc.dispense(feeder, telemetry, preset, target_kg=5.0, manual_override=True)
    assert feeder.state == FeederState.ERROR
    assert feeder.last_actual_kg == 0.0


def test_feeder_unsafe_water_quality_stops_feeding_unless_manual_override() -> None:
    svc = FeederService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    unsafe_do = WaterQualityTelemetry(dissolved_oxygen_mg_l=3.5, ammonia_mg_l=0.01)
    feeder = FeederStatus(food_weight_kg=250.0, weight_threshold_kg=100.0)

    svc.dispense(feeder, unsafe_do, preset, target_kg=10.0, manual_override=False)
    assert feeder.state == FeederState.STOPPED
    assert feeder.last_actual_kg == 0.0
    assert feeder.food_weight_kg == 250.0

    # Manual override allows dispensing despite low DO
    svc.dispense(feeder, unsafe_do, preset, target_kg=10.0, manual_override=True)
    assert feeder.state == FeederState.ON
    assert feeder.last_actual_kg == 10.0
    assert feeder.food_weight_kg == 240.0


def test_feeder_unsafe_ammonia_stops_feeding() -> None:
    svc = FeederService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    unsafe_nh3 = WaterQualityTelemetry(dissolved_oxygen_mg_l=6.5, ammonia_mg_l=0.09)
    feeder = FeederStatus(food_weight_kg=200.0)

    svc.evaluate_interlocks(feeder, unsafe_nh3, preset)
    assert feeder.state == FeederState.STOPPED


def test_feeder_dispense_verification_below_90_percent_triggers_error() -> None:
    svc = FeederService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    safe_telemetry = WaterQualityTelemetry(dissolved_oxygen_mg_l=6.5, ammonia_mg_l=0.01)
    feeder = FeederStatus(food_weight_kg=250.0)

    # 8.9 kg is < 90% of 10.0 kg -> ERROR
    svc.dispense(feeder, safe_telemetry, preset, target_kg=10.0, actual_kg=8.9)
    assert feeder.state == FeederState.ERROR
    assert feeder.dispense_fault is True
    assert feeder.last_actual_kg == 8.9
    assert feeder.food_weight_kg == 241.1

    # 9.0 kg is exactly 90% -> clears dispense fault and transitions ON
    svc.dispense(feeder, safe_telemetry, preset, target_kg=10.0, actual_kg=9.0)
    assert feeder.state == FeederState.ON
    assert feeder.dispense_fault is False


def test_feeder_rejects_non_positive_target() -> None:
    svc = FeederService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    telemetry = WaterQualityTelemetry()
    feeder = FeederStatus(food_weight_kg=250.0)

    with pytest.raises(ValueError):
        svc.dispense(feeder, telemetry, preset, target_kg=0.0)
