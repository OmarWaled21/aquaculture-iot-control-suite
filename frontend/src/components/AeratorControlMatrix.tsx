'use client';

import React from 'react';
import {
  Clock,
  Fan,
  Layers,
  Power,
  ShieldAlert,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import type { AeratorId, AeratorMode, AeratorUnit, PondId } from '@/types/aqua';
import { AERATOR_PRIORITY_STACK } from '@/utils/economics';

export interface AeratorControlMatrixProps {
  pondId: PondId;
  aerators: AeratorUnit[];
  onSetMode: (aeratorId: AeratorId, mode: AeratorMode) => void | Promise<void>;
  isBusy?: boolean;
}

function formatRuntime(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hrs}h ${mins}m (${minutes} min)`;
}

export function AeratorControlMatrix({
  pondId,
  aerators,
  onSetMode,
  isBusy = false,
}: AeratorControlMatrixProps) {
  return (
    <section
      aria-label="Dual Aerator Priority Control Matrix"
      className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Fan className="h-5 w-5 text-cyan-400" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-tight text-slate-100">
              Dual Aerator Control Matrix ({pondId})
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            5-Tier Arbitration Stack with 120 min Manual Override &amp; 15s Phase-Loss Protection
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-xs text-slate-300">
          <Layers className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
          <span>5-Tier Priority Stack</span>
        </div>
      </div>

      {/* Priority Stack Legend */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {AERATOR_PRIORITY_STACK.map((item) => (
          <div
            key={item.mode}
            className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2"
          >
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
              <span>Tier {item.tier}</span>
              <span>{item.mode}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">{item.description}</div>
          </div>
        ))}
      </div>

      {/* Dual Aerator Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {aerators.map((aer) => {
          const isManual =
            aer.active_mode === 'MANUAL_CLASSIC' ||
            aer.active_mode === 'MANUAL_SMART';

          return (
            <article
              key={aer.aerator_id}
              data-testid={`aerator-card-${aer.aerator_id}`}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-100">
                      {aer.aerator_id}
                    </span>
                    <span className="text-xs text-slate-400">{aer.label}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        aer.is_running
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      <Power className="h-3 w-3" aria-hidden="true" />
                      {aer.is_running ? 'RUNNING' : 'IDLE'}
                    </span>

                    <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-300">
                      Tier {aer.priority_tier}: {aer.active_mode}
                    </span>
                    {aer.relay_on !== undefined && aer.ac_detected !== undefined && (
                      <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                        Relay {aer.relay_on ? 'ON' : 'OFF'} / AC {aer.ac_detected ? 'OK' : 'NONE'}
                      </span>
                    )}
                  </div>
                </div>

                {/* 15s Phase-Loss Fault Badge */}
                <span
                  data-testid={`phase-badge-${aer.aerator_id}`}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    aer.phase_loss_fault
                      ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {aer.phase_loss_fault ? (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      {aer.phase_loss_trip_delay_s}s Phase-Loss Trip
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      {aer.phase_loss_trip_delay_s}s Phase Guard OK
                    </>
                  )}
                </span>
              </div>

              {/* Counters */}
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Timer className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span>Manual Override</span>
                  </div>
                  <div className="mt-1 font-mono font-semibold text-slate-100">
                    {isManual
                      ? `${aer.manual_override_remaining_min} min / 120 min`
                      : 'Inactive (0 min)'}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Clock className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>Daily Runtime</span>
                  </div>
                  <div className="mt-1 font-mono font-semibold text-slate-100">
                    {formatRuntime(aer.daily_runtime_min)}
                  </div>
                </div>
              </div>

              {/* 5-Tier Mode Switcher */}
              <div className="mt-3">
                <div className="mb-1.5 text-[11px] font-medium text-slate-400">
                  Select Control Mode ({aer.aerator_id}):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {AERATOR_PRIORITY_STACK.map((item) => {
                    const selected = aer.active_mode === item.mode;
                    return (
                      <button
                        key={item.mode}
                        type="button"
                        disabled={isBusy}
                        aria-label={`${aer.aerator_id} mode ${item.mode}`}
                        aria-pressed={selected}
                        onClick={() => onSetMode(aer.aerator_id, item.mode)}
                        className={`rounded-md border px-2 py-1 font-mono text-[11px] font-semibold transition ${
                          selected
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                        } disabled:opacity-50`}
                      >
                        {item.mode}
                      </button>
                    );
                  })}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
