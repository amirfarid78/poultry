// Compact sync status badge for the navbar (src/components/common/SyncBadge.tsx).
// Shows: colored dot + Online/Offline (bilingual), pending write count when > 0
// (bilingual "N pending"), failed (quarantined) count when > 0, and a sync-now
// button (RefreshCw, spins while syncing). The pending/failed/error pills are
// tappable and open a panel listing each stuck entry — document, party, amount,
// attempts and the actual error text — with a retry button. (The error used to
// live only in a tooltip, invisible on mobile: a stuck invoice insert sat
// unnoticed while its party balance looked wrong, 27 Dec 2026.)
import { useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useSyncStatus, getSyncEngine } from '../../hooks/useSyncStatus';
import type { SyncProblem } from '../../lib/sync';

interface SyncBadgeProps {
  language: 'en' | 'ur';
}

export default function SyncBadge({ language }: SyncBadgeProps) {
  const status = useSyncStatus();
  const [panelOpen, setPanelOpen] = useState(false);
  const isUrdu = language === 'ur';

  const dot = !status.isOnline
    ? 'bg-red-500'
    : status.isSyncing
      ? 'bg-amber-400 animate-pulse'
      : 'bg-emerald-500';

  const onlineLabel = status.isOnline ? (isUrdu ? 'آن لائن' : 'Online') : isUrdu ? 'آف لائن' : 'Offline';
  const pendingLabel = isUrdu ? `${status.pendingCount} زیر التواء` : `${status.pendingCount} pending`;
  const deadLabel = isUrdu ? `${status.deadCount} ناکام` : `${status.deadCount} failed`;
  const syncTitle = isUrdu ? 'ابھی سنک کریں' : 'Sync now';
  const detailsTitle = isUrdu ? 'سنک کی تفصیل دیکھیں' : 'View sync details';

  const handleSync = () => {
    const engine = getSyncEngine();
    if (engine) void engine.syncNow();
  };

  const handleRetryFailed = () => {
    const engine = getSyncEngine();
    if (engine) void engine.retryFailed();
  };

  const formatAmount = (amount: number | null): string | null =>
    amount === null
      ? null
      : isUrdu
        ? `${amount.toLocaleString()} روپے`
        : `Rs ${amount.toLocaleString()}`;

  const formatWhen = (iso: string): string => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
  };

  const renderProblem = (p: SyncProblem) => {
    const amount = formatAmount(p.amount);
    return (
      <li
        key={p.id}
        className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-extrabold text-slate-900">{p.label}</span>
          {p.partyName && <span className="font-semibold text-slate-700">{p.partyName}</span>}
          {amount && <span className="font-semibold text-emerald-800">{amount}</span>}
          {p.dead && (
            <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-800">
              {isUrdu ? 'ناکام — دستی کوشش درکار' : 'Failed — manual retry'}
            </span>
          )}
        </div>
        <div className="mt-1 text-[11px] text-slate-500">
          {p.table} · {p.op} ·{' '}
          {isUrdu ? `کوششیں: ${p.attempts}` : `Attempts: ${p.attempts}`} ·{' '}
          {formatWhen(p.createdAt)}
        </div>
        {p.lastError && (
          <div className="mt-2 break-words rounded-lg bg-red-50 px-2 py-1.5 font-medium text-red-800">
            {p.lastError}
          </div>
        )}
        <button
          type="button"
          onClick={p.dead ? handleRetryFailed : handleSync}
          disabled={status.isSyncing}
          className="mt-2 rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
        >
          {isUrdu ? 'دوبارہ کوشش کریں' : 'Retry'}
        </button>
      </li>
    );
  };

  return (
    <>
      <div className="flex items-center gap-2 rounded-full border border-slate-200 bg-white/70 px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm">
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
        <span>{onlineLabel}</span>
        {status.pendingCount > 0 && (
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            title={detailsTitle}
            aria-label={detailsTitle}
            className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 transition hover:bg-amber-200"
          >
            {pendingLabel}
          </button>
        )}
        {status.deadCount > 0 && (
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            title={detailsTitle}
            aria-label={detailsTitle}
            className="rounded-full bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800 transition hover:bg-red-200"
          >
            {deadLabel}
          </button>
        )}
        {status.renumbers.length > 0 && (
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            title={detailsTitle}
            aria-label={detailsTitle}
            className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800 transition hover:bg-sky-200"
          >
            {isUrdu ? 'نمبر تبدیل ہوا' : 'Renumbered'}
          </button>
        )}
        {status.deadCount === 0 && status.lastError && (
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            title={detailsTitle}
            aria-label={detailsTitle}
            className="rounded-full bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800 transition hover:bg-red-200"
          >
            {isUrdu ? 'سنک خرابی' : 'Sync error'}
          </button>
        )}
        <button
          type="button"
          onClick={handleSync}
          disabled={status.isSyncing}
          title={syncTitle}
          aria-label={syncTitle}
          className="flex items-center justify-center rounded-full p-0.5 text-slate-500 transition hover:text-slate-800 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${status.isSyncing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {panelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4"
          onClick={() => setPanelOpen(false)}
        >
          <div
            className="my-auto max-h-[95vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={isUrdu ? 'سنک کی صورتحال' : 'Sync status'}
          >
            <div className="mb-4 flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {isUrdu ? 'سنک کی صورتحال (Sync Status)' : 'Sync Status'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isUrdu
                    ? 'جو تبدیلیاں ابھی سرور تک نہیں پہنچیں'
                    : 'Changes that have not reached the server yet'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                aria-label={isUrdu ? 'بند کریں' : 'Close'}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {status.renumbers.length > 0 && (
              <div className="mb-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                <div className="font-extrabold">
                  {isUrdu ? 'دستاویز کا نمبر تبدیل ہوا' : 'Document renumbered'}
                </div>
                <ul className="mt-1 space-y-1">
                  {status.renumbers.map((r, i) => (
                    <li key={`${r.docId}-${r.to}-${i}`}>
                      <span className="font-bold">{r.from} → {r.to}</span>
                      {r.partyName && <span> · {r.partyName}</span>}
                      <span className="text-sky-700"> · {formatWhen(r.at)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 text-[11px] text-sky-700">
                  {isUrdu
                    ? 'یہ نمبر سرور پر پہلے سے کسی اور دستاویز کا تھا، اس لیے سنک کے وقت نیا نمبر دے دیا گیا۔ چھپے ہوئے بل پر پرانا نمبر ہو سکتا ہے — رقم اور کھاتہ وہی ہے۔'
                    : 'That number already belonged to another document on the server, so a new number was assigned during sync. A printed bill may show the old number — amount and khata are unchanged.'}
                </p>
                <button
                  type="button"
                  onClick={() => getSyncEngine()?.clearRenumberNotes()}
                  className="mt-2 rounded-lg bg-sky-700 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-sky-800"
                >
                  {isUrdu ? 'سمجھ گیا' : 'Got it'}
                </button>
              </div>
            )}

            {status.problems.length > 0 ? (
              <ul className="space-y-2">{status.problems.map(renderProblem)}</ul>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                {status.lastError ? (
                  <span className="break-words font-medium text-red-800">{status.lastError}</span>
                ) : status.pendingCount > 0 ? (
                  isUrdu
                    ? `${status.pendingCount} تبدیلیاں زیر التواء ہیں — ابھی کوئی خرابی نہیں۔`
                    : `${status.pendingCount} change(s) pending — no errors yet.`
                ) : isUrdu ? (
                  'سب کچھ سنک ہو چکا ہے۔'
                ) : (
                  'Everything is synced.'
                )}
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleSync}
                disabled={status.isSyncing}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${status.isSyncing ? 'animate-spin' : ''}`} />
                {syncTitle}
              </button>
              {status.deadCount > 0 && (
                <button
                  type="button"
                  onClick={handleRetryFailed}
                  disabled={status.isSyncing}
                  className="rounded-lg bg-red-700 px-3 py-2 text-xs font-bold text-white transition hover:bg-red-800 disabled:opacity-60"
                >
                  {isUrdu ? 'ناکام تبدیلیاں دوبارہ بھیجیں' : 'Retry failed changes'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
              >
                {isUrdu ? 'بند کریں' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
