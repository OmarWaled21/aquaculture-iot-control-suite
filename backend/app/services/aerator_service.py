from typing import List, Optional

from app.schemas.aqua import (
    AeratorMode,
    AeratorState,
    BiologicalPreset,
    WaterQualityTelemetry,
)

MANUAL_MODES = {AeratorMode.MANUAL_CLASSIC, AeratorMode.MANUAL_SMART}


class AeratorService:
    """
    5-tier Control Priority Hierarchy for dual pond aerators:
      Tier 1: MANUAL_CLASSIC (hardware bypass: ac_detected && !relay_on)
      Tier 2: MANUAL_SMART (software override with 120-min auto-expiration & 15s phase-loss)
      Tier 3: TIMER (scheduled window with midnight wrap-around support)
      Tier 4: LUX (solar/ambient light hysteresis)
      Tier 5: AUTO (DO/NH3 hysteresis against biological preset)

    Synchronizes dual aerators (AER-1 & AER-2) when entering or exiting manual modes.
    """

    @staticmethod
    def is_minute_in_window(
        current_minute: int, start_minute: int, end_minute: int
    ) -> bool:
        """Evaluate timer schedule including midnight wrap-around (start > end)."""
        if start_minute == end_minute:
            return False
        if start_minute < end_minute:
            return start_minute <= current_minute < end_minute
        return current_minute >= start_minute or current_minute < end_minute

    def set_mode_and_sync(
        self,
        aerators: List[AeratorState],
        target_aerator_id: str,
        requested_mode: AeratorMode,
        is_on: Optional[bool] = None,
        timer_start_minute: Optional[int] = None,
        timer_end_minute: Optional[int] = None,
        telemetry: Optional[WaterQualityTelemetry] = None,
        preset: Optional[BiologicalPreset] = None,
    ) -> None:
        """
        Apply mode change to target aerator and synchronize dual aerators (AER-1 & AER-2)
        whenever entering or exiting manual modes.
        """
        target = next(
            (a for a in aerators if a.aerator_id == target_aerator_id), None
        )
        if target is None:
            raise KeyError(target_aerator_id)

        was_manual = target.mode in MANUAL_MODES
        entering_manual = requested_mode in MANUAL_MODES
        exiting_manual = was_manual and not entering_manual

        if entering_manual or exiting_manual:
            targets_to_update = aerators
        else:
            targets_to_update = [target]

        for aerator in targets_to_update:
            aerator.mode = requested_mode
            if timer_start_minute is not None:
                aerator.timer_start_minute = timer_start_minute
            if timer_end_minute is not None:
                aerator.timer_end_minute = timer_end_minute

            if requested_mode == AeratorMode.MANUAL_SMART:
                commanded = True if is_on is None else is_on
                aerator.relay_on = commanded
                aerator.is_on = commanded
                aerator.manual_elapsed_seconds = 0.0
                if not aerator.ac_fault_injected:
                    aerator.ac_detected = commanded
                aerator.phase_loss_elapsed_seconds = 0.0
                aerator.phase_loss_fault = False
            elif requested_mode == AeratorMode.MANUAL_CLASSIC:
                commanded = True if is_on is None else is_on
                aerator.relay_on = False
                aerator.ac_detected = commanded
                aerator.is_on = commanded
                aerator.manual_elapsed_seconds = 0.0
                aerator.phase_loss_elapsed_seconds = 0.0
                aerator.phase_loss_fault = False
            else:
                aerator.manual_elapsed_seconds = 0.0
                if was_manual and not aerator.ac_fault_injected:
                    aerator.ac_detected = aerator.relay_on

        if telemetry is not None and preset is not None:
            self.evaluate_pond_aerators(
                aerators=aerators,
                telemetry=telemetry,
                preset=preset,
                dt_seconds=0.0,
                couple_healthy_contactor=True,
            )

    def evaluate_pond_aerators(
        self,
        aerators: List[AeratorState],
        telemetry: WaterQualityTelemetry,
        preset: BiologicalPreset,
        dt_seconds: float = 0.0,
        couple_healthy_contactor: bool = False,
    ) -> List[str]:
        """
        Evaluate all aerators in a pond over `dt_seconds`, enforcing the 5-tier priority
        hierarchy, 120-min manual expiration (with dual-aerator sync), and 15s phase-loss
        fault detection. Returns event codes raised during this evaluation.
        """
        events: List[str] = []
        manual_expired = False

        # Step 1: Check manual expiration on any MANUAL_SMART aerator first
        if dt_seconds > 0.0:
            for aerator in aerators:
                if (
                    aerator.mode == AeratorMode.MANUAL_SMART
                    and not (aerator.ac_detected and not aerator.relay_on)
                ):
                    aerator.manual_elapsed_seconds += dt_seconds
                    if aerator.manual_elapsed_seconds >= aerator.manual_timeout_seconds:
                        manual_expired = True

        if manual_expired:
            for aerator in aerators:
                if aerator.mode in MANUAL_MODES:
                    aerator.mode = AeratorMode.AUTO
                    aerator.manual_elapsed_seconds = 0.0
            events.append("MANUAL_SMART_EXPIRED")

        # Step 2: Evaluate 5-tier control hierarchy per aerator
        for aerator in aerators:
            prev_fault = aerator.phase_loss_fault
            events_for_unit = self._evaluate_single(
                aerator=aerator,
                telemetry=telemetry,
                preset=preset,
                dt_seconds=dt_seconds,
                couple_healthy_contactor=couple_healthy_contactor,
            )
            events.extend(events_for_unit)
            if not prev_fault and aerator.phase_loss_fault:
                events.append(f"PHASE_LOSS_FAULT:{aerator.aerator_id}")

        return events

    def _evaluate_single(
        self,
        aerator: AeratorState,
        telemetry: WaterQualityTelemetry,
        preset: BiologicalPreset,
        dt_seconds: float,
        couple_healthy_contactor: bool,
    ) -> List[str]:
        events: List[str] = []

        # Tier 1: MANUAL_CLASSIC (hardware bypass when ac_detected && !relay_on)
        if aerator.ac_detected and not aerator.relay_on:
            aerator.active_mode = AeratorMode.MANUAL_CLASSIC
            aerator.is_on = True
            aerator.phase_loss_elapsed_seconds = 0.0
            aerator.phase_loss_fault = False
            aerator.power_watts = aerator.rated_power_watts
            if dt_seconds > 0.0:
                aerator.daily_runtime_seconds += dt_seconds
            return events

        # Tier 2..5
        if aerator.mode == AeratorMode.MANUAL_SMART:
            aerator.active_mode = AeratorMode.MANUAL_SMART
            commanded_on = aerator.relay_on or aerator.is_on
            aerator.relay_on = commanded_on
        elif aerator.mode == AeratorMode.TIMER:
            aerator.active_mode = AeratorMode.TIMER
            commanded_on = self.is_minute_in_window(
                aerator.current_minute_of_day,
                aerator.timer_start_minute,
                aerator.timer_end_minute,
            )
            aerator.relay_on = commanded_on
        elif aerator.mode == AeratorMode.LUX:
            aerator.active_mode = AeratorMode.LUX
            if telemetry.lux < aerator.lux_on_threshold:
                commanded_on = True
            elif telemetry.lux > aerator.lux_off_threshold:
                commanded_on = False
            else:
                commanded_on = aerator.relay_on
            aerator.relay_on = commanded_on
        else:
            # Tier 5: AUTO DO/NH3 hysteresis
            aerator.active_mode = AeratorMode.AUTO
            need_on = (
                telemetry.dissolved_oxygen_mg_l < preset.do_min_mg_l
                or telemetry.ammonia_mg_l > preset.nh3_max_mg_l
            )
            can_turn_off = (
                telemetry.dissolved_oxygen_mg_l >= preset.do_target_mg_l
                and telemetry.ammonia_mg_l <= preset.nh3_safe_mg_l
            )
            if need_on:
                commanded_on = True
            elif can_turn_off:
                commanded_on = False
            else:
                commanded_on = aerator.relay_on
            aerator.relay_on = commanded_on

        if couple_healthy_contactor and not aerator.ac_fault_injected:
            aerator.ac_detected = commanded_on

        aerator.is_on = commanded_on

        # 15s Phase-Loss Fault Detection when commanded/is_on && !ac_detected
        if aerator.is_on and not aerator.ac_detected:
            if dt_seconds > 0.0:
                aerator.phase_loss_elapsed_seconds += dt_seconds
            if aerator.phase_loss_elapsed_seconds >= aerator.phase_loss_threshold_seconds:
                aerator.phase_loss_fault = True
            aerator.power_watts = 0.0
        else:
            aerator.phase_loss_elapsed_seconds = 0.0
            aerator.phase_loss_fault = False
            aerator.power_watts = aerator.rated_power_watts if aerator.is_on else 0.0
            if aerator.is_on and dt_seconds > 0.0:
                aerator.daily_runtime_seconds += dt_seconds

        return events
