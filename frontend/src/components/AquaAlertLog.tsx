'use client';

import React from 'react';
import { AlertTriangle, Bell, Info, ShieldAlert } from 'lucide-react';
import type { AlertSeverity, AquaAlert } from '@/types/aqua';

export interface AquaAlertLogProps {
  alerts: AquaAlert[];
}

const SEVERITY_STYLE: Record<AlertSeverity, string> = {
  info: 'border-slate-800 bg-slate-950/60 text-slate-300',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  critical: 'border-rose-500/50 bg-rose-500/10 text-rose-200',
};

function renderSeverityIcon(severity: AlertSeverity) {
  switch (severity) {
    case 'critical':
      return <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />;
    default:
      return <Info className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />;
  }
}

export function AquaAlertLog({ alerts }: AquaAlertLogProps) {
  return (
    <section
      aria-label="Hardware and Biological Alert Feed"
      className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 shadow-lg"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-cyan-400" aria-hidden="true" />
          <h2 className="text-base font-semibold tracking-tight text-slate-100">
            Hardware &amp; Biological Alert Feed
          </h2>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-[11px] text-slate-300">
          {alerts.length} events
        </span>
      </div>

      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {alerts.length === 0 ? (
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-center text-xs text-slate-400">
            No active hardware or biological alerts. All systems nominal.
          </div>
        ) : (
          alerts.map((alert) => (
            <div
              key={alert.id}
              data-testid={`alert-item-${alert.code}`}
              className={`rounded-lg border p-3 text-xs ${SEVERITY_STYLE[alert.severity]}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  {renderSeverityIcon(alert.severity)}
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                        {alert.pond_id}
                      </span>
                      <span className="font-mono text-[10px] font-semibold uppercase text-slate-400">
                        {alert.source} / {alert.code}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-200">{alert.message}</p>
                  </div>
                </div>
                <time className="shrink-0 font-mono text-[10px] text-slate-400">
                  {alert.timestamp.slice(11, 19)} UTC
                </time>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
