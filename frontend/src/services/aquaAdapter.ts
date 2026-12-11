import type {
  AeratorId,
  AeratorModePayload,
  AeratorUnit,
  AlertSeverity,
  AquaAlert,
  AquaSystemState,
  BackendAeratorModeRequest,
  BackendAeratorState,
  BackendAlertItem,
  BackendAquaSnapshot,
  BackendCostCreateRequest,
  BackendCycleStageRequest,
  BackendFeederDispenseRequest,
  BackendPondState,
  BackendSimulatorStepRequest,
  BackendTelemetryUpdateRequest,
  BackendWsMessage,
  BiologicalTargets,
  CycleCostPayload,
  CycleEconomics,
  CycleStagePayload,
  FeederDispensePayload,
  FeederUnit,
  PondId,
  PondState,
  SimulatorStepPayload,
  TelemetryPatchPayload,
} from '@/types/aqua';
import { MODE_TO_PRIORITY_TIER } from '@/utils/economics';

const DEFAULT_EXPECTED_FCR: Record<string, number> = {
  'Tilapia:Fingerling': 1.15,
  'Tilapia:Juvenile': 1.35,
  'Tilapia:Grow-Out': 1.55,
  'Sea Bass:Fingerling': 1.25,
  'Sea Bass:Juvenile': 1.45,
  'Sea Bass:Grow-Out': 1.65,
};

export function isBackendAquaSnapshot(
  value: unknown
): value is BackendAquaSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate.ponds)) return false;
  if (typeof candidate.simulation_seconds !== 'number') return false;
  if (!candidate.cycle || typeof candidate.cycle !== 'object') return false;
  const cycle = candidate.cycle as Record<string, unknown>;
  return 'presets' in cycle && 'economics' in cycle;
}

export function isAquaSystemState(value: unknown): value is AquaSystemState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.ponds === 'object' &&
    candidate.ponds !== null &&
    !Array.isArray(candidate.ponds) &&
    typeof candidate.cycle === 'object' &&
    candidate.cycle !== null &&
    'targets' in (candidate.cycle as Record<string, unknown>)
  );
}

export function adaptBackendAerator(aer: BackendAeratorState): AeratorUnit {
  const remainingSec = Math.max(
    0,
    aer.manual_timeout_seconds - aer.manual_elapsed_seconds
  );
  const isManual =
    aer.active_mode === 'MANUAL_CLASSIC' || aer.active_mode === 'MANUAL_SMART';

  return {
    aerator_id: aer.aerator_id as AeratorId,
    label:
      aer.aerator_id === 'AER-1'
        ? 'Paddlewheel A'
        : aer.aerator_id === 'AER-2'
          ? 'Paddlewheel B'
          : aer.aerator_id,
    is_running: aer.is_on,
    active_mode: aer.active_mode,
    commanded_mode: aer.mode,
    relay_on: aer.relay_on,
    ac_detected: aer.ac_detected,
    priority_tier: MODE_TO_PRIORITY_TIER[aer.active_mode] ?? 5,
    manual_override_remaining_min: isManual ? Math.round(remainingSec / 60) : 0,
    phase_loss_fault: aer.phase_loss_fault,
    phase_loss_trip_delay_s: Math.round(aer.phase_loss_threshold_seconds),
    daily_runtime_min: Math.round(aer.daily_runtime_seconds / 60),
    rated_kw: Number((aer.rated_power_watts / 1000).toFixed(2)),
  };
}

export function adaptBackendFeeder(pond: BackendPondState): FeederUnit {
  const f = pond.feeder;
  const requestedG = Math.round(f.last_target_kg * 1000);
  const actualG = Math.round(f.last_actual_kg * 1000);
  const ratioPct =
    f.last_target_kg > 0
      ? Number(((f.last_actual_kg / f.last_target_kg) * 100).toFixed(2))
      : 100;
  const feederId =
    pond.pond_id === 'POND-01'
      ? 'FDR-01'
      : pond.pond_id === 'POND-02'
        ? 'FDR-02'
        : `FDR-${pond.pond_id}`;

  return {
    feeder_id: feederId,
    state: f.state,
    hopper_kg: f.food_weight_kg,
    hopper_capacity_kg: Math.max(300, Math.ceil(f.food_weight_kg)),
    low_feed_threshold_kg: f.weight_threshold_kg,
    interlock_reason: f.fault_reason,
    last_dispense_requested_g: requestedG,
    last_dispense_actual_g: actualG,
    last_dispense_ratio_pct: ratioPct,
    under_dispense_fault: f.dispense_fault,
    dispenses_today:
      f.total_dispensed_kg > 0
        ? Math.max(
            1,
            Math.round(
              f.total_dispensed_kg / Math.max(0.5, f.last_target_kg || 2.5)
            )
          )
        : 0,
    manual_override: f.manual_override,
    total_dispensed_kg: f.total_dispensed_kg,
  };
}

export function adaptBackendPond(
  pond: BackendPondState,
  snapshot: BackendAquaSnapshot
): PondState {
  const aerators = pond.aerators.map(adaptBackendAerator);
  const phaseLossDetected = pond.aerators.some(
    (a) => a.phase_loss_fault || a.ac_fault_injected
  );
  const pondCount = Math.max(1, snapshot.ponds.length);
  const pondBiomassKg = Number(
    (snapshot.cycle.economics.expected_biomass_kg / pondCount).toFixed(1)
  );

  return {
    pond_id: pond.pond_id as PondId,
    name: pond.name,
    volume_m3: pond.volume_m3,
    biomass_kg: pondBiomassKg,
    telemetry: {
      temp_c: pond.telemetry.temperature_c,
      do_mg_l: pond.telemetry.dissolved_oxygen_mg_l,
      nh3_mg_l: pond.telemetry.ammonia_mg_l,
      ph: pond.telemetry.ph,
      salinity_ppt: pond.telemetry.ec_ms_cm,
      ec_ms_cm: pond.telemetry.ec_ms_cm,
      lux: pond.telemetry.lux,
      sensor_valid: pond.telemetry.sensor_valid,
      phase_loss_detected: phaseLossDetected,
      power_kw: Number((pond.current_power_watts / 1000).toFixed(2)),
      updated_at: snapshot.timestamp,
    },
    aerators,
    feeder: adaptBackendFeeder(pond),
    fertigation: {
      ec_dosing_active: pond.fertigation.ec_dosing_active,
      ph_dosing_active: pond.fertigation.ph_dosing_active,
      ec_target_min: pond.fertigation.ec_target_min,
      ec_target_max: pond.fertigation.ec_target_max,
      ph_target_min: pond.fertigation.ph_target_min,
      ph_target_max: pond.fertigation.ph_target_max,
      cooldown_remaining_seconds: pond.fertigation.cooldown_remaining_seconds,
      total_pulses: pond.fertigation.total_pulses,
      safety_cutoff: pond.fertigation.safety_cutoff,
      cutoff_reason: pond.fertigation.cutoff_reason,
    },
    water_quality_safe: pond.water_quality_safe,
    energy_kwh: pond.energy_kwh,
    electricity_cost: pond.electricity_cost,
  };
}

export function adaptBackendAlert(alert: BackendAlertItem): AquaAlert {
  const normalizedSeverity = alert.severity.toLowerCase();
  const severity: AlertSeverity =
    normalizedSeverity === 'critical' ||
    normalizedSeverity === 'warning' ||
    normalizedSeverity === 'info'
      ? normalizedSeverity
      : 'info';

  return {
    id: alert.id,
    pond_id: (alert.pond_id as PondId | null) ?? 'CYCLE',
    source: alert.source,
    severity,
    code: alert.code,
    message: alert.message,
    timestamp: alert.timestamp,
  };
}

export function adaptBackendSnapshotToSystemState(
  snapshot: BackendAquaSnapshot
): AquaSystemState {
  const pondsRecord = {} as Record<PondId, PondState>;
  for (const pond of snapshot.ponds) {
    pondsRecord[pond.pond_id as PondId] = adaptBackendPond(pond, snapshot);
  }

  const firstAerator = snapshot.ponds[0]?.aerators[0];
  const presets = snapshot.cycle.presets;
  const fcrKey = `${presets.species}:${presets.growth_stage}`;

  const targets: BiologicalTargets = {
    species: presets.species,
    stage: presets.growth_stage,
    temp_min_c: presets.temp_min_c,
    temp_max_c: presets.temp_max_c,
    do_min_mg_l: presets.do_min_mg_l,
    do_target_mg_l: presets.do_target_mg_l,
    nh3_max_mg_l: presets.nh3_max_mg_l,
    nh3_safe_mg_l: presets.nh3_safe_mg_l,
    ph_min: presets.ph_min,
    ph_max: presets.ph_max,
    salinity_min_ppt: presets.ec_min_ms_cm,
    salinity_max_ppt: presets.ec_max_ms_cm,
    ec_min_ms_cm: presets.ec_min_ms_cm,
    ec_max_ms_cm: presets.ec_max_ms_cm,
    lux_threshold: firstAerator?.lux_on_threshold ?? 150,
    feed_rate_pct_biomass: presets.feeding_rate_pct_bw,
    expected_fcr: DEFAULT_EXPECTED_FCR[fcrKey] ?? 1.45,
    market_price_per_kg: presets.market_price_per_kg,
  };

  const econ = snapshot.cycle.economics;
  const totalWatts = snapshot.ponds.reduce(
    (sum, pond) => sum + pond.current_power_watts,
    0
  );
  const simMinutes = Math.round(snapshot.simulation_seconds / 60);

  const cycle: CycleEconomics = {
    species: snapshot.cycle.species,
    stage: snapshot.cycle.growth_stage,
    targets,
    cycle_day: snapshot.cycle.days_elapsed,
    cycle_week: snapshot.cycle.cycle_week,
    stocking_count: snapshot.cycle.fingerlings_count,
    avg_fish_weight_g: snapshot.cycle.target_weight_g,
    expected_biomass_kg: econ.expected_biomass_kg,
    energy_kwh: econ.total_kwh,
    tariff_per_kwh:
      econ.total_kwh > 0
        ? Number((econ.electricity_cost / econ.total_kwh).toFixed(4))
        : 0.65,
    energy_cost_usd: econ.electricity_cost,
    operational_costs_usd: econ.operational_costs_total,
    total_cost_usd: econ.total_cost,
    cost_per_kg: econ.cost_per_kg,
    projected_revenue_usd: econ.projected_revenue,
    projected_profit_usd: econ.projected_profit,
    roi_pct: econ.roi_pct,
    break_even_weight_kg: econ.break_even_weight_kg,
    cost_ledger: snapshot.cycle.costs.map((entry) => ({
      id: String(entry.id),
      category: entry.category.toLowerCase(),
      description: entry.description,
      amount_usd: entry.amount,
      timestamp: entry.created_at,
    })),
    power_samples: [
      {
        timestamp_min: simMinutes,
        kw: Number((totalWatts / 1000).toFixed(2)),
      },
    ],
  };

  return {
    ponds: pondsRecord,
    cycle,
    alerts: snapshot.alerts.map(adaptBackendAlert),
    sim_minutes: simMinutes,
    simulation_seconds: snapshot.simulation_seconds,
    connection_mode: 'live',
  };
}

export function unwrapBackendOrSystemState(raw: unknown): AquaSystemState {
  if (isBackendAquaSnapshot(raw)) {
    return adaptBackendSnapshotToSystemState(raw);
  }
  if (isAquaSystemState(raw)) {
    return { ...raw, connection_mode: 'live' };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if ('data' in obj) {
      if (isBackendAquaSnapshot(obj.data)) {
        return adaptBackendSnapshotToSystemState(obj.data);
      }
      if (isAquaSystemState(obj.data)) {
        return { ...obj.data, connection_mode: 'live' };
      }
    }
    if ('state' in obj) {
      if (isBackendAquaSnapshot(obj.state)) {
        return adaptBackendSnapshotToSystemState(obj.state);
      }
      if (isAquaSystemState(obj.state)) {
        return { ...obj.state, connection_mode: 'live' };
      }
    }
  }
  throw new Error('Unexpected API response shape from aquaculture backend');
}

export function parseBackendWsMessage(raw: unknown): BackendWsMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (candidate.type === 'pong') {
    return { type: 'pong' };
  }
  if (candidate.type === 'error' && typeof candidate.detail === 'string') {
    return { type: 'error', detail: candidate.detail };
  }
  if (candidate.type === 'telemetry' && isBackendAquaSnapshot(candidate.data)) {
    return { type: 'telemetry', data: candidate.data };
  }
  return null;
}

export function toBackendAeratorModeRequest(
  payload: AeratorModePayload
): BackendAeratorModeRequest {
  const isManual =
    payload.mode === 'MANUAL_CLASSIC' || payload.mode === 'MANUAL_SMART';
  const req: BackendAeratorModeRequest = {
    mode: payload.mode,
    is_on: payload.is_on ?? (isManual ? true : null),
  };
  if (payload.timer_start_minute !== undefined) {
    req.timer_start_minute = payload.timer_start_minute;
  }
  if (payload.timer_end_minute !== undefined) {
    req.timer_end_minute = payload.timer_end_minute;
  }
  return req;
}

export function toBackendFeederDispenseRequest(
  payload: FeederDispensePayload
): BackendFeederDispenseRequest {
  const targetKg =
    payload.target_kg ?? Number((payload.requested_grams / 1000).toFixed(3));
  const actualKg = payload.force_under_dispense
    ? Number((targetKg * 0.78).toFixed(3))
    : payload.actual_kg ??
      (payload.actual_grams !== undefined
        ? Number((payload.actual_grams / 1000).toFixed(3))
        : null);

  return {
    target_kg: targetKg,
    actual_kg: actualKg,
    manual_override: payload.manual_override ?? false,
  };
}

export function toBackendTelemetryUpdateRequest(
  payload: TelemetryPatchPayload
): BackendTelemetryUpdateRequest {
  const req: BackendTelemetryUpdateRequest = {};

  if (payload.do_mg_l !== undefined) {
    req.dissolved_oxygen_mg_l = payload.do_mg_l;
  }
  if (payload.nh3_mg_l !== undefined) {
    req.ammonia_mg_l = payload.nh3_mg_l;
  }
  if (payload.temp_c !== undefined) {
    req.temperature_c = payload.temp_c;
  }
  if (payload.ph !== undefined) {
    req.ph = payload.ph;
  }
  if (payload.ec_ms_cm !== undefined) {
    req.ec_ms_cm = payload.ec_ms_cm;
  } else if (payload.salinity_ppt !== undefined) {
    req.ec_ms_cm = payload.salinity_ppt;
  }
  if (payload.lux !== undefined) {
    req.lux = payload.lux;
  }
  if (payload.sensor_valid !== undefined) {
    req.sensor_valid = payload.sensor_valid;
  }
  if (payload.hopper_kg !== undefined) {
    req.food_weight_kg = payload.hopper_kg;
  }
  if (payload.current_minute_of_day !== undefined) {
    req.current_minute_of_day = payload.current_minute_of_day;
  }
  if (payload.phase_loss_detected !== undefined) {
    req.ac_detected = !payload.phase_loss_detected;
  }
  if (payload.aerator_ac_detected !== undefined) {
    req.aerator_ac_detected = payload.aerator_ac_detected;
  }
  if (payload.aerator_relay_on !== undefined) {
    req.aerator_relay_on = payload.aerator_relay_on;
  }

  return req;
}

export function toBackendCycleStageRequest(
  payload: CycleStagePayload
): BackendCycleStageRequest {
  return {
    species: payload.species,
    growth_stage: payload.stage,
  };
}

export function toBackendCostCreateRequest(
  payload: CycleCostPayload
): BackendCostCreateRequest {
  return {
    category: payload.category,
    amount: payload.amount_usd,
    description: payload.description,
  };
}

export function toBackendSimulatorStepRequest(
  payload: SimulatorStepPayload = { minutes: 15 }
): BackendSimulatorStepRequest {
  const seconds = payload.seconds ?? (payload.minutes ?? 15) * 60;
  return {
    seconds: Math.max(0.1, Math.min(86400, seconds)),
  };
}
