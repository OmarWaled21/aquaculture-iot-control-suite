import { describe, expect, it } from 'vitest';
import {
  computeCycleFinancials,
  computeDispenseIntegrity,
  computeTrapezoidalKwh,
  evaluateAeratorOutput,
  evaluateFeederInterlock,
  getBiologicalTargets,
} from '@/utils/economics';
import type { PondTelemetry, PowerSample } from '@/types/aqua';

const NOMINAL_TELEMETRY: PondTelemetry = {
  temp_c: 26.5,
  do_mg_l: 6.2,
  nh3_mg_l: 0.02,
  ph: 7.4,
  salinity_ppt: 2.0,
  lux: 6000,
  phase_loss_detected: false,
  power_kw: 4.4,
  updated_at: '2026-12-10T20:00:00Z',
};

describe('economics & hardware interlock helpers', () => {
  it('computes trapezoidal kWh accurately across uniform and non-uniform intervals', () => {
    expect(computeTrapezoidalKwh([])).toBe(0);
    expect(computeTrapezoidalKwh([{ timestamp_min: 0, kw: 5 }])).toBe(0);

    const samples: PowerSample[] = [
      { timestamp_min: 0, kw: 4.0 },
      { timestamp_min: 30, kw: 6.0 }, // avg 5.0 kW * 0.5h = 2.5 kWh
      { timestamp_min: 90, kw: 2.0 }, // avg 4.0 kW * 1.0h = 4.0 kWh
    ];
    expect(computeTrapezoidalKwh(samples)).toBe(6.5);
  });

  it('computes Cost/kg, ROI %, and Break-Even Weight accurately', () => {
    const targets = getBiologicalTargets('Tilapia', 'Grow-Out'); // market_price_per_kg = 3.4
    const result = computeCycleFinancials({
      species: 'Tilapia',
      stage: 'Grow-Out',
      targets,
      cycle_day: 120,
      stocking_count: 10000,
      avg_fish_weight_g: 500,
      expected_biomass_kg: 5000,
      tariff_per_kwh: 0.2,
      cost_ledger: [
        {
          id: 'c1',
          category: 'feed',
          description: 'Feed',
          amount_usd: 9900,
          timestamp: '2026-12-10T00:00:00Z',
        },
      ],
      power_samples: [
        { timestamp_min: 0, kw: 5 },
        { timestamp_min: 60, kw: 5 },
      ], // 5 kWh * $0.20 = $1.00? Wait: let's use 500 kW for $100
    });

    // 5 kWh * 0.2 = $1.00 energy + $9900 ops = $9901 total
    expect(result.energy_kwh).toBe(5);
    expect(result.energy_cost_usd).toBe(1);
    expect(result.total_cost_usd).toBe(9901);
    expect(result.cost_per_kg).toBe(1.98);
    expect(result.projected_revenue_usd).toBe(17000);
    expect(result.projected_profit_usd).toBe(7099);
    expect(result.roi_pct).toBe(71.7);
    expect(result.break_even_weight_kg).toBe(2912.06);
  });

  it('evaluates 5-tier aerator outputs and phase-loss safety trip', () => {
    const targets = getBiologicalTargets('Tilapia', 'Grow-Out');

    // Manual overrides always run unless phase-loss fault is active
    expect(
      evaluateAeratorOutput('MANUAL_CLASSIC', NOMINAL_TELEMETRY, targets, false)
    ).toBe(true);
    expect(
      evaluateAeratorOutput('MANUAL_SMART', NOMINAL_TELEMETRY, targets, false)
    ).toBe(true);
    expect(
      evaluateAeratorOutput('MANUAL_CLASSIC', NOMINAL_TELEMETRY, targets, true)
    ).toBe(false);

    // LUX triggers only below threshold (3000 lx for Tilapia Grow-Out)
    expect(
      evaluateAeratorOutput('LUX', { ...NOMINAL_TELEMETRY, lux: 5000 }, targets, false)
    ).toBe(false);
    expect(
      evaluateAeratorOutput('LUX', { ...NOMINAL_TELEMETRY, lux: 1200 }, targets, false)
    ).toBe(true);

    // AUTO triggers when DO < target (5.5 mg/L)
    expect(
      evaluateAeratorOutput('AUTO', { ...NOMINAL_TELEMETRY, do_mg_l: 6.0 }, targets, false)
    ).toBe(false);
    expect(
      evaluateAeratorOutput('AUTO', { ...NOMINAL_TELEMETRY, do_mg_l: 4.8 }, targets, false)
    ).toBe(true);
  });

  it('evaluates feeder safety interlocks (ON, STOPPED, ERROR)', () => {
    const targets = getBiologicalTargets('Tilapia', 'Grow-Out');

    // Nominal
    expect(evaluateFeederInterlock(NOMINAL_TELEMETRY, targets, 200, false).state).toBe(
      'ON'
    );

    // Low DO -> STOPPED
    const lowDo = evaluateFeederInterlock(
      { ...NOMINAL_TELEMETRY, do_mg_l: 3.0 },
      targets,
      200,
      false
    );
    expect(lowDo.state).toBe('STOPPED');
    expect(lowDo.reason).toContain('Low DO interlock');

    // High NH3 -> STOPPED
    const highNh3 = evaluateFeederInterlock(
      { ...NOMINAL_TELEMETRY, nh3_mg_l: 0.12 },
      targets,
      200,
      false
    );
    expect(highNh3.state).toBe('STOPPED');
    expect(highNh3.reason).toContain('High NH3 interlock');

    // Low hopper (<100 kg) -> STOPPED
    const lowHopper = evaluateFeederInterlock(NOMINAL_TELEMETRY, targets, 85, false);
    expect(lowHopper.state).toBe('STOPPED');
    expect(lowHopper.reason).toContain('Low hopper interlock');

    // Under-dispense (<90%) -> ERROR
    const err = evaluateFeederInterlock(NOMINAL_TELEMETRY, targets, 200, true);
    expect(err.state).toBe('ERROR');
  });

  it('flags under-dispense faults below 90% mass delivery', () => {
    expect(computeDispenseIntegrity(2500, 2400)).toEqual({
      ratio_pct: 96,
      under_dispense_fault: false,
    });
    expect(computeDispenseIntegrity(2500, 2000)).toEqual({
      ratio_pct: 80,
      under_dispense_fault: true,
    });
  });
});
