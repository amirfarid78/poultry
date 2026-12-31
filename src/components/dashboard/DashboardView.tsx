import React, { useState } from 'react';
import { 
  Party, 
  Invoice, 
  ReceiptVoucher, 
  OrderItem, 
  Vehicle, 
  Trip, 
  InventoryItem, 
  AccountItem, 
  UserRole,
  ExpenseItem,
  LedgerEntry,
  Purchase
} from '../../types';
import { formatPKR, generateLedgerWhatsAppUrl, computeTodayKpis, computeFifoProfit, computePurchaseSaleSummary, computePaisaCircle, getPurchaseSalePeriodRange, todayPKT, isVoidReversalRow, sortPartiesBySequence } from '../../utils/calculations';
import { loadReminders, dueReminderCount } from '../../utils/reminders';
import { CapitalToolsModal, type CapitalToolTab } from '../common/CapitalToolsModal';
import { loadPartySequence } from '../../lib/partySequence';
import { downloadFile } from '../../utils/exportImport';
import { useBusiness } from '../../context/BusinessContext';
import { 
  ResponsiveContainer, 
  ComposedChart,
  AreaChart, 
  Area, 
  BarChart, 
  Bar, 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  Tooltip, 
  Legend, 
  CartesianGrid 
} from 'recharts';
import { 
  LayoutDashboard, 
  TrendingUp, 
  DollarSign, 
  Scale, 
  Wallet, 
  Users, 
  Truck, 
  Layers, 
  Calendar, 
  Search, 
  Printer, 
  Download, 
  Share2, 
  ArrowUpRight, 
  ArrowDownRight, 
  CheckCircle2, 
  AlertTriangle, 
  FileText, 
  Lock, 
  PlusCircle, 
  ShoppingBag,
  ExternalLink,
  RefreshCw,
  Banknote,
  Landmark
} from 'lucide-react';

interface DashboardViewProps {
  parties: Party[];
  invoices: Invoice[];
  receipts: ReceiptVoucher[];
  orders: OrderItem[];
  vehicles: Vehicle[];
  trips: Trip[];
  inventory: InventoryItem[];
  accounts: AccountItem[];
  todayMandiRate: number;
  currentRole: UserRole;
  language: 'en' | 'ur';
  expenses?: ExpenseItem[];
  ledgerEntries: LedgerEntry[];
  purchases?: Purchase[];
  onNavigateTab: (tab: string) => void;
  onOpenReceiptModal: (partyId?: string) => void;
  onCorrectCashBankBalances?: (targets: Record<string, number>) => void;
  onCapitalMove?: (kind: 'add' | 'withdraw', accountCode: string, amount: number) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  parties,
  invoices,
  receipts,
  orders,
  vehicles,
  trips,
  inventory,
  accounts,
  todayMandiRate,
  currentRole,
  language,
  expenses,
  ledgerEntries,
  purchases = [],
  onNavigateTab,
  onOpenReceiptModal,
  onCorrectCashBankBalances,
  onCapitalMove
}) => {
  const isUrdu = language === 'ur';
  const { settings: biz } = useBusiness();
  const [globalSearch, setGlobalSearch] = useState<string>('');
  const [activeReportTab, setActiveReportTab] = useState<'sales' | 'customers' | 'margin' | 'stock'>('sales');
  const [capitalTool, setCapitalTool] = useState<CapitalToolTab | null>(null);

  const partySeq = loadPartySequence();
  const customers = sortPartiesBySequence(parties.filter((p) => p.partyType === 'customer'), partySeq);
  const totalReceivables = customers.reduce((sum, c) => sum + Math.max(0, c.currentBalance), 0);
  const totalAdvances = customers.reduce((sum, c) => sum + Math.abs(Math.min(0, c.currentBalance)), 0);

  // Liquidity calculation — no phantom defaults: empty accounts mean zero balances.
  const cashInHand = accounts.find((a) => a.code === '1010')?.balance ?? 0;
  const bankBalance = accounts.find((a) => a.code === '1020')?.balance ?? 0;
  const walletsBalance = (accounts.find((a) => a.code === '1030')?.balance ?? 0) + (accounts.find((a) => a.code === '1040')?.balance ?? 0);
  const totalLiquidity = cashInHand + bankBalance + walletsBalance;

  // Farm Stock
  const liveBirdsCount = inventory.filter(i => i.category === 'broiler').reduce((s, i) => s + i.currentCount, 0);
  const liveBirdsWeight = inventory.filter(i => i.category === 'broiler').reduce((s, i) => s + i.currentWeightKg, 0);

  // Voided sales are audit history only — excluded from every stat below.
  const liveInvoices = invoices.filter((i) => !i.isVoid);

  // Last 7 calendar days (oldest → today) as YYYY-MM-DD strings, in PKT.
  // toISOString() is UTC — between 00:00–05:00 PKT it would roll "today"
  // back a day, so anchor on todayPKT() and step back in whole UTC days.
  const todayKey = todayPKT();
  const last7DayKeys: string[] = [...Array(7)].map((_, i) => {
    const [y, m, d] = todayKey.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d) - (6 - i) * 86400000).toISOString().split('T')[0];
  });

  // "Today" KPIs are derived from the synced document collections — NOT from
  // dayClosing (see computeTodayKpis). dayClosing is a per-machine
  // accumulator: it only grows on the machine where the sale was entered, and
  // every refresh overwrites it with the stale server roznamcha. That is why
  // the dashboard showed Rs 0 for today's sales on a machine that had not
  // entered them, while the reports table on the same page listed today's
  // invoices. "Today" is last7DayKeys[6] — the same UTC date string the app
  // stamps on invoices/receipts, so the KPIs agree with the trend charts.
  const todayStr = last7DayKeys[6];
  const { todaySalesAmount, todaySalesKg, todayCollections } = computeTodayKpis(
    liveInvoices,
    receipts,
    todayStr
  );
  // Signed number helper: a negative spread must render "-200", never "+-200".
  const signed = (v: number) => `${v >= 0 ? '+' : '-'}${Math.abs(v).toLocaleString()}`;
  // Profit today — SIMPLE: sale − purchase. Each invoice's profit is its
  // total sale value minus the ACTUAL purchase cost of the kg sold: the
  // latest purchase rate on/before the sale date (e.g. buy 1 Mann @
  // 12,000, sell @ 20,000 → profit 8,000). The display shows one number
  // with its two parts (Sale − Purchase); the mandi rate is only a
  // reference, never the cost basis. Rows with no purchase at all are
  // costed at the mandi rate and flagged isEstimate (labelled, never
  // invented). And when a day's sales exceed what was bought that day,
  // the day's purchase is that day's purchase bills (see
  // computeFifoProfit) — so the card always agrees with Suppliers Khata.
  const fifoProfit = computeFifoProfit(liveInvoices, purchases);
  const todayProfitRows = fifoProfit.perInvoice.filter((r) => r.invoiceDate === todayStr);
  const estimatedProfitToday = todayProfitRows.reduce((s, r) => s + r.profit, 0);
  const todaySaleAmount = todayProfitRows.reduce((s, r) => s + r.revenue, 0);
  const todayPurchaseCost = todayProfitRows.reduce((s, r) => s + r.cogs, 0);
  const todayProfitIsEstimate = todayProfitRows.some((r) => r.isEstimate);
  const todayInvoices = liveInvoices.filter((inv) => inv.invoiceDate === todayStr);
  // Margin tab figures are TODAY's — not the all-time average sale rate.
  const todayAvgSaleRate = todayInvoices.length > 0
    ? Math.round(todayInvoices.reduce((s, i) => s + (i.saleRatePer40kg || 0), 0) / todayInvoices.length)
    : 0;
  // Mandi margin spread for TODAY: today's average sale rate vs today's
  // mandi rate. (It previously used the ALL-TIME average sale rate —
  // Rs 17,126 on 29 Nov — against today's mandi, showing +726 instead
  // of the true +125.)
  const mandiMarginSpread = todayAvgSaleRate - todayMandiRate;

  // --- Paisa Circle (پیسے کا چکر, client's ask 27 Dec 2026) ---
  // Live position, no period: cash in pocket + bank/wallets +
  // shopkeepers' udhaar + supplier advances + stock value, minus what
  // is owed to the mandi and customer advances. Derivations match the
  // KPI cards above (same COA codes, same udhaar split/count) so the
  // section never disagrees with them; a negative bank stays negative.
  const paisaCircle = computePaisaCircle({
    accounts,
    parties,
    inventory,
    closingAvgCostPerKg: fifoProfit.closingStock.avgCostPerKg,
    // Stock-rate fallback only; computePaisaCircle skips void purchases.
    purchases,
  });
  // Formula lines in display order; `amount` is the SIGNED contribution
  // to the total, so a negative bank renders as a minus line honestly.
  const paisaLines: {
    key: string;
    label: string;
    sub: string;
    amount: number;
    tab: string;
    Icon: typeof Wallet;
  }[] = [
    {
      key: 'cash',
      label: isUrdu ? 'نقد کیش (جیب / گلہ)' : 'Cash in hand (pocket / galla)',
      sub: isUrdu ? 'گلہ اکاؤنٹ 1010' : 'Cash account 1010',
      amount: paisaCircle.cashInHand,
      tab: 'accounting',
      Icon: Banknote,
    },
    {
      key: 'bank',
      label: isUrdu ? 'بینک + والٹ' : 'Bank + wallets',
      sub: isUrdu
        ? `بینک: Rs ${paisaCircle.bankBalance.toLocaleString()} · والٹ (JazzCash/Easypaisa): Rs ${paisaCircle.walletsBalance.toLocaleString()}`
        : `Bank: Rs ${paisaCircle.bankBalance.toLocaleString()} · Wallets (JazzCash/Easypaisa): Rs ${paisaCircle.walletsBalance.toLocaleString()}`,
      amount: paisaCircle.bankAndWallets,
      tab: 'accounting',
      Icon: Landmark,
    },
    {
      key: 'receivables',
      label: isUrdu ? 'دکانداروں کے پاس ادھار' : 'Udhaar with shopkeepers (receivables)',
      sub: isUrdu
        ? `${paisaCircle.customerCount} دکانیں${paisaCircle.receivableShopCount !== paisaCircle.customerCount ? ` (ان میں سے ${paisaCircle.receivableShopCount} پر ادھار)` : ''}`
        : `${paisaCircle.customerCount} shops${paisaCircle.receivableShopCount !== paisaCircle.customerCount ? ` (${paisaCircle.receivableShopCount} with udhaar)` : ''}`,
      amount: paisaCircle.receivables,
      tab: 'customer_ledger',
      Icon: Users,
    },
    ...(paisaCircle.supplierAdvances > 0
      ? [{
          key: 'supplierAdvances',
          label: isUrdu ? 'منڈی والوں سے لینا ہے' : 'Receivable from mandi (suppliers owe us)',
          sub: isUrdu ? 'یہ رقم منڈی والوں کے پاس ہماری جمع ہے' : 'Our money sitting with the suppliers',
          amount: paisaCircle.supplierAdvances,
          tab: 'supplier',
          Icon: Truck,
        }]
      : []),
    {
      key: 'payables',
      label: isUrdu ? 'منڈی والوں کو دینا ہے' : 'Owed to mandi (supplier payables)',
      sub: isUrdu
        ? `${paisaCircle.supplierCount} منڈی والے${paisaCircle.payableSupplierCount !== paisaCircle.supplierCount ? ` (ان میں سے ${paisaCircle.payableSupplierCount} کو دینا ہے)` : ''}`
        : `${paisaCircle.supplierCount} suppliers${paisaCircle.payableSupplierCount !== paisaCircle.supplierCount ? ` (${paisaCircle.payableSupplierCount} to be paid)` : ''}`,
      amount: -paisaCircle.supplierPayables,
      tab: 'supplier',
      Icon: Truck,
    },
    ...(paisaCircle.customerAdvances > 0
      ? [{
          key: 'customerAdvances',
          label: isUrdu ? 'گاہکوں کو دینا ہے' : 'Payable to customers (owed back to shops)',
          sub: isUrdu ? 'یہ رقم گاہکوں کی ہمارے پاس جمع ہے' : 'Shops\u2019 money held with us',
          amount: -paisaCircle.customerAdvances,
          tab: 'customer_ledger',
          Icon: CheckCircle2,
        }]
      : []),
  ];

  // --- Purchase-Sale-Profit card (client's design, 9 Dec 2026) ---
  // Period selector: today / last 7 days / this month / custom range.
  // Profit = total sale − total purchase payment for the period (the
  // client's own check against Suppliers Khata); shortage = bought −
  // sold kg, costed at the period's weighted-average purchase rate.
  // The shortage disposition (wastage / loss / negative stock) only
  // classifies the shortage and labels its cost — the cost is already
  // inside the purchase payment, so it is never subtracted from profit
  // twice. The choice is saved on this device only (localStorage).
  const [psPeriod, setPsPeriod] = useState<'today' | 'week' | 'month' | 'custom'>('today');
  const [psCustomFrom, setPsCustomFrom] = useState<string>(todayStr);
  const [psCustomTo, setPsCustomTo] = useState<string>(todayStr);
  const livePurchases = (purchases ?? []).filter((p) => !p.isVoid);
  const psRange = getPurchaseSalePeriodRange(psPeriod, todayStr, psCustomFrom, psCustomTo);
  const ps = computePurchaseSaleSummary(liveInvoices, livePurchases, psRange.startDate, psRange.endDate);
  // Per-kg purchase rate, shown rounded ("تقریباً" when it has a fraction).
  const psAvgRateRounded = Math.round(ps.avgPurchaseRatePerKg);
  const psAvgRateApprox = ps.purchaseKg > 0 && Math.abs(ps.avgPurchaseRatePerKg - psAvgRateRounded) > 0.005;
  const psRangeLabel = psRange.startDate === psRange.endDate
    ? psRange.startDate
    : `${psRange.startDate} — ${psRange.endDate}`;
  const psPeriodLabel = psPeriod === 'today'
    ? (isUrdu ? 'آج' : 'Today')
    : psPeriod === 'week'
      ? (isUrdu ? 'پچھلے 7 دن' : 'Last 7 days')
      : psPeriod === 'month'
        ? (isUrdu ? 'اس مہینہ' : 'This month')
        : (isUrdu ? 'اپنی مرضی' : 'Custom');

  const URDU_WEEKDAYS = ['اتوار', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ'];
  const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayLabel = (dateStr: string, i: number): string => {
    if (i === 6) return isUrdu ? 'آج' : 'Today';
    const dow = new Date(dateStr + 'T12:00:00').getDay();
    return isUrdu ? URDU_WEEKDAYS[dow] : EN_WEEKDAYS[dow];
  };

  // Sales & volume trend computed from REAL invoices. Empty days show zero —
  // no demo data is ever injected. The mandi line is the average of that
  // day's own invoices' mandi rates (0 = no invoices that day, i.e. no data).
  const salesTrendData = last7DayKeys.map((dateStr, i) => {
    const dayInvoices = liveInvoices.filter((inv) => inv.invoiceDate === dateStr);
    const salesRs = dayInvoices.reduce((s, inv) => s + (inv.totalAmount || 0), 0);
    const weightKg = dayInvoices.reduce((s, inv) => s + (inv.netWeightKg || 0), 0);
    const saleRate = dayInvoices.length > 0
      ? Math.round(dayInvoices.reduce((s, inv) => s + (inv.saleRatePer40kg || 0), 0) / dayInvoices.length)
      : 0;
    const mandiRate = dayInvoices.length > 0
      ? Math.round(dayInvoices.reduce((s, inv) => s + (inv.mandiRatePer40kg || 0), 0) / dayInvoices.length)
      : 0;
    return {
      day: dayLabel(dateStr, i),
      salesRs,
      weightKg,
      mandiRate,
      saleRate,
    };
  });

  // Daily Profit Trend computed from REAL invoices + expenses.
  // Gross gain is the FIFO profit of that day's sales (sale value minus
  // the ACTUAL purchase cost of the kg sold) — not the old
  // (saleRate − mandiRate) spread, which ignored what the birds cost.
  const fifoProfitByDay = new Map<string, number>();
  for (const r of fifoProfit.perInvoice) {
    fifoProfitByDay.set(r.invoiceDate, (fifoProfitByDay.get(r.invoiceDate) ?? 0) + r.profit);
  }
  const dailyProfitTrendData = last7DayKeys.map((dateStr, i) => {
    const dayExpenses = (expenses ?? []).filter((e) => e.date === dateStr);
    const operatingExpenses = dayExpenses.reduce((s, e) => s + (e.amount || 0), 0);
    const grossGain = fifoProfitByDay.get(dateStr) ?? 0;
    const netGain = grossGain - operatingExpenses;
    const fuel = dayExpenses.filter((e) => e.category === 'fuel').reduce((s, e) => s + (e.amount || 0), 0);
    const labor = dayExpenses.filter((e) => e.category === 'labor').reduce((s, e) => s + (e.amount || 0), 0);
    return {
      day: dayLabel(dateStr, i),
      grossGain,
      operatingExpenses,
      netGain,
      marginPct: grossGain > 0 ? Math.round((netGain / grossGain) * 100) : 0,
      breakdown: isUrdu
        ? `ڈیزل: ${fuel.toLocaleString()} | لیبر: ${labor.toLocaleString()}`
        : `Fuel: ${fuel.toLocaleString()} | Labor: ${labor.toLocaleString()}`,
    };
  });

  const total7DayNetGain = dailyProfitTrendData.reduce((s, d) => s + d.netGain, 0);
  const total7DayExpenses = dailyProfitTrendData.reduce((s, d) => s + d.operatingExpenses, 0);
  const total7DayGrossGain = dailyProfitTrendData.reduce((s, d) => s + d.grossGain, 0);
  const avgExpenseRatio = total7DayGrossGain > 0 ? Math.round((total7DayExpenses / total7DayGrossGain) * 100) : 0;

  // Top Debtors Ranking
  const topDebtors = [...customers]
    .sort((a, b) => b.currentBalance - a.currentBalance)
    .filter((c) => c.currentBalance > 0)
    .slice(0, 5);

  // Real ledger totals for one party — never a fabricated offset. Void
  // originals and their reversal rows are both excluded (pair nets zero).
  const ledgerTotalsFor = (partyId: string) => {
    const entries = ledgerEntries.filter((e) => e.partyId === partyId && !e.isVoid && !isVoidReversalRow(e));
    return {
      totalDebit: entries.reduce((s, e) => s + (e.debit || 0), 0),
      totalCredit: entries.reduce((s, e) => s + (e.credit || 0), 0),
    };
  };

  // Filtered Items for Global Search
  const searchResults = globalSearch.trim()
    ? customers.filter(c => 
        c.name.toLowerCase().includes(globalSearch.toLowerCase()) || 
        c.urduName.includes(globalSearch) ||
        c.phone.includes(globalSearch)
      )
    : [];

  const handlePrintReport = () => {
    window.print();
  };

  const handleExportCSV = (filename: string, rows: any[][], headers: string[]) => {
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    downloadFile(csvContent, `${filename}.csv`, 'text/csv;charset=utf-8;');
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Global Search Bar */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 bg-emerald-600 rounded-xl text-white shadow-md">
              <LayoutDashboard className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
                <span>{isUrdu ? 'کمانڈ سینٹر و بزنس ڈیش بورڈ' : 'Executive Dashboard & Reports Center'}</span>
                <span className="text-xs font-bold text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full">
                  Live ERP
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                {isUrdu 
                  ? 'لاہور پولٹری منڈی ریٹس، روزانہ سیلز، ریکوریز، مارکیٹ ادھار اور لائیو فلیٹ کی مکمل نگرانی' 
                  : 'Real-time sales tracking, recovery collections, market debt aging, and fleet status.'}
              </p>
            </div>
          </div>
        </div>

        {/* Global Search & Date Filter */}
        <div className="flex items-center flex-wrap gap-2">
          {/* Search Input */}
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder={isUrdu ? 'گاہک، فون، بل تلاش کریں...' : 'Search customer, phone, bill...'}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Quick Action: New Sale */}
          <button
            onClick={() => onNavigateTab('pos')}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-md transition"
          >
            <PlusCircle className="w-4 h-4" />
            <span>{isUrdu ? 'نیا بل (POS)' : 'New Invoice'}</span>
          </button>

          {/* Quick Action: Receive Payment */}
          <button
            onClick={() => onOpenReceiptModal()}
            className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-md transition"
          >
            <DollarSign className="w-4 h-4 text-emerald-400" />
            <span>{isUrdu ? 'وصولی درج کریں' : 'Receive Money'}</span>
          </button>
        </div>
      </div>

      {/* Instant Search Results Box if user typed something */}
      {searchResults.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-300 rounded-2xl p-4 shadow-sm animate-in fade-in">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-amber-900">
              {isUrdu ? `تلاش کے نتائج (${searchResults.length}):` : `Search Results (${searchResults.length}):`}
            </span>
            <button onClick={() => setGlobalSearch('')} className="text-amber-800 text-xs font-semibold">✕</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {searchResults.map((c) => (
              <div 
                key={c.id} 
                onClick={() => {
                  onNavigateTab('customer_ledger');
                  setGlobalSearch('');
                }}
                className="bg-white p-3 rounded-xl border border-amber-200 cursor-pointer hover:border-emerald-600 transition flex items-center justify-between text-xs"
              >
                <div>
                  <div className="font-bold text-slate-900">{c.urduName || c.name}</div>
                  <div className="text-[10px] text-slate-500">{c.phone}</div>
                </div>
                <div className="text-right">
                  <span className={`font-mono font-bold ${c.currentBalance < 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {formatPKR(c.currentBalance, true, language)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* یاددہانی banner — due/overdue notes only, no accounting link */}
      {(() => {
        const dueCount = dueReminderCount(loadReminders());
        if (dueCount === 0) return null;
        return (
          <button
            onClick={() => onNavigateTab('reminders')}
            className="w-full bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-2xl p-4 shadow-sm flex items-center gap-2 text-right transition"
          >
            <span className="bg-rose-600 text-white text-xs font-extrabold min-w-[22px] h-[22px] px-1 rounded-full flex items-center justify-center">{dueCount}</span>
            <span className="text-sm font-bold text-amber-900">
              {isUrdu ? `آج ${dueCount} یاددہانیاں ہیں — دیکھنے کے لیے دبائیں` : `${dueCount} reminder(s) due — tap to view`}
            </span>
          </button>
        );
      })()}

      {/* 8 EXECUTIVE KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1: Today's Sales */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu ? 'آج کی کل فروخت' : 'Today\'s Sales'}
            </span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
              <ShoppingBag className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900 font-mono">
            Rs {todaySalesAmount.toLocaleString()}
          </div>
          <div className="flex items-center justify-between text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100 font-mono">
            <span>{todaySalesKg.toLocaleString()} kg</span>
            <span className="text-emerald-700 font-bold">= {(todaySalesKg / 40).toFixed(1)} Mann (من)</span>
          </div>
        </div>

        {/* KPI 2: Today's Cash & Bank Collections */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu ? 'آج کی کل وصولیاں' : 'Collections Today'}
            </span>
            <div className="p-2 rounded-xl bg-blue-50 text-blue-700">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-blue-900 font-mono">
            Rs {todayCollections.toLocaleString()}
          </div>
          <div className="flex items-center justify-between text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100">
            <span>{isUrdu ? 'ریکوری شرح:' : 'Recovery Rate:'}</span>
            <span className="text-blue-700 font-bold font-mono">
              {todaySalesAmount > 0 ? Math.round((todayCollections / todaySalesAmount) * 100) : 0}%
            </span>
          </div>
        </div>

        {/* KPI 3: Market Receivables (Udhaar) */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu ? 'مارکیٹ سے کل ادھار' : 'Total Receivables'}
            </span>
            <div className="p-2 rounded-xl bg-amber-50 text-amber-700">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-amber-900 font-mono">
            Rs {totalReceivables.toLocaleString()}
          </div>
          <div className="flex items-center justify-between text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100">
            <span>{customers.length} {isUrdu ? 'دوکانیں' : 'shops'}</span>
            <button 
              onClick={() => onNavigateTab('customer_ledger')}
              className="text-amber-800 font-bold hover:underline flex items-center gap-0.5"
            >
              <span>{isUrdu ? 'کھاتہ دیکھیں' : 'View Khata'}</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* KPI 4: Customer Advances (Credit with us) */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu ? 'گاہکوں کو دینا ہے' : 'Payable to Customers'}
            </span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-emerald-800 font-mono">
            Rs {totalAdvances.toLocaleString()}
          </div>
          <div className="flex items-center justify-between text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100">
            <span className="text-emerald-700 font-semibold">{isUrdu ? 'سبز رنگ میں دینا ہے' : 'Payable Balance'}</span>
            <span className="text-xs text-slate-500">{isUrdu ? 'محفوظ ہے' : 'Secured'}</span>
          </div>
        </div>

        {/* KPI 5: Total Liquidity (Galla + Bank) */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu ? 'نقد گلہ و بینک بیلنس' : 'Total Cash & Banks'}
            </span>
            <div className="p-2 rounded-xl bg-purple-50 text-purple-700">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-purple-950 font-mono">
            Rs {totalLiquidity.toLocaleString()}
          </div>
          <div className="flex items-center justify-between text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100 font-mono">
            <span>گلہ: Rs {cashInHand.toLocaleString()}</span>
            <span>بینک: Rs {bankBalance.toLocaleString()}</span>
          </div>
        </div>

        {/* KPI 6: Mandi Benchmark vs Sale Rate Spread */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu ? 'منڈی مارجن اسپریڈ' : 'Mandi Rate Spread'}
            </span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-emerald-900 font-mono flex items-center gap-1.5">
            <span>{signed(mandiMarginSpread)}</span>
            <span className="text-xs text-slate-500 font-sans">Rs/40kg</span>
          </div>
          <div className="flex items-center justify-between text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100 font-mono">
            <span>منڈی: Rs {todayMandiRate.toLocaleString()}</span>
            <span>سیل: Rs {todayAvgSaleRate.toLocaleString()}</span>
          </div>
        </div>

        {/* KPI 7: Profit Today — SIMPLE: Sale − Purchase. Each kg sold is
            costed at the latest purchase rate on/before the sale date.
            "(تخمینہ)" when no purchase exists at all and the mandi rate
            was used as the fallback. */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu
                ? todayProfitIsEstimate ? 'آج کا منافع (تخمینہ)' : 'آج کا منافع'
                : todayProfitIsEstimate ? 'Profit Today (est.)' : 'Profit Today'}
            </span>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
              <Scale className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-emerald-700 font-mono">
            Rs {estimatedProfitToday.toLocaleString()}
          </div>
          <div className="text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100 font-mono space-y-1">
            <div className="flex items-center justify-between">
              <span>{isUrdu ? 'فی کلو نفع:' : 'Profit/Kg:'}</span>
              <span className="text-emerald-800 font-bold">
                Rs {(todaySalesKg > 0 ? (estimatedProfitToday / todaySalesKg) : 0).toFixed(1)} / kg
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>{isUrdu ? 'سیل − خرید:' : 'Sale − Purchase:'}</span>
              <span className="text-slate-800 font-bold">
                Rs {todaySaleAmount.toLocaleString()} − Rs {todayPurchaseCost.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 8: Farm Live Stock */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              {isUrdu ? 'فارم زندہ مرغ اسٹاک' : 'Live Birds in Sheds'}
            </span>
            <div className="p-2 rounded-xl bg-amber-50 text-amber-700">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900 font-mono">
            {liveBirdsWeight.toLocaleString()} kg
          </div>
          <div className="flex items-center justify-between text-xs text-slate-600 mt-2 pt-2 border-t border-slate-100 font-mono">
            <span>{liveBirdsCount.toLocaleString()} Birds</span>
            <button 
              onClick={() => onNavigateTab('inventory')}
              className="text-emerald-700 font-bold hover:underline"
            >
              {isUrdu ? 'اسٹاک چیک' : 'Details'}
            </button>
          </div>
        </div>
      </div>

      {/* PAISA CIRCLE (پیسے کا چکر) — client's ask (27 Dec 2026): cash in
          pocket + bank/wallets + shopkeepers' udhaar + supplier
          advances, minus mandi payables and customer
          advances = کل پیسا جو چکر میں ہے. Live position, no period
          selector. Every line is tappable to its detail view. */}
      <div className="bg-white rounded-2xl border border-emerald-200 shadow-sm overflow-hidden">
        <div className="bg-emerald-700 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-white">
            <div className="p-1.5 bg-white/15 rounded-lg">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black leading-[1.9]">
                {isUrdu ? 'پیسے کا چکر' : 'Paisa Circle (Money in Circulation)'}
              </h3>
              <p className="text-[11px] text-emerald-100 leading-tight">
                {isUrdu ? 'کل سرمایہ جو چکر میں ہے' : 'Total capital circulating in the business'}
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold bg-white/15 text-white px-2.5 py-1 rounded-full">
            {isUrdu ? 'اس وقت کی پوزیشن' : 'Live position'}
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="rounded-2xl border border-slate-200 overflow-hidden divide-y divide-slate-100">
            {paisaLines.map((line) => (
              <button
                key={line.key}
                type="button"
                onClick={() => onNavigateTab(line.tab)}
                className="w-full flex items-center gap-3 px-4 py-3 text-start hover:bg-emerald-50 transition"
              >
                <span
                  className={`shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-sm font-black ${
                    line.amount < 0
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {line.amount < 0 ? '−' : '+'}
                </span>
                <line.Icon className="w-4 h-4 shrink-0 text-slate-400" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-bold text-slate-800 leading-relaxed">{line.label}</span>
                  <span className="block text-[11px] text-slate-500 leading-relaxed">{line.sub}</span>
                </span>
                <span
                  className={`font-mono font-black text-sm sm:text-base whitespace-nowrap ${
                    line.amount < 0 ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {line.amount < 0 ? '−' : '+'} Rs {Math.abs(line.amount).toLocaleString()}
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
              </button>
            ))}
          </div>

          {/* Total */}
          <div
            className={`rounded-2xl px-4 sm:px-5 py-4 flex flex-wrap items-center justify-between gap-2 text-white shadow ${
              paisaCircle.total < 0 ? 'bg-rose-700' : 'bg-emerald-700'
            }`}
          >
            <span className="text-base sm:text-lg font-black flex items-center gap-2">
              <Wallet className="w-5 h-5" />
              {isUrdu ? 'کل پیسا جو چکر میں ہے' : 'Total money in circulation'}
            </span>
            <span className="font-mono font-black text-2xl sm:text-3xl">
              {paisaCircle.total < 0 ? '−' : ''}Rs {Math.abs(paisaCircle.total).toLocaleString()}
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {isUrdu
              ? 'یہ وہ کل رقم ہے جو اس وقت کاروبار کے چکر میں ہے — نقد گلہ، بینک اور دکانداروں کے پاس ادھار، منڈی کو دینے والی رقم نکال کر۔ اسٹاک اس میں شامل نہیں۔'
              : 'This is the total money in the business right now — cash, bank and shopkeepers\u2019 udhaar, after taking out what is owed to the mandi. Stock is not included.'}
          </p>

          {/* نقد/بینک درستگی + سرمایہ (موری) — client, 28 Dec 2026.
              Owner only: these move owner capital. */}
          {currentRole === 'owner' && onCorrectCashBankBalances && onCapitalMove && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setCapitalTool('correct')}
                className="flex-1 min-w-[150px] bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black px-3 py-2.5 rounded-xl shadow transition"
              >
                {isUrdu ? 'نقد و بینک بیلنس درست کریں' : 'Correct Cash & Bank Balances'}
              </button>
              <button
                type="button"
                onClick={() => setCapitalTool('add')}
                className="flex-1 min-w-[150px] bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-black px-3 py-2.5 rounded-xl transition"
              >
                {isUrdu ? 'سرمایہ شامل کریں (موری)' : 'Add Capital (Mori)'}
              </button>
              <button
                type="button"
                onClick={() => setCapitalTool('withdraw')}
                className="flex-1 min-w-[150px] bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 text-xs font-black px-3 py-2.5 rounded-xl transition"
              >
                {isUrdu ? 'سرمایہ نکالیں' : 'Withdraw Capital'}
              </button>
            </div>
          )}
        </div>
      </div>

      {capitalTool && onCorrectCashBankBalances && onCapitalMove && (
        <CapitalToolsModal
          isOpen
          onClose={() => setCapitalTool(null)}
          accounts={accounts}
          language={language}
          initialTab={capitalTool}
          onCorrectBalances={onCorrectCashBankBalances}
          onCapitalMove={onCapitalMove}
        />
      )}

      {/* PURCHASE-SALE-PROFIT CARD — client's design (9 Dec 2026):
          1. منافع کا حساب  2. مال کا حساب  3. مال کی پیمنٹ اور باقی مال.
          Profit = total sale − total purchase payment for the chosen
          period. The shortage's cost is shown for visibility only — it
          is already inside the purchase payment. */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Navy title bar, like the client's card */}
        <div className="bg-[#0a2a5e] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-white">
            <TrendingUp className="w-5 h-5" />
            <h3 className="text-base font-black">
              {isUrdu ? 'روزانہ خرید و فروخت کا حساب' : 'Purchase & Sale Account'}
            </h3>
            <span className="text-[11px] font-bold bg-white/15 text-white px-2 py-0.5 rounded-full">
              {psPeriodLabel} · {psRangeLabel}
            </span>
          </div>
          {/* Period selector: today / week / month / custom */}
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['today', isUrdu ? 'آج' : 'Today'],
              ['week', isUrdu ? 'پچھلے 7 دن' : 'Last 7 days'],
              ['month', isUrdu ? 'اس مہینہ' : 'This month'],
              ['custom', isUrdu ? 'اپنی مرضی' : 'Custom'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setPsPeriod(key)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition ${
                  psPeriod === key
                    ? 'bg-emerald-500 text-white shadow'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Custom range pickers */}
          {psPeriod === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="font-bold text-slate-700">{isUrdu ? 'سے:' : 'From:'}</label>
              <input
                type="date"
                value={psCustomFrom}
                max={psCustomTo}
                onChange={(e) => setPsCustomFrom(e.target.value)}
                className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500"
              />
              <label className="font-bold text-slate-700">{isUrdu ? 'تک:' : 'To:'}</label>
              <input
                type="date"
                value={psCustomTo}
                min={psCustomFrom}
                onChange={(e) => setPsCustomTo(e.target.value)}
                className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}

          {/* 1 — Profit */}
          <div className="rounded-2xl border border-emerald-200 overflow-hidden">
            <div className="bg-emerald-700 text-white text-sm font-black px-4 py-2 text-center">
              {isUrdu ? '1- منافع کا حساب' : '1 — Profit Calculation'}
            </div>
            <div className="divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-700 font-semibold">{isUrdu ? 'خریداری کی پیمنٹ' : 'Purchase payment'}</span>
                <span className="font-mono font-bold text-slate-900">Rs {ps.purchasePayment.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-700 font-semibold">{isUrdu ? 'کل فروخت' : 'Total sale'}</span>
                <span className="font-mono font-bold text-slate-900">Rs {ps.saleTotal.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5 bg-emerald-100">
                <span className="text-emerald-900 font-black flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  {isUrdu ? 'کل منافع' : 'Total profit'}
                </span>
                <span className="font-mono font-black text-emerald-800 text-base">Rs {ps.profit.toLocaleString()}</span>
              </div>
              {ps.shortageKg > 0 && (
                <div className="px-4 py-2.5 bg-blue-50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-blue-900 font-bold text-xs leading-relaxed">
                      {isUrdu ? 'باقی اسٹاک کی مالیت ملا کر اصل صورت' : 'Including remaining stock value'}
                    </span>
                    <span className="font-mono font-black text-blue-800 whitespace-nowrap" dir="ltr">
                      Rs {(ps.profit + ps.shortageCost).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[11px] text-blue-800 leading-relaxed mt-1">
                    {isUrdu
                      ? `${ps.shortageKg.toLocaleString()} کلو مال ابھی اسٹاک میں باقی ہے (مالیت Rs ${ps.shortageCost.toLocaleString()}) — یہ نقصان نہیں، کل بکے گا۔ اسی لیے اوپر منافع کم/منفی دکھ رہا ہے۔`
                      : `${ps.shortageKg.toLocaleString()} kg is still in stock (value Rs ${ps.shortageCost.toLocaleString()}) — not a loss, it will sell later.`}
                  </p>
                </div>
              )}
              {ps.isEstimate && (
                <div className="px-4 py-2 bg-amber-50 text-amber-800 text-xs font-semibold">
                  {isUrdu
                    ? 'اس مدت میں کوئی خریداری درج نہیں — یہ صرف فروخت کی رقم ہے، اصل منافع نہیں (تخمینہ)۔'
                    : 'No purchase recorded in this period — this is just the sale figure, not real profit (estimate).'}
                </div>
              )}
            </div>
          </div>

          {/* 2 — Stock */}
          <div className="rounded-2xl border border-blue-200 overflow-hidden">
            <div className="bg-blue-800 text-white text-sm font-black px-4 py-2 text-center">
              {isUrdu ? '2- مال کا حساب' : '2 — Stock Account'}
            </div>
            <div className="divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-700 font-semibold">{isUrdu ? 'خریدا ہوا مال' : 'Purchased stock'}</span>
                <span className="font-mono font-bold text-slate-900">
                  {ps.purchaseKg.toLocaleString()} {isUrdu ? 'کلو' : 'kg'}{' '}
                  <span className="text-slate-500 font-normal">= {(ps.purchaseKg / 40).toFixed(1)} {isUrdu ? 'من' : 'Mann'}</span>
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-700 font-semibold">{isUrdu ? 'آگے فروخت کیا مال' : 'Sold stock'}</span>
                <span className="font-mono font-bold text-slate-900">
                  {ps.saleKg.toLocaleString()} {isUrdu ? 'کلو' : 'kg'}{' '}
                  <span className="text-slate-500 font-normal">= {(ps.saleKg / 40).toFixed(1)} {isUrdu ? 'من' : 'Mann'}</span>
                </span>
              </div>
              {ps.excessKg > 0 ? (
                <div className="flex items-center justify-between px-4 py-2.5 bg-emerald-50">
                  <span className="text-emerald-900 font-bold">{isUrdu ? 'آج مال اضافی آیا' : 'Extra stock received today'}</span>
                  <span className="font-mono font-bold text-emerald-800">{ps.excessKg.toLocaleString()} {isUrdu ? 'کلو' : 'kg'}</span>
                </div>
              ) : (
                <div className={`flex items-center justify-between gap-2 px-4 py-2.5 ${ps.shortageKg > 0 ? 'bg-blue-50' : ''}`}>
                  <span className={`font-bold leading-relaxed ${ps.shortageKg > 0 ? 'text-blue-900' : 'text-slate-700'}`}>{isUrdu ? 'باقی اسٹاک (اگلے دن کے لیے)' : 'Remaining stock (for next day)'}</span>
                  <span className={`font-mono font-bold whitespace-nowrap ${ps.shortageKg > 0 ? 'text-blue-800' : 'text-slate-900'}`}>{ps.shortageKg.toLocaleString()} {isUrdu ? 'کلو' : 'kg'}</span>
                </div>
              )}
            </div>
            {ps.shortageKg > 0 && (
              <div className="px-4 py-2 bg-blue-800 text-white text-center text-sm font-black leading-relaxed">
                {isUrdu ? `باقی اسٹاک: ${ps.shortageKg.toLocaleString()} کلو — یہ نقصان نہیں، مال موجود ہے` : `Remaining stock: ${ps.shortageKg.toLocaleString()} kg — not a loss`}
              </div>
            )}
          </div>

          {/* 3 — Payment & loss */}
          <div className="rounded-2xl border border-purple-200 overflow-hidden">
            <div className="bg-purple-800 text-white text-sm font-black px-4 py-2 text-center">
              {isUrdu ? '3- مال کی پیمنٹ اور باقی مال' : '3 — Payment & Remaining Stock'}
            </div>
            <div className="divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-700 font-semibold">{isUrdu ? 'کل خریداری کی پیمنٹ' : 'Total purchase payment'}</span>
                <span className="font-mono font-bold text-slate-900">Rs {ps.purchasePayment.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-700 font-semibold">{isUrdu ? 'فی کلو خریداری قیمت' : 'Purchase rate per kg'}</span>
                <span className="font-mono font-bold text-slate-900">
                  {ps.purchaseKg > 0
                    ? `${psAvgRateApprox ? (isUrdu ? 'تقریباً ' : 'approx. ') : ''}Rs ${psAvgRateRounded.toLocaleString()}`
                    : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-slate-700 font-semibold">{isUrdu ? `باقی ${ps.shortageKg.toLocaleString()} کلو مال کی قیمت` : `Value of remaining ${ps.shortageKg.toLocaleString()} kg`}</span>
                <span className="font-mono font-bold text-slate-900">Rs {ps.shortageCost.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-blue-50">
                <span className="text-blue-900 font-black leading-relaxed">
                  {isUrdu ? 'باقی مال کی قیمت (اسٹاک میں موجود ہے، نقصان نہیں)' : 'Remaining stock value (in stock, not a loss)'}
                </span>
                <span className="font-mono font-black text-blue-800 text-base whitespace-nowrap" dir="ltr">Rs {ps.shortageCost.toLocaleString()}</span>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            {isUrdu
              ? 'منافع = کل فروخت − کل خریداری کی پیمنٹ۔ جو مال نہیں بکا وہ اسٹاک میں باقی ہے، نقصان نہیں — اس کی مالیت اوپر الگ دکھائی گئی ہے تاکہ اصل صورت صاف نظر آئے۔'
              : 'Profit = total sale − total purchase payment. Unsold stock remains in inventory, it is not a loss — its value is shown separately above.'}
          </p>
        </div>
      </div>

      {/* CHARTS SECTION */}
      <div className="space-y-6">
        {/* FEATURED CHART: DAILY PROFIT TREND (NET DAILY GAINS VS OPERATING EXPENSES) */}
        <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <span>{isUrdu ? 'روزانہ منافع کا رجحان: خالص نفع بمقابلہ آپریشنل اخراجات' : 'Daily Profit Trend: Net Daily Gains vs Operating Expenses'}</span>
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full uppercase">
                      Recharts Analytics
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isUrdu 
                      ? 'روزانہ مرغ فروخت کا خالص منافع بمقابلہ گاڑی ڈیزل، ڈرائیور و لیبر، اور شیڈ اخراجات' 
                      : 'Visualize net daily poultry trading gains after fleet diesel, driver wages, and farm operating costs.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Metric Pills on Chart Header */}
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-bold">
              <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center gap-1.5">
                <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600" />
                <span>{isUrdu ? '7 روزہ خالص نفع:' : '7-Day Net Gains:'}</span>
                <span className="text-emerald-950 font-black">Rs {total7DayNetGain.toLocaleString()}</span>
              </div>

              <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-1.5">
                <ArrowDownRight className="w-3.5 h-3.5 text-rose-600" />
                <span>{isUrdu ? 'آپریشنل اخراجات:' : 'Operating Costs:'}</span>
                <span className="text-rose-950 font-black">Rs {total7DayExpenses.toLocaleString()}</span>
              </div>

              <div className="px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 hidden sm:flex items-center gap-1.5">
                <span>{isUrdu ? 'اخراجات شرح:' : 'Expense Ratio:'}</span>
                <span className="text-blue-950 font-black">{avgExpenseRatio}%</span>
              </div>
            </div>
          </div>

          {/* Recharts ComposedChart Canvas */}
          <div className="h-80 w-full pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailyProfitTrendData} margin={{ top: 15, right: 15, left: 0, bottom: 5 }}>
                <defs>
                  <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.85}/>
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.65}/>
                  </linearGradient>
                  <linearGradient id="expenseGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.85}/>
                    <stop offset="95%" stopColor="#fb7185" stopOpacity={0.65}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} stroke="#64748b" />
                <YAxis 
                  tick={{ fontSize: 11 }} 
                  stroke="#64748b" 
                  tickFormatter={(val) => `Rs ${Math.round(val / 1000)}k`} 
                />
                <Tooltip 
                  formatter={(val: any, name: any) => [
                    `Rs ${Number(val).toLocaleString()}`,
                    name
                  ]}
                  labelFormatter={(label) => `${isUrdu ? 'دن / تاریخ:' : 'Day:'} ${label}`}
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div className="bg-slate-900 text-white p-3.5 rounded-xl shadow-xl border border-slate-700 text-xs space-y-1.5 font-sans">
                          <div className="font-bold border-b border-slate-700 pb-1 text-slate-200">
                            {label}
                          </div>
                          <div className="flex justify-between gap-4 font-mono">
                            <span className="text-emerald-400 font-bold">{isUrdu ? 'خالص روزانہ نفع:' : 'Net Daily Gain:'}</span>
                            <span className="font-bold text-emerald-300">Rs {data.netGain.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between gap-4 font-mono">
                            <span className="text-rose-400">{isUrdu ? 'آپریشنل اخراجات:' : 'Operating Expense:'}</span>
                            <span className="font-bold text-rose-300">Rs {data.operatingExpenses.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between gap-4 font-mono text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                            <span>{isUrdu ? 'خام نفع (Gross Margin):' : 'Gross Trading Gain:'}</span>
                            <span>Rs {data.grossGain.toLocaleString()}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono italic">
                            {data.breakdown}
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend 
                  wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} 
                  iconType="circle"
                />
                <Bar 
                  dataKey="netGain" 
                  name={isUrdu ? 'خالص روزانہ منافع (Net Gain)' : 'Net Daily Gains'} 
                  fill="url(#profitGrad)" 
                  radius={[6, 6, 0, 0]} 
                  barSize={24} 
                />
                <Bar 
                  dataKey="operatingExpenses" 
                  name={isUrdu ? 'آپریشنل اخراجات (Operating Expenses)' : 'Operating Expenses'} 
                  fill="url(#expenseGrad)" 
                  radius={[6, 6, 0, 0]} 
                  barSize={24} 
                />
                <Line 
                  type="monotone" 
                  dataKey="netGain" 
                  name={isUrdu ? 'منافع رجحان لائن (Trend)' : 'Net Profit Trendline'} 
                  stroke="#047857" 
                  strokeWidth={3} 
                  dot={{ r: 4, fill: '#047857' }} 
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Operating Expense Breakdown Guide Footer */}
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between text-xs text-slate-600 gap-2">
            <span className="font-bold text-slate-800">
              {isUrdu ? 'اخراجات کے اجزاء:' : 'Operating Cost Factors Included:'}
            </span>
            <div className="flex flex-wrap items-center gap-4 text-[11px]">
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                {isUrdu ? 'گاڑی ڈیزل و پٹرول خرچ (Trip Fuel)' : 'Vehicle Fuel / Diesel'}
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                {isUrdu ? 'ڈرائیور و لیبر ڈیلی اجرت (Labor)' : 'Driver & Delivery Wages'}
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                {isUrdu ? 'فارم بجلی و شیڈ کرایہ (Shed Utilities)' : 'Farm Shed Utilities'}
              </span>
            </div>
          </div>
        </div>

        {/* ROW: REVENUE TREND & MANDI BENCHMARK SPREAD */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Chart 1: 7-Day Revenue & Weight Trend (Cols 7) */}
          <div className="lg:col-span-7 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  <span>{isUrdu ? 'ہفتہ وار فروخت و وزن رجحان (Sales & Volume Trend)' : '7-Day Sales & Volume Trend'}</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isUrdu ? 'گزشتہ 7 دنوں کی روزانہ بلنگ رقم اور فروخت شدہ کلو گرام' : 'Daily sales amount (PKR) and sold bird weight (kg)'}
                </p>
              </div>
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg">
                Lahore Mandi
              </span>
            </div>

            <div className="h-72 w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={salesTrendData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.4}/>
                      <stop offset="95%" stopColor="#059669" stopOpacity={0.0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis yAxisId="left" tick={{ fontSize: 11 }} stroke="#64748b" tickFormatter={(val) => `${val / 1000}k`} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} stroke="#059669" tickFormatter={(val) => `${val}kg`} />
                  <Tooltip 
                    formatter={(val: any, name: any) => [
                      name === 'salesRs' ? `Rs ${val.toLocaleString()}` : `${val.toLocaleString()} kg`,
                      name === 'salesRs' ? (isUrdu ? 'سیلز رقم' : 'Revenue') : (isUrdu ? 'وزن' : 'Weight')
                    ]}
                    contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                  />
                  <Area yAxisId="left" type="monotone" dataKey="salesRs" stroke="#059669" strokeWidth={3} fillOpacity={1} fill="url(#salesGrad)" />
                  <Line yAxisId="right" type="monotone" dataKey="weightKg" stroke="#f59e0b" strokeWidth={2} dot={{ r: 4 }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: Mandi Benchmark vs Sale Rate (Cols 5) */}
          <div className="lg:col-span-5 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Scale className="w-4 h-4 text-emerald-600" />
                  <span>{isUrdu ? 'منڈی ریٹ بمقابلہ فروخت ریٹ' : 'Mandi vs Sale Rate Spread'}</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isUrdu ? 'روزانہ منڈی ریٹ اور دوکاندار کو دیے گئے ریٹ کا موازنہ' : 'Benchmark Mandi vs Customer Selling Rate / 40kg'}
                </p>
              </div>
            </div>

            <div className="h-72 w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={salesTrendData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="day" tick={{ fontSize: 10 }} stroke="#64748b" />
                  <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip 
                    formatter={(val: any) => [`Rs ${val.toLocaleString()}/40kg`]}
                    contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                  <Line type="monotone" dataKey="mandiRate" name={isUrdu ? 'منڈی ریٹ' : 'Mandi Rate'} stroke="#dc2626" strokeWidth={2} strokeDasharray="4 4" dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="saleRate" name={isUrdu ? 'ہمارا سیل ریٹ' : 'Our Sale Rate'} stroke="#059669" strokeWidth={3} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* ROW 3: LIVE FLEET RADAR & TOP DEBTORS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Delivery Fleet Radar (Cols 5) */}
        <div className="lg:col-span-5 bg-slate-900 text-white p-5 rounded-2xl shadow-xl border border-slate-800 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-emerald-400" />
                <span>{isUrdu ? 'فلیٹ و ترسیل لائیو کنٹرول' : 'Live Delivery Fleet Radar'}</span>
              </h3>
            </div>
            <button
              onClick={() => onNavigateTab('fleet')}
              className="text-xs text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1"
            >
              <span>{isUrdu ? 'نقشہ کھولیں' : 'Live Map'}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            {trips.map((trip) => (
              <div key={trip.id} className="p-3.5 rounded-xl bg-slate-800/90 border border-slate-700/80 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-emerald-400 text-xs">{trip.plateNumber}</span>
                    <span className="text-xs text-slate-300 block">{trip.driverName}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 uppercase">
                    {trip.status}
                  </span>
                </div>

                {/* Progress bar of kg delivered */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-400 font-mono">
                    <span>{trip.deliveredKg} kg delivered</span>
                    <span>{trip.totalLoadKg} kg total</span>
                  </div>
                  <div className="w-full bg-slate-700 rounded-full h-2 overflow-hidden">
                    <div 
                      className="bg-emerald-500 h-2 rounded-full transition-all duration-500" 
                      style={{ width: `${Math.round((trip.deliveredKg / (trip.totalLoadKg || 1)) * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-700">
                  <span>{trip.stops.filter(s => s.isDelivered).length} / {trip.stops.length} Stops Done</span>
                  <span className="text-emerald-300 font-mono">Fuel: Rs {trip.fuelExpense.toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Pending Orders Counter */}
          <div className="p-3 rounded-xl bg-emerald-950/70 border border-emerald-500/40 flex items-center justify-between text-xs text-emerald-200">
            <span>{isUrdu ? 'آج کے کل بک شدہ آرڈرز:' : 'Orders to be delivered today:'}</span>
            <span className="font-bold text-emerald-300 font-mono text-sm">
              {orders.filter(o => o.status !== 'delivered').length} Orders Pending
            </span>
          </div>
        </div>

        {/* Top Debtors & WhatsApp Reminders Table (Cols 7) */}
        <div className="lg:col-span-7 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-600" />
                <span>{isUrdu ? 'سب سے بڑے کھاتے دار (Top Debtors)' : 'Top Debtors & Balances'}</span>
              </h3>
              <p className="text-[11px] text-slate-500">
                {isUrdu ? 'مارکیٹ کے سب سے زیادہ ادھار والے گاہک اور 1-کلک واٹس ایپ یاد دہانی' : 'Direct 1-click WhatsApp khata balance reminders.'}
              </p>
            </div>
            <button
              onClick={() => onNavigateTab('customer_ledger')}
              className="text-xs text-emerald-700 hover:text-emerald-800 font-bold"
            >
              {isUrdu ? 'سب دیکھیں' : 'View All'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left text-slate-700 border-collapse">
              <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[11px]">
                <tr>
                  <th className="p-2.5 border-b">{isUrdu ? 'گاہک' : 'Customer'}</th>
                  <th className="p-2.5 border-b">{isUrdu ? 'فون' : 'Phone'}</th>
                  <th className="p-2.5 border-b text-right">{isUrdu ? 'بقایا رقم' : 'Balance'}</th>
                  <th className="p-2.5 border-b text-center">{isUrdu ? 'واٹس ایپ' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {topDebtors.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 transition">
                    <td className="p-2.5 font-semibold text-slate-900">
                      <div>{partySeq[c.id] ? <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 mr-1 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-black">{partySeq[c.id]}</span> : null}{c.urduName || c.name}</div>
                      <div className="text-[10px] text-slate-400">{c.city} - {c.address}</div>
                    </td>
                    <td className="p-2.5 font-mono text-slate-600">{c.phone}</td>
                    <td className="p-2.5 text-right font-mono font-bold text-rose-700 text-sm">
                      Rs {c.currentBalance.toLocaleString()}
                    </td>
                    <td className="p-2.5 text-center">
                      <button
                        onClick={() => {
                          const totals = ledgerTotalsFor(c.id);
                          const url = generateLedgerWhatsAppUrl({
                            phone: c.whatsapp,
                            partyName: c.urduName || c.name,
                            asOfDate: new Date().toISOString().split('T')[0],
                            currentBalance: c.currentBalance,
                            totalDebit: totals.totalDebit,
                            totalCredit: totals.totalCredit,
                            recentEntries: ledgerEntries.filter((e) => e.partyId === c.id),
                            businessName: `${biz.nameUr} (${biz.nameEn})`,
                          });
                          window.open(url, '_blank');
                        }}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold shadow-sm transition inline-flex items-center gap-1"
                        title="Send balance reminder on WhatsApp"
                      >
                        <Share2 className="w-3 h-3" />
                        <span>{isUrdu ? 'یاد دہانی' : 'Remind'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* DEDICATED REPORTS CENTER */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between border-b pb-4 gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-600" />
              <span>{isUrdu ? 'رپورٹس و گوشوارے (Reports Center)' : 'Detailed Reports & Analytics Center'}</span>
            </h3>
            <p className="text-xs text-slate-500">
              {isUrdu ? 'سیلز سمری، کسٹمر بیلنسز، منڈی مارجن منافع، اور اسٹاک رپورٹ' : 'Generate printable statements, thermal summaries, and Excel/CSV exports.'}
            </p>
          </div>

          {/* Report Sub-Tabs */}
          <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
            {[
              { id: 'sales', labelEn: 'Sales Summary', labelUr: 'سیلز سمری' },
              { id: 'customers', labelEn: 'Customer Balances', labelUr: 'کسٹمر بقایا جات' },
              { id: 'margin', labelEn: 'Mandi Margin & Profit', labelUr: 'منڈی مارجن و نفع' },
              { id: 'stock', labelEn: 'Live Stock & Sheds', labelUr: 'مرغ اسٹاک رپورٹ' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveReportTab(t.id as any)}
                className={`px-3 py-1.5 rounded-lg font-bold transition ${
                  activeReportTab === t.id ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{isUrdu ? t.labelUr : t.labelEn}</span>
              </button>
            ))}
          </div>

          {/* Export & Print Controls */}
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrintReport}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isUrdu ? 'پرنٹ رپورٹ' : 'Print'}</span>
            </button>
            <button
              onClick={() => {
                if (activeReportTab === 'sales') {
                  handleExportCSV(
                    'Daily_Sales_Report',
                    liveInvoices.map(i => [i.invoiceNumber, i.invoiceDate, `"${i.customerName}"`, i.netWeightKg, i.saleRatePer40kg, i.totalAmount, i.receivedCash + i.receivedAC, i.newBalance]),
                    ['Invoice #', 'Date', 'Customer', 'Net Kg', 'Rate/40kg', 'Total PKR', 'Paid PKR', 'Balance PKR']
                  );
                } else {
                  handleExportCSV(
                    'Customer_Balances_Report',
                    customers.map(c => [`"${c.name}"`, c.phone, c.currentBalance, c.creditLimit, c.city]),
                    ['Customer', 'Phone', 'Balance PKR', 'Credit Limit', 'City']
                  );
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isUrdu ? 'ایکسل / CSV' : 'Export Excel'}</span>
            </button>
          </div>
        </div>

        {/* REPORT TAB 1: DAILY SALES SUMMARY */}
        {activeReportTab === 'sales' && (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-700 border-collapse">
                <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[11px]">
                  <tr>
                    <th className="p-3 border-b">{isUrdu ? 'بل نمبر' : 'Inv #'}</th>
                    <th className="p-3 border-b">{isUrdu ? 'تاریخ' : 'Date'}</th>
                    <th className="p-3 border-b">{isUrdu ? 'گاہک' : 'Customer'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'وزن (کلو)' : 'Net Weight'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'ریٹ / 40kg' : 'Rate / 40kg'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'کل رقم' : 'Total Amount'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'وصولی' : 'Received'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'نیا بقایا' : 'Balance'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {liveInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="p-3 font-mono font-bold text-slate-900">{inv.invoiceNumber}</td>
                      <td className="p-3 text-slate-600">{inv.invoiceDate}</td>
                      <td className="p-3 font-semibold text-slate-800">{inv.customerUrduName || inv.customerName}</td>
                      <td className="p-3 text-right font-mono font-bold text-slate-900">{inv.netWeightKg} kg</td>
                      <td className="p-3 text-right font-mono">Rs {inv.saleRatePer40kg.toLocaleString()}</td>
                      <td className="p-3 text-right font-mono font-extrabold text-emerald-800">Rs {inv.totalAmount.toLocaleString()}</td>
                      <td className="p-3 text-right font-mono text-slate-700">Rs {(inv.receivedCash + inv.receivedAC).toLocaleString()}</td>
                      <td className="p-3 text-right font-mono font-bold">
                        <span className={inv.newBalance < 0 ? 'text-emerald-700' : 'text-slate-900'}>
                          {formatPKR(inv.newBalance, true, language)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* REPORT TAB 2: CUSTOMER BALANCES & AGING */}
        {activeReportTab === 'customers' && (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-700 border-collapse">
                <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[11px]">
                  <tr>
                    <th className="p-3 border-b">{isUrdu ? 'دوکان / گاہک' : 'Customer Shop'}</th>
                    <th className="p-3 border-b">{isUrdu ? 'موبائل نمبر' : 'Phone'}</th>
                    <th className="p-3 border-b">{isUrdu ? 'شہر و پتہ' : 'City & Address'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'کریڈٹ لمٹ' : 'Credit Limit'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'موجودہ بقایا رقم' : 'Current Balance'}</th>
                    <th className="p-3 border-b text-center">{isUrdu ? 'اسٹیٹس' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customers.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="p-3 font-semibold text-slate-900">
                        {partySeq[c.id] ? <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 mr-1 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-black">{partySeq[c.id]}</span> : null}
                        {c.urduName ? `${c.urduName} (${c.name})` : c.name}
                      </td>
                      <td className="p-3 font-mono text-slate-600">{c.phone}</td>
                      <td className="p-3 text-slate-600">{c.city} - {c.address}</td>
                      <td className="p-3 text-right font-mono text-slate-500">Rs {c.creditLimit.toLocaleString()}</td>
                      <td className="p-3 text-right font-mono font-black text-sm">
                        <span className={c.currentBalance < 0 ? 'text-emerald-700' : 'text-rose-700'}>
                          {formatPKR(c.currentBalance, true, language)}
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          c.currentBalance < 0 
                            ? 'bg-emerald-100 text-emerald-800' 
                            : 'bg-amber-100 text-amber-800'
                        }`}>
                          {c.currentBalance < 0 ? 'دینا ہے (Payable)' : 'لینا ہے (Receivable)'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* REPORT TAB 3: MANDI MARGIN & PROFIT PER KG */}
        {activeReportTab === 'margin' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="bg-white p-4 rounded-xl border border-slate-200 text-center">
                <span className="text-[11px] font-bold text-slate-500 block uppercase">
                  {isUrdu ? 'آج کا منڈی ریٹ' : 'Today\'s Mandi Rate'}
                </span>
                <p className="text-xl font-black text-slate-900 font-mono mt-1">
                  Rs {todayMandiRate.toLocaleString()} <span className="text-xs text-slate-500">/40kg</span>
                </p>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200 text-center">
                <span className="text-[11px] font-bold text-slate-500 block uppercase">
                  {isUrdu ? 'آج کا اوسط سیل ریٹ' : 'Today\'s Avg Selling Rate'}
                </span>
                <p className="text-xl font-black text-emerald-700 font-mono mt-1">
                  Rs {todayAvgSaleRate.toLocaleString()} <span className="text-xs text-slate-500">/40kg</span>
                </p>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200 text-center">
                <span className="text-[11px] font-bold text-slate-500 block uppercase">
                  {isUrdu ? 'آج کا اصل نفع فی کلو' : 'Today\'s Real Profit per Kg'}
                </span>
                <p className="text-xl font-black text-emerald-800 font-mono mt-1">
                  Rs {(todaySalesKg > 0 ? (estimatedProfitToday / todaySalesKg) : 0).toFixed(2)} / kg
                </p>
              </div>
            </div>
            {/* Profit — simple: Sale − Purchase. Mandi rate is only a
                reference here, never the cost basis. */}
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1">
              <div className="flex justify-between font-bold text-emerald-950">
                <span>{isUrdu ? 'آج کا کل منافع (سیل − خرید):' : 'Today\'s total profit (Sale − Purchase):'}</span>
                <span className="font-mono">Rs {estimatedProfitToday.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-700">
                <span>{isUrdu ? 'سیل (کل بل):' : 'Sale (total bill):'}</span>
                <span className="font-mono">Rs {todaySaleAmount.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-700">
                <span>{isUrdu ? 'خرید (اصل لاگت):' : 'Purchase (actual cost):'}</span>
                <span className="font-mono">Rs {todayPurchaseCost.toLocaleString()}</span>
              </div>
              {todayProfitIsEstimate && (
                <p className="text-amber-700 font-bold pt-1">
                  {isUrdu
                    ? 'نوٹ: کچھ فروخت کے لیے خرید کا lot نہیں ملا — اس حصے کی لاگت تازہ ترین خرید ریٹ سے لگائی گئی ہے (تخمینہ)۔'
                    : 'Note: some sales had no purchase lot left — that part is costed at the latest purchase rate (estimate).'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* REPORT TAB 4: LIVE STOCK & SHEDS */}
        {activeReportTab === 'stock' && (
          <div className="space-y-3">
            {inventory.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                {isUrdu
                  ? 'اسٹاک کا کوئی ریکارڈ نہیں — انوینٹری میں BR-LIVE اسٹاک درج کریں۔'
                  : 'No stock on record — set BR-LIVE stock in Inventory.'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {inventory.map((item) => (
                    <div key={item.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                      <span className="text-[10px] font-mono font-bold text-slate-500 uppercase">{item.code}</span>
                      <h4 className="font-bold text-slate-900 text-xs">{item.urduName || item.name}</h4>
                      <div className="text-base font-black text-emerald-800 font-mono pt-1">
                        {item.currentWeightKg.toLocaleString()} kg
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {item.currentCount} {item.unit} | {(item.currentWeightKg / 40).toFixed(1)} Mann
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
                  <span>{isUrdu ? 'کل اسٹاک:' : 'Total stock:'}</span>
                  <span className="font-mono">
                    {inventory.reduce((s, i) => s + (i.currentWeightKg || 0), 0).toLocaleString()} kg
                    {' | '}
                    {inventory.reduce((s, i) => s + (i.currentCount || 0), 0).toLocaleString()} {isUrdu ? 'پرندے' : 'birds'}
                    {' | '}
                    {(inventory.reduce((s, i) => s + (i.currentWeightKg || 0), 0) / 40).toFixed(1)} Mann
                  </span>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
