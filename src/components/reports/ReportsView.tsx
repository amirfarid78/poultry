import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Printer,
  Download,
  Share2,
  TrendingUp,
  Clock3,
  Wallet,
  Receipt,
  Layers,
  LineChart as LineChartIcon,
  Users,
  CalendarCheck,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import type {
  AccountItem,
  ExpenseItem,
  GeneralJournalEntry,
  InventoryItem,
  Invoice,
  LedgerEntry,
  MandiRate,
  Party,
  Purchase,
  ReceiptVoucher,
  Vehicle,
} from '../../types';
import { todayPKT } from '../../utils/calculations';
import { downloadFile } from '../../utils/exportImport';
import { useBusiness } from '../../context/BusinessContext';
import {
  buildAgingWhatsAppUrl,
  computeAgingSummary,
  computeCashBook,
  computeDailySalePurchaseProfit,
  computeDayClosingReport,
  computeExpenseByHead,
  computeProfitReconciliation,
  computeRateHistory,
  computeStockReport,
  computeTopParties,
  daysBetween,
  type AgingPartyRow,
  type DailyProfitRow,
} from '../../utils/reports';
import {
  PeriodSelector,
  defaultPeriodState,
  periodRange,
  type PeriodState,
} from './PeriodSelector';

interface ReportsViewProps {
  parties: Party[];
  invoices: Invoice[];
  receipts: ReceiptVoucher[];
  ledgerEntries: LedgerEntry[];
  purchases: Purchase[];
  expenses: ExpenseItem[];
  generalEntries: GeneralJournalEntry[];
  vehicles: Vehicle[];
  inventory: InventoryItem[];
  accounts: AccountItem[];
  mandiRates: MandiRate[];
  language: 'en' | 'ur';
  onNavigateTab?: (tab: string) => void;
}

type ReportTab =
  | 'profit'
  | 'aging'
  | 'cashbook'
  | 'expenses'
  | 'stock'
  | 'rates'
  | 'top'
  | 'closing';

// --- formatting helpers -----------------------------------------------------
const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-US')}`;
const rsSigned = (n: number) =>
  n < 0 ? `-Rs ${Math.abs(Math.round(n)).toLocaleString('en-US')}` : rs(n);
const kg = (n: number) =>
  `${(Math.round(n * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv =
    '\uFEFF' + [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  downloadFile(csv, filename, 'text/csv;charset=utf-8;');
}

const thCls = 'py-2 px-1 sm:px-2 text-right font-bold text-slate-500 whitespace-nowrap';
const thLeftCls = 'py-2 px-1 sm:px-2 text-left font-bold text-slate-500 whitespace-nowrap';
const tdCls = 'py-1.5 px-1 sm:px-2 text-right font-mono whitespace-nowrap';
const tdLeftCls = 'py-1.5 px-1 sm:px-2 text-left whitespace-nowrap';

const ActionButtons: React.FC<{
  isUrdu: boolean;
  onCsv?: () => void;
  onWhatsApp?: () => void;
}> = ({ isUrdu, onCsv, onWhatsApp }) => (
  <div className="no-print flex flex-wrap items-center gap-2">
    <button
      onClick={() => window.print()}
      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
    >
      <Printer className="w-3.5 h-3.5" />
      {isUrdu ? 'پرنٹ' : 'Print'}
    </button>
    {onCsv && (
      <button
        onClick={onCsv}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold transition"
      >
        <Download className="w-3.5 h-3.5" />
        CSV
      </button>
    )}
    {onWhatsApp && (
      <button
        onClick={onWhatsApp}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold shadow-sm transition"
      >
        <Share2 className="w-3.5 h-3.5" />
        WhatsApp
      </button>
    )}
  </div>
);

const StatCard: React.FC<{
  label: string;
  value: string;
  sub?: string;
  tone?: 'emerald' | 'rose' | 'amber' | 'slate';
}> = ({ label, value, sub, tone = 'slate' }) => {
  const tones = {
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    rose: 'bg-rose-50 border-rose-200 text-rose-900',
    amber: 'bg-amber-50 border-amber-200 text-amber-900',
    slate: 'bg-slate-50 border-slate-200 text-slate-900',
  } as const;
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${tones[tone]}`}>
      <p className="text-[11px] font-bold opacity-70">{label}</p>
      <p className="text-base font-black font-mono">{value}</p>
      {sub && <p className="text-[11px] opacity-70">{sub}</p>}
    </div>
  );
};

const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[11px] leading-relaxed text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
    {children}
  </p>
);

export const ReportsView: React.FC<ReportsViewProps> = (props) => {
  const isUrdu = props.language === 'ur';
  const { settings: biz } = useBusiness();
  const [tab, setTab] = useState<ReportTab>('profit');
  const [period, setPeriod] = useState<PeriodState>(defaultPeriodState);
  const range = periodRange(period);
  const today = todayPKT();

  const tabs: { id: ReportTab; labelUr: string; labelEn: string; icon: React.ElementType }[] = [
    { id: 'profit', labelUr: 'خرید و فروخت و منافع', labelEn: 'Sale-Purchase-Profit', icon: TrendingUp },
    { id: 'aging', labelUr: 'بقایا جات ایجنگ', labelEn: 'Aging Summary', icon: Clock3 },
    { id: 'cashbook', labelUr: 'کیش بک و بینک بک', labelEn: 'Cash & Bank Book', icon: Wallet },
    { id: 'expenses', labelUr: 'اخراجات بلحاظ مد', labelEn: 'Expense by Head', icon: Receipt },
    { id: 'stock', labelUr: 'اسٹاک رپورٹ', labelEn: 'Stock Report', icon: Layers },
    { id: 'rates', labelUr: 'ریٹ ہسٹری', labelEn: 'Rate History', icon: LineChartIcon },
    { id: 'top', labelUr: 'ٹاپ گاہک/سپلائر + سست اکاؤنٹس', labelEn: 'Top & Dead Accounts', icon: Users },
    { id: 'closing', labelUr: 'ڈے کلوزنگ رپورٹ', labelEn: 'Day Closing', icon: CalendarCheck },
  ];
  const active = tabs.find((t) => t.id === tab) ?? tabs[0];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="no-print bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-600 rounded-xl text-white shadow-md">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 leading-[1.9]">
                {isUrdu ? 'رپورٹس' : 'Reports'}
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed mt-1">
                {isUrdu
                  ? 'تمام رپورٹس موجودہ ریکارڈ سے خودکار بنتی ہیں — مدت منتخب کریں، پرنٹ یا CSV لیں۔'
                  : 'All reports derive live from your records — pick a period, print or export CSV.'}
              </p>
            </div>
          </div>
          {/* Aging is as-of today and day closing has its own date picker,
              so the shared period selector only shows where it applies. */}
          {tab !== 'aging' && tab !== 'closing' && (
            <PeriodSelector value={period} onChange={setPeriod} language={props.language} />
          )}
        </div>
        {tab !== 'aging' && tab !== 'closing' && (
          <p className="text-[11px] text-slate-400 mt-2 font-mono">
            {range.startDate} → {range.endDate}
          </p>
        )}
        {/* Sub-tabs */}
        <div className="flex flex-wrap gap-1.5 mt-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition ${
                  tab === t.id
                    ? 'bg-emerald-600 text-white shadow'
                    : 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100 border border-emerald-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {isUrdu ? t.labelUr : t.labelEn}
              </button>
            );
          })}
        </div>
      </div>

      {/* Printable report body */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm print-page-a4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-emerald-100 pb-3 mb-4">
          <div>
            <p className="text-sm font-black text-emerald-900">
              {biz.nameUr} ({biz.nameEn})
            </p>
            <h3 className="text-lg font-black text-slate-900">
              {isUrdu ? active.labelUr : active.labelEn}
            </h3>
            <p className="text-[11px] text-slate-500 font-mono">
              {tab === 'aging'
                ? `${isUrdu ? 'بتاریخ' : 'As of'} ${today}`
                : tab === 'closing'
                  ? isUrdu
                    ? 'منتخب تاریخ کی شیٹ'
                    : 'Sheet for the selected date'
                  : `${range.startDate} → ${range.endDate}`}
            </p>
          </div>
        </div>

        {tab === 'profit' && <ProfitTab {...props} range={range} isUrdu={isUrdu} />}
        {tab === 'aging' && (
          <AgingTab {...props} isUrdu={isUrdu} today={today} bizName={`${biz.nameUr} (${biz.nameEn})`} />
        )}
        {tab === 'cashbook' && <CashBookTab {...props} range={range} isUrdu={isUrdu} />}
        {tab === 'expenses' && <ExpenseTab {...props} range={range} isUrdu={isUrdu} />}
        {tab === 'stock' && <StockTab {...props} range={range} isUrdu={isUrdu} />}
        {tab === 'rates' && <RatesTab {...props} range={range} isUrdu={isUrdu} />}
        {tab === 'top' && <TopTab {...props} range={range} isUrdu={isUrdu} today={today} />}
        {tab === 'closing' && <ClosingTab {...props} isUrdu={isUrdu} bizName={`${biz.nameUr} (${biz.nameEn})`} />}
      </div>
    </div>
  );
};

interface TabProps extends ReportsViewProps {
  range: { startDate: string; endDate: string };
  isUrdu: boolean;
}

// ---------------------------------------------------------------------------
// 1. Sale-Purchase-Profit
// ---------------------------------------------------------------------------
const ProfitTab: React.FC<TabProps> = ({ invoices, purchases, expenses, range, isUrdu }) => {
  const [monthly, setMonthly] = useState(false);
  const report = useMemo(
    () =>
      computeDailySalePurchaseProfit(
        invoices,
        purchases,
        expenses,
        range.startDate,
        range.endDate
      ),
    [invoices, purchases, expenses, range]
  );
  const recon = useMemo(
    () =>
      computeProfitReconciliation(invoices, purchases, expenses, range.startDate, range.endDate),
    [invoices, purchases, expenses, range]
  );
  const spanDays = daysBetween(range.startDate, range.endDate) + 1;
  const showMonthly = monthly || spanDays > 31;
  const rows = showMonthly ? report.monthlyRows : report.rows;

  const rowCells = (r: DailyProfitRow) => (
    <>
      <td className={tdLeftCls}>{r.date}</td>
      <td className={`${tdCls} hidden sm:table-cell`}>{kg(r.purchaseKg)}</td>
      <td className={tdCls}>{num(r.purchaseRs)}</td>
      <td className={`${tdCls} hidden sm:table-cell`}>{kg(r.saleKg)}</td>
      <td className={tdCls}>{num(r.saleRs)}</td>
      <td className={`${tdCls} ${r.shortageKg < 0 ? 'text-amber-700 font-bold' : ''}`}>
        {kg(r.shortageKg)}
      </td>
      <td className={`${tdCls} font-bold ${r.grossProfit < 0 ? 'text-rose-700' : 'text-emerald-800'}`}>
        {num(r.grossProfit)}
      </td>
      <td className={`${tdCls} hidden sm:table-cell`}>{num(r.expenses)}</td>
      <td className={`${tdCls} font-black ${r.netProfit < 0 ? 'text-rose-700' : 'text-emerald-900'}`}>
        {num(r.netProfit)}
      </td>
    </>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="no-print flex items-center gap-2 text-xs font-bold text-slate-700">
          <input
            type="checkbox"
            checked={showMonthly}
            disabled={spanDays > 31}
            onChange={(e) => setMonthly(e.target.checked)}
            className="accent-emerald-600"
          />
          {isUrdu ? 'ماہانہ خلاصہ دکھائیں' : 'Monthly summary rows'}
          {spanDays > 31 && (
            <span className="text-slate-400">
              ({isUrdu ? '31 دن سے لمبی مدت — خودکار' : 'auto for periods over 31 days'})
            </span>
          )}
        </label>
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `Sale_Purchase_Profit_${range.startDate}_${range.endDate}.csv`,
              ['Date', 'Purchased kg', 'Purchase Rs', 'Sold kg', 'Sale Rs', 'Shortage kg', 'Gross profit (sale-purchase)', 'Expenses', 'Net profit'],
              [
                ...rows.map((r) => [r.date, r.purchaseKg, r.purchaseRs, r.saleKg, r.saleRs, r.shortageKg, r.grossProfit, r.expenses, r.netProfit]),
                ['TOTAL', report.totals.purchaseKg, report.totals.purchaseRs, report.totals.saleKg, report.totals.saleRs, report.totals.shortageKg, report.totals.grossProfit, report.totals.expenses, report.totals.netProfit],
              ]
            )
          }
        />
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-emerald-100 bg-emerald-50/60">
              <th className={thLeftCls}>{showMonthly ? (isUrdu ? 'مہینہ' : 'Month') : isUrdu ? 'تاریخ' : 'Date'}</th>
              <th className={`${thCls} hidden sm:table-cell`}>{isUrdu ? 'خریدا کلو' : 'Purchased kg'}</th>
              <th className={thCls}>{isUrdu ? 'خریداری روپے' : 'Purchase Rs'}</th>
              <th className={`${thCls} hidden sm:table-cell`}>{isUrdu ? 'بکا کلو' : 'Sold kg'}</th>
              <th className={thCls}>{isUrdu ? 'فروخت روپے' : 'Sale Rs'}</th>
              <th className={thCls}>{isUrdu ? 'باقی/کمی کلو' : 'Remaining kg'}</th>
              <th className={thCls}>{isUrdu ? 'منافع (فروخت−خرید)' : 'Gross profit'}</th>
              <th className={`${thCls} hidden sm:table-cell`}>{isUrdu ? 'اخراجات' : 'Expenses'}</th>
              <th className={thCls}>{isUrdu ? 'خالص منافع' : 'Net profit'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.date} className="border-b border-slate-100 hover:bg-emerald-50/40">
                {rowCells(r)}
              </tr>
            ))}
            <tr className="bg-emerald-100 font-black border-t-2 border-emerald-300">
              <td className={tdLeftCls}>{isUrdu ? 'کل میزان' : 'TOTAL'}</td>
              <td className={`${tdCls} hidden sm:table-cell`}>{kg(report.totals.purchaseKg)}</td>
              <td className={tdCls}>{num(report.totals.purchaseRs)}</td>
              <td className={`${tdCls} hidden sm:table-cell`}>{kg(report.totals.saleKg)}</td>
              <td className={tdCls}>{num(report.totals.saleRs)}</td>
              <td className={tdCls}>{kg(report.totals.shortageKg)}</td>
              <td className={tdCls}>{num(report.totals.grossProfit)}</td>
              <td className={`${tdCls} hidden sm:table-cell`}>{num(report.totals.expenses)}</td>
              <td className={tdCls}>{num(report.totals.netProfit)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Reconciliation of the two profit definitions */}
      <div className="rounded-2xl border border-emerald-200 overflow-hidden">
        <div className="bg-emerald-700 text-white text-sm font-black px-4 py-2 text-center">
          {isUrdu ? 'منافع کی دونوں تعریفوں کا ملان' : 'Reconciling the two profit definitions'}
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          {[
            {
              label: isUrdu
                ? '1) بلز والا منافع — فروخت − خریداری کے بل (سپلائر کھاتے والا حساب)'
                : '1) Bills-based profit — sale − purchase bills',
              value: recon.billsProfit,
              bold: true,
            },
            {
              label: isUrdu
                ? '2) بکے مال والا منافع — فروخت − بکے ہوئے کلو کی لاگت'
                : '2) COGS-based profit — sale − cost of kg actually sold',
              value: recon.cogsProfit,
              bold: true,
            },
            {
              label: isUrdu
                ? 'فرق (2 − 1) = نہ بکے اسٹاک کی مالیت میں تبدیلی'
                : 'Difference (2 − 1) = change in unsold stock value',
              value: recon.difference,
              bold: true,
            },
            {
              label: isUrdu ? 'اخراجات' : 'Expenses',
              value: -recon.expenses,
              bold: false,
            },
            {
              label: isUrdu ? 'خالص منافع (بلز والا)' : 'Net profit (bills-based)',
              value: recon.billsNetProfit,
              bold: true,
            },
            {
              label: isUrdu ? 'خالص منافع (بکے مال والا)' : 'Net profit (COGS-based)',
              value: recon.cogsNetProfit,
              bold: true,
            },
          ].map((line) => (
            <div key={line.label} className="flex items-center justify-between px-4 py-2.5">
              <span className={`text-slate-700 ${line.bold ? 'font-bold' : ''}`}>{line.label}</span>
              <span className={`font-mono ${line.bold ? 'font-black' : 'font-bold'} ${line.value < 0 ? 'text-rose-700' : 'text-emerald-900'}`}>
                {rsSigned(line.value)}
              </span>
            </div>
          ))}
        </div>
        <div className="px-4 py-3 bg-emerald-50/60">
          <Note>
            {isUrdu
              ? 'وضاحت: جو مال خریدا مگر ابھی نہیں بکا، اس کی لاگت بلز والے منافع میں کٹ جاتی ہے مگر بکے مال والے منافع میں نہیں — اسی لیے دونوں میں فرق آتا ہے۔ فرق مثبت ہو تو مال اسٹاک میں بڑھا ہے؛ فرق منفی ہو تو پرانا اسٹاک بکا ہے۔ یہ کوئی غلطی نہیں، اسٹاک کی مالیت کی تبدیلی ہے۔'
              : 'Why they differ: stock bought but not yet sold is deducted in the bills-based profit but not in the COGS-based profit. A positive difference means stock grew; negative means old stock was sold. It is the change in unsold stock value, not an error.'}
            {recon.isEstimate && (
              <>
                {' '}
                {isUrdu
                  ? `نوٹ: ${kg(recon.estimatedKg)} کی خریداری ریکارڈ میں نہیں، اس کی لاگت منڈی ریٹ سے تخمینہ لگائی گئی ہے۔`
                  : `Note: ${kg(recon.estimatedKg)} has no purchase on record; its cost is estimated at the mandi rate.`}
              </>
            )}
          </Note>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Aging summary
// ---------------------------------------------------------------------------
const AgingTab: React.FC<
  ReportsViewProps & { isUrdu: boolean; today: string; bizName: string }
> = ({ parties, ledgerEntries, isUrdu, today, bizName, onNavigateTab }) => {
  const summary = useMemo(
    () => computeAgingSummary(parties, ledgerEntries, today),
    [parties, ledgerEntries, today]
  );

  const table = (
    title: string,
    rows: AgingPartyRow[],
    totals: typeof summary.customerTotals,
    navTab: string,
    navLabel: string
  ) => (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-black text-emerald-900">{title}</h4>
        {onNavigateTab && (
          <button
            onClick={() => onNavigateTab(navTab)}
            className="no-print text-[11px] font-bold text-emerald-700 hover:underline"
          >
            {navLabel} ←
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-emerald-100 bg-emerald-50/60">
              <th className={thLeftCls}>{isUrdu ? 'نام' : 'Party'}</th>
              <th className={thCls}>0–7 {isUrdu ? 'دن' : 'days'}</th>
              <th className={thCls}>8–15 {isUrdu ? 'دن' : 'days'}</th>
              <th className={thCls}>16–30 {isUrdu ? 'دن' : 'days'}</th>
              <th className={thCls}>30+ {isUrdu ? 'دن' : 'days'}</th>
              <th className={thCls}>{isUrdu ? 'ایجنگ کل' : 'Aging total'}</th>
              <th className={thCls}>{isUrdu ? 'کھاتہ بیلنس' : 'Khata balance'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="py-3 px-2 text-slate-500">
                  {isUrdu ? 'کوئی بقایا نہیں۔' : 'No outstanding balances.'}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.partyId} className="border-b border-slate-100 hover:bg-emerald-50/40">
                <td className={tdLeftCls}>
                  <span className="font-bold text-slate-800">
                    {isUrdu ? r.urduName || r.name : r.name}
                  </span>
                  {r.unagedDifference !== 0 && (
                    <span className="block text-[10px] text-amber-700">
                      {isUrdu
                        ? `فرق ${rsSigned(r.unagedDifference)} (ابتدائی/دینا ہے، لینا ہے — ایجنگ میں نہیں)`
                        : `diff ${rsSigned(r.unagedDifference)} (opening/payable-receivable — not aged)`}
                    </span>
                  )}
                </td>
                <td className={tdCls}>{num(r.buckets.current)}</td>
                <td className={tdCls}>{num(r.buckets.days8to15)}</td>
                <td className={`${tdCls} ${r.buckets.days16to30 > 0 ? 'text-amber-700 font-bold' : ''}`}>
                  {num(r.buckets.days16to30)}
                </td>
                <td className={`${tdCls} ${r.buckets.days30plus > 0 ? 'text-rose-700 font-black' : ''}`}>
                  {num(r.buckets.days30plus)}
                </td>
                <td className={`${tdCls} font-bold`}>{num(r.bucketTotal)}</td>
                <td className={`${tdCls} font-black ${r.balance < 0 ? 'text-sky-700' : 'text-slate-900'}`}>
                  {r.balance < 0 ? `${num(Math.abs(r.balance))} ${r.partyType === 'customer' ? (isUrdu ? 'دینا ہے' : 'Payable') : (isUrdu ? 'لینا ہے' : 'Receivable')}` : num(r.balance)}
                </td>
              </tr>
            ))}
            <tr className="bg-emerald-100 font-black border-t-2 border-emerald-300">
              <td className={tdLeftCls}>
                {isUrdu ? 'کل میزان' : 'TOTAL'} ({totals.count})
              </td>
              <td className={tdCls}>{num(totals.current)}</td>
              <td className={tdCls}>{num(totals.days8to15)}</td>
              <td className={tdCls}>{num(totals.days16to30)}</td>
              <td className={tdCls}>{num(totals.days30plus)}</td>
              <td className={tdCls}>{num(totals.bucketTotal)}</td>
              <td className={tdCls}>{num(totals.balance)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `Aging_Summary_${today}.csv`,
              ['Type', 'Party', '0-7 days', '8-15 days', '16-30 days', '30+ days', 'Aging total', 'Khata balance'],
              [
                ...summary.customers.map((r) => ['Customer', r.name, r.buckets.current, r.buckets.days8to15, r.buckets.days16to30, r.buckets.days30plus, r.bucketTotal, r.balance]),
                ...summary.suppliers.map((r) => ['Supplier', r.name, r.buckets.current, r.buckets.days8to15, r.buckets.days16to30, r.buckets.days30plus, r.bucketTotal, r.balance]),
              ]
            )
          }
          onWhatsApp={() =>
            window.open(buildAgingWhatsAppUrl(summary, today, bizName), '_blank')
          }
        />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label={isUrdu ? 'گاہکوں سے لینا ہے' : 'Receivables'}
          value={rs(summary.customerTotals.balance)}
          sub={`${summary.customerTotals.count} ${isUrdu ? 'گاہک' : 'customers'}`}
          tone="emerald"
        />
        <StatCard
          label={isUrdu ? '30+ دن پرانا (گاہک)' : '30+ days (customers)'}
          value={rs(summary.customerTotals.days30plus)}
          tone="rose"
        />
        <StatCard
          label={isUrdu ? 'سپلائرز کو دینا ہے' : 'Payables'}
          value={rs(summary.supplierTotals.balance)}
          sub={`${summary.supplierTotals.count} ${isUrdu ? 'سپلائر' : 'suppliers'}`}
          tone="amber"
        />
        <StatCard
          label={isUrdu ? '30+ دن پرانا (سپلائر)' : '30+ days (suppliers)'}
          value={rs(summary.supplierTotals.days30plus)}
          tone="rose"
        />
      </div>
      {table(
        isUrdu ? 'گاہکوں کے بقایا جات (لینا ہے)' : 'Customer receivables',
        summary.customers,
        summary.customerTotals,
        'customer_ledger',
        isUrdu ? 'کسٹمر کھاتہ کھولیں' : 'Open customer khata'
      )}
      {table(
        isUrdu ? 'سپلائرز کے واجبات (دینا ہے)' : 'Supplier payables',
        summary.suppliers,
        summary.supplierTotals,
        'supplier',
        isUrdu ? 'سپلائر کھاتہ کھولیں' : 'Open supplier khata'
      )}
      <Note>
        {isUrdu
          ? 'ایجنگ FIFO طریقے سے ہے: وصولی سب سے پرانے بل سے کٹتی ہے، باقی رقم بل کی عمر کے حساب سے خانوں میں جاتی ہے۔ جہاں کھاتہ بیلنس اور ایجنگ کل میں فرق ہو (ابتدائی بیلنس جس کا اندراج اس ڈیوائس پر نہیں، یا دینا ہے/لینا ہے والی رقم) وہ فرق نام کے نیچے الگ لکھا ہے۔'
          : 'Aging is FIFO: payments clear the oldest bills first and the remainder is bucketed by bill age. Where khata balance and aging total differ (opening balance with no entry on this device, or a payable/receivable balance) the difference is shown under the name.'}
      </Note>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. Cash book + bank/wallet book
// ---------------------------------------------------------------------------
const CASH_BOOK_ACCOUNTS = [
  { code: '1010', labelUr: 'نقد کیش گلہ (1010)', labelEn: 'Cash in Hand (1010)' },
  { code: '1020', labelUr: 'بینک اکاؤنٹ (1020)', labelEn: 'Bank Account (1020)' },
  { code: '1030', labelUr: 'جاز کیش والٹ (1030)', labelEn: 'JazzCash Wallet (1030)' },
  { code: '1040', labelUr: 'ایزی پیسہ والٹ (1040)', labelEn: 'Easypaisa Wallet (1040)' },
];

const CashBookTab: React.FC<TabProps> = (props) => {
  const { accounts, range, isUrdu } = props;
  const [accountCode, setAccountCode] = useState('1010');
  const book = useMemo(
    () =>
      computeCashBook(
        accountCode,
        accounts,
        {
          invoices: props.invoices,
          receipts: props.receipts,
          purchases: props.purchases,
          expenses: props.expenses,
          generalEntries: props.generalEntries,
          parties: props.parties,
        },
        range.startDate,
        range.endDate
      ),
    [accountCode, accounts, props, range]
  );
  const account = accounts.find((a) => a.code === accountCode);
  const accountLabel = CASH_BOOK_ACCOUNTS.find((a) => a.code === accountCode);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="no-print flex flex-wrap gap-1.5">
          {CASH_BOOK_ACCOUNTS.map((a) => (
            <button
              key={a.code}
              onClick={() => setAccountCode(a.code)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold transition ${
                accountCode === a.code
                  ? 'bg-emerald-600 text-white shadow'
                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200'
              }`}
            >
              {isUrdu ? a.labelUr : a.labelEn}
            </button>
          ))}
        </div>
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `CashBook_${accountCode}_${range.startDate}_${range.endDate}.csv`,
              ['Date', 'Ref', 'Detail', 'Party', 'In (Wasooli)', 'Out (Adaigi)', 'Running balance'],
              [
                [range.startDate, '', 'Opening balance', '', '', '', book.periodOpeningBalance],
                ...book.rows.map((r) => [r.date, r.refNo, r.description, r.partyName, r.amountIn || '', r.amountOut || '', r.runningBalance]),
              ]
            )
          }
        />
      </div>

      <h4 className="text-sm font-black text-emerald-900">
        {isUrdu ? accountLabel?.labelUr : accountLabel?.labelEn}
        {account && (
          <span className="text-slate-500 font-bold">
            {' '}
            — {isUrdu ? account.urduName : account.name}
          </span>
        )}
      </h4>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-emerald-100 bg-emerald-50/60">
              <th className={thLeftCls}>{isUrdu ? 'تاریخ' : 'Date'}</th>
              <th className={thLeftCls}>{isUrdu ? 'حوالہ' : 'Ref'}</th>
              <th className={thLeftCls}>{isUrdu ? 'تفصیل' : 'Detail'}</th>
              <th className={thCls}>{isUrdu ? 'وصولی / جمع' : 'In'}</th>
              <th className={thCls}>{isUrdu ? 'ادائیگی / خرچ' : 'Out'}</th>
              <th className={thCls}>{isUrdu ? 'بیلنس' : 'Balance'}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-slate-50 font-bold border-b border-slate-200">
              <td className={tdLeftCls}>{range.startDate}</td>
              <td className={tdLeftCls}>—</td>
              <td className={tdLeftCls}>
                {isUrdu ? 'ابتدائی بیلنس (ریکارڈ کے مطابق)' : 'Opening balance (per record)'}
              </td>
              <td className={tdCls} />
              <td className={tdCls} />
              <td className={`${tdCls} font-black`}>{num(book.periodOpeningBalance)}</td>
            </tr>
            {book.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-3 px-2 text-slate-500">
                  {isUrdu ? 'اس مدت میں کوئی لین دین نہیں۔' : 'No movements in this period.'}
                </td>
              </tr>
            )}
            {book.rows.map((r, idx) => (
              <tr key={`${r.refNo}-${idx}`} className="border-b border-slate-100 hover:bg-emerald-50/40">
                <td className={tdLeftCls}>{r.date}</td>
                <td className={`${tdLeftCls} font-mono`}>{r.refNo}</td>
                <td className={tdLeftCls}>{isUrdu ? r.descriptionUrdu : r.description}</td>
                <td className={`${tdCls} text-emerald-700 font-bold`}>
                  {r.amountIn > 0 ? num(r.amountIn) : ''}
                </td>
                <td className={`${tdCls} text-rose-700 font-bold`}>
                  {r.amountOut > 0 ? num(r.amountOut) : ''}
                </td>
                <td className={`${tdCls} font-bold ${r.runningBalance < 0 ? 'text-rose-700' : ''}`}>
                  {num(r.runningBalance)}
                </td>
              </tr>
            ))}
            <tr className="bg-emerald-100 font-black border-t-2 border-emerald-300">
              <td className={tdLeftCls} colSpan={3}>
                {isUrdu ? 'مدت کا میزان / اختتامی بیلنس' : 'Period total / closing balance'}
              </td>
              <td className={tdCls}>{num(book.periodIn)}</td>
              <td className={tdCls}>{num(book.periodOut)}</td>
              <td className={tdCls}>{num(book.periodClosingBalance)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="rounded-2xl border border-emerald-200 overflow-hidden">
        <div className="bg-emerald-700 text-white text-sm font-black px-4 py-2 text-center">
          {isUrdu ? 'اکاؤنٹ بیلنس سے ملان (Tie-out)' : 'Tie-out vs account balance'}
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          {[
            {
              label: isUrdu
                ? 'ابتدائی بیلنس (ریکارڈ کے مطابق) — دستاویزات سے باہر کا بیلنس'
                : 'Opening anchor (per record) — balance outside the documents',
              value: book.openingAnchor,
            },
            {
              label: isUrdu ? 'مدت کے اختتام پر بیلنس' : 'Balance at period end',
              value: book.periodClosingBalance,
            },
            {
              label: isUrdu
                ? 'مدت کے بعد کا لین دین (خالص)'
                : 'Net movements after the period',
              value: book.movementsAfterPeriodNet,
            },
            {
              label: isUrdu
                ? `چارٹ آف اکاؤنٹس بیلنس (${accountCode})`
                : `Chart of accounts balance (${accountCode})`,
              value: book.coaBalance,
            },
            {
              label: isUrdu ? 'فرق' : 'Difference',
              value: book.tieOutDifference,
            },
          ].map((line) => (
            <div key={line.label} className="flex items-center justify-between px-4 py-2.5">
              <span className="text-slate-700 font-semibold">{line.label}</span>
              <span className={`font-mono font-black ${line.value < 0 ? 'text-rose-700' : 'text-emerald-900'}`}>
                {rsSigned(line.value)}
              </span>
            </div>
          ))}
        </div>
      </div>
      <Note>
        {isUrdu
          ? 'یہ بک دستاویزات سے بنتی ہے: فروخت پر وصولی، وصولی/ادائیگی واؤچر، خریداری پر ادائیگی، اخراجات اور جرنل اندراجات۔ ابتدائی بیلنس وہ رقم ہے جو دستاویزات میں نہیں آتی (مثلاً سسٹم شروع کرتے وقت کا کیش/بینک بیلنس) — اسی لیے اختتامی بیلنس اکاؤنٹ بیلنس سے ملتا ہے۔ اگر ابتدائی بیلنس غیر معمولی لگے تو کوئی پرانا اندراج غائب ہو سکتا ہے۔'
          : 'This book is derived from documents: sale receipts, vouchers, purchase payments, expenses and journal entries. The opening anchor is whatever the documents cannot explain (e.g. cash/bank when the system started) — which is why the closing ties to the account balance. An implausible anchor usually means a missing old entry.'}
      </Note>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Expense by head
// ---------------------------------------------------------------------------
const ExpenseTab: React.FC<TabProps> = ({ expenses, invoices, vehicles, range, isUrdu }) => {
  const report = useMemo(
    () => computeExpenseByHead(expenses, invoices, vehicles, range.startDate, range.endDate),
    [expenses, invoices, vehicles, range]
  );
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `Expense_By_Head_${range.startDate}_${range.endDate}.csv`,
              ['Head', 'Amount Rs', 'Count', 'Share %', 'Rs per kg sold'],
              report.rows.map((r) => [r.nameEn, r.amount, r.count, r.sharePct.toFixed(1), r.perKgSold.toFixed(2)])
            )
          }
        />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <StatCard label={isUrdu ? 'کل اخراجات' : 'Total expenses'} value={rs(report.total)} tone="rose" />
        <StatCard label={isUrdu ? 'بکا مال' : 'Kg sold'} value={kg(report.soldKg)} tone="emerald" />
        <StatCard
          label={isUrdu ? 'خرچ فی کلو فروخت' : 'Expense per kg sold'}
          value={`Rs ${report.perKgSoldTotal.toFixed(2)}`}
          tone="amber"
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-emerald-100 bg-emerald-50/60">
              <th className={thLeftCls}>{isUrdu ? 'مد' : 'Head'}</th>
              <th className={thCls}>{isUrdu ? 'رقم روپے' : 'Amount Rs'}</th>
              <th className={thCls}>{isUrdu ? 'اندراجات' : 'Entries'}</th>
              <th className={thCls}>{isUrdu ? 'حصہ %' : 'Share %'}</th>
              <th className={thCls}>{isUrdu ? 'روپے فی کلو فروخت' : 'Rs / kg sold'}</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => (
              <tr key={r.category} className="border-b border-slate-100 hover:bg-emerald-50/40">
                <td className={`${tdLeftCls} font-bold text-slate-800`}>
                  {isUrdu ? r.nameUr : r.nameEn}
                </td>
                <td className={`${tdCls} font-black`}>{num(r.amount)}</td>
                <td className={tdCls}>{r.count}</td>
                <td className={tdCls}>{r.sharePct.toFixed(1)}%</td>
                <td className={tdCls}>{r.perKgSold.toFixed(2)}</td>
              </tr>
            ))}
            <tr className="bg-emerald-100 font-black border-t-2 border-emerald-300">
              <td className={tdLeftCls}>{isUrdu ? 'کل میزان' : 'TOTAL'}</td>
              <td className={tdCls}>{num(report.total)}</td>
              <td className={tdCls}>{report.rows.reduce((s, r) => s + r.count, 0)}</td>
              <td className={tdCls}>100%</td>
              <td className={tdCls}>{report.perKgSoldTotal.toFixed(2)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {report.vehicleFuel.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-black text-emerald-900">
            {isUrdu ? 'گاڑی وار ڈیزل خرچ' : 'Fuel by vehicle'}
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-emerald-100 bg-emerald-50/60">
                  <th className={thLeftCls}>{isUrdu ? 'گاڑی' : 'Vehicle'}</th>
                  <th className={thCls}>{isUrdu ? 'ڈیزل روپے' : 'Fuel Rs'}</th>
                  <th className={thCls}>{isUrdu ? 'اندراجات' : 'Entries'}</th>
                </tr>
              </thead>
              <tbody>
                {report.vehicleFuel.map((v) => (
                  <tr key={v.vehicleId || 'none'} className="border-b border-slate-100">
                    <td className={`${tdLeftCls} font-bold`}>{v.plateNumber}</td>
                    <td className={`${tdCls} font-black`}>{num(v.amount)}</td>
                    <td className={tdCls}>{v.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 5. Stock report + reconciliation
// ---------------------------------------------------------------------------
const StockTab: React.FC<TabProps> = ({
  inventory,
  purchases,
  invoices,
  generalEntries,
  range,
  isUrdu,
}) => {
  const report = useMemo(
    () =>
      computeStockReport(
        inventory,
        purchases,
        invoices,
        generalEntries,
        range.startDate,
        range.endDate
      ),
    [inventory, purchases, invoices, generalEntries, range]
  );

  const lines: { label: string; value: string; bold?: boolean; tone?: string }[] = [
    {
      label: isUrdu ? 'مدت کے شروع میں دستاویزی اسٹاک' : 'Derived stock at period start',
      value: kg(report.openingDerivedKg),
    },
    {
      label: isUrdu ? '+ خریدا مال' : '+ Purchased',
      value: `${kg(report.purchasedKg)} (${num(report.purchasedBirds)} ${isUrdu ? 'مرغ' : 'birds'})`,
    },
    {
      label: isUrdu ? '− بکا مال' : '− Sold',
      value: `${kg(report.soldKg)} (${num(report.soldBirds)} ${isUrdu ? 'مرغ' : 'birds'})`,
    },
    {
      label: isUrdu ? '− اموات (جرنل اندراج سے)' : '− Mortality (from journal entries)',
      value: kg(report.mortalityJvKg),
    },
    {
      label: isUrdu ? '= مدت کے اختتام پر دستاویزی اسٹاک' : '= Derived stock at period end',
      value: kg(report.closingDerivedKg),
      bold: true,
    },
    {
      label: isUrdu
        ? 'مدت کی کمی (خریدا − بکا)'
        : 'Period shortage (purchased − sold)',
      value: `${kg(report.shortageKg)} (${report.shortagePct.toFixed(2)}%)`,
      bold: true,
      tone: report.shortageKg > 0 ? 'text-amber-700' : '',
    },
    {
      label: isUrdu
        ? 'خریداری پر درج اموات (نیٹ وزن سے پہلے ہی کم ہے)'
        : 'Mortality on purchases (already out of net weight)',
      value: kg(report.purchaseMortalityKg),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `Stock_Report_${range.startDate}_${range.endDate}.csv`,
              ['Item', 'Value'],
              [
                ['Counter kg (BR-LIVE)', report.counterKg],
                ['Counter birds', report.counterBirds],
                ['Derived kg all-time', report.derivedKgAllTime],
                ['Difference kg (counter-derived)', report.differenceKg],
                ['Opening derived kg', report.openingDerivedKg],
                ['Purchased kg', report.purchasedKg],
                ['Sold kg', report.soldKg],
                ['Mortality JV kg', report.mortalityJvKg],
                ['Closing derived kg', report.closingDerivedKg],
                ['Shortage kg', report.shortageKg],
                ['Shortage %', report.shortagePct.toFixed(2)],
                ['Counter value at avg rate', report.counterValueAtAvg],
                ['Counter value at latest rate', report.counterValueAtLatest],
              ]
            )
          }
        />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label={isUrdu ? 'کاؤنٹر اسٹاک (BR-LIVE)' : 'Counter stock (BR-LIVE)'}
          value={kg(report.counterKg)}
          sub={`${num(report.counterBirds)} ${isUrdu ? 'مرغ' : 'birds'}`}
          tone="emerald"
        />
        <StatCard
          label={isUrdu ? 'دستاویزی اسٹاک (خریدا−بکا−اموات)' : 'Derived stock (bought−sold−mortality)'}
          value={kg(report.derivedKgAllTime)}
          sub={`${num(report.derivedBirdsAllTime)} ${isUrdu ? 'مرغ' : 'birds'}`}
          tone="slate"
        />
        <StatCard
          label={isUrdu ? 'فرق (کاؤنٹر − دستاویزی)' : 'Difference (counter − derived)'}
          value={kg(report.differenceKg)}
          tone={Math.abs(report.differenceKg) > 0.5 ? 'amber' : 'emerald'}
        />
        <StatCard
          label={isUrdu ? 'کاؤنٹر اسٹاک کی مالیت (اوسط ریٹ)' : 'Counter value (avg rate)'}
          value={rs(report.counterValueAtAvg)}
          sub={`${isUrdu ? 'تازہ ریٹ پر' : 'at latest rate'} ${rs(report.counterValueAtLatest)}`}
          tone="emerald"
        />
      </div>

      {!report.counterPresent && (
        <Note>
          {isUrdu
            ? 'BR-LIVE اسٹاک ریکارڈ موجود نہیں — کاؤنٹر اسٹاک صفر دکھایا گیا ہے۔'
            : 'No BR-LIVE stock record exists — counter stock is shown as zero.'}
        </Note>
      )}

      <div className="rounded-2xl border border-emerald-200 overflow-hidden">
        <div className="bg-emerald-700 text-white text-sm font-black px-4 py-2 text-center">
          {isUrdu ? 'مدت میں مال کی آمد و رفت (دستاویزی)' : 'Period stock movement (derived)'}
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          {lines.map((line) => (
            <div key={line.label} className="flex items-center justify-between px-4 py-2.5">
              <span className={`text-slate-700 ${line.bold ? 'font-bold' : ''}`}>{line.label}</span>
              <span className={`font-mono ${line.bold ? 'font-black' : 'font-bold'} ${line.tone ?? ''}`}>
                {line.value}
              </span>
            </div>
          ))}
          <div className="flex items-center justify-between px-4 py-2.5 bg-amber-50">
            <span className="text-amber-900 font-bold">
              {isUrdu
                ? 'غیر درج شدہ ابتدائی اسٹاک / فرق (کاؤنٹر − دستاویزی، کل مدت)'
                : 'Unrecorded opening stock / difference (counter − derived, all-time)'}
            </span>
            <span className="font-mono font-black text-amber-900">{kg(report.differenceKg)}</span>
          </div>
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-slate-700 font-semibold">
              {isUrdu ? 'اوسط خرید ریٹ فی کلو / تازہ ریٹ فی کلو' : 'Avg / latest purchase rate per kg'}
            </span>
            <span className="font-mono font-bold">
              Rs {report.avgPurchaseRatePerKg.toFixed(2)} / Rs{' '}
              {report.latestPurchaseRatePerKg.toFixed(2)}
            </span>
          </div>
        </div>
      </div>

      <Note>
        {isUrdu
          ? 'ایماندارانہ وضاحت: دستاویزی اسٹاک صرف درج شدہ خریداری، فروخت اور اموات کے جرنل اندراجات سے بنتا ہے۔ اگر فرق بڑا ہے تو اس کا مطلب ہے کہ سسٹم شروع کرتے وقت کا اسٹاک خریداری کے طور پر درج نہیں ہوا، یا کوئی خرید/فروخت درج ہونے سے رہ گئی ہے۔ فرق چھپایا نہیں گیا — ابتدائی اسٹاک درج کر دیں تو یہ فرق ختم ہو جائے گا۔'
          : 'Honest note: derived stock comes only from recorded purchases, sales and mortality journal entries. A large difference means opening stock was never entered as a purchase, or an entry is missing. The difference is shown, not hidden — entering the opening stock will clear it.'}
      </Note>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 6. Rate history
// ---------------------------------------------------------------------------
const RatesTab: React.FC<TabProps> = ({ mandiRates, invoices, purchases, range, isUrdu }) => {
  const report = useMemo(
    () => computeRateHistory(mandiRates, invoices, purchases, range.startDate, range.endDate),
    [mandiRates, invoices, purchases, range]
  );
  const chartData = report.rows
    .filter((r) => r.mandiRate > 0 || r.purchaseRate > 0 || r.saleRate > 0)
    .map((r) => ({
      date: r.date.slice(5),
      mandi: r.mandiRate > 0 ? r.mandiRate : null,
      purchase: r.purchaseRate > 0 ? r.purchaseRate : null,
      sale: r.saleRate > 0 ? r.saleRate : null,
    }));

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `Rate_History_${range.startDate}_${range.endDate}.csv`,
              ['Date', 'Mandi rate /40kg', 'Mandi source', 'Purchase rate /40kg (weighted)', 'Purchased kg', 'Sale rate /40kg (weighted)', 'Sold kg'],
              report.rows.map((r) => [r.date, r.mandiRate || '', r.mandiSource, r.purchaseRate || '', r.purchaseKg, r.saleRate || '', r.saleKg])
            )
          }
        />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <StatCard
          label={isUrdu ? 'اوسط منڈی ریٹ /40کلو' : 'Avg mandi rate /40kg'}
          value={report.avgMandiRate > 0 ? rs(report.avgMandiRate) : '—'}
          tone="rose"
        />
        <StatCard
          label={isUrdu ? 'اوسط خرید ریٹ /40کلو' : 'Weighted purchase rate /40kg'}
          value={report.weightedPurchaseRate > 0 ? rs(report.weightedPurchaseRate) : '—'}
          tone="amber"
        />
        <StatCard
          label={isUrdu ? 'اوسط فروخت ریٹ /40کلو' : 'Weighted sale rate /40kg'}
          value={report.weightedSaleRate > 0 ? rs(report.weightedSaleRate) : '—'}
          tone="emerald"
        />
      </div>

      {chartData.length > 1 && (
        <div className="no-print h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="#64748b" />
              <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} stroke="#64748b" />
              <Tooltip
                formatter={(val: unknown) => [`Rs ${Number(val).toLocaleString()}/40kg`]}
                contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
              <Line type="monotone" dataKey="mandi" name={isUrdu ? 'منڈی ریٹ' : 'Mandi'} stroke="#dc2626" strokeWidth={2} strokeDasharray="4 4" dot={{ r: 3 }} connectNulls />
              <Line type="monotone" dataKey="purchase" name={isUrdu ? 'خرید ریٹ' : 'Purchase'} stroke="#d97706" strokeWidth={2} dot={{ r: 3 }} connectNulls />
              <Line type="monotone" dataKey="sale" name={isUrdu ? 'فروخت ریٹ' : 'Sale'} stroke="#059669" strokeWidth={3} dot={{ r: 4 }} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-emerald-100 bg-emerald-50/60">
              <th className={thLeftCls}>{isUrdu ? 'تاریخ' : 'Date'}</th>
              <th className={thCls}>{isUrdu ? 'منڈی ریٹ /40کلو' : 'Mandi /40kg'}</th>
              <th className={thCls}>{isUrdu ? 'خرید ریٹ /40کلو' : 'Purchase /40kg'}</th>
              <th className={`${thCls} hidden sm:table-cell`}>{isUrdu ? 'خریدا کلو' : 'Purchased kg'}</th>
              <th className={thCls}>{isUrdu ? 'فروخت ریٹ /40کلو' : 'Sale /40kg'}</th>
              <th className={`${thCls} hidden sm:table-cell`}>{isUrdu ? 'بکا کلو' : 'Sold kg'}</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => (
              <tr key={r.date} className="border-b border-slate-100 hover:bg-emerald-50/40">
                <td className={tdLeftCls}>{r.date}</td>
                <td className={`${tdCls} font-bold text-rose-700`}>
                  {r.mandiRate > 0 ? num(r.mandiRate) : '—'}
                  {r.mandiSource === 'invoice' && (
                    <span className="block text-[10px] font-normal text-slate-400">
                      {isUrdu ? '(بل سے)' : '(from invoice)'}
                    </span>
                  )}
                </td>
                <td className={`${tdCls} font-bold text-amber-700`}>
                  {r.purchaseRate > 0 ? num(r.purchaseRate) : '—'}
                </td>
                <td className={tdCls}>{r.purchaseKg > 0 ? kg(r.purchaseKg) : '—'}</td>
                <td className={`${tdCls} font-bold text-emerald-800`}>
                  {r.saleRate > 0 ? num(r.saleRate) : '—'}
                </td>
                <td className={tdCls}>{r.saleKg > 0 ? kg(r.saleKg) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Note>
        {isUrdu
          ? 'خرید اور فروخت ریٹ کلو کے وزن سے اوسط (weighted) ہیں۔ جس دن منڈی ریٹ درج نہیں، اس دن کے بلوں پر لکھا منڈی ریٹ دکھایا گیا ہے اور (بل سے) لکھا ہے۔ منڈی ہسٹری آخری 90 اندراجات تک لوڈ ہوتی ہے۔'
          : 'Purchase and sale rates are kg-weighted averages. Days with no mandi row show the mandi rate written on that day\u2019s invoices, marked (from invoice). Mandi history loads the latest 90 rows.'}
      </Note>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 7. Top parties + dead/slow accounts
// ---------------------------------------------------------------------------
const TopTab: React.FC<TabProps & { today: string }> = (props) => {
  const { range, isUrdu, today } = props;
  const report = useMemo(
    () =>
      computeTopParties(
        props.parties,
        props.invoices,
        props.receipts,
        props.purchases,
        props.ledgerEntries,
        range.startDate,
        range.endDate,
        today
      ),
    [props, range, today]
  );
  const bucketLabel = (b: string, partyType: 'customer' | 'supplier') =>
    b === 'advance'
      ? partyType === 'customer'
        ? isUrdu
          ? 'دینا ہے'
          : 'Payable'
        : isUrdu
          ? 'لینا ہے'
          : 'Receivable'
      : b === 'none'
        ? '—'
        : `${b} ${isUrdu ? 'دن' : 'days'}`;

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `Top_Parties_${range.startDate}_${range.endDate}.csv`,
              ['Section', 'Party', 'Amount Rs', 'Kg', 'Count', 'Collections/Paid Rs', 'Balance Rs', 'Last activity'],
              [
                ...report.topCustomers.map((r) => ['Top customer', r.name, r.salesRs, r.salesKg, r.invoiceCount, r.collections, r.balance, '']),
                ...report.topSuppliers.map((r) => ['Top supplier', r.name, r.purchaseRs, r.purchaseKg, r.purchaseCount, r.paid, r.balance, '']),
                ...report.deadAccounts.map((r) => [`Dead/slow ${r.partyType}`, r.name, '', '', '', '', r.balance, r.lastActivityDate ?? 'none']),
              ]
            )
          }
        />
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <div className="space-y-2">
          <h4 className="text-sm font-black text-emerald-900">
            {isUrdu ? 'ٹاپ گاہک (فروخت کے حساب سے)' : 'Top customers by sales'}
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-emerald-100 bg-emerald-50/60">
                  <th className={thLeftCls}>{isUrdu ? 'گاہک' : 'Customer'}</th>
                  <th className={thCls}>{isUrdu ? 'فروخت' : 'Sales'}</th>
                  <th className={thCls}>{isUrdu ? 'کلو' : 'Kg'}</th>
                  <th className={thCls}>{isUrdu ? 'وصولی' : 'Collections'}</th>
                  <th className={thCls}>{isUrdu ? 'بقایا' : 'Balance'}</th>
                </tr>
              </thead>
              <tbody>
                {report.topCustomers.length === 0 && (
                  <tr><td colSpan={5} className="py-3 px-2 text-slate-500">{isUrdu ? 'اس مدت میں فروخت نہیں۔' : 'No sales in this period.'}</td></tr>
                )}
                {report.topCustomers.map((r, i) => (
                  <tr key={r.partyId} className="border-b border-slate-100 hover:bg-emerald-50/40">
                    <td className={`${tdLeftCls} font-bold`}>
                      {i + 1}. {isUrdu ? r.urduName || r.name : r.name}
                    </td>
                    <td className={`${tdCls} font-black`}>{num(r.salesRs)}</td>
                    <td className={tdCls}>{kg(r.salesKg)}</td>
                    <td className={tdCls}>{num(r.collections)}</td>
                    <td className={tdCls}>{num(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-sm font-black text-emerald-900">
            {isUrdu ? 'ٹاپ سپلائر (خریداری کے حساب سے)' : 'Top suppliers by purchases'}
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-emerald-100 bg-emerald-50/60">
                  <th className={thLeftCls}>{isUrdu ? 'سپلائر' : 'Supplier'}</th>
                  <th className={thCls}>{isUrdu ? 'خریداری' : 'Purchases'}</th>
                  <th className={thCls}>{isUrdu ? 'کلو' : 'Kg'}</th>
                  <th className={thCls}>{isUrdu ? 'ادائیگی' : 'Paid'}</th>
                  <th className={thCls}>{isUrdu ? 'واجب' : 'Payable'}</th>
                </tr>
              </thead>
              <tbody>
                {report.topSuppliers.length === 0 && (
                  <tr><td colSpan={5} className="py-3 px-2 text-slate-500">{isUrdu ? 'اس مدت میں خریداری نہیں۔' : 'No purchases in this period.'}</td></tr>
                )}
                {report.topSuppliers.map((r, i) => (
                  <tr key={r.partyId} className="border-b border-slate-100 hover:bg-emerald-50/40">
                    <td className={`${tdLeftCls} font-bold`}>
                      {i + 1}. {isUrdu ? r.urduName || r.name : r.name}
                    </td>
                    <td className={`${tdCls} font-black`}>{num(r.purchaseRs)}</td>
                    <td className={`${tdCls} hidden sm:table-cell`}>{kg(r.purchaseKg)}</td>
                    <td className={tdCls}>{num(r.paid)}</td>
                    <td className={tdCls}>{num(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-black text-rose-800">
          {isUrdu
            ? 'سست / بند اکاؤنٹس — بقایا ہے مگر 30+ دن سے کوئی لین دین نہیں'
            : 'Dead / slow accounts — balance outstanding, no activity for 30+ days'}
        </h4>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-rose-100 bg-rose-50/60">
                <th className={thLeftCls}>{isUrdu ? 'نام' : 'Party'}</th>
                <th className={thLeftCls}>{isUrdu ? 'قسم' : 'Type'}</th>
                <th className={thCls}>{isUrdu ? 'بقایا' : 'Balance'}</th>
                <th className={thCls}>{isUrdu ? 'آخری لین دین' : 'Last activity'}</th>
                <th className={thCls}>{isUrdu ? 'خاموش دن' : 'Days silent'}</th>
                <th className={thCls}>{isUrdu ? 'ایجنگ خانہ' : 'Aging bucket'}</th>
              </tr>
            </thead>
            <tbody>
              {report.deadAccounts.length === 0 && (
                <tr><td colSpan={6} className="py-3 px-2 text-slate-500">{isUrdu ? 'کوئی سست اکاؤنٹ نہیں — سب فعال ہیں۔' : 'No dead accounts — everyone is active.'}</td></tr>
              )}
              {report.deadAccounts.map((r) => (
                <tr key={r.partyId} className="border-b border-slate-100 hover:bg-rose-50/40">
                  <td className={`${tdLeftCls} font-bold`}>{isUrdu ? r.urduName || r.name : r.name}</td>
                  <td className={tdLeftCls}>
                    {r.partyType === 'customer' ? (isUrdu ? 'گاہک' : 'Customer') : isUrdu ? 'سپلائر' : 'Supplier'}
                  </td>
                  <td className={`${tdCls} font-black ${r.balance < 0 ? 'text-sky-700' : 'text-rose-700'}`}>
                    {num(r.balance)}
                  </td>
                  <td className={tdCls}>{r.lastActivityDate ?? (isUrdu ? 'کوئی اندراج نہیں' : 'no entries')}</td>
                  <td className={tdCls}>{r.daysInactive ?? '—'}</td>
                  <td className={tdCls}>{bucketLabel(r.agingBucket, r.partyType)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Note>
          {isUrdu
            ? `صفر بیلنس والے خاموش اکاؤنٹس (30+ دن کوئی لین دین نہیں): ${report.zeroBalanceInactiveCount} — یہ اوپر کی فہرست میں نہیں، صرف گنتی دکھائی ہے۔ وصولی میں بل پر لی گئی رقم اور واؤچر دونوں شامل ہیں؛ ادائیگی میں خرید پر دی گئی رقم اور واؤچر دونوں شامل ہیں۔`
            : `Zero-balance inactive accounts (30+ days silent): ${report.zeroBalanceInactiveCount} — counted only, not listed above. Collections include at-sale receipts plus vouchers; paid includes at-purchase payments plus vouchers.`}
        </Note>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 8. Day closing sheet
// ---------------------------------------------------------------------------
const ClosingTab: React.FC<
  ReportsViewProps & { isUrdu: boolean; bizName: string }
> = (props) => {
  const { isUrdu, bizName } = props;
  const [date, setDate] = useState(todayPKT());
  const report = useMemo(
    () =>
      computeDayClosingReport(date, {
        invoices: props.invoices,
        receipts: props.receipts,
        purchases: props.purchases,
        expenses: props.expenses,
        generalEntries: props.generalEntries,
        parties: props.parties,
      }),
    [date, props]
  );

  const section = (
    title: string,
    lines: { label: string; value: string; bold?: boolean; tone?: string }[]
  ) => (
    <div className="rounded-2xl border border-emerald-200 overflow-hidden">
      <div className="bg-emerald-700 text-white text-sm font-black px-4 py-2 text-center">
        {title}
      </div>
      <div className="divide-y divide-slate-100 text-sm">
        {lines.map((line) => (
          <div key={line.label} className="flex items-center justify-between px-4 py-2.5">
            <span className={`text-slate-700 ${line.bold ? 'font-bold' : ''}`}>{line.label}</span>
            <span className={`font-mono ${line.bold ? 'font-black' : 'font-bold'} ${line.tone ?? ''}`}>
              {line.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="no-print flex items-center gap-2 text-xs font-bold text-slate-700">
          {isUrdu ? 'تاریخ منتخب کریں:' : 'Pick a date:'}
          <input
            type="date"
            value={date}
            max={todayPKT()}
            onChange={(e) => setDate(e.target.value)}
            className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500"
          />
        </label>
        <ActionButtons
          isUrdu={isUrdu}
          onCsv={() =>
            downloadCsv(
              `Day_Closing_${date}.csv`,
              ['Item', 'Value'],
              [
                ['Date', date],
                ['Sales Rs', report.salesRs],
                ['Sales kg', report.salesKg],
                ['Invoices', report.invoiceCount],
                ['Collections', report.collections],
                ['Collections cash', report.collectionsCash],
                ['Collections bank/wallet', report.collectionsBankWallet],
                ['Supplier payments', report.supplierPayments],
                ['Expenses', report.expenses],
                ['Cash expected movement', report.cashExpectedMovement],
                ['Bank/wallet expected movement', report.bankWalletExpectedMovement],
                ['Purchased kg', report.purchasedKg],
                ['Purchased Rs', report.purchasedRs],
                ['Sold kg', report.soldKg],
                ['Shortage kg', report.shortageKg],
                ['Gross profit (bills)', report.grossProfit],
                ['Net profit', report.netProfit],
              ]
            )
          }
        />
      </div>

      <div className="text-center border border-dashed border-emerald-300 rounded-xl py-3">
        <p className="font-black text-emerald-900">{bizName}</p>
        <p className="text-sm font-bold text-slate-700">
          {isUrdu ? 'ڈے کلوزنگ شیٹ' : 'Day Closing Sheet'} — {date}
        </p>
        <p className="text-[11px] text-slate-500">
          {isUrdu
            ? 'دستاویزات سے خودکار — نقد گنتی سے ملان کے لیے'
            : 'Derived from documents — for matching against the physical cash count'}
        </p>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        {section(isUrdu ? 'فروخت و وصولی' : 'Sales & collections', [
          {
            label: isUrdu ? `کل فروخت (${report.invoiceCount} بل)` : `Total sales (${report.invoiceCount} invoices)`,
            value: rs(report.salesRs),
            bold: true,
          },
          { label: isUrdu ? 'بکا مال' : 'Kg sold', value: kg(report.soldKg) },
          { label: isUrdu ? 'نقد وصولی' : 'Cash collections', value: rs(report.collectionsCash) },
          {
            label: isUrdu ? 'بینک/والٹ وصولی' : 'Bank/wallet collections',
            value: rs(report.collectionsBankWallet),
          },
          {
            label: isUrdu ? 'کل وصولی' : 'Total collections',
            value: rs(report.collections),
            bold: true,
            tone: 'text-emerald-800',
          },
        ])}
        {section(isUrdu ? 'ادائیگی و اخراجات' : 'Payments & expenses', [
          {
            label: isUrdu ? 'سپلائر کو نقد ادائیگی' : 'Supplier cash payments',
            value: rs(report.supplierPaymentsCash),
          },
          {
            label: isUrdu ? 'سپلائر کو بینک/والٹ ادائیگی' : 'Supplier bank/wallet payments',
            value: rs(report.supplierPaymentsBankWallet),
          },
          {
            label: isUrdu ? 'کل سپلائر ادائیگی' : 'Total supplier payments',
            value: rs(report.supplierPayments),
            bold: true,
          },
          { label: isUrdu ? 'نقد اخراجات' : 'Cash expenses', value: rs(report.expensesCash) },
          {
            label: isUrdu ? 'بینک/والٹ اخراجات' : 'Bank/wallet expenses',
            value: rs(report.expensesBankWallet),
          },
          { label: isUrdu ? 'کل اخراجات' : 'Total expenses', value: rs(report.expenses), bold: true, tone: 'text-rose-700' },
        ])}
        {section(isUrdu ? 'کیش ملان' : 'Cash reconciliation', [
          {
            label: isUrdu ? 'جرنل سے نقد حرکت (خالص)' : 'Journal cash movement (net)',
            value: rsSigned(report.journalCashNet),
          },
          {
            label: isUrdu ? 'متوقع نقد حرکت (گلہ)' : 'Expected cash movement (galla)',
            value: rsSigned(report.cashExpectedMovement),
            bold: true,
            tone: report.cashExpectedMovement < 0 ? 'text-rose-700' : 'text-emerald-800',
          },
          {
            label: isUrdu ? 'متوقع بینک/والٹ حرکت' : 'Expected bank/wallet movement',
            value: rsSigned(report.bankWalletExpectedMovement),
            bold: true,
          },
        ])}
        {section(isUrdu ? 'مال و منافع' : 'Stock & profit', [
          {
            label: isUrdu ? 'خریدا مال' : 'Purchased',
            value: `${kg(report.purchasedKg)} — ${rs(report.purchasedRs)}`,
          },
          { label: isUrdu ? 'بکا مال' : 'Sold', value: kg(report.soldKg) },
          {
            label: isUrdu ? 'کمی (خریدا − بکا)' : 'Shortage (purchased − sold)',
            value: kg(report.shortageKg),
            bold: true,
            tone: report.shortageKg > 0 ? 'text-amber-700' : '',
          },
          {
            label: isUrdu ? 'منافع (فروخت − خریداری بل)' : 'Gross profit (sale − purchase bills)',
            value: rsSigned(report.grossProfit),
            bold: true,
          },
          {
            label: isUrdu ? 'خالص منافع (اخراجات کے بعد)' : 'Net profit (after expenses)',
            value: rsSigned(report.netProfit),
            bold: true,
            tone: report.netProfit < 0 ? 'text-rose-700' : 'text-emerald-800',
          },
        ])}
      </div>

      <Note>
        {isUrdu
          ? 'متوقع نقد حرکت اسی دن کی کیش بک (1010) سے ملتی ہے: نقد وصولی − نقد ادائیگی − نقد اخراجات ± جرنل۔ دن کے شروع کے گلے میں یہ رقم جمع/منفی کریں تو دن کے اختتام کا متوقع گلہ نکل آئے گا، جس سے اصل گنتی کا ملان کریں۔'
          : 'Expected cash movement ties to that day\u2019s cash book (1010): cash collections − cash payments − cash expenses ± journal. Add it to the morning galla to get the expected evening galla, then match the physical count.'}
      </Note>
    </div>
  );
};
