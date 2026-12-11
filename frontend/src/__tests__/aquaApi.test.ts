import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  adaptBackendAlert,
  adaptBackendSnapshotToSystemState,
  parseBackendWsMessage,
  toBackendAeratorModeRequest,
  toBackendCostCreateRequest,
  toBackendCycleStageRequest,
  toBackendFeederDispenseRequest,
  toBackendSimulatorStepRequest,
  toBackendTelemetryUpdateRequest,
} from '@/services/aquaAdapter';
import { AquaApiClient } from '@/services/aquaApi';
import { AquaOfflineSimulator } from '@/services/aquaSimulator';
import type { BackendAquaSnapshot } from '@/types/aqua';

function buildSampleBackendSnapshot(): BackendAquaSnapshot {
  return {
    timestamp: '2026-12-11T08:00:00Z',
    simulation_seconds: 900,
    cycle: {
      cycle_id: 'CYCLE-2026-01',
      species: 'Tilapia',
      growth_stage: 'Juvenile',
      days_elapsed: 14,
      cycle_week: 3,
      fingerlings_count: 20000,
      mortality_pct: 5.0,
      target_weight_g: 200,
      market_price_per_kg: 4.2,
      presets: {
        species: 'Tilapia',
        growth_stage: 'Juvenile',
        do_min_mg_l: 4.5,
        do_target_mg_l: 6.0,
        nh3_max_mg_l: 0.05,
        nh3_safe_mg_l: 0.025,
        temp_min_c: 25.0,
        temp_max_c: 30.0,
        ph_min: 6.8,
        ph_max: 8.0,
        ec_min_ms_cm: 0.8,
        ec_max_ms_cm: 2.0,
        feeding_rate_pct_bw: 4.0,
        target_weight_g: 200.0,
        market_price_per_kg: 4.2,
      },
      economics: {
        total_kwh: 10.0,
        electricity_cost: 6.5,
        operational_costs_total: 5050.0,
        total_cost: 5056.5,
        expected_biomass_kg: 3800.0,
        projected_revenue: 15960.0,
        projected_profit: 10903.5,
        cost_per_kg: 1.3307,
        roi_pct: 215.6333,
        break_even_weight_kg: 1203.9286,
        cost_breakdown: { FINGERLINGS: 3200, FEED: 1850, METERED_ELECTRICITY: 6.5 },
      },
      costs: [
        {
          id: 1,
          category: 'FINGERLINGS',
          amount: 3200,
          description: 'Initial fingerling stocking batch',
          created_at: '2026-12-01T00:00:00Z',
        },
      ],
    },
    ponds: [
      {
        pond_id: 'POND-01',
        name: 'North Nursery Pond',
        volume_m3: 500,
        telemetry: {
          dissolved_oxygen_mg_l: 6.2,
          ammonia_mg_l: 0.02,
          temperature_c: 26.5,
          ph: 7.4,
          ec_ms_cm: 1.4,
          lux: 450,
          sensor_valid: true,
        },
        aerators: [
          {
            aerator_id: 'AER-1',
            pond_id: 'POND-01',
            mode: 'MANUAL_SMART',
            active_mode: 'MANUAL_SMART',
            relay_on: true,
            ac_detected: true,
            is_on: true,
            ac_fault_injected: false,
            rated_power_watts: 1500,
            power_watts: 1500,
            daily_runtime_seconds: 1800,
            manual_elapsed_seconds: 600,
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
          {
            aerator_id: 'AER-2',
            pond_id: 'POND-01',
            mode: 'AUTO',
            active_mode: 'AUTO',
            relay_on: false,
            ac_detected: false,
            is_on: false,
            ac_fault_injected: false,
            rated_power_watts: 1500,
            power_watts: 0,
            daily_runtime_seconds: 0,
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
          state: 'ON',
          food_weight_kg: 247.5,
          weight_threshold_kg: 100,
          manual_override: false,
          dispense_fault: false,
          last_target_kg: 2.5,
          last_actual_kg: 2.45,
          total_dispensed_kg: 2.45,
          fault_reason: null,
        },
        fertigation: {
          ec_dosing_active: false,
          ph_dosing_active: false,
          ec_target_min: 0.8,
          ec_target_max: 2.0,
          ph_target_min: 6.8,
          ph_target_max: 8.0,
          pulse_duration_seconds: 5,
          cooldown_seconds: 30,
          cooldown_remaining_seconds: 0,
          pulse_elapsed_seconds: 0,
          total_pulses: 0,
          safety_cutoff: false,
          cutoff_reason: null,
        },
        water_quality_safe: true,
        energy_kwh: 10.0,
        current_power_watts: 1500,
        electricity_cost: 6.5,
      },
    ],
    alerts: [
      {
        id: 'alrt-1',
        pond_id: null,
        source: 'cycle',
        severity: 'CRITICAL',
        code: 'TEST_ALERT',
        message: 'Critical test message',
        timestamp: '2026-12-11T08:00:00Z',
      },
    ],
  };
}

describe('aquaAdapter & AquaApiClient 1:1 FastAPI contract', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adapts BackendAquaSnapshot into AquaSystemState cleanly', () => {
    const snapshot = buildSampleBackendSnapshot();
    const state = adaptBackendSnapshotToSystemState(snapshot);

    expect(state.connection_mode).toBe('live');
    expect(state.sim_minutes).toBe(15);
    expect(state.ponds['POND-01'].telemetry.ec_ms_cm).toBe(1.4);
    expect(state.ponds['POND-01'].telemetry.power_kw).toBe(1.5);
    expect(state.ponds['POND-01'].aerators[0].manual_override_remaining_min).toBe(110);
    expect(state.ponds['POND-01'].aerators[0].daily_runtime_min).toBe(30);
    expect(state.ponds['POND-01'].feeder.last_dispense_requested_g).toBe(2500);
    expect(state.ponds['POND-01'].feeder.last_dispense_actual_g).toBe(2450);
    expect(state.ponds['POND-01'].feeder.last_dispense_ratio_pct).toBe(98);
    expect(state.cycle.stage).toBe('Juvenile');
    expect(state.cycle.cost_per_kg).toBe(1.3307);
    expect(state.alerts[0].pond_id).toBe('CYCLE');
    expect(state.alerts[0].severity).toBe('critical');
  });

  it('maps REST request payloads 1:1 to FastAPI schemas/aqua.py DTOs', () => {
    expect(
      toBackendAeratorModeRequest({ mode: 'MANUAL_SMART', override_minutes: 120 })
    ).toEqual({
      mode: 'MANUAL_SMART',
      is_on: true,
    });

    expect(
      toBackendFeederDispenseRequest({
        requested_grams: 2500,
        force_under_dispense: true,
      })
    ).toEqual({
      target_kg: 2.5,
      actual_kg: 1.95,
      manual_override: false,
    });

    expect(
      toBackendTelemetryUpdateRequest({
        do_mg_l: 3.1,
        nh3_mg_l: 0.12,
        temp_c: 27.5,
        hopper_kg: 80,
        phase_loss_detected: true,
        sensor_valid: false,
      })
    ).toEqual({
      dissolved_oxygen_mg_l: 3.1,
      ammonia_mg_l: 0.12,
      temperature_c: 27.5,
      food_weight_kg: 80,
      ac_detected: false,
      sensor_valid: false,
    });

    expect(
      toBackendCycleStageRequest({ species: 'Sea Bass', stage: 'Grow-Out' })
    ).toEqual({
      species: 'Sea Bass',
      growth_stage: 'Grow-Out',
    });

    expect(
      toBackendCostCreateRequest({
        category: 'feed',
        description: 'Pellet restock',
        amount_usd: 500,
      })
    ).toEqual({
      category: 'feed',
      amount: 500,
      description: 'Pellet restock',
    });

    expect(toBackendSimulatorStepRequest({ minutes: 15 })).toEqual({
      seconds: 900,
    });
  });

  it('sends exact FastAPI REST payloads and throws ApiValidationError on HTTP 422', async () => {
    const snapshot = buildSampleBackendSnapshot();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(snapshot), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Unsupported biological preset' }), {
          status: 422,
        })
      );
    globalThis.fetch = fetchMock;

    const client = new AquaApiClient(
      'http://localhost:8000',
      'ws://localhost:8000',
      new AquaOfflineSimulator()
    );

    const state = await client.stepSimulator({ minutes: 15 });
    expect(state.connection_mode).toBe('live');
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://localhost:8000/api/aqua/simulator/step',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ seconds: 900 }),
      })
    );

    await expect(
      client.setCycleStage({ species: 'Tilapia', stage: 'Grow-Out' })
    ).rejects.toThrow('Unsupported biological preset');
  });

  it('parses /ws/aqua telemetry, pong, and error frames cleanly', () => {
    const snapshot = buildSampleBackendSnapshot();
    expect(parseBackendWsMessage({ type: 'pong' })).toEqual({ type: 'pong' });
    expect(
      parseBackendWsMessage({ type: 'error', detail: 'Invalid JSON command' })
    ).toEqual({ type: 'error', detail: 'Invalid JSON command' });

    const telemetryMsg = parseBackendWsMessage({
      type: 'telemetry',
      data: snapshot,
    });
    expect(telemetryMsg?.type).toBe('telemetry');

    const alert = adaptBackendAlert({
      id: 'a1',
      pond_id: 'POND-02',
      source: 'feeder',
      severity: 'WARNING',
      code: 'FEEDER_INTERLOCK_STOPPED',
      message: 'Stopped',
      timestamp: '2026-12-11T08:00:00Z',
    });
    expect(alert.severity).toBe('warning');
    expect(alert.pond_id).toBe('POND-02');
  });

  it('connects to /ws/aqua and dispatches live telemetry and error callbacks', () => {
    const snapshot = buildSampleBackendSnapshot();
    const sentMessages: string[] = [];
    const sockets: MockWebSocket[] = [];

    class MockWebSocket {
      public static OPEN = 1;
      public readyState = 1;
      public onopen: (() => void) | null = null;
      public onmessage: ((ev: { data: string }) => void) | null = null;
      public onerror: (() => void) | null = null;
      public close = vi.fn(() => {
        this.readyState = 3;
      });
      public send = (msg: string) => {
        sentMessages.push(msg);
      };
      constructor(public url: string) {
        sockets.push(this);
      }
    }

    const originalWs = globalThis.WebSocket;
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    try {
      const client = new AquaApiClient(
        'http://localhost:8000',
        'ws://localhost:8000',
        new AquaOfflineSimulator()
      );
      const onState = vi.fn();
      const onError = vi.fn();
      const disconnect = client.connectWebSocket(onState, onError);

      expect(sockets).toHaveLength(1);
      const activeSocket = sockets[0];
      activeSocket.onopen?.();
      expect(sentMessages).toEqual([JSON.stringify({ action: 'snapshot' })]);

      activeSocket.onmessage?.({ data: JSON.stringify({ type: 'pong' }) });
      expect(onState).not.toHaveBeenCalled();

      activeSocket.onmessage?.({
        data: JSON.stringify({ type: 'telemetry', data: snapshot }),
      });
      expect(onState).toHaveBeenCalledTimes(1);
      expect(onState.mock.calls[0][0].connection_mode).toBe('live');

      activeSocket.onmessage?.({
        data: JSON.stringify({ type: 'error', detail: 'Tick seconds invalid' }),
      });
      expect(onError).toHaveBeenCalledWith('Tick seconds invalid');

      disconnect();
      expect(activeSocket.close).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.WebSocket = originalWs;
    }
  });
});
