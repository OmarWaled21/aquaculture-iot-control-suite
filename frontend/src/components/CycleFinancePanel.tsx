'use client';

import React, { useState } from 'react';
import {
  BarChart3,
  Coins,
  Fish,
  PlusCircle,
  Scale,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type {
  AquacultureSpecies,
  BiologicalStage,
  CostCategory,
  CycleEconomics,
} from '@/types/aqua';

export interface CycleFinancePanelProps {
  cycle: CycleEconomics;
  onChangeStage: (
    species: AquacultureSpecies,
    stage: BiologicalStage
  ) => void | Promise<void>;
  onAddCost: (
    category: CostCategory,
    description: string,
    amountUsd: number
  ) => void | Promise<void>;
  isBusy?: boolean;
}

const SPECIES_OPTIONS: ReadonlyArray<AquacultureSpecies> = ['Tilapia', 'Sea Bass'];
const STAGE_OPTIONS: ReadonlyArray<BiologicalStage> = [
  'Fingerling',
  'Juvenile',
  'Grow-Out',
];
const COST_CATEGORIES: ReadonlyArray<{ value: CostCategory; label: string }> = [
  { value: 'feed', label: 'Feed' },
  { value: 'energy', label: 'Energy' },
  { value: 'fingerlings', label: 'Fingerlings' },
  { value: 'labor', label: 'Labor' },
  { value: 'maintenance', label: 'Maintenance' },
];

export function CycleFinancePanel({
  cycle,
  onChangeStage,
  onAddCost,
  isBusy = false,
}: CycleFinancePanelProps) {
  const [category, setCategory] = useState<CostCategory>('feed');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('450');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number.parseFloat(amountInput);
    if (!Number.isFinite(amount) || amount <= 0) {
      return;
    }
    await onAddCost(
      category,
      description.trim() || `${category} cycle expense`,
      amount
    );
    setDescription('');
    setAmountInput('');
  };

  return (
    <section
      aria-label="Biological Stage & Cycle Economics Panel"
      className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            <h2 className="text-base font-semibold tracking-tight text-slate-100">
              Biological Stage &amp; Cycle Economics
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Day {cycle.cycle_day} | Stock {cycle.stocking_count.toLocaleString()} fish @{' '}
            {cycle.avg_fish_weight_g} g avg | Market ${cycle.targets.market_price_per_kg.toFixed(2)}/kg
          </p>
        </div>

        {/* Species & Stage Preset Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 p-1"
            role="group"
            aria-label="Species selector"
          >
            {SPECIES_OPTIONS.map((sp) => {
              const active = cycle.species === sp;
              return (
                <button
                  key={sp}
                  type="button"
                  disabled={isBusy}
                  aria-pressed={active}
                  onClick={() => onChangeStage(sp, cycle.stage)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    active
                      ? 'bg-cyan-500/25 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Fish className="h-3.5 w-3.5" aria-hidden="true" />
                  {sp}
                </button>
              );
            })}
          </div>

          <div
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 p-1"
            role="group"
            aria-label="Biological stage selector"
          >
            {STAGE_OPTIONS.map((st) => {
              const active = cycle.stage === st;
              return (
                <button
                  key={st}
                  type="button"
                  disabled={isBusy}
                  aria-pressed={active}
                  onClick={() => onChangeStage(cycle.species, st)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    active
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {st}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Real-Time KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Scale className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
            <span>Expected Biomass</span>
          </div>
          <div
            data-testid="kpi-expected-biomass"
            className="mt-1.5 font-mono text-lg font-bold text-slate-100"
          >
            {cycle.expected_biomass_kg.toLocaleString()} kg
          </div>
          <div className="text-[11px] text-slate-500">
            FCR {cycle.targets.expected_fcr.toFixed(2)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Coins className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>Cost/kg</span>
          </div>
          <div
            data-testid="kpi-cost-per-kg"
            className="mt-1.5 font-mono text-lg font-bold text-slate-100"
          >
            ${cycle.cost_per_kg.toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-500">
            Total ${cycle.total_cost_usd.toLocaleString()}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <BarChart3 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>Projected Profit</span>
          </div>
          <div
            data-testid="kpi-projected-profit"
            className={`mt-1.5 font-mono text-lg font-bold ${
              cycle.projected_profit_usd >= 0 ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            ${cycle.projected_profit_usd.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500">
            Rev ${cycle.projected_revenue_usd.toLocaleString()}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>ROI %</span>
          </div>
          <div
            data-testid="kpi-roi-pct"
            className={`mt-1.5 font-mono text-lg font-bold ${
              cycle.roi_pct >= 0 ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {cycle.roi_pct.toFixed(2)}%
          </div>
          <div className="text-[11px] text-slate-500">Cycle return</div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 col-span-2 sm:col-span-1">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Scale className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            <span>Break-Even Weight</span>
          </div>
          <div
            data-testid="kpi-breakeven-weight"
            className="mt-1.5 font-mono text-lg font-bold text-slate-100"
          >
            {cycle.break_even_weight_kg.toLocaleString()} kg
          </div>
          <div className="text-[11px] text-slate-500">
            @ ${cycle.targets.market_price_per_kg.toFixed(2)}/kg
          </div>
        </div>
      </div>

      {/* Live Trapezoidal kWh Meter + Operational Cost Adder */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Zap className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>Trapezoidal Energy &amp; Tariff Meter</span>
            </div>
            <span className="font-mono text-xs text-slate-400">
              {cycle.power_samples.length} samples
            </span>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <div className="rounded border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-slate-400">Trapezoidal kWh</div>
              <div
                data-testid="energy-kwh"
                className="mt-1 font-mono text-sm font-bold text-slate-100"
              >
                {cycle.energy_kwh.toFixed(2)} kWh
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-slate-400">Tariff Rate</div>
              <div className="mt-1 font-mono text-sm font-bold text-slate-100">
                ${cycle.tariff_per_kwh.toFixed(2)}/kWh
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-slate-400">Energy Cost</div>
              <div className="mt-1 font-mono text-sm font-bold text-amber-300">
                ${cycle.energy_cost_usd.toFixed(2)}
              </div>
            </div>
          </div>

          <div className="mt-3 max-h-28 overflow-y-auto border-t border-slate-800 pt-2">
            <div className="mb-1 text-[11px] font-medium text-slate-400">
              Recent Operational Ledger (${cycle.operational_costs_usd.toLocaleString()})
            </div>
            <ul className="space-y-1 text-xs">
              {cycle.cost_ledger
                .slice()
                .reverse()
                .slice(0, 4)
                .map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-center justify-between text-slate-300"
                  >
                    <span className="truncate pr-2">
                      <span className="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-cyan-300">
                        {entry.category}
                      </span>
                      {entry.description}
                    </span>
                    <span className="font-mono font-semibold text-slate-100">
                      ${entry.amount_usd.toFixed(2)}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        </div>

        {/* Operational Cost Adder Form */}
        <form
          onSubmit={handleSubmit}
          aria-label="Add Operational Cost"
          className="rounded-lg border border-slate-800 bg-slate-950/70 p-4"
        >
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-200">
            <PlusCircle className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <span>Operational Cost Adder</span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="cost-category"
                className="block text-[11px] font-medium text-slate-400"
              >
                Category
              </label>
              <select
                id="cost-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as CostCategory)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              >
                {COST_CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="cost-amount"
                className="block text-[11px] font-medium text-slate-400"
              >
                Amount (USD)
              </label>
              <input
                id="cost-amount"
                type="number"
                min="1"
                step="0.01"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="450"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="cost-description"
                className="block text-[11px] font-medium text-slate-400"
              >
                Description
              </label>
              <input
                id="cost-description"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Supplemental Probiotic & Feed Batch"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isBusy}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
          >
            <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Add Cost
          </button>
        </form>
      </div>
    </section>
  );
}
