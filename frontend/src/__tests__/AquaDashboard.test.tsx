import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AquaDashboard } from '@/components/AquaDashboard';
import { AquaApiClient } from '@/services/aquaApi';
import { AquaOfflineSimulator } from '@/services/aquaSimulator';
import type { BackendAquaSnapshot } from '@/types/aqua';

function createOfflineTestClient() {
  const sim = new AquaOfflineSimulator();
  // Point to unreachable/offline mode immediately by stubbing fetch failure
  const client = new AquaApiClient('http://127.0.0.1:0', 'ws://127.0.0.1:0', sim);
  return client;
}

describe('AquaDashboard UI & Integration', () => {
  beforeEach(() => {
    // Ensure deterministic offline simulator fallback without network latency
    globalThis.fetch = (async () => {
      throw new Error('Offline test environment');
    }) as typeof fetch;
  });

  it('renders pond metrics and switches between POND-01 and POND-02', async () => {
    const user = userEvent.setup();
    render(<AquaDashboard client={createOfflineTestClient()} />);

    expect(screen.getByText('Aquaculture IoT Control Suite')).toBeInTheDocument();
    expect(screen.getByTestId('telemetry-card-temp')).toHaveTextContent('26.8');
    expect(screen.getByTestId('telemetry-card-do')).toHaveTextContent('6.20 mg/L');
    expect(screen.getByTestId('telemetry-card-nh3')).toHaveTextContent('0.022 mg/L');
    expect(screen.getByTestId('telemetry-card-ph')).toHaveTextContent('7.40 pH');
    expect(screen.getByTestId('telemetry-card-salinity')).toHaveTextContent('2.1 ppt');
    expect(screen.getByTestId('telemetry-card-lux')).toHaveTextContent('6400 lx');

    await user.click(screen.getByRole('button', { name: 'POND-02' }));
    expect(screen.getByTestId('telemetry-card-temp')).toHaveTextContent('26.4');
    expect(screen.getByTestId('telemetry-card-do')).toHaveTextContent('5.80 mg/L');
  });

  it('switches aerator mode on dual aerators AER-1 and AER-2', async () => {
    const user = userEvent.setup();
    render(<AquaDashboard client={createOfflineTestClient()} />);

    const aer1Card = screen.getByTestId('aerator-card-AER-1');
    const aer2Card = screen.getByTestId('aerator-card-AER-2');

    await user.click(
      within(aer1Card).getByRole('button', { name: 'AER-1 mode MANUAL_CLASSIC' })
    );
    expect(aer1Card).toHaveTextContent('Tier 1: MANUAL_CLASSIC');
    expect(aer1Card).toHaveTextContent('120 min / 120 min');

    await user.click(
      within(aer2Card).getByRole('button', { name: 'AER-2 mode LUX' })
    );
    expect(aer2Card).toHaveTextContent('Tier 4: LUX');
  });

  it('triggers feeder STOPPED interlock when injecting Low DO', async () => {
    const user = userEvent.setup();
    render(<AquaDashboard client={createOfflineTestClient()} />);

    expect(screen.getByTestId('feeder-state-badge')).toHaveTextContent('STATE: ON');

    await user.click(screen.getByRole('button', { name: 'Low DO' }));

    expect(screen.getByTestId('feeder-state-badge')).toHaveTextContent(
      'STATE: STOPPED'
    );
    expect(screen.getByTestId('feeder-interlock-reason')).toHaveTextContent(
      'Low DO interlock'
    );
  });

  it('recalculates Cost/kg and ROI % when adding an operational cost', async () => {
    const user = userEvent.setup();
    render(<AquaDashboard client={createOfflineTestClient()} />);

    const initialCostPerKg = screen.getByTestId('kpi-cost-per-kg').textContent;
    const initialRoi = screen.getByTestId('kpi-roi-pct').textContent;

    const amountInput = screen.getByLabelText('Amount (USD)');
    const descInput = screen.getByLabelText('Description');

    await user.clear(amountInput);
    await user.type(amountInput, '1500');
    await user.type(descInput, 'Emergency Oxygen Cylinders');
    await user.click(screen.getByRole('button', { name: 'Add Cost' }));

    expect(screen.getByTestId('kpi-cost-per-kg').textContent).not.toBe(
      initialCostPerKg
    );
    expect(screen.getByTestId('kpi-roi-pct').textContent).not.toBe(initialRoi);
  });

  it('contains zero Unicode emojis anywhere in the rendered DOM', async () => {
    const { container } = render(<AquaDashboard client={createOfflineTestClient()} />);
    await waitFor(() => {
      expect(screen.getByText('OFFLINE SIMULATOR')).toBeInTheDocument();
    });
    const fullText = container.textContent ?? '';
    const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/u;
    expect(emojiPattern.test(fullText)).toBe(false);
  });

  it('renders live FastAPI AquaSnapshot payloads end-to-end via AquaApiClient', async () => {
    const liveSnapshot: BackendAquaSnapshot = {
      timestamp: '2026-12-11T08:30:00Z',
      simulation_seconds: 1800,
      cycle: {
        cycle_id: 'CYCLE-2026-01',
        species: 'Sea Bass',
        growth_stage: 'Grow-Out',
        days_elapsed: 42,
        cycle_week: 7,
        fingerlings_count: 15000,
        mortality_pct: 4.0,
        target_weight_g: 450,
        market_price_per_kg: 10.5,
        presets: {
          species: 'Sea Bass',
          growth_stage: 'Grow-Out',
          do_min_mg_l: 5.0,
          do_target_mg_l: 6.5,
          nh3_max_mg_l: 0.04,
          nh3_safe_mg_l: 0.02,
          temp_min_c: 18.0,
          temp_max_c: 26.0,
          ph_min: 7.5,
          ph_max: 8.4,
          ec_min_ms_cm: 30.0,
          ec_max_ms_cm: 52.0,
          feeding_rate_pct_bw: 1.8,
          target_weight_g: 450,
          market_price_per_kg: 10.5,
        },
        economics: {
          total_kwh: 120.5,
          electricity_cost: 89.6,
          operational_costs_total: 5050,
          total_cost: 5139.6,
          expected_biomass_kg: 6480,
          projected_revenue: 68040,
          projected_profit: 62900.4,
          cost_per_kg: 0.79,
          roi_pct: 1223.84,
          break_even_weight_kg: 489.49,
          cost_breakdown: { FINGERLINGS: 3200, FEED: 1850, METERED_ELECTRICITY: 89.6 },
        },
        costs: [
          {
            id: 1,
            category: 'FINGERLINGS',
            amount: 3200,
            description: 'Sea Bass batch',
            created_at: '2026-12-01T00:00:00Z',
          },
        ],
      },
      ponds: [
        {
          pond_id: 'POND-01',
          name: 'Marine Pond 01',
          volume_m3: 500,
          telemetry: {
            dissolved_oxygen_mg_l: 6.8,
            ammonia_mg_l: 0.015,
            temperature_c: 22.4,
            ph: 7.9,
            ec_ms_cm: 38.5,
            lux: 1200,
            sensor_valid: true,
          },
          aerators: [
            {
              aerator_id: 'AER-1',
              pond_id: 'POND-01',
              mode: 'AUTO',
              active_mode: 'AUTO',
              relay_on: false,
              ac_detected: false,
              is_on: false,
              ac_fault_injected: false,
              rated_power_watts: 1500,
              power_watts: 0,
              daily_runtime_seconds: 3600,
              manual_elapsed_seconds: 0,
              manual_timeout_seconds: 7200,
              phase_loss_elapsed_seconds: 0,
              phase_loss_threshold_seconds: 15,
              phase_loss_fault: false,
              timer_start_minute: 1320,
              timer_end_minute: 300,
              current_minute_of_day: 720,
              day_clock_seconds: 43200,
              lux_on_threshold: 150,
              lux_off_threshold: 300,
            },
          ],
          feeder: {
            state: 'OFF',
            food_weight_kg: 220,
            weight_threshold_kg: 100,
            manual_override: false,
            dispense_fault: false,
            last_target_kg: 2.5,
            last_actual_kg: 2.45,
            total_dispensed_kg: 5.0,
            fault_reason: null,
          },
          fertigation: {
            ec_dosing_active: false,
            ph_dosing_active: false,
            ec_target_min: 30,
            ec_target_max: 52,
            ph_target_min: 7.5,
            ph_target_max: 8.4,
            pulse_duration_seconds: 5,
            cooldown_seconds: 30,
            cooldown_remaining_seconds: 0,
            pulse_elapsed_seconds: 0,
            total_pulses: 2,
            safety_cutoff: false,
            cutoff_reason: null,
          },
          water_quality_safe: true,
          energy_kwh: 60.25,
          current_power_watts: 0,
          electricity_cost: 44.8,
        },
      ],
      alerts: [],
    };

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => liveSnapshot,
      }) as Response) as typeof fetch;

    const liveClient = new AquaApiClient(
      'http://localhost:8000',
      'ws://localhost:8000',
      new AquaOfflineSimulator()
    );
    render(<AquaDashboard client={liveClient} />);

    await waitFor(() => {
      expect(screen.getByText('LIVE FASTAPI + WS')).toBeInTheDocument();
    });
    expect(screen.getByTestId('telemetry-card-temp')).toHaveTextContent('22.4');
    expect(screen.getByTestId('telemetry-card-salinity')).toHaveTextContent('38.50 mS/cm');
    expect(screen.getByTestId('feeder-state-badge')).toHaveTextContent('STATE: OFF');
    expect(screen.getByTestId('fertigation-status-bar')).toHaveTextContent('Pulses: 2');
  });
});
