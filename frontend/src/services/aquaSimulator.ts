import type {
  AeratorId,
  AeratorModePayload,
  AeratorUnit,
  AlertSeverity,
  AquaAlert,
  AquaSystemState,
  CycleCostPayload,
  CycleStagePayload,
  FeederDispensePayload,
  OperationalCostEntry,
  PondId,
  PondState,
  PowerSample,
  TelemetryPatchPayload,
} from '@/types/aqua';
import {
  computeCycleFinancials,
  computeDispenseIntegrity,
  evaluateAeratorOutput,
  evaluateFeederInterlock,
  getBiologicalTargets,
  MODE_TO_PRIORITY_TIER,
} from '@/utils/economics';

const STAGE_BIOMASS_PARAMS = {
  Fingerling: { stocking_count: 18000, avg_fish_weight_g: 25, cycle_day: 24 },
  Juvenile: { stocking_count: 16500, avg_fish_weight_g: 165, cycle_day: 68 },
  'Grow-Out': { stocking_count: 15000, avg_fish_weight_g: 480, cycle_day: 132 },
} as const;

export class AquaOfflineSimulator {
  private state: AquaSystemState;
  private alertSeq = 100;
  private costSeq = 10;

  constructor() {
    this.state = this.createInitialState();
  }

  public createInitialState(): AquaSystemState {
    const species = 'Tilapia' as const;
    const stage = 'Grow-Out' as const;
    const targets = getBiologicalTargets(species, stage);
    const stageParams = STAGE_BIOMASS_PARAMS[stage];
    const expectedBiomassKg = Number(
      ((stageParams.stocking_count * stageParams.avg_fish_weight_g) / 1000).toFixed(1)
    );

    const nowIso = '2026-12-10T20:00:00Z';

    const pond1: PondState = {
      pond_id: 'POND-01',
      name: 'North Raceway 01',
      volume_m3: 450,
      biomass_kg: 3850,
      telemetry: {
        temp_c: 26.8,
        do_mg_l: 6.2,
        nh3_mg_l: 0.022,
        ph: 7.4,
        salinity_ppt: 2.1,
        lux: 6400,
        phase_loss_detected: false,
        power_kw: 4.4,
        updated_at: nowIso,
      },
      aerators: [
        {
          aerator_id: 'AER-1',
          label: 'Paddlewheel 1A',
          is_running: true,
          active_mode: 'AUTO',
          priority_tier: 5,
          manual_override_remaining_min: 0,
          phase_loss_fault: false,
          phase_loss_trip_delay_s: 15,
          daily_runtime_min: 410,
          rated_kw: 2.2,
        },
        {
          aerator_id: 'AER-2',
          label: 'Paddlewheel 1B',
          is_running: false,
          active_mode: 'AUTO',
          priority_tier: 5,
          manual_override_remaining_min: 0,
          phase_loss_fault: false,
          phase_loss_trip_delay_s: 15,
          daily_runtime_min: 285,
          rated_kw: 2.2,
        },
      ],
      feeder: {
        feeder_id: 'FDR-01',
        state: 'ON',
        hopper_kg: 245,
        hopper_capacity_kg: 300,
        low_feed_threshold_kg: 100,
        interlock_reason: null,
        last_dispense_requested_g: 2500,
        last_dispense_actual_g: 2480,
        last_dispense_ratio_pct: 99.2,
        under_dispense_fault: false,
        dispenses_today: 4,
      },
    };

    const pond2: PondState = {
      pond_id: 'POND-02',
      name: 'South Raceway 02',
      volume_m3: 420,
      biomass_kg: 3350,
      telemetry: {
        temp_c: 26.4,
        do_mg_l: 5.8,
        nh3_mg_l: 0.028,
        ph: 7.3,
        salinity_ppt: 2.0,
        lux: 5900,
        phase_loss_detected: false,
        power_kw: 3.7,
        updated_at: nowIso,
      },
      aerators: [
        {
          aerator_id: 'AER-1',
          label: 'Paddlewheel 2A',
          is_running: true,
          active_mode: 'TIMER',
          priority_tier: 3,
          manual_override_remaining_min: 0,
          phase_loss_fault: false,
          phase_loss_trip_delay_s: 15,
          daily_runtime_min: 390,
          rated_kw: 2.2,
        },
        {
          aerator_id: 'AER-2',
          label: 'Diffuser Blower 2B',
          is_running: true,
          active_mode: 'AUTO',
          priority_tier: 5,
          manual_override_remaining_min: 0,
          phase_loss_fault: false,
          phase_loss_trip_delay_s: 15,
          daily_runtime_min: 320,
          rated_kw: 1.5,
        },
      ],
      feeder: {
        feeder_id: 'FDR-02',
        state: 'ON',
        hopper_kg: 210,
        hopper_capacity_kg: 300,
        low_feed_threshold_kg: 100,
        interlock_reason: null,
        last_dispense_requested_g: 2200,
        last_dispense_actual_g: 2175,
        last_dispense_ratio_pct: 98.86,
        under_dispense_fault: false,
        dispenses_today: 3,
      },
    };

    const costLedger: OperationalCostEntry[] = [
      {
        id: 'cost-1',
        category: 'fingerlings',
        description: 'Hatchery Fingerling Stock (15,000 units)',
        amount_usd: 2250,
        timestamp: nowIso,
      },
      {
        id: 'cost-2',
        category: 'feed',
        description: 'High-Protein Floating Pellets (4.2 MT)',
        amount_usd: 5460,
        timestamp: nowIso,
      },
      {
        id: 'cost-3',
        category: 'labor',
        description: 'Pond Biosecurity & Field Operations',
        amount_usd: 1450,
        timestamp: nowIso,
      },
    ];

    const powerSamples: PowerSample[] = [
      { timestamp_min: 0, kw: 5.9 },
      { timestamp_min: 60, kw: 6.4 },
      { timestamp_min: 120, kw: 7.2 },
      { timestamp_min: 180, kw: 6.8 },
      { timestamp_min: 240, kw: 5.9 },
    ];

    const cycle = computeCycleFinancials({
      species,
      stage,
      targets,
      cycle_day: stageParams.cycle_day,
      stocking_count: stageParams.stocking_count,
      avg_fish_weight_g: stageParams.avg_fish_weight_g,
      expected_biomass_kg: expectedBiomassKg,
      tariff_per_kwh: 0.14,
      cost_ledger: costLedger,
      power_samples: powerSamples,
    });

    const initial: AquaSystemState = {
      ponds: {
        'POND-01': pond1,
        'POND-02': pond2,
      },
      cycle,
      alerts: [
        {
          id: 'alrt-1',
          pond_id: 'POND-01',
          source: 'PLC-MAIN',
          severity: 'info',
          code: 'SYS_ONLINE',
          message: 'Pond 01 telemetry nominal; 5-tier aeration matrix armed.',
          timestamp: nowIso,
        },
        {
          id: 'alrt-2',
          pond_id: 'POND-02',
          source: 'FDR-02',
          severity: 'info',
          code: 'FEED_OK',
          message: 'Scheduled feed cycle verified at 98.9% mass accuracy.',
          timestamp: nowIso,
        },
      ],
      sim_minutes: 240,
      connection_mode: 'offline_sim',
    };

    this.recomputePondDevices(initial.ponds['POND-01'], initial.cycle.targets);
    this.recomputePondDevices(initial.ponds['POND-02'], initial.cycle.targets);

    return initial;
  }

  public getState(): AquaSystemState {
    return structuredClone(this.state);
  }

  public resetState(): AquaSystemState {
    this.state = this.createInitialState();
    return this.getState();
  }

  public setAeratorMode(
    pondId: PondId,
    aeratorId: AeratorId,
    payload: AeratorModePayload
  ): AquaSystemState {
    const pond = this.state.ponds[pondId];
    if (!pond) {
      return this.getState();
    }

    const isManual =
      payload.mode === 'MANUAL_CLASSIC' || payload.mode === 'MANUAL_SMART';
    const overrideMinutes = isManual ? (payload.override_minutes ?? 120) : 0;

    pond.aerators = pond.aerators.map((aer: AeratorUnit) => {
      if (aer.aerator_id !== aeratorId) {
        return aer;
      }
      return {
        ...aer,
        active_mode: payload.mode,
        priority_tier: MODE_TO_PRIORITY_TIER[payload.mode],
        manual_override_remaining_min: overrideMinutes,
      };
    });

    this.recomputePondDevices(pond, this.state.cycle.targets);
    this.pushAlert(
      pondId,
      aeratorId,
      isManual ? 'warning' : 'info',
      'AER_MODE_SET',
      `${aeratorId} switched to ${payload.mode} (Tier ${MODE_TO_PRIORITY_TIER[payload.mode]})${
        isManual ? ` with ${overrideMinutes} min override countdown` : ''
      }.`
    );

    this.syncPowerAndFinance();
    return this.getState();
  }

  public dispenseFeeder(
    pondId: PondId,
    payload: FeederDispensePayload
  ): AquaSystemState {
    const pond = this.state.ponds[pondId];
    if (!pond) {
      return this.getState();
    }

    const targets = this.state.cycle.targets;
    const requested = Math.max(100, payload.requested_grams);

    if (pond.feeder.state === 'STOPPED') {
      this.pushAlert(
        pondId,
        pond.feeder.feeder_id,
        'critical',
        'FEED_INTERLOCK_BLOCK',
        `Dispense blocked by safety interlock: ${pond.feeder.interlock_reason ?? 'STOPPED'}.`
      );
      return this.getState();
    }

    const actual = payload.force_under_dispense
      ? Math.round(requested * 0.78)
      : payload.actual_grams !== undefined
        ? Math.max(0, payload.actual_grams)
        : requested;

    const integrity = computeDispenseIntegrity(requested, actual);
    const nextHopper = Math.max(
      0,
      Number((pond.feeder.hopper_kg - actual / 1000).toFixed(2))
    );

    pond.feeder.hopper_kg = nextHopper;
    pond.feeder.last_dispense_requested_g = requested;
    pond.feeder.last_dispense_actual_g = actual;
    pond.feeder.last_dispense_ratio_pct = integrity.ratio_pct;
    pond.feeder.under_dispense_fault = integrity.under_dispense_fault;
    pond.feeder.dispenses_today += 1;

    this.recomputePondDevices(pond, targets);

    if (integrity.under_dispense_fault) {
      this.pushAlert(
        pondId,
        pond.feeder.feeder_id,
        'critical',
        'FEED_UNDER_DISPENSE',
        `Under-dispense fault: delivered ${actual}g of ${requested}g (${integrity.ratio_pct}% < 90% threshold).`
      );
    } else {
      this.pushAlert(
        pondId,
        pond.feeder.feeder_id,
        'info',
        'FEED_DISPENSE_OK',
        `Dispense verified: ${actual}g / ${requested}g (${integrity.ratio_pct}%). Hopper at ${nextHopper.toFixed(1)} kg.`
      );
    }

    return this.getState();
  }

  public patchTelemetry(
    pondId: PondId,
    payload: TelemetryPatchPayload
  ): AquaSystemState {
    const pond = this.state.ponds[pondId];
    if (!pond) {
      return this.getState();
    }

    const prevFeederState = pond.feeder.state;
    const prevPhaseLoss = pond.telemetry.phase_loss_detected;

    if (payload.temp_c !== undefined) pond.telemetry.temp_c = payload.temp_c;
    if (payload.do_mg_l !== undefined) pond.telemetry.do_mg_l = payload.do_mg_l;
    if (payload.nh3_mg_l !== undefined) pond.telemetry.nh3_mg_l = payload.nh3_mg_l;
    if (payload.ph !== undefined) pond.telemetry.ph = payload.ph;
    if (payload.salinity_ppt !== undefined) {
      pond.telemetry.salinity_ppt = payload.salinity_ppt;
    }
    if (payload.ec_ms_cm !== undefined) {
      pond.telemetry.ec_ms_cm = payload.ec_ms_cm;
    }
    if (payload.lux !== undefined) pond.telemetry.lux = payload.lux;
    if (payload.sensor_valid !== undefined) {
      pond.telemetry.sensor_valid = payload.sensor_valid;
    }
    if (payload.phase_loss_detected !== undefined) {
      pond.telemetry.phase_loss_detected = payload.phase_loss_detected;
    }
    if (payload.hopper_kg !== undefined) {
      pond.feeder.hopper_kg = Math.max(0, payload.hopper_kg);
    }
    if (payload.power_kw !== undefined) {
      pond.telemetry.power_kw = Math.max(0, payload.power_kw);
    }

    // Clear calibration error only when explicitly restoring nominal conditions
    if (
      payload.do_mg_l !== undefined &&
      payload.nh3_mg_l !== undefined &&
      payload.phase_loss_detected === false
    ) {
      pond.feeder.under_dispense_fault = false;
    }

    pond.telemetry.updated_at = this.currentTimestampIso();
    this.recomputePondDevices(pond, this.state.cycle.targets);

    if (pond.telemetry.phase_loss_detected && !prevPhaseLoss) {
      this.pushAlert(
        pondId,
        '3PH-RELAY',
        'critical',
        'PHASE_LOSS_15S',
        '3-Phase power loss detected: 15s trip timer engaged, aerators de-energized.'
      );
    }

    if (pond.feeder.state === 'STOPPED' && prevFeederState !== 'STOPPED') {
      this.pushAlert(
        pondId,
        pond.feeder.feeder_id,
        'critical',
        'FEED_INTERLOCK_TRIP',
        `Feeder safety state -> STOPPED (${pond.feeder.interlock_reason ?? 'Interlock'}).`
      );
    } else if (pond.feeder.state === 'ON' && prevFeederState !== 'ON') {
      this.pushAlert(
        pondId,
        pond.feeder.feeder_id,
        'info',
        'FEED_INTERLOCK_CLEAR',
        'Safety interlock cleared; feeder returned to ON.'
      );
    }

    this.syncPowerAndFinance();
    return this.getState();
  }

  public setCycleStage(payload: CycleStagePayload): AquaSystemState {
    const targets = getBiologicalTargets(payload.species, payload.stage);
    const params = STAGE_BIOMASS_PARAMS[payload.stage];
    const expectedBiomassKg = Number(
      ((params.stocking_count * params.avg_fish_weight_g) / 1000).toFixed(1)
    );

    this.state.cycle = computeCycleFinancials({
      species: payload.species,
      stage: payload.stage,
      targets,
      cycle_day: params.cycle_day,
      stocking_count: params.stocking_count,
      avg_fish_weight_g: params.avg_fish_weight_g,
      expected_biomass_kg: expectedBiomassKg,
      tariff_per_kwh: this.state.cycle.tariff_per_kwh,
      cost_ledger: this.state.cycle.cost_ledger,
      power_samples: this.state.cycle.power_samples,
    });

    (Object.keys(this.state.ponds) as PondId[]).forEach((pid) => {
      this.recomputePondDevices(this.state.ponds[pid], targets);
    });

    this.pushAlert(
      'CYCLE',
      'BIO-PRESET',
      'info',
      'STAGE_PRESET_CHANGED',
      `Biological profile set to ${payload.species} (${payload.stage}). DO min ${targets.do_min_mg_l} mg/L, NH3 max ${targets.nh3_max_mg_l} mg/L.`
    );

    this.syncPowerAndFinance();
    return this.getState();
  }

  public addCycleCost(payload: CycleCostPayload): AquaSystemState {
    const amount = Number(Math.max(0, payload.amount_usd).toFixed(2));
    if (amount <= 0) {
      return this.getState();
    }

    this.costSeq += 1;
    const entry: OperationalCostEntry = {
      id: `cost-${this.costSeq}`,
      category: payload.category,
      description: payload.description.trim() || `${payload.category} expense`,
      amount_usd: amount,
      timestamp: this.currentTimestampIso(),
    };

    const nextLedger = [...this.state.cycle.cost_ledger, entry];
    this.state.cycle = computeCycleFinancials({
      species: this.state.cycle.species,
      stage: this.state.cycle.stage,
      targets: this.state.cycle.targets,
      cycle_day: this.state.cycle.cycle_day,
      stocking_count: this.state.cycle.stocking_count,
      avg_fish_weight_g: this.state.cycle.avg_fish_weight_g,
      expected_biomass_kg: this.state.cycle.expected_biomass_kg,
      tariff_per_kwh: this.state.cycle.tariff_per_kwh,
      cost_ledger: nextLedger,
      power_samples: this.state.cycle.power_samples,
    });

    this.pushAlert(
      'CYCLE',
      'ECON-LEDGER',
      'info',
      'COST_POSTED',
      `Added ${payload.category} cost ($${amount.toFixed(2)}): ${entry.description}.`
    );

    return this.getState();
  }

  public stepSimulator(minutes = 15): AquaSystemState {
    const dt = Math.max(1, minutes);
    this.state.sim_minutes += dt;
    const targets = this.state.cycle.targets;

    (Object.keys(this.state.ponds) as PondId[]).forEach((pid) => {
      const pond = this.state.ponds[pid];
      pond.aerators = pond.aerators.map((aer) => {
        let nextMode = aer.active_mode;
        let nextTier = aer.priority_tier;
        let nextRemaining = aer.manual_override_remaining_min;

        if (
          (aer.active_mode === 'MANUAL_CLASSIC' ||
            aer.active_mode === 'MANUAL_SMART') &&
          nextRemaining > 0
        ) {
          nextRemaining = Math.max(0, nextRemaining - dt);
          if (nextRemaining === 0) {
            nextMode = 'AUTO';
            nextTier = MODE_TO_PRIORITY_TIER.AUTO;
            this.pushAlert(
              pid,
              aer.aerator_id,
              'info',
              'OVERRIDE_EXPIRED',
              `${aer.aerator_id} 120-min manual override elapsed; reverted to AUTO.`
            );
          }
        }

        return {
          ...aer,
          active_mode: nextMode,
          priority_tier: nextTier,
          manual_override_remaining_min: nextRemaining,
          daily_runtime_min: aer.is_running
            ? aer.daily_runtime_min + dt
            : aer.daily_runtime_min,
        };
      });

      this.recomputePondDevices(pond, targets);
    });

    this.syncPowerAndFinance(true);
    return this.getState();
  }

  private recomputePondDevices(
    pond: PondState,
    targets: AquaSystemState['cycle']['targets']
  ): void {
    const phaseLoss = pond.telemetry.phase_loss_detected;
    let totalKw = 0.25; // baseline instrumentation & PLC load

    pond.aerators = pond.aerators.map((aer) => {
      const running = evaluateAeratorOutput(
        aer.active_mode,
        pond.telemetry,
        targets,
        phaseLoss,
        true
      );
      if (running) {
        totalKw += aer.rated_kw;
      }
      return {
        ...aer,
        phase_loss_fault: phaseLoss,
        is_running: running,
      };
    });

    pond.telemetry.power_kw = Number(totalKw.toFixed(2));

    const interlock = evaluateFeederInterlock(
      pond.telemetry,
      targets,
      pond.feeder.hopper_kg,
      pond.feeder.under_dispense_fault,
      pond.feeder.low_feed_threshold_kg
    );
    pond.feeder.state = interlock.state;
    pond.feeder.interlock_reason = interlock.reason;
  }

  private syncPowerAndFinance(appendSample = false): void {
    const totalKw = Number(
      (
        this.state.ponds['POND-01'].telemetry.power_kw +
        this.state.ponds['POND-02'].telemetry.power_kw
      ).toFixed(2)
    );

    const samples = [...this.state.cycle.power_samples];
    const last = samples[samples.length - 1];
    if (appendSample || !last || this.state.sim_minutes > last.timestamp_min) {
      samples.push({ timestamp_min: this.state.sim_minutes, kw: totalKw });
    } else {
      samples[samples.length - 1] = {
        timestamp_min: last.timestamp_min,
        kw: totalKw,
      };
    }

    this.state.cycle = computeCycleFinancials({
      species: this.state.cycle.species,
      stage: this.state.cycle.stage,
      targets: this.state.cycle.targets,
      cycle_day: this.state.cycle.cycle_day,
      stocking_count: this.state.cycle.stocking_count,
      avg_fish_weight_g: this.state.cycle.avg_fish_weight_g,
      expected_biomass_kg: this.state.cycle.expected_biomass_kg,
      tariff_per_kwh: this.state.cycle.tariff_per_kwh,
      cost_ledger: this.state.cycle.cost_ledger,
      power_samples: samples.slice(-48),
    });
  }

  private pushAlert(
    pondId: PondId | 'CYCLE',
    source: string,
    severity: AlertSeverity,
    code: string,
    message: string
  ): void {
    this.alertSeq += 1;
    const alert: AquaAlert = {
      id: `alrt-${this.alertSeq}`,
      pond_id: pondId,
      source,
      severity,
      code,
      message,
      timestamp: this.currentTimestampIso(),
    };
    this.state.alerts = [alert, ...this.state.alerts].slice(0, 40);
  }

  private currentTimestampIso(): string {
    const baseMs = Date.parse('2026-12-10T20:00:00Z');
    return new Date(baseMs + this.state.sim_minutes * 60_000).toISOString();
  }
}

export const defaultAquaSimulator = new AquaOfflineSimulator();
