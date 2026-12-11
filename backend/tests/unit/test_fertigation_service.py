from app.schemas.aqua import FertigationStatus, WaterQualityTelemetry
from app.services.fertigation_service import FertigationService


def test_fertigation_pulse_and_30s_cooldown() -> None:
    svc = FertigationService()
    status = FertigationStatus(
        ec_target_min=1.0,
        ec_target_max=2.5,
        ph_target_min=6.8,
        ph_target_max=8.0,
        pulse_duration_seconds=5.0,
        cooldown_seconds=30.0,
    )
    low_ec_telemetry = WaterQualityTelemetry(ec_ms_cm=0.5, ph=7.4, sensor_valid=True)

    # Step 1s -> triggers first pulse
    svc.evaluate_and_step(status, low_ec_telemetry, dt_seconds=1.0)
    assert status.ec_dosing_active is True
    assert status.ph_dosing_active is False
    assert status.total_pulses == 1
    assert status.pulse_elapsed_seconds == 1.0

    # Step 4s -> pulse reaches 5s, ends and enters 30s cooldown
    svc.evaluate_and_step(status, low_ec_telemetry, dt_seconds=4.0)
    assert status.ec_dosing_active is False
    assert status.cooldown_remaining_seconds == 30.0
    assert status.total_pulses == 1

    # During 30s cooldown, no new pulse triggers
    svc.evaluate_and_step(status, low_ec_telemetry, dt_seconds=15.0)
    assert status.ec_dosing_active is False
    assert status.cooldown_remaining_seconds == 15.0
    assert status.total_pulses == 1

    # Finish remaining 15s cooldown -> cooldown reaches 0
    svc.evaluate_and_step(status, low_ec_telemetry, dt_seconds=15.0)
    assert status.cooldown_remaining_seconds == 0.0
    assert status.total_pulses == 1

    # Next step triggers pulse 2
    svc.evaluate_and_step(status, low_ec_telemetry, dt_seconds=1.0)
    assert status.ec_dosing_active is True
    assert status.total_pulses == 2


def test_fertigation_sensor_valid_safety_cutoff() -> None:
    svc = FertigationService()
    status = FertigationStatus(
        ec_target_min=1.0,
        ec_target_max=2.5,
        ph_target_min=6.8,
        ph_target_max=8.0,
    )
    # Start dosing with out-of-range pH and EC
    svc.evaluate_and_step(
        status,
        WaterQualityTelemetry(ec_ms_cm=0.5, ph=6.0, sensor_valid=True),
        dt_seconds=1.0,
    )
    assert status.ec_dosing_active is True
    assert status.ph_dosing_active is True

    # Sensor fault -> immediate cutoff
    svc.evaluate_and_step(
        status,
        WaterQualityTelemetry(ec_ms_cm=0.5, ph=6.0, sensor_valid=False),
        dt_seconds=1.0,
    )
    assert status.ec_dosing_active is False
    assert status.ph_dosing_active is False
    assert status.safety_cutoff is True
    assert status.cutoff_reason is not None
