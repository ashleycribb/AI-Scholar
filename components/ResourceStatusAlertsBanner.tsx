import React from 'react';
import { AlertTriangle, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import type { ResourceStatusAlert } from '../services/registryService';

interface ResourceStatusAlertsBannerProps {
  alerts: ResourceStatusAlert[];
  onUpgradeOrAcknowledge: (canonicalId: string, targetVersion: string) => void;
}

export const ResourceStatusAlertsBanner: React.FC<ResourceStatusAlertsBannerProps> = ({
  alerts,
  onUpgradeOrAcknowledge,
}) => {
  if (!alerts || alerts.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Resource Status Alerts"
      className="mb-4 rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 text-amber-950 shadow-sm dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <span>Resource Status Alerts ({alerts.length})</span>
        </div>
        <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 font-medium">
          Verified Registry Watchdog · 0 Tokens
        </span>
      </div>
      <div className="space-y-2">
        {alerts.map((alert) => {
          const isRetracted = alert.new_status === 'retracted' || alert.new_status === 'withdrawn';
          return (
            <div
              key={`${alert.canonical_id}-${alert.new_version}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white/80 px-3 py-2 text-xs dark:border-amber-800/60 dark:bg-slate-900/60"
            >
              <div className="space-y-0.5">
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  {alert.title || alert.canonical_id}
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  <span className="font-mono">{alert.canonical_id}</span>:{' '}
                  <span className="font-semibold">{alert.previous_status}</span> ({alert.previous_version}) →{' '}
                  <span className={isRetracted ? 'font-bold text-rose-600 dark:text-rose-400' : 'font-bold text-amber-700 dark:text-amber-300'}>
                    {alert.new_status}
                  </span>{' '}
                  ({alert.new_version})
                  {alert.superseded_by_id ? ` · Superseded by ${alert.superseded_by_id}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpgradeOrAcknowledge(alert.canonical_id, alert.new_version)}
                className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-700 transition-colors"
              >
                {isRetracted ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Acknowledge & Flag</span>
                  </>
                ) : (
                  <>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                    <span>Upgrade to {alert.new_version}</span>
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
