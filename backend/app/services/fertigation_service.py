from app.schemas.aqua import FertigationStatus, WaterQualityTelemetry


class FertigationService:
    """
    Periodic pulse EC/pH hysteresis controller with 30s inter-pulse cooldown
    and immediate sensor_valid safety cutoff.
    """

    def evaluate_and_step(
        self,
        fertigation: FertigationStatus,
        telemetry: WaterQualityTelemetry,
        dt_seconds: float = 0.0,
    ) -> FertigationStatus:
        """
        Evaluate EC/pH dosing pulses, 30s cooldown, and sensor validity interlock.
        """
        # Safety cutoff takes absolute priority
        if not telemetry.sensor_valid:
            fertigation.ec_dosing_active = False
            fertigation.ph_dosing_active = False
            fertigation.pulse_elapsed_seconds = 0.0
            fertigation.safety_cutoff = True
            fertigation.cutoff_reason = "Sensor validity fault: dosing interlocked"
            return fertigation

        fertigation.safety_cutoff = False
        fertigation.cutoff_reason = None

        need_ec_pulse = telemetry.ec_ms_cm < fertigation.ec_target_min
        ec_in_limit = telemetry.ec_ms_cm >= fertigation.ec_target_max
        need_ph_pulse = (
            telemetry.ph < fertigation.ph_target_min
            or telemetry.ph > fertigation.ph_target_max
        )
        ph_in_band = (
            fertigation.ph_target_min <= telemetry.ph <= fertigation.ph_target_max
        )

        # Stop active dosing immediately if targets are satisfied
        if ec_in_limit:
            fertigation.ec_dosing_active = False
        if ph_in_band:
            fertigation.ph_dosing_active = False

        currently_pulsing = (
            fertigation.ec_dosing_active or fertigation.ph_dosing_active
        )

        if currently_pulsing and dt_seconds > 0.0:
            fertigation.pulse_elapsed_seconds += dt_seconds
            if fertigation.pulse_elapsed_seconds >= fertigation.pulse_duration_seconds:
                overshoot = (
                    fertigation.pulse_elapsed_seconds
                    - fertigation.pulse_duration_seconds
                )
                fertigation.ec_dosing_active = False
                fertigation.ph_dosing_active = False
                fertigation.pulse_elapsed_seconds = 0.0
                fertigation.cooldown_remaining_seconds = max(
                    0.0, fertigation.cooldown_seconds - overshoot
                )
            return fertigation

        # Not currently pulsing: count down cooldown
        if fertigation.cooldown_remaining_seconds > 0.0:
            if dt_seconds > 0.0:
                fertigation.cooldown_remaining_seconds = max(
                    0.0, fertigation.cooldown_remaining_seconds - dt_seconds
                )
            return fertigation

        # Cooldown == 0 and not pulsing: trigger new pulse if hysteresis requires dosing
        trigger_ec = need_ec_pulse and not ec_in_limit
        trigger_ph = need_ph_pulse and not ph_in_band

        if trigger_ec or trigger_ph:
            fertigation.ec_dosing_active = trigger_ec
            fertigation.ph_dosing_active = trigger_ph
            fertigation.total_pulses += 1
            if dt_seconds >= fertigation.pulse_duration_seconds:
                overshoot = dt_seconds - fertigation.pulse_duration_seconds
                fertigation.ec_dosing_active = False
                fertigation.ph_dosing_active = False
                fertigation.pulse_elapsed_seconds = 0.0
                fertigation.cooldown_remaining_seconds = max(
                    0.0, fertigation.cooldown_seconds - overshoot
                )
            else:
                fertigation.pulse_elapsed_seconds = max(0.0, dt_seconds)

        return fertigation
