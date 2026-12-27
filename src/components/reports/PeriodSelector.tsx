import React from 'react';
import {
  getPurchaseSalePeriodRange,
  todayPKT,
  type PurchaseSalePeriod,
} from '../../utils/calculations';

export type ReportPeriod = PurchaseSalePeriod;

export interface PeriodState {
  period: ReportPeriod;
  customFrom: string;
  customTo: string;
}

export const defaultPeriodState = (): PeriodState => ({
  period: 'month',
  customFrom: todayPKT(),
  customTo: todayPKT(),
});

/** Resolve the selector state to a concrete YYYY-MM-DD range (PKT). */
export function periodRange(state: PeriodState): { startDate: string; endDate: string } {
  return getPurchaseSalePeriodRange(state.period, todayPKT(), state.customFrom, state.customTo);
}

interface PeriodSelectorProps {
  value: PeriodState;
  onChange: (next: PeriodState) => void;
  language: 'en' | 'ur';
}

/**
 * Shared report period selector — آج / پچھلے 7 دن / اس مہینہ / اپنی مرضی —
 * the same pattern as the Dashboard purchase-sale card, reused by every
 * Reports sub-tab so all reports read the same period.
 */
export const PeriodSelector: React.FC<PeriodSelectorProps> = ({ value, onChange, language }) => {
  const isUrdu = language === 'ur';
  const options: [ReportPeriod, string][] = [
    ['today', isUrdu ? 'آج' : 'Today'],
    ['week', isUrdu ? 'پچھلے 7 دن' : 'Last 7 days'],
    ['month', isUrdu ? 'اس مہینہ' : 'This month'],
    ['custom', isUrdu ? 'اپنی مرضی' : 'Custom'],
  ];
  return (
    <div className="no-print flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {options.map(([key, label]) => (
          <button
            key={key}
            onClick={() => onChange({ ...value, period: key })}
            className={`px-3 py-1.5 rounded-full text-xs font-bold transition ${
              value.period === key
                ? 'bg-emerald-600 text-white shadow'
                : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {value.period === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="font-bold text-slate-700">{isUrdu ? 'سے:' : 'From:'}</label>
          <input
            type="date"
            value={value.customFrom}
            max={value.customTo}
            onChange={(e) => onChange({ ...value, customFrom: e.target.value })}
            className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500"
          />
          <label className="font-bold text-slate-700">{isUrdu ? 'تک:' : 'To:'}</label>
          <input
            type="date"
            value={value.customTo}
            min={value.customFrom}
            onChange={(e) => onChange({ ...value, customTo: e.target.value })}
            className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      )}
    </div>
  );
};
