'use client';

import React from 'react';
import {
  Cpu,
  FastForward,
  Radio,
  RefreshCw,
  Waves,
  WifiOff,
} from 'lucide-react';
import { useAquaSuite } from '@/hooks/useAquaSuite';
import type { IAquaApiClient } from '@/services/aquaApi';
import { PondTelemetryPanel } from '@/components/PondTelemetryPanel';
import { AeratorControlMatrix } from '@/components/AeratorControlMatrix';
import { FeederSafetyPanel } from '@/components/FeederSafetyPanel';
import { CycleFinancePanel } from '@/components/CycleFinancePanel';
import { AquaAlertLog } from '@/components/AquaAlertLog';

export interface AquaDashboardProps {
  client?: IAquaApiClient;
}

export function AquaDashboard({ client }: AquaDashboardProps) {
  const {
    state,
    selectedPondId,
    setSelectedPondId,
    isBusy,
    lastError,
    setAeratorMode,
    injectCondition,
    restoreNominalPond,
    dispenseFeed,
    changeBiologicalStage,
    addOperationalCost,
    stepSimulation,
    resetSimulation,
  } = useAquaSuite(client);

  const activePond =
    state.ponds[selectedPondId] ?? Object.values(state.ponds)[0];
  const activePondId = activePond?.pond_id ?? selectedPondId;
  const isLive = state.connection_mode === 'live';

  return (
    <div className="min-h-screen bg-[#060a12] text-slate-100">
      {/* Top Supervisory SCADA Header */}
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-300">
              <Waves className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-100 sm:text-xl">
                Aquaculture IoT Control Suite
              </h1>
              <p className="text-xs text-slate-400">
                5-Tier Aeration Arbitration | Safety Interlock Feeder | Cycle Bio-Economics
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-semibold ${
                isLive
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
              }`}
            >
              {isLive ? (
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isLive ? 'LIVE FASTAPI + WS' : 'OFFLINE SIMULATOR'}
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-300">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              Sim T+{state.sim_minutes}m
            </span>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => stepSimulation(15)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
            >
              <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
              Step +15m
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={resetSimulation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-slate-600 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Sim
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {lastError && (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/50 bg-rose-500/15 px-4 py-2.5 text-xs font-medium text-rose-200"
          >
            System Notice: {lastError}
          </div>
        )}

        <PondTelemetryPanel
          ponds={state.ponds}
          selectedPondId={activePondId}
          onSelectPond={setSelectedPondId}
          targets={state.cycle.targets}
          onInjectCondition={injectCondition}
          onRestoreNominal={restoreNominalPond}
          isBusy={isBusy}
        />

        {activePond && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="xl:col-span-7">
              <AeratorControlMatrix
                pondId={activePondId}
                aerators={activePond.aerators}
                onSetMode={setAeratorMode}
                isBusy={isBusy}
              />
            </div>
            <div className="xl:col-span-5">
              <FeederSafetyPanel
                pondId={activePondId}
                feeder={activePond.feeder}
                onDispenseTest={dispenseFeed}
                isBusy={isBusy}
              />
            </div>
          </div>
        )}

        <CycleFinancePanel
          cycle={state.cycle}
          onChangeStage={changeBiologicalStage}
          onAddCost={addOperationalCost}
          isBusy={isBusy}
        />

        <AquaAlertLog alerts={state.alerts} />
      </main>
    </div>
  );
}
