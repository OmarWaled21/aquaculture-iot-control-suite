from app.schemas.aqua import (
    AeratorMode,
    AeratorState,
    GrowthStage,
    Species,
    WaterQualityTelemetry,
)
from app.services.aerator_service import AeratorService
from app.services.presets import get_biological_preset


def _make_dual_aerators(mode: AeratorMode = AeratorMode.AUTO) -> list[AeratorState]:
    return [
        AeratorState(aerator_id="AER-1", pond_id="POND-01", mode=mode, active_mode=mode),
        AeratorState(aerator_id="AER-2", pond_id="POND-01", mode=mode, active_mode=mode),
    ]


def test_tier1_manual_classic_overrides_all_modes() -> None:
    svc = AeratorService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    telemetry = WaterQualityTelemetry(dissolved_oxygen_mg_l=8.0, ammonia_mg_l=0.01)
    aerators = _make_dual_aerators(AeratorMode.AUTO)

    # Hardware bypass: AC detected while MCU relay is OFF
    aerators[0].relay_on = False
    aerators[0].ac_detected = True

    svc.evaluate_pond_aerators(aerators, telemetry, preset, dt_seconds=10.0)

    assert aerators[0].active_mode == AeratorMode.MANUAL_CLASSIC
    assert aerators[0].is_on is True
    assert aerators[0].power_watts == 1500.0
    assert aerators[0].daily_runtime_seconds == 10.0
    assert aerators[0].phase_loss_fault is False


def test_tier2_manual_smart_120_min_expiration_and_dual_sync() -> None:
    svc = AeratorService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    telemetry = WaterQualityTelemetry(dissolved_oxygen_mg_l=7.0, ammonia_mg_l=0.01)
    aerators = _make_dual_aerators(AeratorMode.AUTO)

    # Entering MANUAL_SMART on AER-1 synchronizes AER-2
    svc.set_mode_and_sync(
        aerators=aerators,
        target_aerator_id="AER-1",
        requested_mode=AeratorMode.MANUAL_SMART,
        is_on=True,
        telemetry=telemetry,
        preset=preset,
    )
    assert aerators[0].mode == AeratorMode.MANUAL_SMART
    assert aerators[1].mode == AeratorMode.MANUAL_SMART
    assert aerators[0].is_on is True
    assert aerators[1].is_on is True

    # Step 119 minutes -> still MANUAL_SMART
    events = svc.evaluate_pond_aerators(
        aerators, telemetry, preset, dt_seconds=119 * 60.0, couple_healthy_contactor=True
    )
    assert "MANUAL_SMART_EXPIRED" not in events
    assert aerators[0].mode == AeratorMode.MANUAL_SMART
    assert aerators[1].mode == AeratorMode.MANUAL_SMART

    # Step remaining 60 seconds -> reaches 120 minutes, expires both back to AUTO
    events = svc.evaluate_pond_aerators(
        aerators, telemetry, preset, dt_seconds=60.0, couple_healthy_contactor=True
    )
    assert "MANUAL_SMART_EXPIRED" in events
    assert aerators[0].mode == AeratorMode.AUTO
    assert aerators[1].mode == AeratorMode.AUTO
    assert aerators[0].manual_elapsed_seconds == 0.0
    assert aerators[1].manual_elapsed_seconds == 0.0
    # High DO (7.0 >= 6.0) causes AUTO to turn both OFF
    assert aerators[0].is_on is False
    assert aerators[1].is_on is False


def test_exiting_manual_mode_synchronizes_dual_aerators() -> None:
    svc = AeratorService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    telemetry = WaterQualityTelemetry(dissolved_oxygen_mg_l=7.0, ammonia_mg_l=0.01)
    aerators = _make_dual_aerators(AeratorMode.AUTO)

    svc.set_mode_and_sync(
        aerators, "AER-1", AeratorMode.MANUAL_SMART, is_on=True, telemetry=telemetry, preset=preset
    )
    assert aerators[1].mode == AeratorMode.MANUAL_SMART

    # Exiting via AER-2 synchronizes AER-1 as well
    svc.set_mode_and_sync(
        aerators, "AER-2", AeratorMode.AUTO, telemetry=telemetry, preset=preset
    )
    assert aerators[0].mode == AeratorMode.AUTO
    assert aerators[1].mode == AeratorMode.AUTO


def test_15s_phase_loss_fault_detection() -> None:
    svc = AeratorService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    telemetry = WaterQualityTelemetry(dissolved_oxygen_mg_l=6.5, ammonia_mg_l=0.01)
    aerators = [
        AeratorState(
            aerator_id="AER-1",
            pond_id="POND-01",
            mode=AeratorMode.MANUAL_SMART,
            active_mode=AeratorMode.MANUAL_SMART,
            relay_on=True,
            is_on=True,
            ac_detected=False,
        )
    ]

    # 14 seconds -> not faulted yet
    events = svc.evaluate_pond_aerators(aerators, telemetry, preset, dt_seconds=14.0)
    assert aerators[0].phase_loss_fault is False
    assert aerators[0].phase_loss_elapsed_seconds == 14.0
    assert events == []

    # +1 second (= 15s) -> fault triggers
    events = svc.evaluate_pond_aerators(aerators, telemetry, preset, dt_seconds=1.0)
    assert aerators[0].phase_loss_fault is True
    assert "PHASE_LOSS_FAULT:AER-1" in events
    assert aerators[0].power_watts == 0.0

    # AC restored -> fault clears
    aerators[0].ac_detected = True
    svc.evaluate_pond_aerators(aerators, telemetry, preset, dt_seconds=1.0)
    assert aerators[0].phase_loss_fault is False
    assert aerators[0].phase_loss_elapsed_seconds == 0.0
    assert aerators[0].power_watts == 1500.0


def test_tier3_timer_midnight_wrap_around() -> None:
    svc = AeratorService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    telemetry = WaterQualityTelemetry()
    aerators = [
        AeratorState(
            aerator_id="AER-1",
            pond_id="POND-01",
            mode=AeratorMode.TIMER,
            timer_start_minute=1320,  # 22:00
            timer_end_minute=300,  # 05:00
        )
    ]

    # 23:30 -> ON
    aerators[0].current_minute_of_day = 23 * 60 + 30
    svc.evaluate_pond_aerators(aerators, telemetry, preset, couple_healthy_contactor=True)
    assert aerators[0].active_mode == AeratorMode.TIMER
    assert aerators[0].is_on is True

    # 02:00 -> ON
    aerators[0].current_minute_of_day = 120
    svc.evaluate_pond_aerators(aerators, telemetry, preset, couple_healthy_contactor=True)
    assert aerators[0].is_on is True

    # 05:00 (exclusive end) -> OFF
    aerators[0].current_minute_of_day = 300
    svc.evaluate_pond_aerators(aerators, telemetry, preset, couple_healthy_contactor=True)
    assert aerators[0].is_on is False

    # 14:00 -> OFF
    aerators[0].current_minute_of_day = 840
    svc.evaluate_pond_aerators(aerators, telemetry, preset, couple_healthy_contactor=True)
    assert aerators[0].is_on is False


def test_tier4_lux_hysteresis() -> None:
    svc = AeratorService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    aerators = [
        AeratorState(
            aerator_id="AER-1",
            pond_id="POND-01",
            mode=AeratorMode.LUX,
            lux_on_threshold=150.0,
            lux_off_threshold=300.0,
        )
    ]

    # Below 150 -> ON
    svc.evaluate_pond_aerators(
        aerators, WaterQualityTelemetry(lux=100.0), preset, couple_healthy_contactor=True
    )
    assert aerators[0].active_mode == AeratorMode.LUX
    assert aerators[0].is_on is True

    # Deadband (200) -> remains ON
    svc.evaluate_pond_aerators(
        aerators, WaterQualityTelemetry(lux=200.0), preset, couple_healthy_contactor=True
    )
    assert aerators[0].is_on is True

    # Above 300 -> OFF
    svc.evaluate_pond_aerators(
        aerators, WaterQualityTelemetry(lux=350.0), preset, couple_healthy_contactor=True
    )
    assert aerators[0].is_on is False

    # Deadband (200) -> remains OFF
    svc.evaluate_pond_aerators(
        aerators, WaterQualityTelemetry(lux=200.0), preset, couple_healthy_contactor=True
    )
    assert aerators[0].is_on is False


def test_tier5_auto_do_and_nh3_hysteresis() -> None:
    svc = AeratorService()
    preset = get_biological_preset(Species.TILAPIA, GrowthStage.JUVENILE)
    # do_min=4.5, do_target=6.0, nh3_max=0.05, nh3_safe=0.025
    aerators = [AeratorState(aerator_id="AER-1", pond_id="POND-01", mode=AeratorMode.AUTO)]

    # Low DO (< 4.5) -> turns ON
    svc.evaluate_pond_aerators(
        aerators,
        WaterQualityTelemetry(dissolved_oxygen_mg_l=4.2, ammonia_mg_l=0.02),
        preset,
        couple_healthy_contactor=True,
    )
    assert aerators[0].active_mode == AeratorMode.AUTO
    assert aerators[0].is_on is True

    # DO in deadband (5.2 < 6.0) -> stays ON
    svc.evaluate_pond_aerators(
        aerators,
        WaterQualityTelemetry(dissolved_oxygen_mg_l=5.2, ammonia_mg_l=0.02),
        preset,
        couple_healthy_contactor=True,
    )
    assert aerators[0].is_on is True

    # DO >= 6.0 and NH3 <= 0.025 -> turns OFF
    svc.evaluate_pond_aerators(
        aerators,
        WaterQualityTelemetry(dissolved_oxygen_mg_l=6.1, ammonia_mg_l=0.02),
        preset,
        couple_healthy_contactor=True,
    )
    assert aerators[0].is_on is False

    # High NH3 (> 0.05) -> turns ON even when DO is high
    svc.evaluate_pond_aerators(
        aerators,
        WaterQualityTelemetry(dissolved_oxygen_mg_l=6.5, ammonia_mg_l=0.06),
        preset,
        couple_healthy_contactor=True,
    )
    assert aerators[0].is_on is True
