'use client';

import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Droplets,
  FlaskConical,
  Gauge,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Thermometer,
  Waves,
  ZapOff,
} from 'lucide-react';
import type {
  BiologicalTargets,
  PondId,
  PondState,
  TelemetryPatchPayload,
} from '@/types/aqua';

export interface PondTelemetryPanelProps {
  ponds: Record<PondId, PondState>;
  selectedPondId: PondId;
  onSelectPond: (pondId: PondId) => void;
  targets: BiologicalTargets;
  onInjectCondition: (payload: TelemetryPatchPayload) => void | Promise<void>;
  onRestoreNominal: () => void | Promise<void>;
  isBusy?: boolean;
}

type MetricStatus = 'nominal' | 'warning' | 'critical';

interface WaterCardModel {
  key: string;
  label: string;
  value: string;
  target: string;
  status: MetricStatus;
  icon: React.ReactNode;
}

const STATUS_STYLES: Record<MetricStatus, string> = {
  nominal: 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  critical: 'border-rose-500/50 bg-rose-500/10 text-rose-300',
};

const STATUS_BADGE: Record<MetricStatus, string> = {
  nominal: 'NOMINAL',
  warning: 'WATCH',
  critical: 'BREACH',
};

export function PondTelemetryPanel({
  ponds,
  selectedPondId,
  onSelectPond,
  targets,
  onInjectCondition,
  onRestoreNominal,
  isBusy = false,
}: PondTelemetryPanelProps) {
  const pondIds = Object.keys(ponds) as PondId[];
  const pond = ponds[selectedPondId] ?? ponds[pondIds[0]];
  if (!pond) {
    return null;
  }
  const t = pond.telemetry;
  const isEcMode =
    t.ec_ms_cm !== undefined &&
    targets.ec_min_ms_cm !== undefined &&
    targets.ec_max_ms_cm !== undefined;

  const tempStatus: MetricStatus =
    t.temp_c < targets.temp_min_c || t.temp_c > targets.temp_max_c
      ? 'critical'
      : 'nominal';

  const doStatus: MetricStatus =
    t.do_mg_l < targets.do_min_mg_l
      ? 'critical'
      : t.do_mg_l < targets.do_target_mg_l
        ? 'warning'
        : 'nominal';

  const nh3Status: MetricStatus =
    t.nh3_mg_l > targets.nh3_max_mg_l
      ? 'critical'
      : t.nh3_mg_l > targets.nh3_max_mg_l * 0.8
        ? 'warning'
        : 'nominal';

  const phStatus: MetricStatus =
    t.ph < targets.ph_min || t.ph > targets.ph_max ? 'critical' : 'nominal';

  const ecOrSalinityValue = isEcMode
    ? (t.ec_ms_cm ?? t.salinity_ppt)
    : t.salinity_ppt;
  const ecOrSalinityMin = isEcMode
    ? (targets.ec_min_ms_cm ?? targets.salinity_min_ppt)
    : targets.salinity_min_ppt;
  const ecOrSalinityMax = isEcMode
    ? (targets.ec_max_ms_cm ?? targets.salinity_max_ppt)
    : targets.salinity_max_ppt;

  const salinityStatus: MetricStatus =
    ecOrSalinityValue < ecOrSalinityMin || ecOrSalinityValue > ecOrSalinityMax
      ? 'critical'
      : 'nominal';

  const luxStatus: MetricStatus =
    t.lux < targets.lux_threshold ? 'warning' : 'nominal';

  const cards: WaterCardModel[] = [
    {
      key: 'temp',
      label: 'Water Temp',
      value: `${t.temp_c.toFixed(1)} °C`,
      target: `Target ${targets.temp_min_c}-${targets.temp_max_c} °C`,
      status: tempStatus,
      icon: <Thermometer className="h-4 w-4 text-cyan-400" aria-hidden="true" />,
    },
    {
      key: 'do',
      label: 'Dissolved O2',
      value: `${t.do_mg_l.toFixed(2)} mg/L`,
      target: `Min ${targets.do_min_mg_l.toFixed(1)} / Goal ${targets.do_target_mg_l.toFixed(1)} mg/L`,
      status: doStatus,
      icon: <Droplets className="h-4 w-4 text-sky-400" aria-hidden="true" />,
    },
    {
      key: 'nh3',
      label: 'Unionized NH3',
      value: `${t.nh3_mg_l.toFixed(3)} mg/L`,
      target: `Max <= ${targets.nh3_max_mg_l.toFixed(3)} mg/L`,
      status: nh3Status,
      icon: <FlaskConical className="h-4 w-4 text-amber-400" aria-hidden="true" />,
    },
    {
      key: 'ph',
      label: 'pH Level',
      value: `${t.ph.toFixed(2)} pH`,
      target: `Target ${targets.ph_min.toFixed(1)}-${targets.ph_max.toFixed(1)}`,
      status: phStatus,
      icon: <Gauge className="h-4 w-4 text-indigo-400" aria-hidden="true" />,
    },
    {
      key: 'salinity',
      label: isEcMode ? 'EC Level' : 'Salinity',
      value: isEcMode
        ? `${ecOrSalinityValue.toFixed(2)} mS/cm`
        : `${ecOrSalinityValue.toFixed(1)} ppt`,
      target: isEcMode
        ? `Target ${ecOrSalinityMin}-${ecOrSalinityMax} mS/cm`
        : `Target ${ecOrSalinityMin}-${ecOrSalinityMax} ppt`,
      status: salinityStatus,
      icon: <Waves className="h-4 w-4 text-teal-400" aria-hidden="true" />,
    },
    {
      key: 'lux',
      label: 'Solar LUX',
      value: `${Math.round(t.lux)} lx`,
      target: `LUX Trigger < ${targets.lux_threshold} lx`,
      status: luxStatus,
      icon: <Sun className="h-4 w-4 text-yellow-400" aria-hidden="true" />,
    },
  ];

  const lowDoTarget = Number(Math.max(2.1, targets.do_min_mg_l - 1.5).toFixed(2));
  const highNh3Target = Number((targets.nh3_max_mg_l * 2.5).toFixed(3));

  return (
    <section
      aria-label="Pond Water Quality Telemetry"
      className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-cyan-400" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-tight text-slate-100">
              Pond Telemetry & Fault Injection
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Active Bio-Profile: {targets.species} ({targets.stage}) | Volume{' '}
            {pond.volume_m3} m3 | Biomass {pond.biomass_kg.toLocaleString()} kg
          </p>
        </div>

        <div className="flex items-center gap-2" role="group" aria-label="Pond selector">
          {pondIds.map((pid) => {
            const active = pid === pond.pond_id;
            return (
              <button
                key={pid}
                type="button"
                onClick={() => onSelectPond(pid)}
                aria-pressed={active}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600'
                }`}
              >
                {pid}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <div
            key={card.key}
            data-testid={`telemetry-card-${card.key}`}
            className={`rounded-lg border p-3.5 transition ${STATUS_STYLES[card.status]}`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                {card.icon}
                <span>{card.label}</span>
              </div>
              <span className="rounded bg-slate-950/60 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider">
                {STATUS_BADGE[card.status]}
              </span>
            </div>
            <div className="mt-2 font-mono text-xl font-bold text-slate-100">
              {card.value}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">{card.target}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
          <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <span>Condition & Fault Injection:</span>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onInjectCondition({ do_mg_l: lowDoTarget })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Droplets className="h-3.5 w-3.5" aria-hidden="true" />
            Low DO
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onInjectCondition({ nh3_mg_l: highNh3Target })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            High NH3
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onInjectCondition({ phase_loss_detected: true })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <ZapOff className="h-3.5 w-3.5" aria-hidden="true" />
            Phase-Loss Fault
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onInjectCondition({ hopper_kg: 65 })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Low Feed
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onInjectCondition({ sensor_valid: false })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Sensor Fault
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onRestoreNominal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Restore Nominal
          </button>
        </div>
      </div>

      {(t.sensor_valid !== undefined || pond.fertigation) && (
        <div
          data-testid="fertigation-status-bar"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px]"
        >
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${
              t.sensor_valid === false ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {t.sensor_valid === false ? (
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {t.sensor_valid === false
              ? 'Probe Sensor Invalid (Fertigation & Feeder Cutoff Active)'
              : 'Probe Telemetry Valid'}
          </span>
          {pond.fertigation && (
            <span className="font-mono text-slate-400">
              Fertigation: EC {pond.fertigation.ec_dosing_active ? 'DOSING' : 'IDLE'} | pH{' '}
              {pond.fertigation.ph_dosing_active ? 'DOSING' : 'IDLE'} | Pulses:{' '}
              {pond.fertigation.total_pulses} | Cooldown:{' '}
              {pond.fertigation.cooldown_remaining_seconds.toFixed(0)}s
            </span>
          )}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          Telemetry Timestamp: {t.updated_at}
        </span>
        <span className="font-mono">Pond Draw: {t.power_kw.toFixed(2)} kW</span>
      </div>
    </section>
  );
}
