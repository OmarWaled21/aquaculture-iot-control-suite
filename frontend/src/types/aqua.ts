export type AquacultureSpecies = 'Tilapia' | 'Sea Bass';

export type BiologicalStage = 'Fingerling' | 'Juvenile' | 'Grow-Out';

export type AeratorMode =
  | 'MANUAL_CLASSIC'
  | 'MANUAL_SMART'
  | 'TIMER'
  | 'LUX'
  | 'AUTO';

export type FeederState = 'OFF' | 'ON' | 'STOPPED' | 'ERROR';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type CostCategory =
  | 'feed'
  | 'energy'
  | 'fingerlings'
  | 'labor'
  | 'maintenance';

export type PondId = 'POND-01' | 'POND-02';
export type AeratorId = 'AER-1' | 'AER-2';

// --- 1:1 FastAPI Backend Pydantic & WebSocket Contracts (backend/app/schemas/aqua.py & routes/ws.py) ---

export type BackendAlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface BackendHealthResponse {
  status: string;
  service: string;
}

export interface BackendWaterQualityTelemetry {
  dissolved_oxygen_mg_l: number;
  ammonia_mg_l: number;
  temperature_c: number;
  ph: number;
  ec_ms_cm: number;
  lux: number;
  sensor_valid: boolean;
}

export interface BackendAeratorState {
  aerator_id: string;
  pond_id: string;
  mode: AeratorMode;
  active_mode: AeratorMode;
  relay_on: boolean;
  ac_detected: boolean;
  is_on: boolean;
  ac_fault_injected: boolean;
  rated_power_watts: number;
  power_watts: number;
  daily_runtime_seconds: number;
  manual_elapsed_seconds: number;
  manual_timeout_seconds: number;
  phase_loss_elapsed_seconds: number;
  phase_loss_threshold_seconds: number;
  phase_loss_fault: boolean;
  timer_start_minute: number;
  timer_end_minute: number;
  current_minute_of_day: number;
  day_clock_seconds: number;
  lux_on_threshold: number;
  lux_off_threshold: number;
}

export interface BackendFeederStatus {
  state: FeederState;
  food_weight_kg: number;
  weight_threshold_kg: number;
  manual_override: boolean;
  dispense_fault: boolean;
  last_target_kg: number;
  last_actual_kg: number;
  total_dispensed_kg: number;
  fault_reason: string | null;
}

export interface BackendFertigationStatus {
  ec_dosing_active: boolean;
  ph_dosing_active: boolean;
  ec_target_min: number;
  ec_target_max: number;
  ph_target_min: number;
  ph_target_max: number;
  pulse_duration_seconds: number;
  cooldown_seconds: number;
  cooldown_remaining_seconds: number;
  pulse_elapsed_seconds: number;
  total_pulses: number;
  safety_cutoff: boolean;
  cutoff_reason: string | null;
}

export interface BackendPondState {
  pond_id: string;
  name: string;
  volume_m3: number;
  telemetry: BackendWaterQualityTelemetry;
  aerators: BackendAeratorState[];
  feeder: BackendFeederStatus;
  fertigation: BackendFertigationStatus;
  water_quality_safe: boolean;
  energy_kwh: number;
  current_power_watts: number;
  electricity_cost: number;
}

export interface BackendBiologicalPreset {
  species: AquacultureSpecies;
  growth_stage: BiologicalStage;
  do_min_mg_l: number;
  do_target_mg_l: number;
  nh3_max_mg_l: number;
  nh3_safe_mg_l: number;
  temp_min_c: number;
  temp_max_c: number;
  ph_min: number;
  ph_max: number;
  ec_min_ms_cm: number;
  ec_max_ms_cm: number;
  feeding_rate_pct_bw: number;
  target_weight_g: number;
  market_price_per_kg: number;
}

export interface BackendCostEntrySchema {
  id: number;
  category: string;
  amount: number;
  description: string;
  created_at: string;
}

export interface BackendEconomicsSummary {
  total_kwh: number;
  electricity_cost: number;
  operational_costs_total: number;
  total_cost: number;
  expected_biomass_kg: number;
  projected_revenue: number;
  projected_profit: number;
  cost_per_kg: number;
  roi_pct: number;
  break_even_weight_kg: number;
  cost_breakdown: Record<string, number>;
}

export interface BackendCycleState {
  cycle_id: string;
  species: AquacultureSpecies;
  growth_stage: BiologicalStage;
  days_elapsed: number;
  cycle_week: number;
  fingerlings_count: number;
  mortality_pct: number;
  target_weight_g: number;
  market_price_per_kg: number;
  presets: BackendBiologicalPreset;
  economics: BackendEconomicsSummary;
  costs: BackendCostEntrySchema[];
}

export interface BackendAlertItem {
  id: string;
  pond_id: string | null;
  source: string;
  severity: BackendAlertSeverity;
  code: string;
  message: string;
  timestamp: string;
}

export interface BackendAquaSnapshot {
  timestamp: string;
  simulation_seconds: number;
  cycle: BackendCycleState;
  ponds: BackendPondState[];
  alerts: BackendAlertItem[];
}

export interface BackendAeratorModeRequest {
  mode: AeratorMode;
  is_on?: boolean | null;
  timer_start_minute?: number | null;
  timer_end_minute?: number | null;
}

export interface BackendFeederDispenseRequest {
  target_kg: number;
  actual_kg?: number | null;
  manual_override?: boolean;
}

export interface BackendTelemetryUpdateRequest {
  dissolved_oxygen_mg_l?: number | null;
  ammonia_mg_l?: number | null;
  temperature_c?: number | null;
  ph?: number | null;
  ec_ms_cm?: number | null;
  lux?: number | null;
  sensor_valid?: boolean | null;
  food_weight_kg?: number | null;
  current_minute_of_day?: number | null;
  ac_detected?: boolean | null;
  aerator_ac_detected?: Record<string, boolean> | null;
  aerator_relay_on?: Record<string, boolean> | null;
}

export interface BackendCycleStageRequest {
  species: string;
  growth_stage: string;
}

export interface BackendCostCreateRequest {
  category: string;
  amount: number;
  description: string;
}

export interface BackendSimulatorStepRequest {
  seconds: number;
}

export type BackendWsMessage =
  | { type: 'telemetry'; data: BackendAquaSnapshot }
  | { type: 'pong' }
  | { type: 'error'; detail: string };

export type BackendWsCommand =
  | { action: 'ping' }
  | { action: 'snapshot' }
  | { action: 'tick'; seconds?: number };

// --- Frontend Domain View Models ---

export interface BiologicalTargets {
  species: AquacultureSpecies;
  stage: BiologicalStage;
  temp_min_c: number;
  temp_max_c: number;
  do_min_mg_l: number;
  do_target_mg_l: number;
  nh3_max_mg_l: number;
  nh3_safe_mg_l?: number;
  ph_min: number;
  ph_max: number;
  salinity_min_ppt: number;
  salinity_max_ppt: number;
  ec_min_ms_cm?: number;
  ec_max_ms_cm?: number;
  lux_threshold: number;
  feed_rate_pct_biomass: number;
  expected_fcr: number;
  market_price_per_kg: number;
}

export interface PondTelemetry {
  temp_c: number;
  do_mg_l: number;
  nh3_mg_l: number;
  ph: number;
  salinity_ppt: number;
  ec_ms_cm?: number;
  lux: number;
  sensor_valid?: boolean;
  phase_loss_detected: boolean;
  power_kw: number;
  updated_at: string;
}

export interface AeratorUnit {
  aerator_id: AeratorId;
  label: string;
  is_running: boolean;
  active_mode: AeratorMode;
  commanded_mode?: AeratorMode;
  relay_on?: boolean;
  ac_detected?: boolean;
  priority_tier: number;
  manual_override_remaining_min: number;
  phase_loss_fault: boolean;
  phase_loss_trip_delay_s: number;
  daily_runtime_min: number;
  rated_kw: number;
}

export interface FeederUnit {
  feeder_id: string;
  state: FeederState;
  hopper_kg: number;
  hopper_capacity_kg: number;
  low_feed_threshold_kg: number;
  interlock_reason: string | null;
  last_dispense_requested_g: number;
  last_dispense_actual_g: number;
  last_dispense_ratio_pct: number;
  under_dispense_fault: boolean;
  dispenses_today: number;
  manual_override?: boolean;
  total_dispensed_kg?: number;
}

export interface FertigationUnit {
  ec_dosing_active: boolean;
  ph_dosing_active: boolean;
  ec_target_min: number;
  ec_target_max: number;
  ph_target_min: number;
  ph_target_max: number;
  cooldown_remaining_seconds: number;
  total_pulses: number;
  safety_cutoff: boolean;
  cutoff_reason: string | null;
}

export interface PondState {
  pond_id: PondId;
  name: string;
  volume_m3: number;
  biomass_kg: number;
  telemetry: PondTelemetry;
  aerators: AeratorUnit[];
  feeder: FeederUnit;
  fertigation?: FertigationUnit;
  water_quality_safe?: boolean;
  energy_kwh?: number;
  electricity_cost?: number;
}

export interface OperationalCostEntry {
  id: string;
  category: CostCategory | string;
  description: string;
  amount_usd: number;
  timestamp: string;
}

export interface PowerSample {
  timestamp_min: number;
  kw: number;
}

export interface CycleEconomics {
  species: AquacultureSpecies;
  stage: BiologicalStage;
  targets: BiologicalTargets;
  cycle_day: number;
  cycle_week?: number;
  stocking_count: number;
  avg_fish_weight_g: number;
  expected_biomass_kg: number;
  energy_kwh: number;
  tariff_per_kwh: number;
  energy_cost_usd: number;
  operational_costs_usd: number;
  total_cost_usd: number;
  cost_per_kg: number;
  projected_revenue_usd: number;
  projected_profit_usd: number;
  roi_pct: number;
  break_even_weight_kg: number;
  cost_ledger: OperationalCostEntry[];
  power_samples: PowerSample[];
}

export interface AquaAlert {
  id: string;
  pond_id: PondId | 'CYCLE' | string;
  source: string;
  severity: AlertSeverity;
  code: string;
  message: string;
  timestamp: string;
}

export interface AquaSystemState {
  ponds: Record<PondId, PondState>;
  cycle: CycleEconomics;
  alerts: AquaAlert[];
  sim_minutes: number;
  simulation_seconds?: number;
  connection_mode: 'live' | 'offline_sim';
}

export interface TelemetryPatchPayload {
  temp_c?: number;
  do_mg_l?: number;
  nh3_mg_l?: number;
  ph?: number;
  salinity_ppt?: number;
  ec_ms_cm?: number;
  lux?: number;
  sensor_valid?: boolean;
  phase_loss_detected?: boolean;
  hopper_kg?: number;
  power_kw?: number;
  current_minute_of_day?: number;
  aerator_ac_detected?: Record<string, boolean>;
  aerator_relay_on?: Record<string, boolean>;
}

export interface AeratorModePayload {
  mode: AeratorMode;
  override_minutes?: number;
  is_on?: boolean;
  timer_start_minute?: number;
  timer_end_minute?: number;
}

export interface FeederDispensePayload {
  requested_grams: number;
  actual_grams?: number;
  force_under_dispense?: boolean;
  target_kg?: number;
  actual_kg?: number;
  manual_override?: boolean;
}

export interface CycleStagePayload {
  species: AquacultureSpecies;
  stage: BiologicalStage;
}

export interface CycleCostPayload {
  category: CostCategory;
  description: string;
  amount_usd: number;
}

export interface SimulatorStepPayload {
  minutes?: number;
  seconds?: number;
}
