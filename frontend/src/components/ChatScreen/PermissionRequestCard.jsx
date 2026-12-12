import React, { useState } from 'react';
import { ShieldAlert, Check, X, AlertTriangle, Loader2, Lock } from 'lucide-react';

const RISK_STYLES = {
  critical: 'bg-rose-50 text-rose-700 border-rose-200',
  high: 'bg-amber-50 text-amber-700 border-amber-200',
  medium: 'bg-sky-50 text-sky-700 border-sky-200',
  low: 'bg-blue-50 text-[#0066FF] border-blue-200'
};

export default function PermissionRequestCard({
  action,
  onApprove,
  onDeny,
  busy = false,
  remainingCount = 0
}) {
  const [approveAppForFuture, setApproveAppForFuture] = useState(false);

  if (!action) return null;

  const riskClass = RISK_STYLES[action.riskLevel] || RISK_STYLES.high;
  const paramEntries = Object.entries(action.parameters || {}).filter(
    ([, v]) => v !== undefined && v !== null && String(v).trim() !== ''
  );

  return (
    <div
      role="dialog"
      aria-label="Action permission request"
      className="w-full max-w-[660px] mx-auto mb-4 rounded-3xl glass-panel-3d electric-rim p-4 sm:p-5 text-left animate-in fade-in"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-blue-100/80">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#0066FF] to-[#0EA5E9] text-white flex items-center justify-center shadow-sm shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                Permission Required — Action Paused
              </span>
              {remainingCount > 1 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-[#0066FF]">
                  +{remainingCount - 1} waiting
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {action.displayName || action.toolName}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${riskClass}`}>
            {action.riskLevel || 'sensitive'} risk
          </span>
          {action.isIrreversible && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-50 text-rose-700 border border-rose-200">
              <AlertTriangle className="w-3 h-3" />
              Irreversible
            </span>
          )}
        </div>
      </div>

      <div className="py-3 space-y-2">
        <h3 className="text-sm font-bold text-slate-900">
          {action.explanation?.title || 'Confirm sensitive action'}
        </h3>
        <p className="text-xs text-slate-700 leading-relaxed">
          {action.explanation?.summary}
        </p>

        {action.explanation?.impact && (
          <p className="text-[11px] text-slate-600">
            <strong className="text-slate-800">What will happen:</strong> {action.explanation.impact}
          </p>
        )}
        {action.explanation?.consequences && (
          <p className="text-[11px] text-amber-700 bg-amber-50/75 border border-amber-200/70 rounded-xl px-2.5 py-1.5">
            {action.explanation.consequences}
          </p>
        )}

        {paramEntries.length > 0 && (
          <div className="mt-2 rounded-2xl bg-white/80 border border-blue-100/90 p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
            {paramEntries.map(([key, value]) => (
              <div key={key} className="min-w-0 text-[11px]">
                <span className="font-semibold text-slate-500 capitalize">{key}: </span>
                <span className="font-medium text-slate-800 break-words">
                  {Array.isArray(value) ? value.join(', ') : String(value)}
                </span>
              </div>
            ))}
          </div>
        )}

        {(action.toolName === 'open_application' || action.toolName === 'device_open_app') && (
          <label className="flex items-center gap-2 pt-1 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={approveAppForFuture}
              onChange={(e) => setApproveAppForFuture(e.target.checked)}
              className="rounded border-blue-300 text-[#0066FF] focus:ring-[#0066FF]"
            />
            <span>Remember and allow Rulax AI to open this app autonomously in the future</span>
          </label>
        )}
      </div>

      <div className="pt-2.5 border-t border-blue-100/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
          <Lock className="w-3 h-3 text-[#0066FF]" />
          Silence never grants permission. Waiting for your choice.
        </span>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            type="button"
            disabled={busy}
            onClick={() => onDeny(action.id)}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-slate-700 text-xs font-bold transition-colors inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <X className="w-3.5 h-3.5" />
            <span>Deny</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onApprove(action.id, approveAppForFuture)}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#0066FF] to-[#0EA5E9] hover:from-[#0052E0] hover:to-[#0284C7] text-white text-xs font-bold shadow-[0_6px_18px_rgba(0,102,255,0.35)] transition-all inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>Approve & Execute</span>
          </button>
        </div>
      </div>
    </div>
  );
}
