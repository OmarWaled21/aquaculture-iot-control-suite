'use client';

import React from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  Container,
  Play,
  Power,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { FeederState, FeederUnit, PondId } from '@/types/aqua';

export interface FeederSafetyPanelProps {
  pondId: PondId;
  feeder: FeederUnit;
  onDispenseTest: (
    requestedGrams: number,
    forceUnderDispense: boolean
  ) => void | Promise<void>;
  isBusy?: boolean;
}

const FEEDER_STATE_BADGE: Record<FeederState, string> = {
  ON: 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200',
  OFF: 'border-slate-600 bg-slate-800 text-slate-300',
  STOPPED: 'border-amber-500/50 bg-amber-500/20 text-amber-200',
  ERROR: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
};

export function FeederSafetyPanel({
  pondId,
  feeder,
  onDispenseTest,
  isBusy = false,
}: FeederSafetyPanelProps) {
  const hopperPct = Math.min(
    100,
    Math.max(0, (feeder.hopper_kg / feeder.hopper_capacity_kg) * 100)
  );
  const thresholdPct = Math.min(
    100,
    (feeder.low_feed_threshold_kg / feeder.hopper_capacity_kg) * 100
  );
  const belowThreshold = feeder.hopper_kg < feeder.low_feed_threshold_kg;

  return (
    <section
      aria-label="Fish Feeder Safety Interlock Panel"
      className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Container className="h-5 w-5 text-cyan-400" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-tight text-slate-100">
              Feeder Safety &amp; Calibration ({pondId})
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Unit {feeder.feeder_id} | 100 kg Reserve Threshold | &lt;90% Mass Delivery Fault Guard
          </p>
        </div>

        <span
          data-testid="feeder-state-badge"
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-bold tracking-wider ${
            FEEDER_STATE_BADGE[feeder.state]
          }`}
        >
          {feeder.state === 'ON' && (
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {feeder.state === 'OFF' && (
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {feeder.state === 'STOPPED' && (
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {feeder.state === 'ERROR' && (
            <AlertOctagon className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>STATE: {feeder.state}</span>
        </span>
      </div>

      {/* Hopper Weight Bar */}
      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-slate-300">Feed Hopper Level</span>
          <span
            className={`font-mono font-bold ${
              belowThreshold ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {feeder.hopper_kg.toFixed(1)} kg / {feeder.hopper_capacity_kg} kg (
            {feeder.low_feed_threshold_kg} kg min)
          </span>
        </div>

        <div className="relative mt-2.5 h-3 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full transition-all ${
              belowThreshold ? 'bg-rose-500' : 'bg-cyan-400'
            }`}
            style={{ width: `${hopperPct}%` }}
          />
          <div
            title={`${feeder.low_feed_threshold_kg} kg interlock threshold`}
            className="absolute top-0 bottom-0 w-0.5 bg-amber-300"
            style={{ left: `${thresholdPct}%` }}
          />
        </div>
        <div className="mt-1.5 flex justify-between text-[11px] text-slate-400">
          <span>0 kg</span>
          <span>100 kg Interlock Threshold</span>
          <span>{feeder.hopper_capacity_kg} kg</span>
        </div>
      </div>

      {/* Interlock Reason Banner */}
      <div
        data-testid="feeder-interlock-reason"
        className={`mt-3 rounded-lg border p-3 text-xs ${
          feeder.interlock_reason
            ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
        }`}
      >
        <div className="flex items-center gap-2 font-medium">
          {feeder.interlock_reason ? (
            <>
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Interlock Active: {feeder.interlock_reason}</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Water-quality &amp; hopper safety interlocks clear. Ready for scheduled feeding.
              </span>
            </>
          )}
        </div>
      </div>

      {/* Last Dispense Telemetry & Dispense Test Controls */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
          <div className="text-slate-400">Last Dispense Integrity</div>
          <div className="mt-1 font-mono text-sm font-bold text-slate-100">
            {feeder.last_dispense_actual_g}g / {feeder.last_dispense_requested_g}g (
            {feeder.last_dispense_ratio_pct.toFixed(1)}%)
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Cycles Today: {feeder.dispenses_today} |{' '}
            {feeder.under_dispense_fault ? 'Calibration Fault (<90%)' : 'Mass Verified'}
          </div>
        </div>

        <div className="flex flex-col justify-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onDispenseTest(2500, false)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Dispense Test (Nominal)
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onDispenseTest(2500, true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
          >
            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            Under-Dispense Fault (&lt;90%)
          </button>
        </div>
      </div>
    </section>
  );
}
