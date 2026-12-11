import type {
  AeratorMode,
  AquacultureSpecies,
  BiologicalStage,
  BiologicalTargets,
  CycleEconomics,
  FeederState,
  OperationalCostEntry,
  PondTelemetry,
  PowerSample,
} from '@/types/aqua';

export const AERATOR_PRIORITY_STACK: ReadonlyArray<{
  tier: number;
  mode: AeratorMode;
  label: string;
  description: string;
}> = [
  {
    tier: 1,
    mode: 'MANUAL_CLASSIC',
    label: 'Manual Classic',
    description: 'Hardwired panel bypass (120 min timer)',
  },
  {
    tier: 2,
    mode: 'MANUAL_SMART',
    label: 'Manual Smart',
    description: 'PLC supervisory override (120 min timer)',
  },
  {
    tier: 3,
    mode: 'TIMER',
    label: 'Timer',
    description: 'Scheduled duty-cycle aeration window',
  },
  {
    tier: 4,
    mode: 'LUX',
    label: 'LUX',
    description: 'Photosynthetic low-light compensation',
  },
  {
    tier: 5,
    mode: 'AUTO',
    label: 'Auto',
    description: 'Closed-loop DO / NH3 demand control',
  },
];

export const MODE_TO_PRIORITY_TIER: Record<AeratorMode, number> = {
  MANUAL_CLASSIC: 1,
  MANUAL_SMART: 2,
  TIMER: 3,
  LUX: 4,
  AUTO: 5,
};

const PRESET_MAP: Record<
  AquacultureSpecies,
  Record<BiologicalStage, BiologicalTargets>
> = {
  Tilapia: {
    Fingerling: {
      species: 'Tilapia',
      stage: 'Fingerling',
      temp_min_c: 26,
      temp_max_c: 30,
      do_min_mg_l: 5.0,
      do_target_mg_l: 6.5,
      nh3_max_mg_l: 0.03,
      ph_min: 6.8,
      ph_max: 8.0,
      salinity_min_ppt: 0,
      salinity_max_ppt: 5,
      lux_threshold: 4500,
      feed_rate_pct_biomass: 6.0,
      expected_fcr: 1.15,
      market_price_per_kg: 3.4,
    },
    Juvenile: {
      species: 'Tilapia',
      stage: 'Juvenile',
      temp_min_c: 25,
      temp_max_c: 30,
      do_min_mg_l: 4.5,
      do_target_mg_l: 6.0,
      nh3_max_mg_l: 0.05,
      ph_min: 6.5,
      ph_max: 8.2,
      salinity_min_ppt: 0,
      salinity_max_ppt: 10,
      lux_threshold: 3500,
      feed_rate_pct_biomass: 3.8,
      expected_fcr: 1.35,
      market_price_per_kg: 3.4,
    },
    'Grow-Out': {
      species: 'Tilapia',
      stage: 'Grow-Out',
      temp_min_c: 24,
      temp_max_c: 29,
      do_min_mg_l: 4.0,
      do_target_mg_l: 5.5,
      nh3_max_mg_l: 0.06,
      ph_min: 6.5,
      ph_max: 8.5,
      salinity_min_ppt: 0,
      salinity_max_ppt: 12,
      lux_threshold: 3000,
      feed_rate_pct_biomass: 2.2,
      expected_fcr: 1.55,
      market_price_per_kg: 3.4,
    },
  },
  'Sea Bass': {
    Fingerling: {
      species: 'Sea Bass',
      stage: 'Fingerling',
      temp_min_c: 20,
      temp_max_c: 25,
      do_min_mg_l: 5.5,
      do_target_mg_l: 7.2,
      nh3_max_mg_l: 0.02,
      ph_min: 7.5,
      ph_max: 8.3,
      salinity_min_ppt: 22,
      salinity_max_ppt: 34,
      lux_threshold: 5000,
      feed_rate_pct_biomass: 4.8,
      expected_fcr: 1.25,
      market_price_per_kg: 8.2,
    },
    Juvenile: {
      species: 'Sea Bass',
      stage: 'Juvenile',
      temp_min_c: 19,
      temp_max_c: 25,
      do_min_mg_l: 5.0,
      do_target_mg_l: 6.8,
      nh3_max_mg_l: 0.03,
      ph_min: 7.5,
      ph_max: 8.4,
      salinity_min_ppt: 24,
      salinity_max_ppt: 36,
      lux_threshold: 4000,
      feed_rate_pct_biomass: 3.0,
      expected_fcr: 1.45,
      market_price_per_kg: 8.2,
    },
    'Grow-Out': {
      species: 'Sea Bass',
      stage: 'Grow-Out',
      temp_min_c: 18,
      temp_max_c: 24,
      do_min_mg_l: 4.8,
      do_target_mg_l: 6.5,
      nh3_max_mg_l: 0.04,
      ph_min: 7.4,
      ph_max: 8.4,
      salinity_min_ppt: 26,
      salinity_max_ppt: 38,
      lux_threshold: 3200,
      feed_rate_pct_biomass: 1.8,
      expected_fcr: 1.65,
      market_price_per_kg: 8.2,
    },
  },
};

export function getBiologicalTargets(
  species: AquacultureSpecies,
  stage: BiologicalStage
): BiologicalTargets {
  return { ...PRESET_MAP[species][stage] };
}

/**
 * Integrates electrical power samples (kW vs timestamp in minutes) into kWh
 * using the trapezoidal rule: sum(0.5 * (P_i + P_{i-1}) * dt_hours).
 */
export function computeTrapezoidalKwh(samples: ReadonlyArray<PowerSample>): number {
  if (samples.length < 2) {
    return 0;
  }
  const sorted = [...samples].sort((a, b) => a.timestamp_min - b.timestamp_min);
  let totalKwh = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    const dtMinutes = sorted[i].timestamp_min - sorted[i - 1].timestamp_min;
    if (dtMinutes <= 0) {
      continue;
    }
    const dtHours = dtMinutes / 60;
    const avgKw = 0.5 * (Math.max(0, sorted[i - 1].kw) + Math.max(0, sorted[i].kw));
    totalKwh += avgKw * dtHours;
  }
  return Number(totalKwh.toFixed(4));
}

export function evaluateFeederInterlock(
  telemetry: PondTelemetry,
  targets: BiologicalTargets,
  hopperKg: number,
  underDispenseFault: boolean,
  lowFeedThresholdKg = 100
): { state: FeederState; reason: string | null } {
  if (underDispenseFault) {
    return {
      state: 'ERROR',
      reason: 'Under-dispense fault: actual feed delivery < 90% of target mass',
    };
  }
  if (telemetry.sensor_valid === false) {
    return {
      state: 'STOPPED',
      reason: 'Sensor validity interlock: telemetry probe fault detected',
    };
  }
  if (telemetry.phase_loss_detected) {
    return {
      state: 'STOPPED',
      reason: 'Phase-loss interlock: 3-phase supply fault detected (15s trip)',
    };
  }
  if (telemetry.do_mg_l < targets.do_min_mg_l) {
    return {
      state: 'STOPPED',
      reason: `Low DO interlock: ${telemetry.do_mg_l.toFixed(2)} mg/L < ${targets.do_min_mg_l.toFixed(2)} mg/L min`,
    };
  }
  if (telemetry.nh3_mg_l > targets.nh3_max_mg_l) {
    return {
      state: 'STOPPED',
      reason: `High NH3 interlock: ${telemetry.nh3_mg_l.toFixed(3)} mg/L > ${targets.nh3_max_mg_l.toFixed(3)} mg/L max`,
    };
  }
  if (hopperKg < lowFeedThresholdKg) {
    return {
      state: 'STOPPED',
      reason: `Low hopper interlock: ${hopperKg.toFixed(1)} kg < ${lowFeedThresholdKg} kg threshold`,
    };
  }
  return { state: 'ON', reason: null };
}

export function evaluateAeratorOutput(
  mode: AeratorMode,
  telemetry: PondTelemetry,
  targets: BiologicalTargets,
  phaseLossFault: boolean,
  timerWindowActive = true
): boolean {
  if (phaseLossFault || telemetry.phase_loss_detected) {
    return false;
  }
  switch (mode) {
    case 'MANUAL_CLASSIC':
    case 'MANUAL_SMART':
      return true;
    case 'TIMER':
      return timerWindowActive;
    case 'LUX':
      return telemetry.lux < targets.lux_threshold;
    case 'AUTO':
      return (
        telemetry.do_mg_l < targets.do_target_mg_l ||
        telemetry.nh3_mg_l > targets.nh3_max_mg_l * 0.85
      );
  }
}

export function computeDispenseIntegrity(
  requestedGrams: number,
  actualGrams: number
): { ratio_pct: number; under_dispense_fault: boolean } {
  if (requestedGrams <= 0) {
    return { ratio_pct: 100, under_dispense_fault: false };
  }
  const ratio = Number(((Math.max(0, actualGrams) / requestedGrams) * 100).toFixed(2));
  return {
    ratio_pct: ratio,
    under_dispense_fault: ratio < 90,
  };
}

export interface CycleFinancialInput {
  species: AquacultureSpecies;
  stage: BiologicalStage;
  targets: BiologicalTargets;
  cycle_day: number;
  stocking_count: number;
  avg_fish_weight_g: number;
  expected_biomass_kg: number;
  tariff_per_kwh: number;
  cost_ledger: OperationalCostEntry[];
  power_samples: PowerSample[];
}

export function computeCycleFinancials(input: CycleFinancialInput): CycleEconomics {
  const energyKwh = computeTrapezoidalKwh(input.power_samples);
  const energyCostUsd = Number((energyKwh * input.tariff_per_kwh).toFixed(2));
  const operationalCostsUsd = Number(
    input.cost_ledger.reduce((acc, item) => acc + item.amount_usd, 0).toFixed(2)
  );
  const totalCostUsd = Number((energyCostUsd + operationalCostsUsd).toFixed(2));
  const costPerKg =
    input.expected_biomass_kg > 0
      ? Number((totalCostUsd / input.expected_biomass_kg).toFixed(2))
      : 0;
  const projectedRevenueUsd = Number(
    (input.expected_biomass_kg * input.targets.market_price_per_kg).toFixed(2)
  );
  const projectedProfitUsd = Number((projectedRevenueUsd - totalCostUsd).toFixed(2));
  const roiPct =
    totalCostUsd > 0
      ? Number(((projectedProfitUsd / totalCostUsd) * 100).toFixed(2))
      : 0;
  const breakEvenWeightKg =
    input.targets.market_price_per_kg > 0
      ? Number((totalCostUsd / input.targets.market_price_per_kg).toFixed(2))
      : 0;

  return {
    species: input.species,
    stage: input.stage,
    targets: input.targets,
    cycle_day: input.cycle_day,
    stocking_count: input.stocking_count,
    avg_fish_weight_g: input.avg_fish_weight_g,
    expected_biomass_kg: input.expected_biomass_kg,
    energy_kwh: energyKwh,
    tariff_per_kwh: input.tariff_per_kwh,
    energy_cost_usd: energyCostUsd,
    operational_costs_usd: operationalCostsUsd,
    total_cost_usd: totalCostUsd,
    cost_per_kg: costPerKg,
    projected_revenue_usd: projectedRevenueUsd,
    projected_profit_usd: projectedProfitUsd,
    roi_pct: roiPct,
    break_even_weight_kg: breakEvenWeightKg,
    cost_ledger: input.cost_ledger,
    power_samples: input.power_samples,
  };
}
