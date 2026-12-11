from typing import Optional

from app.schemas.aqua import (
    BiologicalPreset,
    FeederState,
    FeederStatus,
    WaterQualityTelemetry,
)


class FeederService:
    """
    Fish Feeder State Machine (OFF, ON, STOPPED, ERROR):
      - food_weight_kg < weight_threshold_kg (100 kg) -> ERROR
      - manual_override -> ON (unless hopper below threshold)
      - water quality unsafe (DO < min or NH3 > max or sensor invalid) -> STOPPED
      - dispense verification < 0.9 * target_kg -> ERROR
    """

    @staticmethod
    def is_water_quality_safe(
        telemetry: WaterQualityTelemetry, preset: BiologicalPreset
    ) -> bool:
        """Return True when DO, NH3, and sensor validity are safe for feeding."""
        if not telemetry.sensor_valid:
            return False
        if telemetry.dissolved_oxygen_mg_l < preset.do_min_mg_l:
            return False
        if telemetry.ammonia_mg_l > preset.nh3_max_mg_l:
            return False
        return True

    def evaluate_interlocks(
        self,
        feeder: FeederStatus,
        telemetry: WaterQualityTelemetry,
        preset: BiologicalPreset,
    ) -> FeederStatus:
        """Re-evaluate feeder state against hopper weight, manual override, and water safety."""
        if feeder.food_weight_kg < feeder.weight_threshold_kg:
            feeder.state = FeederState.ERROR
            feeder.fault_reason = (
                f"Feed hopper weight {feeder.food_weight_kg:.2f} kg is below "
                f"minimum threshold {feeder.weight_threshold_kg:.2f} kg"
            )
            return feeder

        if feeder.dispense_fault:
            feeder.state = FeederState.ERROR
            return feeder

        if feeder.manual_override:
            feeder.state = FeederState.ON
            feeder.fault_reason = None
            return feeder

        if not self.is_water_quality_safe(telemetry, preset):
            feeder.state = FeederState.STOPPED
            feeder.fault_reason = (
                "Water quality interlock active: DO below minimum or NH3 above maximum"
            )
            return feeder

        if feeder.state in (FeederState.STOPPED, FeederState.ERROR):
            feeder.state = FeederState.OFF
        feeder.fault_reason = None
        return feeder

    def dispense(
        self,
        feeder: FeederStatus,
        telemetry: WaterQualityTelemetry,
        preset: BiologicalPreset,
        target_kg: float,
        actual_kg: Optional[float] = None,
        manual_override: bool = False,
    ) -> FeederStatus:
        """Execute a feed dispense command with interlocks and 90% auger verification."""
        if target_kg <= 0.0:
            raise ValueError("target_kg must be greater than zero")

        feeder.manual_override = manual_override
        feeder.dispense_fault = False
        feeder.last_target_kg = target_kg

        # 1. Hopper threshold check
        if feeder.food_weight_kg < feeder.weight_threshold_kg:
            feeder.state = FeederState.ERROR
            feeder.last_actual_kg = 0.0
            feeder.fault_reason = (
                f"Feed hopper weight {feeder.food_weight_kg:.2f} kg is below "
                f"minimum threshold {feeder.weight_threshold_kg:.2f} kg"
            )
            return feeder

        # 2. Water quality interlock (bypassed only when manual_override is True)
        if not manual_override and not self.is_water_quality_safe(telemetry, preset):
            feeder.state = FeederState.STOPPED
            feeder.last_actual_kg = 0.0
            feeder.fault_reason = (
                "Feeding blocked by water quality safety interlock (DO/NH3)"
            )
            return feeder

        # 3. Execute dispense & update hopper weight
        delivered = target_kg if actual_kg is None else actual_kg
        delivered = min(delivered, feeder.food_weight_kg)
        feeder.last_actual_kg = round(delivered, 4)
        feeder.food_weight_kg = round(max(0.0, feeder.food_weight_kg - delivered), 4)
        feeder.total_dispensed_kg = round(feeder.total_dispensed_kg + delivered, 4)

        # 4. Dispense verification (< 90% of target_kg -> ERROR)
        if delivered < 0.9 * target_kg:
            feeder.dispense_fault = True
            feeder.state = FeederState.ERROR
            feeder.fault_reason = (
                f"Dispense verification fault: actual {delivered:.2f} kg is below "
                f"90% of target {target_kg:.2f} kg"
            )
            return feeder

        # 5. Re-check post-dispense hopper threshold
        if feeder.food_weight_kg < feeder.weight_threshold_kg:
            feeder.state = FeederState.ERROR
            feeder.fault_reason = (
                f"Post-dispense hopper weight {feeder.food_weight_kg:.2f} kg dropped below "
                f"threshold {feeder.weight_threshold_kg:.2f} kg"
            )
            return feeder

        feeder.state = FeederState.ON
        feeder.fault_reason = None
        return feeder
