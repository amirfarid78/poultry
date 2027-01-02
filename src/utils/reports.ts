/**
 * Reports suite — pure derivations from existing client state (Phase C).
 *
 * No schema change, no new writes: every report is computed from the same
 * synced collections the rest of the app uses (invoices, purchases,
 * receipts, expenses, ledger entries, journal entries, COA, inventory,
 * mandi rate history). Voided documents are excluded everywhere, matching
 * the dashboard/accounting derivations, so report figures tie to the
 * screens the client already checks.
 *
 * Money is rounded to the rupee at row level; kg keep one decimal in the
 * UI (raw sums here). Dates are YYYY-MM-DD (PKT) strings, compared
 * lexicographically like the rest of the app.
 */
import type {
  AccountItem,
  Employee,
  ExpenseCategory,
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
} from '../types';
import {
  CASH_ACCOUNT_FOR_MODE,
  computeAgingBuckets,
  computeFifoProfit,
  computePaisaCircle,
  isVoidReversalRow,
  shiftPKTDate,
  type AgingBuckets,
} from './calculations';

export { CASH_ACCOUNT_FOR_MODE };
export type { AgingBuckets };

const inRange = (d: string, start: string, end: string) => d >= start && d <= end;
const liveInvoices = (invoices: readonly Invoice[]) => invoices.filter((i) => !i.isVoid);
const livePurchases = (purchases: readonly Purchase[]) => purchases.filter((p) => !p.isVoid);
const liveReceipts = (receipts: readonly ReceiptVoucher[]) => receipts.filter((r) => !r.isVoid);

/** Whole days from `from` to `to` (YYYY-MM-DD); NaN-safe -> 0. */
export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86400000) : 0;
}

/**
 * Every date in [start, end]. For very long custom ranges (> ~3 years)
 * enumerating zero-activity days would produce thousands of empty rows,
 * so callers that pass `activityDates` get only those dates instead.
 */
export function enumerateDates(start: string, end: string, activityDates?: string[]): string[] {
  if (!start || !end || start > end) return [];
  const span = daysBetween(start, end);
  if (span > 1100 && activityDates) {
    return [...new Set(activityDates.filter((d) => inRange(d, start, end)))].sort();
  }
  const out: string[] = [];
  for (let d = start; d <= end; d = shiftPKTDate(d, 1)) out.push(d);
  return out;
}

// ---------------------------------------------------------------------------
// 1. خرید و فروخت و منافع — day-by-day sale / purchase / profit
// ---------------------------------------------------------------------------

export interface DailyProfitRow {
  date: string; // YYYY-MM-DD, or YYYY-MM for monthly rows
  purchaseKg: number;
  purchaseRs: number;
  saleKg: number;
  saleRs: number;
  /** purchaseKg - saleKg, signed: positive = مال کم بکا (shortage / stock
   *  left), negative = پرانے اسٹاک سے زیادہ فروخت. Signed so daily rows
   *  sum exactly to the period shortage. */
  shortageKg: number;
  grossProfit: number; // saleRs - purchaseRs (bills-based, client's definition)
  expenses: number;
  netProfit: number; // grossProfit - expenses
}

export interface DailyProfitReport {
  rows: DailyProfitRow[];
  monthlyRows: DailyProfitRow[];
  totals: DailyProfitRow; // date = '' ; sums of the daily rows
}

const emptyProfitRow = (date: string): DailyProfitRow => ({
  date,
  purchaseKg: 0,
  purchaseRs: 0,
  saleKg: 0,
  saleRs: 0,
  shortageKg: 0,
  grossProfit: 0,
  expenses: 0,
  netProfit: 0,
});

const finalizeProfitRow = (r: DailyProfitRow): DailyProfitRow => ({
  ...r,
  purchaseRs: Math.round(r.purchaseRs),
  saleRs: Math.round(r.saleRs),
  shortageKg: r.purchaseKg - r.saleKg,
  grossProfit: Math.round(r.saleRs) - Math.round(r.purchaseRs),
  expenses: Math.round(r.expenses),
  netProfit: Math.round(r.saleRs) - Math.round(r.purchaseRs) - Math.round(r.expenses),
});

export function computeDailySalePurchaseProfit(
  invoices: readonly Invoice[],
  purchases: readonly Purchase[],
  expenses: readonly ExpenseItem[],
  startDate: string,
  endDate: string
): DailyProfitReport {
  const byDay = new Map<string, DailyProfitRow>();
  const rowFor = (date: string) => {
    let r = byDay.get(date);
    if (!r) {
      r = emptyProfitRow(date);
      byDay.set(date, r);
    }
    return r;
  };
  for (const p of livePurchases(purchases)) {
    if (!inRange(p.purchaseDate || '', startDate, endDate)) continue;
    const r = rowFor(p.purchaseDate);
    r.purchaseKg += p.netWeightKg || 0;
    r.purchaseRs += p.totalAmount || 0;
  }
  for (const i of liveInvoices(invoices)) {
    if (!inRange(i.invoiceDate || '', startDate, endDate)) continue;
    const r = rowFor(i.invoiceDate);
    r.saleKg += i.netWeightKg || 0;
    r.saleRs += i.totalAmount || 0;
  }
  for (const e of expenses) {
    if (!inRange(e.date || '', startDate, endDate)) continue;
    rowFor(e.date).expenses += e.amount || 0;
  }

  const rows = enumerateDates(startDate, endDate, [...byDay.keys()]).map((d) =>
    finalizeProfitRow(byDay.get(d) ?? emptyProfitRow(d))
  );

  const totals = finalizeProfitRow(
    rows.reduce((acc, r) => {
      acc.purchaseKg += r.purchaseKg;
      acc.purchaseRs += r.purchaseRs;
      acc.saleKg += r.saleKg;
      acc.saleRs += r.saleRs;
      acc.expenses += r.expenses;
      return acc;
    }, emptyProfitRow(''))
  );

  const byMonth = new Map<string, DailyProfitRow>();
  for (const r of rows) {
    const key = r.date.slice(0, 7);
    let m = byMonth.get(key);
    if (!m) {
      m = emptyProfitRow(key);
      byMonth.set(key, m);
    }
    m.purchaseKg += r.purchaseKg;
    m.purchaseRs += r.purchaseRs;
    m.saleKg += r.saleKg;
    m.saleRs += r.saleRs;
    m.expenses += r.expenses;
  }
  const monthlyRows = [...byMonth.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(finalizeProfitRow);

  return { rows, monthlyRows, totals };
}

export interface ProfitReconciliation {
  saleRs: number;
  purchaseBillsRs: number;
  /** Client's definition: sale - purchase bills of the period. */
  billsProfit: number;
  /** COGS of the kg actually sold (computeFifoProfit, latest-rate costing
   *  with the day-bills cap), summed over the period's invoices. */
  cogsRs: number;
  /** Sale - COGS: profit on the مال that actually sold. */
  cogsProfit: number;
  expenses: number;
  billsNetProfit: number;
  cogsNetProfit: number;
  /**
   * cogsProfit - billsProfit = purchaseBills - COGS. This is the change
   * in unsold-stock value at cost over the period: مال خریدا مگر نہ بکا
   * (positive — bills-profit understates) minus پرانے اسٹاک سے بکا مال
   * (negative — bills-profit overstates). It is valued at purchase cost,
   * so with changing rates it tracks, but may not exactly equal, a
   * revaluation of the physical stock.
   */
  difference: number;
  estimatedKg: number; // sold kg costed at mandi proxy (no purchase on record)
  isEstimate: boolean;
}

export function computeProfitReconciliation(
  invoices: readonly Invoice[],
  purchases: readonly Purchase[],
  expenses: readonly ExpenseItem[],
  startDate: string,
  endDate: string
): ProfitReconciliation {
  const daily = computeDailySalePurchaseProfit(invoices, purchases, expenses, startDate, endDate);
  // COGS needs the full history (latest purchase rate on/before each sale),
  // so run it over everything and sum only the period's invoice rows.
  const fifo = computeFifoProfit([...invoices], [...purchases]);
  const periodRows = fifo.perInvoice.filter((r) => inRange(r.invoiceDate, startDate, endDate));
  const cogsRs = periodRows.reduce((s, r) => s + r.cogs, 0);
  const saleRs = daily.totals.saleRs;
  const billsProfit = daily.totals.grossProfit;
  const cogsProfit = saleRs - cogsRs;
  const exp = daily.totals.expenses;
  return {
    saleRs,
    purchaseBillsRs: daily.totals.purchaseRs,
    billsProfit,
    cogsRs,
    cogsProfit,
    expenses: exp,
    billsNetProfit: billsProfit - exp,
    cogsNetProfit: cogsProfit - exp,
    difference: cogsProfit - billsProfit,
    estimatedKg: periodRows.reduce((s, r) => s + r.estimatedKg, 0),
    isEstimate: periodRows.some((r) => r.isEstimate),
  };
}

// ---------------------------------------------------------------------------
// 2. بقایا جات ایجنگ — aging summary for ALL customers + suppliers
// ---------------------------------------------------------------------------

export interface AgingPartyRow {
  partyId: string;
  name: string;
  urduName: string;
  phone: string;
  whatsapp: string;
  partyType: 'customer' | 'supplier';
  balance: number; // party.currentBalance (customer: + لینا ہے, − دینا ہے; supplier: + دینا ہے, − لینا ہے)
  buckets: AgingBuckets;
  bucketTotal: number;
  /** balance - bucketTotal: opening balance with no ledger row on this
   *  device, an advance (negative balance ages to 0), or a balance the
   *  ledger chain does not fully explain. Shown, never hidden. */
  unagedDifference: number;
}

export interface AgingSummary {
  customers: AgingPartyRow[];
  suppliers: AgingPartyRow[];
  customerTotals: AgingBuckets & { balance: number; bucketTotal: number; count: number };
  supplierTotals: AgingBuckets & { balance: number; bucketTotal: number; count: number };
}

const sumBuckets = (rows: AgingPartyRow[]) => ({
  current: rows.reduce((s, r) => s + r.buckets.current, 0),
  days8to15: rows.reduce((s, r) => s + r.buckets.days8to15, 0),
  days16to30: rows.reduce((s, r) => s + r.buckets.days16to30, 0),
  days30plus: rows.reduce((s, r) => s + r.buckets.days30plus, 0),
  balance: rows.reduce((s, r) => s + r.balance, 0),
  bucketTotal: rows.reduce((s, r) => s + r.bucketTotal, 0),
  count: rows.length,
});

export function computeAgingSummary(
  parties: readonly Party[],
  ledgerEntries: readonly LedgerEntry[],
  today: string
): AgingSummary {
  const entriesByParty = new Map<string, LedgerEntry[]>();
  for (const e of ledgerEntries) {
    const list = entriesByParty.get(e.partyId) ?? [];
    list.push(e);
    entriesByParty.set(e.partyId, list);
  }
  const build = (partyType: 'customer' | 'supplier'): AgingPartyRow[] =>
    parties
      .filter((p) => p.partyType === partyType)
      .map((p) => {
        const buckets = computeAgingBuckets(entriesByParty.get(p.id) ?? [], today, {
          openingBalance: p.openingBalance,
          openingDate: p.createdAt,
          targetBalance: p.currentBalance,
        });
        const bucketTotal =
          buckets.current + buckets.days8to15 + buckets.days16to30 + buckets.days30plus;
        return {
          partyId: p.id,
          name: p.name,
          urduName: p.urduName,
          phone: p.phone,
          whatsapp: p.whatsapp,
          partyType,
          balance: Math.round(p.currentBalance || 0),
          buckets,
          bucketTotal: Math.round(bucketTotal),
          unagedDifference: Math.round((p.currentBalance || 0) - bucketTotal),
        };
      })
      .filter((r) => r.balance !== 0 || r.bucketTotal > 0)
      .sort((a, b) => b.balance - a.balance || b.bucketTotal - a.bucketTotal);

  const customers = build('customer');
  const suppliers = build('supplier');
  return {
    customers,
    suppliers,
    customerTotals: sumBuckets(customers),
    supplierTotals: sumBuckets(suppliers),
  };
}

/** WhatsApp share URL (no fixed recipient — opens the share picker) with
 *  the aging totals, for sending the summary to owner/accountant. */
export function buildAgingWhatsAppUrl(
  summary: AgingSummary,
  asOfDate: string,
  businessName = 'نواز پولٹری (Nawaz Poultry)'
): string {
  const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-US')}`;
  const block = (title: string, t: AgingSummary['customerTotals']) => [
    `*${title}* (${t.count})`,
    `کل بقایا: ${rs(t.balance)}`,
    `0-7 دن: ${rs(t.current)} | 8-15 دن: ${rs(t.days8to15)}`,
    `16-30 دن: ${rs(t.days16to30)} | 30+ دن: ${rs(t.days30plus)}`,
  ];
  const message = [
    `*${businessName} - بقایا جات ایجنگ رپورٹ*`,
    `تاریخ: ${asOfDate}`,
    `--------------------------------`,
    ...block('گاہکوں سے لینا ہے (Receivables)', summary.customerTotals),
    `--------------------------------`,
    ...block('سپلائرز کو دینا ہے (Payables)', summary.supplierTotals),
  ].join('\n');
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

// ---------------------------------------------------------------------------
// 3. کیش بک و بینک بک — derived cash / bank / wallet book per COA account
// ---------------------------------------------------------------------------

export interface AccountMovement {
  date: string;
  createdAt: string;
  description: string;
  descriptionUrdu: string;
  refNo: string;
  partyName: string;
  amountIn: number; // وصولی / جمع
  amountOut: number; // ادائیگی / خرچ
  source: 'invoice' | 'receipt' | 'purchase' | 'expense' | 'journal';
}

export interface CashBookInput {
  invoices: readonly Invoice[];
  receipts: readonly ReceiptVoucher[];
  purchases: readonly Purchase[];
  expenses: readonly ExpenseItem[];
  generalEntries: readonly GeneralJournalEntry[];
  parties?: readonly Party[];
}

/**
 * Every derived movement of one cash/bank/wallet account (1010/1020/
 * 1030/1040), mirroring App.tsx's account-effects engine exactly so the
 * book ties to the COA balance the engine maintains:
 *  - invoice receivedCash -> 1010 in; receivedAC -> 1020 in (the engine
 *    posts AC to bank regardless of acPaymentMode — mirrored here).
 *  - receipt: customer in / supplier (and employee) out, account by
 *    CASH_ACCOUNT_FOR_MODE; 'adjustment' moves no cash.
 *  - purchase paidCash -> 1010 out; paidBank -> 1020 out.
 *  - expense out by payment mode.
 *  - journal entry: Dr this account = in, Cr this account = out
 *    (opening-cash JV, transfers between cash/bank/wallets, etc.).
 * Voided documents are excluded (their effects were reversed in App).
 */
export function deriveAccountMovements(
  accountCode: string,
  input: CashBookInput
): AccountMovement[] {
  const partyName = (id?: string) =>
    input.parties?.find((p) => p.id === id)?.name ?? '';
  const out: AccountMovement[] = [];
  const push = (m: AccountMovement) => {
    if (m.amountIn > 0 || m.amountOut > 0) out.push(m);
  };

  for (const inv of liveInvoices(input.invoices)) {
    if (accountCode === '1010' && (inv.receivedCash || 0) > 0) {
      push({
        date: inv.invoiceDate,
        createdAt: inv.createdAt || '',
        description: `Sale cash received — ${inv.customerName}`,
        descriptionUrdu: `فروخت نقد وصولی — ${inv.customerUrduName || inv.customerName}`,
        refNo: inv.invoiceNumber,
        partyName: inv.customerName,
        amountIn: Math.round(inv.receivedCash),
        amountOut: 0,
        source: 'invoice',
      });
    }
    if (accountCode === '1020' && (inv.receivedAC || 0) > 0) {
      push({
        date: inv.invoiceDate,
        createdAt: inv.createdAt || '',
        description: `Sale AC/bank received — ${inv.customerName}`,
        descriptionUrdu: `فروخت بینک وصولی — ${inv.customerUrduName || inv.customerName}`,
        refNo: inv.invoiceNumber,
        partyName: inv.customerName,
        amountIn: Math.round(inv.receivedAC),
        amountOut: 0,
        source: 'invoice',
      });
    }
  }

  for (const r of liveReceipts(input.receipts)) {
    if (CASH_ACCOUNT_FOR_MODE[r.paymentMode] !== accountCode) continue;
    const isIn = r.partyType === 'customer';
    push({
      date: r.receiptDate,
      createdAt: r.createdAt || '',
      description: isIn
        ? `Receipt (${r.paymentMode}) — ${partyName(r.partyId)}`
        : `Payment (${r.paymentMode}) — ${partyName(r.partyId)}`,
      descriptionUrdu: isIn
        ? `وصولی واؤچر (${r.paymentMode}) — ${partyName(r.partyId)}`
        : `ادائیگی واؤچر (${r.paymentMode}) — ${partyName(r.partyId)}`,
      refNo: r.receiptNumber,
      partyName: partyName(r.partyId),
      amountIn: isIn ? Math.round(r.amount || 0) : 0,
      amountOut: isIn ? 0 : Math.round(r.amount || 0),
      source: 'receipt',
    });
  }

  for (const p of livePurchases(input.purchases)) {
    if (accountCode === '1010' && (p.paidCash || 0) > 0) {
      push({
        date: p.purchaseDate,
        createdAt: p.createdAt || '',
        description: `Purchase cash paid — ${p.supplierName}`,
        descriptionUrdu: `خریداری نقد ادائیگی — ${p.supplierName}`,
        refNo: p.purchaseNumber,
        partyName: p.supplierName,
        amountIn: 0,
        amountOut: Math.round(p.paidCash),
        source: 'purchase',
      });
    }
    if (accountCode === '1020' && (p.paidBank || 0) > 0) {
      push({
        date: p.purchaseDate,
        createdAt: p.createdAt || '',
        description: `Purchase bank paid — ${p.supplierName}`,
        descriptionUrdu: `خریداری بینک ادائیگی — ${p.supplierName}`,
        refNo: p.purchaseNumber,
        partyName: p.supplierName,
        amountIn: 0,
        amountOut: Math.round(p.paidBank),
        source: 'purchase',
      });
    }
  }

  for (const e of input.expenses) {
    if (CASH_ACCOUNT_FOR_MODE[e.paymentMode] !== accountCode) continue;
    push({
      date: e.date,
      createdAt: e.createdAt || '',
      description: `Expense: ${e.categoryName} — ${e.description}`,
      descriptionUrdu: `خرچ: ${e.categoryUrduName} — ${e.descriptionUrdu || e.description}`,
      refNo: e.expenseNumber,
      partyName: e.paidTo || '',
      amountIn: 0,
      amountOut: Math.round(e.amount || 0),
      source: 'expense',
    });
  }

  for (const g of input.generalEntries) {
    if (g.debitAccountCode === accountCode) {
      push({
        date: g.entryDate,
        createdAt: g.createdAt || '',
        description: `Journal: ${g.description}`,
        descriptionUrdu: `جرنل: ${g.descriptionUrdu || g.description}`,
        refNo: g.entryNumber,
        partyName: g.partyName || '',
        amountIn: Math.round(g.amount || 0),
        amountOut: 0,
        source: 'journal',
      });
    }
    if (g.creditAccountCode === accountCode) {
      push({
        date: g.entryDate,
        createdAt: g.createdAt || '',
        description: `Journal: ${g.description}`,
        descriptionUrdu: `جرنل: ${g.descriptionUrdu || g.description}`,
        refNo: g.entryNumber,
        partyName: g.partyName || '',
        amountIn: 0,
        amountOut: Math.round(g.amount || 0),
        source: 'journal',
      });
    }
  }

  return out.sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)
  );
}

export interface CashBookRow extends AccountMovement {
  runningBalance: number;
}

export interface CashBook {
  accountCode: string;
  /** COA balance - derived all-time net. Whatever the documents cannot
   *  explain (opening cash/bank entered directly in COA, pre-system
   *  balance) sits here — labelled ابتدائی بیلنس (ریکارڈ کے مطابق). */
  openingAnchor: number;
  periodOpeningBalance: number; // anchor + net of movements before the period
  rows: CashBookRow[]; // period movements with running balance
  periodIn: number;
  periodOut: number;
  periodClosingBalance: number;
  coaBalance: number;
  derivedAllTimeClosing: number; // anchor + all-time net (== COA by construction)
  tieOutDifference: number; // derivedAllTimeClosing - coaBalance
  movementsAfterPeriodNet: number; // explains period closing vs COA gap
}

export function computeCashBook(
  accountCode: string,
  accounts: readonly AccountItem[],
  input: CashBookInput,
  startDate: string,
  endDate: string
): CashBook {
  const movements = deriveAccountMovements(accountCode, input);
  const net = (list: AccountMovement[]) =>
    list.reduce((s, m) => s + m.amountIn - m.amountOut, 0);
  const coaBalance = Math.round(accounts.find((a) => a.code === accountCode)?.balance ?? 0);
  const openingAnchor = coaBalance - net(movements);
  const before = movements.filter((m) => m.date < startDate);
  const period = movements.filter((m) => inRange(m.date, startDate, endDate));
  const after = movements.filter((m) => m.date > endDate);

  const periodOpeningBalance = openingAnchor + net(before);
  let running = periodOpeningBalance;
  const rows: CashBookRow[] = period.map((m) => {
    running += m.amountIn - m.amountOut;
    return { ...m, runningBalance: running };
  });

  return {
    accountCode,
    openingAnchor,
    periodOpeningBalance,
    rows,
    periodIn: period.reduce((s, m) => s + m.amountIn, 0),
    periodOut: period.reduce((s, m) => s + m.amountOut, 0),
    periodClosingBalance: running,
    coaBalance,
    derivedAllTimeClosing: openingAnchor + net(movements),
    tieOutDifference: openingAnchor + net(movements) - coaBalance,
    movementsAfterPeriodNet: net(after),
  };
}

// ---------------------------------------------------------------------------
// 4. اخراجات بلحاظ مد — expense by head (all 8 categories)
// ---------------------------------------------------------------------------

export const EXPENSE_HEADS: { id: ExpenseCategory; nameEn: string; nameUr: string }[] = [
  { id: 'fuel', nameEn: 'Vehicle Diesel / Fuel', nameUr: 'گاڑی پیٹرول و ڈیزل' },
  { id: 'labor', nameEn: 'Driver & Labor Wages', nameUr: 'ڈرائیور و لیبر مزدوری' },
  { id: 'shed_rent', nameEn: 'Shed Rent', nameUr: 'شیڈ کرایہ' },
  { id: 'electricity', nameEn: 'Shed Electricity', nameUr: 'شیڈ بجلی بل' },
  { id: 'feed_misc', nameEn: 'Feed & Medicine Misc', nameUr: 'فیڈ و ادویات متفرق' },
  { id: 'food_chai', nameEn: 'Staff Chai & Food', nameUr: 'اسٹاف چائے و کھانا' },
  { id: 'repairs', nameEn: 'Vehicle & Cage Repairs', nameUr: 'گاڑی و پنجرے مرمت' },
  { id: 'other', nameEn: 'General Expenses', nameUr: 'دیگر متفرق اخراجات' },
];

export interface ExpenseHeadRow {
  category: ExpenseCategory;
  nameEn: string;
  nameUr: string;
  amount: number;
  count: number;
  sharePct: number; // % of period expense total
  perKgSold: number; // Rs per kg sold in the period (0 when nothing sold)
}

export interface ExpenseByHeadReport {
  rows: ExpenseHeadRow[]; // all 8 heads, even when zero
  total: number;
  soldKg: number;
  perKgSoldTotal: number;
  vehicleFuel: { vehicleId: string; plateNumber: string; amount: number; count: number }[];
}

export function computeExpenseByHead(
  expenses: readonly ExpenseItem[],
  invoices: readonly Invoice[],
  vehicles: readonly Vehicle[],
  startDate: string,
  endDate: string
): ExpenseByHeadReport {
  const period = expenses.filter((e) => inRange(e.date || '', startDate, endDate));
  const total = period.reduce((s, e) => s + Math.round(e.amount || 0), 0);
  const soldKg = liveInvoices(invoices)
    .filter((i) => inRange(i.invoiceDate || '', startDate, endDate))
    .reduce((s, i) => s + (i.netWeightKg || 0), 0);

  const rows = EXPENSE_HEADS.map((head) => {
    const list = period.filter((e) => e.category === head.id);
    const amount = list.reduce((s, e) => s + Math.round(e.amount || 0), 0);
    return {
      category: head.id,
      nameEn: head.nameEn,
      nameUr: head.nameUr,
      amount,
      count: list.length,
      sharePct: total > 0 ? (amount / total) * 100 : 0,
      perKgSold: soldKg > 0 ? amount / soldKg : 0,
    };
  }).sort((a, b) => b.amount - a.amount);

  const fuelByVehicle = new Map<string, { amount: number; count: number }>();
  for (const e of period.filter((x) => x.category === 'fuel')) {
    const key = e.vehicleId || '';
    const cur = fuelByVehicle.get(key) ?? { amount: 0, count: 0 };
    cur.amount += Math.round(e.amount || 0);
    cur.count += 1;
    fuelByVehicle.set(key, cur);
  }
  const vehicleFuel = [...fuelByVehicle.entries()]
    .map(([vehicleId, v]) => ({
      vehicleId,
      plateNumber:
        vehicles.find((veh) => veh.id === vehicleId)?.plateNumber ||
        (vehicleId ? vehicleId : '— بغیر گاڑی / No vehicle —'),
      amount: v.amount,
      count: v.count,
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    rows,
    total,
    soldKg,
    perKgSoldTotal: soldKg > 0 ? total / soldKg : 0,
    vehicleFuel,
  };
}

// ---------------------------------------------------------------------------
// 5. اسٹاک رپورٹ — stock report + reconciliation
// ---------------------------------------------------------------------------

/** Mortality kg recorded in a journal entry, where parseable. Mortality
 *  JVs are Dr 5040 with description "Mortality: X kg — reason" /
 *  "اموات: X کلو — reason" (App.handleRecordMortality). */
export function parseMortalityKg(entry: GeneralJournalEntry): number {
  if (entry.debitAccountCode !== '5040') return 0;
  const en = /Mortality:\s*([\d.]+)\s*kg/i.exec(entry.description || '');
  if (en) return parseFloat(en[1]) || 0;
  const ur = /اموات:\s*([\d.]+)\s*کلو/.exec(entry.descriptionUrdu || '');
  if (ur) return parseFloat(ur[1]) || 0;
  return 0;
}

export interface StockReport {
  counterPresent: boolean;
  counterKg: number; // BR-LIVE counter (physical / entered stock)
  counterBirds: number;
  /** Σ purchased net - Σ sold net - Σ mortality JV kg, all-time, signed.
   *  Negative means more was sold than ever recorded as purchased
   *  (unrecorded opening stock) — shown honestly, never clamped. */
  derivedKgAllTime: number;
  derivedBirdsAllTime: number;
  /** counter - derived: stock on the counter that documents cannot
   *  explain (unrecorded opening stock, missed entries, shrinkage…). */
  differenceKg: number;
  // Period movement (derived)
  openingDerivedKg: number; // derived kg before the period starts
  purchasedKg: number;
  purchasedBirds: number;
  soldKg: number;
  soldBirds: number;
  mortalityJvKg: number; // period mortality JV kg (parseable)
  purchaseMortalityKg: number; // period purchase mortalityKg (already out of net)
  closingDerivedKg: number; // opening + purchased - sold - mortality JV
  shortageKg: number; // purchased - sold in period, signed
  shortagePct: number; // shortage / purchased * 100
  // Valuation
  avgPurchaseRatePerKg: number; // weighted, all-time live purchases
  latestPurchaseRatePerKg: number;
  counterValueAtAvg: number;
  counterValueAtLatest: number;
  derivedValueAtAvg: number;
}

export function computeStockReport(
  inventory: readonly InventoryItem[],
  purchases: readonly Purchase[],
  invoices: readonly Invoice[],
  generalEntries: readonly GeneralJournalEntry[],
  startDate: string,
  endDate: string
): StockReport {
  const counter = inventory.find((i) => i.code === 'BR-LIVE');
  const counterKg = counter?.currentWeightKg ?? 0;
  const counterBirds = counter?.currentCount ?? 0;

  const purch = livePurchases(purchases);
  const sales = liveInvoices(invoices);
  const sumKg = <T,>(list: readonly T[], pick: (x: T) => number) =>
    list.reduce((s, x) => s + pick(x), 0);

  const derivedUpTo = (dateExclusive: string | null) => {
    const before = (d: string) => dateExclusive === null || d < dateExclusive;
    return (
      sumKg(purch.filter((p) => before(p.purchaseDate || '')), (p) => p.netWeightKg || 0) -
      sumKg(sales.filter((i) => before(i.invoiceDate || '')), (i) => i.netWeightKg || 0) -
      sumKg(
        generalEntries.filter((g) => before(g.entryDate || '')),
        (g) => parseMortalityKg(g)
      )
    );
  };

  const derivedKgAllTime = derivedUpTo(null);
  const derivedBirdsAllTime =
    sumKg(purch, (p) => p.birdCount || 0) - sumKg(sales, (i) => i.birdCount || 0);

  const periodPurch = purch.filter((p) => inRange(p.purchaseDate || '', startDate, endDate));
  const periodSales = sales.filter((i) => inRange(i.invoiceDate || '', startDate, endDate));
  const purchasedKg = sumKg(periodPurch, (p) => p.netWeightKg || 0);
  const soldKg = sumKg(periodSales, (i) => i.netWeightKg || 0);
  const mortalityJvKg = sumKg(
    generalEntries.filter((g) => inRange(g.entryDate || '', startDate, endDate)),
    (g) => parseMortalityKg(g)
  );
  const openingDerivedKg = derivedUpTo(startDate);
  const closingDerivedKg = openingDerivedKg + purchasedKg - soldKg - mortalityJvKg;

  const totalPurchasedKg = sumKg(purch, (p) => p.netWeightKg || 0);
  const totalPurchasedRs = sumKg(purch, (p) => p.totalAmount || 0);
  const avgPurchaseRatePerKg = totalPurchasedKg > 0 ? totalPurchasedRs / totalPurchasedKg : 0;
  const latest = [...purch]
    .filter((p) => (p.ratePer40kg || 0) > 0)
    .sort(
      (a, b) =>
        (b.purchaseDate || '').localeCompare(a.purchaseDate || '') ||
        (b.createdAt || '').localeCompare(a.createdAt || '')
    )[0];
  const latestPurchaseRatePerKg = latest ? latest.ratePer40kg / 40 : 0;

  return {
    counterPresent: !!counter,
    counterKg,
    counterBirds,
    derivedKgAllTime,
    derivedBirdsAllTime,
    differenceKg: counterKg - derivedKgAllTime,
    openingDerivedKg,
    purchasedKg,
    purchasedBirds: sumKg(periodPurch, (p) => p.birdCount || 0),
    soldKg,
    soldBirds: sumKg(periodSales, (i) => i.birdCount || 0),
    mortalityJvKg,
    purchaseMortalityKg: sumKg(periodPurch, (p) => p.mortalityKg || 0),
    closingDerivedKg,
    shortageKg: purchasedKg - soldKg,
    shortagePct: purchasedKg > 0 ? ((purchasedKg - soldKg) / purchasedKg) * 100 : 0,
    avgPurchaseRatePerKg,
    latestPurchaseRatePerKg,
    counterValueAtAvg: Math.round(counterKg * avgPurchaseRatePerKg),
    counterValueAtLatest: Math.round(counterKg * latestPurchaseRatePerKg),
    derivedValueAtAvg: Math.round(derivedKgAllTime * avgPurchaseRatePerKg),
  };
}

// ---------------------------------------------------------------------------
// 6. ریٹ ہسٹری — mandi vs weighted purchase vs weighted sale rate /40kg
// ---------------------------------------------------------------------------

export interface RateHistoryRow {
  date: string;
  mandiRate: number; // per 40kg, 0 = no rate known that day
  mandiSource: 'mandi' | 'invoice' | 'none';
  purchaseRate: number; // kg-weighted purchase rate /40kg, 0 = no purchase
  purchaseKg: number;
  saleRate: number; // kg-weighted sale rate /40kg, 0 = no sale
  saleKg: number;
}

export interface RateHistoryReport {
  rows: RateHistoryRow[];
  avgMandiRate: number; // mean of known daily mandi rates
  weightedPurchaseRate: number; // period kg-weighted
  weightedSaleRate: number;
}

export function computeRateHistory(
  mandiRates: readonly MandiRate[],
  invoices: readonly Invoice[],
  purchases: readonly Purchase[],
  startDate: string,
  endDate: string
): RateHistoryReport {
  // One mandi rate per day: prefer Lahore, then the latest-created row.
  const mandiByDate = new Map<string, MandiRate>();
  for (const m of mandiRates) {
    if (!inRange(m.marketDate || '', startDate, endDate)) continue;
    if (!(m.broilerRatePer40kg > 0)) continue;
    const cur = mandiByDate.get(m.marketDate);
    const better =
      !cur ||
      (m.city === 'Lahore' && cur.city !== 'Lahore') ||
      (m.city === cur.city && (m.createdAt || '') > (cur.createdAt || ''));
    if (better) mandiByDate.set(m.marketDate, m);
  }

  const purchByDate = new Map<string, { kg: number; rateKg: number }>();
  for (const p of livePurchases(purchases)) {
    if (!inRange(p.purchaseDate || '', startDate, endDate)) continue;
    const cur = purchByDate.get(p.purchaseDate) ?? { kg: 0, rateKg: 0 };
    cur.kg += p.netWeightKg || 0;
    cur.rateKg += (p.ratePer40kg || 0) * (p.netWeightKg || 0);
    purchByDate.set(p.purchaseDate, cur);
  }
  const saleByDate = new Map<string, { kg: number; rateKg: number; mandiKg: number; mandiRateKg: number }>();
  for (const i of liveInvoices(invoices)) {
    if (!inRange(i.invoiceDate || '', startDate, endDate)) continue;
    const cur =
      saleByDate.get(i.invoiceDate) ?? { kg: 0, rateKg: 0, mandiKg: 0, mandiRateKg: 0 };
    cur.kg += i.netWeightKg || 0;
    cur.rateKg += (i.saleRatePer40kg || 0) * (i.netWeightKg || 0);
    if ((i.mandiRatePer40kg || 0) > 0) {
      cur.mandiKg += i.netWeightKg || 0;
      cur.mandiRateKg += i.mandiRatePer40kg * (i.netWeightKg || 0);
    }
    saleByDate.set(i.invoiceDate, cur);
  }

  const activity = [
    ...mandiByDate.keys(),
    ...purchByDate.keys(),
    ...saleByDate.keys(),
  ];
  const rows: RateHistoryRow[] = enumerateDates(startDate, endDate, activity).map((date) => {
    const mandi = mandiByDate.get(date);
    const sale = saleByDate.get(date);
    const purch = purchByDate.get(date);
    const fallbackMandi =
      sale && sale.mandiKg > 0 ? sale.mandiRateKg / sale.mandiKg : 0;
    return {
      date,
      mandiRate: mandi ? mandi.broilerRatePer40kg : Math.round(fallbackMandi),
      mandiSource: mandi ? 'mandi' : fallbackMandi > 0 ? 'invoice' : 'none',
      purchaseRate: purch && purch.kg > 0 ? Math.round(purch.rateKg / purch.kg) : 0,
      purchaseKg: purch?.kg ?? 0,
      saleRate: sale && sale.kg > 0 ? Math.round(sale.rateKg / sale.kg) : 0,
      saleKg: sale?.kg ?? 0,
    };
  });

  const knownMandi = rows.filter((r) => r.mandiRate > 0);
  const totPurchKg = rows.reduce((s, r) => s + r.purchaseKg, 0);
  const totSaleKg = rows.reduce((s, r) => s + r.saleKg, 0);
  return {
    rows,
    avgMandiRate:
      knownMandi.length > 0
        ? Math.round(knownMandi.reduce((s, r) => s + r.mandiRate, 0) / knownMandi.length)
        : 0,
    weightedPurchaseRate:
      totPurchKg > 0
        ? Math.round(rows.reduce((s, r) => s + r.purchaseRate * r.purchaseKg, 0) / totPurchKg)
        : 0,
    weightedSaleRate:
      totSaleKg > 0
        ? Math.round(rows.reduce((s, r) => s + r.saleRate * r.saleKg, 0) / totSaleKg)
        : 0,
  };
}

// ---------------------------------------------------------------------------
// 7. ٹاپ گاہک/سپلائر + سست اکاؤنٹس — top parties + dead/slow accounts
// ---------------------------------------------------------------------------

export interface TopCustomerRow {
  partyId: string;
  name: string;
  urduName: string;
  salesRs: number;
  salesKg: number;
  invoiceCount: number;
  collections: number; // receipts in period + received at sale on period invoices
  balance: number;
}

export interface TopSupplierRow {
  partyId: string;
  name: string;
  urduName: string;
  purchaseRs: number;
  purchaseKg: number;
  purchaseCount: number;
  paid: number; // paid at purchase + supplier payment vouchers in period
  balance: number;
}

export type AgingBucketLabel = '0-7' | '8-15' | '16-30' | '30+' | 'advance' | 'none';

export interface DeadAccountRow {
  partyId: string;
  name: string;
  urduName: string;
  partyType: 'customer' | 'supplier';
  balance: number;
  lastActivityDate: string | null; // null = no ledger entry on record
  daysInactive: number | null; // null when no activity on record
  agingBucket: AgingBucketLabel; // oldest non-empty bucket
}

export interface TopPartiesReport {
  topCustomers: TopCustomerRow[];
  topSuppliers: TopSupplierRow[];
  deadAccounts: DeadAccountRow[];
  zeroBalanceInactiveCount: number;
}

export function oldestAgingBucket(buckets: AgingBuckets, balance: number): AgingBucketLabel {
  if (buckets.days30plus > 0) return '30+';
  if (buckets.days16to30 > 0) return '16-30';
  if (buckets.days8to15 > 0) return '8-15';
  if (buckets.current > 0) return '0-7';
  return balance < 0 ? 'advance' : 'none';
}

export function computeTopParties(
  parties: readonly Party[],
  invoices: readonly Invoice[],
  receipts: readonly ReceiptVoucher[],
  purchases: readonly Purchase[],
  ledgerEntries: readonly LedgerEntry[],
  startDate: string,
  endDate: string,
  today: string,
  limit = 10,
  deadDays = 30
): TopPartiesReport {
  const partyById = new Map(parties.map((p) => [p.id, p]));

  const custMap = new Map<string, TopCustomerRow>();
  const custRow = (id: string) => {
    let r = custMap.get(id);
    if (!r) {
      const p = partyById.get(id);
      r = {
        partyId: id,
        name: p?.name ?? id,
        urduName: p?.urduName ?? '',
        salesRs: 0,
        salesKg: 0,
        invoiceCount: 0,
        collections: 0,
        balance: Math.round(p?.currentBalance ?? 0),
      };
      custMap.set(id, r);
    }
    return r;
  };
  for (const i of liveInvoices(invoices)) {
    if (!inRange(i.invoiceDate || '', startDate, endDate)) continue;
    const r = custRow(i.customerId);
    r.salesRs += Math.round(i.totalAmount || 0);
    r.salesKg += i.netWeightKg || 0;
    r.invoiceCount += 1;
    r.collections += Math.round((i.receivedCash || 0) + (i.receivedAC || 0));
  }
  for (const r of liveReceipts(receipts)) {
    if (r.partyType !== 'customer' || !inRange(r.receiptDate || '', startDate, endDate)) continue;
    custRow(r.partyId).collections += Math.round(r.amount || 0);
  }
  const topCustomers = [...custMap.values()]
    .filter((r) => r.salesRs > 0 || r.collections > 0)
    .sort((a, b) => b.salesRs - a.salesRs || b.collections - a.collections)
    .slice(0, limit);

  const suppMap = new Map<string, TopSupplierRow>();
  const suppRow = (id: string) => {
    let r = suppMap.get(id);
    if (!r) {
      const p = partyById.get(id);
      r = {
        partyId: id,
        name: p?.name ?? id,
        urduName: p?.urduName ?? '',
        purchaseRs: 0,
        purchaseKg: 0,
        purchaseCount: 0,
        paid: 0,
        balance: Math.round(p?.currentBalance ?? 0),
      };
      suppMap.set(id, r);
    }
    return r;
  };
  for (const p of livePurchases(purchases)) {
    if (!inRange(p.purchaseDate || '', startDate, endDate)) continue;
    const r = suppRow(p.supplierId);
    r.purchaseRs += Math.round(p.totalAmount || 0);
    r.purchaseKg += p.netWeightKg || 0;
    r.purchaseCount += 1;
    r.paid += Math.round((p.paidCash || 0) + (p.paidBank || 0));
  }
  for (const r of liveReceipts(receipts)) {
    if (r.partyType !== 'supplier' || !inRange(r.receiptDate || '', startDate, endDate)) continue;
    suppRow(r.partyId).paid += Math.round(r.amount || 0);
  }
  const topSuppliers = [...suppMap.values()]
    .filter((r) => r.purchaseRs > 0 || r.paid > 0)
    .sort((a, b) => b.purchaseRs - a.purchaseRs || b.paid - a.paid)
    .slice(0, limit);

  // Dead/slow: balance outstanding but no live ledger activity for
  // deadDays+ days (or none on record at all). Activity = latest live
  // (non-void, non-reversal) ledger entry date for the party.
  const lastActivity = new Map<string, string>();
  const entriesByParty = new Map<string, LedgerEntry[]>();
  for (const e of ledgerEntries) {
    const list = entriesByParty.get(e.partyId) ?? [];
    list.push(e);
    entriesByParty.set(e.partyId, list);
    if (e.isVoid || isVoidReversalRow(e) || !e.entryDate) continue;
    const cur = lastActivity.get(e.partyId);
    if (!cur || e.entryDate > cur) lastActivity.set(e.partyId, e.entryDate);
  }

  const deadAccounts: DeadAccountRow[] = [];
  let zeroBalanceInactiveCount = 0;
  for (const p of parties) {
    if (p.partyType !== 'customer' && p.partyType !== 'supplier') continue;
    const last = lastActivity.get(p.id) ?? null;
    const daysInactive = last ? daysBetween(last, today) : null;
    const inactive = daysInactive === null || daysInactive >= deadDays;
    if (!inactive) continue;
    const balance = Math.round(p.currentBalance || 0);
    if (balance === 0) {
      zeroBalanceInactiveCount += 1;
      continue;
    }
    deadAccounts.push({
      partyId: p.id,
      name: p.name,
      urduName: p.urduName,
      partyType: p.partyType,
      balance,
      lastActivityDate: last,
      daysInactive,
      agingBucket: oldestAgingBucket(
        computeAgingBuckets(entriesByParty.get(p.id) ?? [], today, {
          openingBalance: p.openingBalance,
          openingDate: p.createdAt,
          targetBalance: p.currentBalance,
        }),
        balance
      ),
    });
  }
  deadAccounts.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));

  return { topCustomers, topSuppliers, deadAccounts, zeroBalanceInactiveCount };
}

// ---------------------------------------------------------------------------
// 8. ڈے کلوزنگ رپورٹ — derived day-closing sheet for one date
// ---------------------------------------------------------------------------

export interface DayClosingReport {
  date: string;
  salesRs: number;
  salesKg: number;
  invoiceCount: number;
  collections: number; // customer receipts + received at sale
  collectionsCash: number;
  collectionsBankWallet: number;
  supplierPayments: number; // supplier vouchers + paid at purchase
  supplierPaymentsCash: number;
  supplierPaymentsBankWallet: number;
  expenses: number;
  expensesCash: number;
  expensesBankWallet: number;
  journalCashNet: number; // JV movements on 1010 that day (signed)
  journalBankWalletNet: number; // JV movements on 1020+1030+1040 (signed)
  /** Expected cash movement for the day — ties to the cash book (1010)
   *  rows of the same date: cash in - cash out. */
  cashExpectedMovement: number;
  bankWalletExpectedMovement: number;
  purchasedKg: number;
  purchasedRs: number;
  soldKg: number;
  shortageKg: number; // purchased - sold, signed
  grossProfit: number; // bills-based: sales - purchase bills
  netProfit: number; // gross - expenses
}

export function computeDayClosingReport(
  date: string,
  input: CashBookInput
): DayClosingReport {
  const dayInvoices = liveInvoices(input.invoices).filter((i) => i.invoiceDate === date);
  const dayPurchases = livePurchases(input.purchases).filter((p) => p.purchaseDate === date);
  const dayReceipts = liveReceipts(input.receipts).filter((r) => r.receiptDate === date);
  const dayExpenses = input.expenses.filter((e) => e.date === date);

  const salesRs = dayInvoices.reduce((s, i) => s + Math.round(i.totalAmount || 0), 0);
  const purchasedRs = dayPurchases.reduce((s, p) => s + Math.round(p.totalAmount || 0), 0);
  const expensesTotal = dayExpenses.reduce((s, e) => s + Math.round(e.amount || 0), 0);

  // Cash / bank-wallet splits come from the same derived movements as the
  // cash book, so the closing sheet and the books always agree.
  const movementNet = (code: string, source?: AccountMovement['source']) =>
    deriveAccountMovements(code, input)
      .filter((m) => m.date === date && (!source || m.source === source))
      .reduce((s, m) => s + m.amountIn - m.amountOut, 0);
  const bankWalletNet = (source?: AccountMovement['source']) =>
    movementNet('1020', source) + movementNet('1030', source) + movementNet('1040', source);

  const collectionsCash =
    dayInvoices.reduce((s, i) => s + Math.round(i.receivedCash || 0), 0) +
    dayReceipts
      .filter((r) => r.partyType === 'customer' && r.paymentMode === 'cash')
      .reduce((s, r) => s + Math.round(r.amount || 0), 0);
  const collectionsBankWallet =
    dayInvoices.reduce((s, i) => s + Math.round(i.receivedAC || 0), 0) +
    dayReceipts
      .filter(
        (r) =>
          r.partyType === 'customer' &&
          CASH_ACCOUNT_FOR_MODE[r.paymentMode] !== null &&
          r.paymentMode !== 'cash'
      )
      .reduce((s, r) => s + Math.round(r.amount || 0), 0);

  const supplierPaymentsCash =
    dayPurchases.reduce((s, p) => s + Math.round(p.paidCash || 0), 0) +
    dayReceipts
      .filter((r) => r.partyType === 'supplier' && r.paymentMode === 'cash')
      .reduce((s, r) => s + Math.round(r.amount || 0), 0);
  const supplierPaymentsBankWallet =
    dayPurchases.reduce((s, p) => s + Math.round(p.paidBank || 0), 0) +
    dayReceipts
      .filter(
        (r) =>
          r.partyType === 'supplier' &&
          CASH_ACCOUNT_FOR_MODE[r.paymentMode] !== null &&
          r.paymentMode !== 'cash'
      )
      .reduce((s, r) => s + Math.round(r.amount || 0), 0);

  const expensesCash = dayExpenses
    .filter((e) => e.paymentMode === 'cash')
    .reduce((s, e) => s + Math.round(e.amount || 0), 0);
  const expensesBankWallet = dayExpenses
    .filter((e) => CASH_ACCOUNT_FOR_MODE[e.paymentMode] !== null && e.paymentMode !== 'cash')
    .reduce((s, e) => s + Math.round(e.amount || 0), 0);

  const journalCashNet = movementNet('1010', 'journal');
  const journalBankWalletNet = bankWalletNet('journal');

  const purchasedKg = dayPurchases.reduce((s, p) => s + (p.netWeightKg || 0), 0);
  const soldKg = dayInvoices.reduce((s, i) => s + (i.netWeightKg || 0), 0);

  return {
    date,
    salesRs,
    salesKg: soldKg,
    invoiceCount: dayInvoices.length,
    collections: collectionsCash + collectionsBankWallet,
    collectionsCash,
    collectionsBankWallet,
    supplierPayments: supplierPaymentsCash + supplierPaymentsBankWallet,
    supplierPaymentsCash,
    supplierPaymentsBankWallet,
    expenses: expensesTotal,
    expensesCash,
    expensesBankWallet,
    journalCashNet,
    journalBankWalletNet,
    cashExpectedMovement: movementNet('1010'),
    bankWalletExpectedMovement: bankWalletNet(),
    purchasedKg,
    purchasedRs,
    soldKg,
    shortageKg: purchasedKg - soldKg,
    grossProfit: salesRs - purchasedRs,
    netProfit: salesRs - purchasedRs - expensesTotal,
  };
}

// ---------------------------------------------------------------------------
// 9. PHASE D — advanced accounting: trial balance, integrity checks,
//    period P&L, balance sheet, cash-flow summary, JV party effect,
//    opening-position summary. All pure derivations; no new writes.
//    COA balance semantics (App.applyAccountEffectsTo): the stored
//    balance is in NORMAL-balance terms — asset/expense balances are
//    Dr−Cr, liability/equity/revenue balances are Cr−Dr. A negative
//    stored balance means the account sits on the opposite side.
// ---------------------------------------------------------------------------

export type NormalBalance = 'debit' | 'credit';

/** Normal balance per seeded COA code; category is the fallback for any
 *  account added later (asset/expense = debit, the rest = credit). */
export const ACCOUNT_NORMAL_BALANCE: Record<string, NormalBalance> = {
  '1010': 'debit', // Cash
  '1020': 'debit', // Meezan Bank
  '1030': 'debit', // JazzCash
  '1040': 'debit', // Easypaisa
  '1050': 'debit', // Receivables
  '1060': 'debit', // Live Birds Inventory
  '2010': 'credit', // Supplier Payables
  '3010': 'credit', // Owner Capital
  '4010': 'credit', // Sales Revenue
  '5010': 'debit', // COGS
  '5020': 'debit', // Diesel
  '5030': 'debit', // Salaries/Labor
  '5040': 'debit', // Mortality
  '5050': 'debit', // Rent/Utilities
  '5060': 'debit', // Other
};

export function normalBalanceForAccount(account: {
  code: string;
  category: AccountItem['category'];
}): NormalBalance {
  return (
    ACCOUNT_NORMAL_BALANCE[account.code] ??
    (account.category === 'asset' || account.category === 'expense' ? 'debit' : 'credit')
  );
}

export interface TrialBalanceRow {
  code: string;
  name: string;
  urduName: string;
  category: AccountItem['category'];
  normalBalance: NormalBalance;
  /** Stored COA balance, signed, in normal-balance terms. */
  balance: number;
  debit: number; // amount placed in the Dr column (0 when on Cr side)
  credit: number; // amount placed in the Cr column (0 when on Dr side)
  /** True when a negative stored balance flipped the account to the
   *  opposite side (e.g. overdrawn bank, customer advances > udhaar). */
  flipped: boolean;
}

export interface TrialBalanceGroup {
  category: AccountItem['category'];
  rows: TrialBalanceRow[];
  debitTotal: number;
  creditTotal: number;
}

export interface TrialBalance {
  groups: TrialBalanceGroup[]; // Assets, Liabilities, Equity, Revenue, Expenses
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  /** totalDebit − totalCredit. Shown honestly, never plugged: a non-zero
   *  difference is exactly the one-sided postings the books contain
   *  (party opening balances, employee advances, 'adjustment'-mode
   *  documents, manual COA edits, 1060 credited by mortality JVs but
   *  never debited on purchase). */
  difference: number;
  balanced: boolean;
}

const TB_CATEGORY_ORDER: AccountItem['category'][] = [
  'asset',
  'liability',
  'equity',
  'revenue',
  'expense',
];

export function computeTrialBalance(accounts: readonly AccountItem[]): TrialBalance {
  const rows: TrialBalanceRow[] = [...accounts]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => {
      const normalBalance = normalBalanceForAccount(a);
      const balance = Math.round(a.balance || 0);
      const flipped = balance < 0;
      const amount = Math.abs(balance);
      const onDebitSide = flipped ? normalBalance === 'credit' : normalBalance === 'debit';
      return {
        code: a.code,
        name: a.name,
        urduName: a.urduName,
        category: a.category,
        normalBalance,
        balance,
        debit: onDebitSide ? amount : 0,
        credit: onDebitSide ? 0 : amount,
        flipped,
      };
    });
  const groups = TB_CATEGORY_ORDER.map((category) => {
    const groupRows = rows.filter((r) => r.category === category);
    return {
      category,
      rows: groupRows,
      debitTotal: groupRows.reduce((s, r) => s + r.debit, 0),
      creditTotal: groupRows.reduce((s, r) => s + r.credit, 0),
    };
  }).filter((g) => g.rows.length > 0);
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  return {
    groups,
    rows,
    totalDebit,
    totalCredit,
    difference: totalDebit - totalCredit,
    balanced: totalDebit === totalCredit,
  };
}

// --- Integrity checks: COA balance vs the documents/parties behind it ------

export interface AccountingCheck {
  id: string;
  code: string;
  titleUr: string;
  titleEn: string;
  coaBalance: number;
  derivedBalance: number;
  /** coaBalance − derivedBalance (signed). */
  difference: number;
  ok: boolean;
  /** Split/detail lines (e.g. udhaar vs advances) for the UI. */
  detailUr: string;
  detailEn: string;
  /** Likely cause when the check fails. */
  causeUr: string;
  causeEn: string;
}

export interface AccountingChecksInput extends CashBookInput {
  accounts: readonly AccountItem[];
  parties: readonly Party[];
  inventory?: readonly InventoryItem[];
}

const rsFmt = (n: number) => `Rs ${Math.round(n).toLocaleString('en-US')}`;

/**
 * COA-vs-source integrity checks. Each check compares one maintained COA
 * balance with the figure derived from the live documents/parties that
 * are supposed to explain it. Differences are expected in this system
 * and are reported, not hidden: party opening balances and employee
 * advances post no COA effect, opening cash/bank was entered directly
 * in the COA, and COA balances can be hand-edited in the Chart tab.
 * Cash/bank/wallet checks use the UNANCHORED derived movement (the
 * cash book anchors its opening to the COA, which would make the check
 * tautological); the difference is therefore exactly the cash book's
 * opening anchor — opening balance + manual edits.
 */
export function computeAccountingChecks(input: AccountingChecksInput): AccountingCheck[] {
  const coa = (code: string) =>
    Math.round(input.accounts.find((a) => a.code === code)?.balance ?? 0);
  const checks: AccountingCheck[] = [];
  const push = (c: Omit<AccountingCheck, 'difference' | 'ok'>) => {
    const difference = c.coaBalance - c.derivedBalance;
    checks.push({ ...c, difference, ok: difference === 0 });
  };

  const customers = input.parties.filter((p) => p.partyType === 'customer');
  const suppliers = input.parties.filter((p) => p.partyType === 'supplier');
  const posSum = (list: readonly Party[]) =>
    Math.round(list.reduce((s, p) => s + Math.max(0, p.currentBalance || 0), 0));
  const negSum = (list: readonly Party[]) =>
    Math.round(list.reduce((s, p) => s + Math.abs(Math.min(0, p.currentBalance || 0)), 0));

  push({
    id: 'receivables',
    code: '1050',
    titleUr: 'گاہکوں سے بقایا (1050) بمقابلہ گاہک کھاتے',
    titleEn: 'Receivables (1050) vs customer khata balances',
    coaBalance: coa('1050'),
    derivedBalance: Math.round(customers.reduce((s, p) => s + (p.currentBalance || 0), 0)),
    detailUr: `ادھار لینا ہے ${rsFmt(posSum(customers))} − گاہکوں کو دینا ہے ${rsFmt(negSum(customers))}`,
    detailEn: `Receivable ${rsFmt(posSum(customers))} − payable to customers ${rsFmt(negSum(customers))}`,
    causeUr:
      'گاہکوں کے ابتدائی بیلنس کھاتے میں ہیں مگر 1050 میں درج نہیں ہوئے، یا چارٹ میں بیلنس ہاتھ سے بدلا گیا، یا بغیر گاہک منسلک کیے 1050 کی جنرل اینٹری ڈالی گئی۔',
    causeEn:
      'Customer opening balances sit in the khata but were never posted to 1050, the COA balance was hand-edited, or a JV hit 1050 without linking the customer.',
  });

  push({
    id: 'payables',
    code: '2010',
    titleUr: 'سپلائر واجبات (2010) بمقابلہ سپلائر کھاتے',
    titleEn: 'Supplier payables (2010) vs supplier khata balances',
    coaBalance: coa('2010'),
    derivedBalance: Math.round(suppliers.reduce((s, p) => s + (p.currentBalance || 0), 0)),
    detailUr: `دینا ہے ${rsFmt(posSum(suppliers))} − منڈی والوں سے لینا ہے ${rsFmt(negSum(suppliers))}`,
    detailEn: `Payable ${rsFmt(posSum(suppliers))} − receivable from suppliers ${rsFmt(negSum(suppliers))}`,
    causeUr:
      'سپلائرز کے ابتدائی بیلنس کھاتے میں ہیں مگر 2010 میں درج نہیں ہوئے، یا چارٹ میں بیلنس ہاتھ سے بدلا گیا، یا بغیر سپلائر منسلک کیے 2010 کی جنرل اینٹری ڈالی گئی۔',
    causeEn:
      'Supplier opening balances sit in the khata but were never posted to 2010, the COA balance was hand-edited, or a JV hit 2010 without linking the supplier.',
  });

  const cashTitles: Record<string, [string, string]> = {
    '1010': ['نقد کیش (1010) بمقابلہ کیش بک', 'Cash (1010) vs cash book movements'],
    '1020': ['بینک (1020) بمقابلہ بینک بک', 'Bank (1020) vs bank book movements'],
    '1030': ['جاز کیش (1030) بمقابلہ والٹ بک', 'JazzCash (1030) vs wallet book movements'],
    '1040': ['ایزی پیسہ (1040) بمقابلہ والٹ بک', 'Easypaisa (1040) vs wallet book movements'],
  };
  for (const code of ['1010', '1020', '1030', '1040']) {
    const derived = deriveAccountMovements(code, input).reduce(
      (s, m) => s + m.amountIn - m.amountOut,
      0
    );
    push({
      id: `cash-${code}`,
      code,
      titleUr: cashTitles[code][0],
      titleEn: cashTitles[code][1],
      coaBalance: coa(code),
      derivedBalance: derived,
      detailUr: 'فرق = ابتدائی بیلنس (جو دستاویزات سے ثابت نہیں ہوتا)',
      detailEn: 'Difference = opening anchor (not explained by documents)',
      causeUr:
        'ابتدائی کیش/بینک بیلنس چارٹ میں براہِ راست درج کیا گیا تھا، یا بیلنس ہاتھ سے بدلا گیا۔ یہ فرق کیش بک کی ابتدائی رقم کے برابر ہونا چاہیے۔',
      causeEn:
        'Opening cash/bank was entered directly in the COA, or the balance was hand-edited. This difference should equal the cash book opening anchor.',
    });
  }

  push({
    id: 'revenue',
    code: '4010',
    titleUr: 'فروخت آمدن (4010) بمقابلہ کل انوائسز',
    titleEn: 'Sales revenue (4010) vs live invoice totals',
    coaBalance: coa('4010'),
    derivedBalance: liveInvoices(input.invoices).reduce(
      (s, i) => s + Math.round(i.totalAmount || 0),
      0
    ),
    detailUr: `${liveInvoices(input.invoices).length} لائیو انوائسز`,
    detailEn: `${liveInvoices(input.invoices).length} live invoices`,
    causeUr:
      '4010 پر جنرل اینٹری، ہاتھ سے بدلا گیا بیلنس، یا سسٹم سے پہلے کی فروخت جو انوائس کے بغیر درج ہوئی۔',
    causeEn:
      'A JV posted to 4010, a hand-edited COA balance, or pre-system sales recorded without invoices.',
  });

  push({
    id: 'cogs',
    code: '5010',
    titleUr: 'خریداری لاگت (5010) بمقابلہ کل خریداری بلز',
    titleEn: 'COGS (5010) vs live purchase totals',
    coaBalance: coa('5010'),
    derivedBalance: livePurchases(input.purchases).reduce(
      (s, p) => s + Math.round(p.totalAmount || 0),
      0
    ),
    detailUr: `${livePurchases(input.purchases).length} لائیو خریداریاں`,
    detailEn: `${livePurchases(input.purchases).length} live purchases`,
    causeUr:
      '5010 پر جنرل اینٹری، ہاتھ سے بدلا گیا بیلنس، یا سسٹم سے پہلے کی خریداری جو بل کے بغیر درج ہوئی۔',
    causeEn:
      'A JV posted to 5010, a hand-edited COA balance, or pre-system purchases recorded without bills.',
  });

  if (input.inventory) {
    const fifo = computeFifoProfit([...input.invoices], [...input.purchases]);
    const circle = computePaisaCircle({
      accounts: input.accounts,
      parties: input.parties,
      inventory: input.inventory,
      closingAvgCostPerKg: fifo.closingStock.avgCostPerKg,
      purchases: input.purchases,
    });
    push({
      id: 'inventory',
      code: '1060',
      titleUr: 'زندہ مرغ اسٹاک (1060) بمقابلہ اسٹاک مالیت',
      titleEn: 'Live birds inventory (1060) vs stock value',
      coaBalance: coa('1060'),
      derivedBalance: circle.stockValue,
      detailUr: `${circle.stockKg.toLocaleString('en-US')} کلو BR-LIVE (سافٹ ویئر ریکارڈ کے مطابق)`,
      detailEn: `${circle.stockKg.toLocaleString('en-US')} kg BR-LIVE (per software record)`,
      causeUr:
        'خریداری پر 1060 ڈیبٹ اور فروخت پر کریڈٹ نہیں ہوتا — صرف اموات کی جنرل اینٹری 1060 کو کریڈٹ کرتی ہے، اس لیے یہ کھاتہ اسٹاک کی اصل مالیت نہیں دکھاتا۔ بیلنس شیٹ اسٹاک کلو × خریداری ریٹ سے لیتی ہے۔',
      causeEn:
        'Purchases never debit 1060 and sales never credit it — only mortality JVs credit 1060 — so this account does not carry the stock value. The balance sheet values stock at kg × purchase cost instead.',
    });
  }

  return checks;
}

// --- Period P&L -------------------------------------------------------------

export interface PeriodPnL {
  startDate: string;
  endDate: string;
  revenue: number;
  soldKg: number;
  /** Cost of the kg actually sold (computeFifoProfit rows in period). */
  cogs: number;
  estimatedKg: number;
  isEstimate: boolean;
  grossProfit: number; // revenue − cogs
  expenseHeads: { category: ExpenseCategory; nameEn: string; nameUr: string; amount: number; count: number }[];
  totalExpenses: number;
  mortality: number; // Dr 5040 JV amounts in period
  netProfit: number; // gross − expenses − mortality
  profitPerKg: number;
  marginPct: number; // net / revenue × 100
  grossMarginPct: number;
  /** Client's bills-based definition for the same period. */
  purchaseBills: number;
  billsGrossProfit: number; // revenue − purchase bills
  billsNetProfit: number; // bills gross − expenses − mortality
  /** netProfit − billsNetProfit = purchase bills − COGS = change in
   *  unsold-stock value at cost (consistent with Reports tab 1). */
  billsDifference: number;
}

export function computePeriodPnL(
  invoices: readonly Invoice[],
  purchases: readonly Purchase[],
  expenses: readonly ExpenseItem[],
  generalEntries: readonly GeneralJournalEntry[],
  startDate: string,
  endDate: string
): PeriodPnL {
  const periodInvoices = liveInvoices(invoices).filter((i) =>
    inRange(i.invoiceDate || '', startDate, endDate)
  );
  const revenue = periodInvoices.reduce((s, i) => s + Math.round(i.totalAmount || 0), 0);
  const soldKg = periodInvoices.reduce((s, i) => s + (i.netWeightKg || 0), 0);
  // COGS needs full history for the latest-rate lookup; sum period rows.
  const fifo = computeFifoProfit([...invoices], [...purchases]);
  const periodRows = fifo.perInvoice.filter((r) => inRange(r.invoiceDate, startDate, endDate));
  const cogs = periodRows.reduce((s, r) => s + r.cogs, 0);
  const estimatedKg = periodRows.reduce((s, r) => s + r.estimatedKg, 0);

  const periodExpenses = expenses.filter((e) => inRange(e.date || '', startDate, endDate));
  const expenseHeads = EXPENSE_HEADS.map((head) => {
    const list = periodExpenses.filter((e) => e.category === head.id);
    return {
      category: head.id,
      nameEn: head.nameEn,
      nameUr: head.nameUr,
      amount: list.reduce((s, e) => s + Math.round(e.amount || 0), 0),
      count: list.length,
    };
  });
  const totalExpenses = expenseHeads.reduce((s, h) => s + h.amount, 0);
  const mortality = generalEntries
    .filter((g) => g.debitAccountCode === '5040' && inRange(g.entryDate || '', startDate, endDate))
    .reduce((s, g) => s + Math.round(g.amount || 0), 0);

  const grossProfit = revenue - cogs;
  const netProfit = grossProfit - totalExpenses - mortality;
  const purchaseBills = livePurchases(purchases)
    .filter((p) => inRange(p.purchaseDate || '', startDate, endDate))
    .reduce((s, p) => s + Math.round(p.totalAmount || 0), 0);
  const billsGrossProfit = revenue - purchaseBills;
  const billsNetProfit = billsGrossProfit - totalExpenses - mortality;

  return {
    startDate,
    endDate,
    revenue,
    soldKg,
    cogs,
    estimatedKg,
    isEstimate: periodRows.some((r) => r.isEstimate),
    grossProfit,
    expenseHeads,
    totalExpenses,
    mortality,
    netProfit,
    profitPerKg: soldKg > 0 ? netProfit / soldKg : 0,
    marginPct: revenue > 0 ? (netProfit / revenue) * 100 : 0,
    grossMarginPct: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
    purchaseBills,
    billsGrossProfit,
    billsNetProfit,
    billsDifference: netProfit - billsNetProfit,
  };
}

// --- Balance sheet ----------------------------------------------------------

export interface BalanceSheet {
  // Assets
  cashInHand: number;
  bankBalance: number; // 1020
  walletsBalance: number; // 1030 + 1040
  otherBankBalance: number; // 112x sub-accounts, if any ever exist
  receivables: number; // Σ positive customer balances
  supplierAdvances: number; // Σ |negative supplier balances| — an asset
  staffAdvances: number; // Σ positive employee advanceBalance — an asset
  stockKg: number;
  stockRatePerKg: number;
  stockValue: number;
  stockDerivedKg: number; // purchased − sold − mortality JV kg, all-time
  stockDifferenceKg: number; // counter − derived
  coaInventoryBalance: number; // 1060 as maintained (mortality credits only)
  totalAssets: number;
  // Liabilities
  supplierPayables: number;
  customerAdvances: number; // Σ |negative customer balances| — a liability
  staffPayable: number; // Σ |negative employee advanceBalance|
  totalLiabilities: number;
  // Equity
  ownerCapital: number; // 3010
  /** Balancing figure (assets − liabilities − capital), labelled as
   *  such in the UI — it absorbs retained profit AND every one-sided
   *  posting/opening gap the integrity checks report. */
  retainedEarnings: number;
  totalEquity: number;
  totalLiabilitiesEquity: number;
  equationDifference: number; // assets − (liabilities + equity); 0 by construction
  assetsMinusLiabilities: number;
  // Paisa-circle tie-in
  paisaCircleTotal: number; // computePaisaCircle total (stock excluded since 28 Dec 2026)
  /** Working capital actually in the circle, excluding stock:
   *  paisa total + staff advances (net) + other bank (112x).
   *  Reconciles: netWorkingCapital + stockValue = assets − liabilities. */
  netWorkingCapital: number;
}

export interface BalanceSheetInput {
  accounts: readonly AccountItem[];
  parties: readonly Party[];
  employees?: readonly Employee[];
  inventory: readonly InventoryItem[];
  invoices: readonly Invoice[];
  purchases: readonly Purchase[];
  generalEntries?: readonly GeneralJournalEntry[];
}

export function computeBalanceSheet(input: BalanceSheetInput): BalanceSheet {
  const fifo = computeFifoProfit([...input.invoices], [...input.purchases]);
  const circle = computePaisaCircle({
    accounts: input.accounts,
    parties: input.parties,
    inventory: input.inventory,
    closingAvgCostPerKg: fifo.closingStock.avgCostPerKg,
    purchases: input.purchases,
  });
  const otherBankBalance = Math.round(
    input.accounts
      .filter((a) => a.code.startsWith('112'))
      .reduce((s, a) => s + (a.balance || 0), 0)
  );
  const employees = input.employees ?? [];
  const staffAdvances = Math.round(
    employees.reduce((s, e) => s + Math.max(0, e.advanceBalance || 0), 0)
  );
  const staffPayable = Math.round(
    employees.reduce((s, e) => s + Math.abs(Math.min(0, e.advanceBalance || 0)), 0)
  );
  const stockReport = computeStockReport(
    input.inventory,
    input.purchases,
    input.invoices,
    input.generalEntries ?? [],
    '0000-01-01',
    '9999-12-31'
  );
  const ownerCapital = Math.round(
    input.accounts.find((a) => a.code === '3010')?.balance ?? 0
  );
  const coaInventoryBalance = Math.round(
    input.accounts.find((a) => a.code === '1060')?.balance ?? 0
  );

  const totalAssets =
    circle.cashInHand +
    circle.bankBalance +
    circle.walletsBalance +
    otherBankBalance +
    circle.receivables +
    circle.supplierAdvances +
    staffAdvances +
    circle.stockValue;
  const totalLiabilities =
    circle.supplierPayables + circle.customerAdvances + staffPayable;
  const retainedEarnings = totalAssets - totalLiabilities - ownerCapital;
  const totalEquity = ownerCapital + retainedEarnings;
  const totalLiabilitiesEquity = totalLiabilities + totalEquity;

  return {
    cashInHand: circle.cashInHand,
    bankBalance: circle.bankBalance,
    walletsBalance: circle.walletsBalance,
    otherBankBalance,
    receivables: circle.receivables,
    supplierAdvances: circle.supplierAdvances,
    staffAdvances,
    stockKg: circle.stockKg,
    stockRatePerKg: circle.stockRatePerKg,
    stockValue: circle.stockValue,
    stockDerivedKg: stockReport.derivedKgAllTime,
    stockDifferenceKg: stockReport.differenceKg,
    coaInventoryBalance,
    totalAssets,
    supplierPayables: circle.supplierPayables,
    customerAdvances: circle.customerAdvances,
    staffPayable,
    totalLiabilities,
    ownerCapital,
    retainedEarnings,
    totalEquity,
    totalLiabilitiesEquity,
    equationDifference: totalAssets - totalLiabilitiesEquity,
    assetsMinusLiabilities: totalAssets - totalLiabilities,
    paisaCircleTotal: circle.total,
    netWorkingCapital:
      circle.total + staffAdvances - staffPayable + otherBankBalance,
  };
}

// --- Cash-flow summary ------------------------------------------------------

export interface CashFlowSummary {
  startDate: string;
  endDate: string;
  // Operating inflows (cash actually moved; 'adjustment' excluded)
  collectionsReceipts: number; // customer receipt vouchers
  collectionsAtSale: number; // receivedCash + receivedAC on period invoices
  totalInflows: number;
  // Operating outflows
  supplierPaidAtPurchase: number;
  supplierPaidVouchers: number;
  employeePayments: number; // receipt vouchers to employees
  expenseHeads: { category: ExpenseCategory; nameEn: string; nameUr: string; amount: number }[];
  totalExpenses: number;
  totalOutflows: number; // supplier + employee + expenses
  operatingNet: number; // inflows − outflows
  /** JV movements on cash/bank/wallet accounts, net (transfers between
   *  own accounts net to zero here). */
  journalCashNet: number;
  netCashMovement: number; // operatingNet + journalCashNet
  /** Σ derived movements of 1010+1020+1030+1040 in the period — the
   *  cash/bank book movement this summary must tie to. */
  bookMovement: number;
  tieDifference: number; // netCashMovement − bookMovement (0 when exhaustive)
  openingBalance: number; // cash+bank+wallets at period start (anchored books)
  closingBalance: number; // at period end
  /** Non-cash 'adjustment' documents in the period, excluded above. */
  adjustmentCollections: number;
  adjustmentSupplierPayments: number;
  adjustmentExpenses: number;
}

export function computeCashFlowSummary(
  accounts: readonly AccountItem[],
  input: CashBookInput,
  startDate: string,
  endDate: string
): CashFlowSummary {
  const periodInvoices = liveInvoices(input.invoices).filter((i) =>
    inRange(i.invoiceDate || '', startDate, endDate)
  );
  const periodPurchases = livePurchases(input.purchases).filter((p) =>
    inRange(p.purchaseDate || '', startDate, endDate)
  );
  const periodReceipts = liveReceipts(input.receipts).filter((r) =>
    inRange(r.receiptDate || '', startDate, endDate)
  );
  const periodExpenses = input.expenses.filter((e) => inRange(e.date || '', startDate, endDate));
  const movesCash = (mode: ReceiptVoucher['paymentMode']) =>
    CASH_ACCOUNT_FOR_MODE[mode] !== null;

  const collectionsReceipts = periodReceipts
    .filter((r) => r.partyType === 'customer' && movesCash(r.paymentMode))
    .reduce((s, r) => s + Math.round(r.amount || 0), 0);
  const collectionsAtSale = periodInvoices.reduce(
    (s, i) => s + Math.round((i.receivedCash || 0) + (i.receivedAC || 0)),
    0
  );
  const supplierPaidAtPurchase = periodPurchases.reduce(
    (s, p) => s + Math.round((p.paidCash || 0) + (p.paidBank || 0)),
    0
  );
  const supplierPaidVouchers = periodReceipts
    .filter((r) => r.partyType === 'supplier' && movesCash(r.paymentMode))
    .reduce((s, r) => s + Math.round(r.amount || 0), 0);
  const employeePayments = periodReceipts
    .filter((r) => r.partyType === 'employee' && movesCash(r.paymentMode))
    .reduce((s, r) => s + Math.round(r.amount || 0), 0);
  const cashExpenses = periodExpenses.filter((e) => movesCash(e.paymentMode));
  const expenseHeads = EXPENSE_HEADS.map((head) => ({
    category: head.id,
    nameEn: head.nameEn,
    nameUr: head.nameUr,
    amount: cashExpenses
      .filter((e) => e.category === head.id)
      .reduce((s, e) => s + Math.round(e.amount || 0), 0),
  }));
  const totalExpenses = expenseHeads.reduce((s, h) => s + h.amount, 0);

  const journalCashNet = input.generalEntries
    .filter((g) => inRange(g.entryDate || '', startDate, endDate))
    .reduce((s, g) => {
      let net = 0;
      if (['1010', '1020', '1030', '1040'].includes(g.debitAccountCode)) net += g.amount || 0;
      if (['1010', '1020', '1030', '1040'].includes(g.creditAccountCode)) net -= g.amount || 0;
      return s + Math.round(net);
    }, 0);

  const totalInflows = collectionsReceipts + collectionsAtSale;
  const totalOutflows =
    supplierPaidAtPurchase + supplierPaidVouchers + employeePayments + totalExpenses;
  const operatingNet = totalInflows - totalOutflows;
  const netCashMovement = operatingNet + journalCashNet;

  let bookMovement = 0;
  let openingBalance = 0;
  let closingBalance = 0;
  for (const code of ['1010', '1020', '1030', '1040']) {
    const book = computeCashBook(code, accounts, input, startDate, endDate);
    bookMovement += book.periodIn - book.periodOut;
    openingBalance += book.periodOpeningBalance;
    closingBalance += book.periodClosingBalance;
  }

  return {
    startDate,
    endDate,
    collectionsReceipts,
    collectionsAtSale,
    totalInflows,
    supplierPaidAtPurchase,
    supplierPaidVouchers,
    employeePayments,
    expenseHeads,
    totalExpenses,
    totalOutflows,
    operatingNet,
    journalCashNet,
    netCashMovement,
    bookMovement,
    tieDifference: netCashMovement - bookMovement,
    openingBalance,
    closingBalance,
    adjustmentCollections: periodReceipts
      .filter((r) => r.partyType === 'customer' && !movesCash(r.paymentMode))
      .reduce((s, r) => s + Math.round(r.amount || 0), 0),
    adjustmentSupplierPayments: periodReceipts
      .filter((r) => r.partyType === 'supplier' && !movesCash(r.paymentMode))
      .reduce((s, r) => s + Math.round(r.amount || 0), 0),
    adjustmentExpenses: periodExpenses
      .filter((e) => !movesCash(e.paymentMode))
      .reduce((s, e) => s + Math.round(e.amount || 0), 0),
  };
}

// --- Journal entry validation + party effect --------------------------------

export type JournalValidationError = 'missing_account' | 'same_account' | 'amount_not_positive';

export function validateJournalEntry(entry: {
  debitAccountCode?: string;
  creditAccountCode?: string;
  amount: number;
}): { ok: boolean; errors: JournalValidationError[] } {
  const errors: JournalValidationError[] = [];
  if (!entry.debitAccountCode || !entry.creditAccountCode) errors.push('missing_account');
  else if (entry.debitAccountCode === entry.creditAccountCode) errors.push('same_account');
  if (!(entry.amount > 0)) errors.push('amount_not_positive');
  return { ok: errors.length === 0, errors };
}

export interface JournalPartyEffect {
  applies: boolean;
  /** Signed change to party.currentBalance (ledger debit − credit). */
  balanceDelta: number;
  ledgerDebit: number;
  ledgerCredit: number;
}

/**
 * How a JV moves the linked party's khata. Ledger semantics are unified
 * (balance += debit − credit for both party types — purchase posts
 * debit, receipt posts credit), so:
 *  - customer: Dr 1050 = udhaar up (ledger debit, +), Cr 1050 = down
 *    (ledger credit, −) — discount/collection adjustment.
 *  - supplier: Cr 2010 = payable up (ledger debit, +), Dr 2010 =
 *    payable down (ledger credit, −) — discount/payment adjustment.
 *    (Phase D: previously only the 1050 leg moved a party, so a
 *    supplier JV via 2010 changed the COA but not the supplier khata.)
 * A JV whose party-leg account does not match the party type (customer
 * linked to a 2010 leg, supplier to a 1050 leg, employee party) does
 * not move the khata.
 */
export function journalPartyEffect(
  entry: { debitAccountCode: string; creditAccountCode: string; amount: number },
  partyType: Party['partyType']
): JournalPartyEffect {
  const amount = Math.round(entry.amount || 0);
  const up =
    (partyType === 'customer' && entry.debitAccountCode === '1050') ||
    (partyType === 'supplier' && entry.creditAccountCode === '2010');
  const down =
    (partyType === 'customer' && entry.creditAccountCode === '1050') ||
    (partyType === 'supplier' && entry.debitAccountCode === '2010');
  if (up) return { applies: true, balanceDelta: amount, ledgerDebit: amount, ledgerCredit: 0 };
  if (down) return { applies: true, balanceDelta: -amount, ledgerDebit: 0, ledgerCredit: amount };
  return { applies: false, balanceDelta: 0, ledgerDebit: 0, ledgerCredit: 0 };
}

// --- Opening-position summary (read-only) -----------------------------------

export interface OpeningPosition {
  customerOpeningReceivables: number; // Σ positive customer openingBalance
  customerOpeningAdvances: number; // Σ |negative customer openingBalance|
  supplierOpeningPayables: number;
  supplierOpeningAdvances: number;
  cashBankWallets: number; // COA 1010+1020+1030+1040 (current balances)
  coaReceivables: number; // 1050
  coaPayables: number; // 2010
  coaInventory: number; // 1060
  ownerCapital: number; // 3010
  coaRevenue: number; // 4010
  coaExpenses: number; // Σ 5010..5060
  stockKg: number;
  stockValue: number;
  stockDifferenceKg: number; // counter − derived (unrecorded opening stock)
  /** Opening assets assembled from party openings + COA cash/bank +
   *  stock value. COA cash/bank are CURRENT balances (they include
   *  trading since opening), so this is a position summary, not a
   *  pure day-one opening sheet — the UI labels it as such. */
  openingAssets: number;
  openingLiabilities: number;
  /** openingAssets − openingLiabilities − ownerCapital. Non-zero is
   *  expected: retained profit since opening, one-sided postings and
   *  any opening figure entered in one place but not the other. */
  difference: number;
}

export function computeOpeningPosition(input: BalanceSheetInput): OpeningPosition {
  const bs = computeBalanceSheet(input);
  const openingSplit = (partyType: Party['partyType']) => {
    const list = input.parties.filter((p) => p.partyType === partyType);
    return {
      positive: Math.round(list.reduce((s, p) => s + Math.max(0, p.openingBalance || 0), 0)),
      negative: Math.round(
        list.reduce((s, p) => s + Math.abs(Math.min(0, p.openingBalance || 0)), 0)
      ),
    };
  };
  const cust = openingSplit('customer');
  const supp = openingSplit('supplier');
  const coa = (code: string) =>
    Math.round(input.accounts.find((a) => a.code === code)?.balance ?? 0);
  const cashBankWallets = bs.cashInHand + bs.bankBalance + bs.walletsBalance;
  const openingAssets =
    cashBankWallets + cust.positive + supp.negative + bs.stockValue + bs.staffAdvances;
  const openingLiabilities = supp.positive + cust.negative + bs.staffPayable;
  return {
    customerOpeningReceivables: cust.positive,
    customerOpeningAdvances: cust.negative,
    supplierOpeningPayables: supp.positive,
    supplierOpeningAdvances: supp.negative,
    cashBankWallets,
    coaReceivables: coa('1050'),
    coaPayables: coa('2010'),
    coaInventory: coa('1060'),
    ownerCapital: bs.ownerCapital,
    coaRevenue: coa('4010'),
    coaExpenses: ['5010', '5020', '5030', '5040', '5050', '5060'].reduce(
      (s, code) => s + coa(code),
      0
    ),
    stockKg: bs.stockKg,
    stockValue: bs.stockValue,
    stockDifferenceKg: bs.stockDifferenceKg,
    openingAssets,
    openingLiabilities,
    difference: openingAssets - openingLiabilities - bs.ownerCapital,
  };
}
