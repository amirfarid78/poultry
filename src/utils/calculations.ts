/**
 * Pakistani Poultry Mathematical Engine & Localized Helpers
 * Verified against reference sheets:
 * Total = (Rate * Kilo) / 40
 * Running Balance = Previous Balance + Total - Cash Received - AC Payment
 */

export interface InvoiceCalcInput {
  mandiRate: number;
  saleRate: number;
  weightKg: number;
  shrinkageKg?: number;
  divisor?: number;
  previousBalance: number;
  receivedCash: number;
  receivedAC: number;
  chargesTotal?: number; // Extra charges (labour, loading, custom) added to the bill
  discountAmount?: number; // Flat discount in Rs, subtracted from the bill
}

export interface InvoiceCalcResult {
  netWeightKg: number;
  birdTotal: number; // Sale value of the birds only
  chargesTotal: number;
  discountAmount: number; // Flat discount actually applied (clamped to the bill)
  totalAmount: number; // birdTotal + chargesTotal - discountAmount
  totalReceived: number;
  marginPer40kg: number;
  netMarginTotal: number;
  newBalance: number;
  isAdvance: boolean; // negative balance
}

/**
 * Calculates poultry sale total and running balance
 */
export function calculateInvoice(input: InvoiceCalcInput): InvoiceCalcResult {
  const divisor = input.divisor && input.divisor > 0 ? input.divisor : 40;
  const shrinkage = input.shrinkageKg || 0;
  const netWeightKg = Math.max(0, input.weightKg - shrinkage);
  
  // Bird total = (Rate * Kilo) / 40 rounded to nearest Rupee
  const birdTotal = Math.round((input.saleRate * netWeightKg) / divisor);
  const chargesTotal = Math.max(0, Math.round(input.chargesTotal || 0));
  // Flat discount: never negative, never more than the bill itself.
  const discountAmount = Math.min(
    Math.max(0, Math.round(input.discountAmount || 0)),
    birdTotal + chargesTotal
  );
  const totalAmount = birdTotal + chargesTotal - discountAmount;
  
  const totalReceived = Math.round((input.receivedCash || 0) + (input.receivedAC || 0));
  
  // A(this row) = A(previous row) + D - C - B
  const newBalance = Math.round(input.previousBalance + totalAmount - totalReceived);
  
  const marginPer40kg = input.saleRate - input.mandiRate;
  const netMarginTotal = Math.round((marginPer40kg * netWeightKg) / divisor);
  
  return {
    netWeightKg,
    birdTotal,
    chargesTotal,
    discountAmount,
    totalAmount,
    totalReceived,
    marginPer40kg,
    netMarginTotal,
    newBalance,
    isAdvance: newBalance < 0
  };
}

/**
 * Normalizes any Pakistani mobile number format:
 * "03001234567" -> "923001234567"
 * "+923001234567" -> "923001234567"
 * "00923001234567" -> "923001234567"
 * "300 1234567" -> "923001234567"
 */
export function normalizePakistanPhone(phone: string): string {
  if (!phone) return '';
  // Strip all non-digits
  let clean = phone.replace(/\D/g, '');
  
  if (clean.startsWith('0092')) {
    clean = clean.substring(2);
  } else if (clean.startsWith('03')) {
    clean = '92' + clean.substring(1);
  } else if (clean.startsWith('3') && clean.length === 10) {
    clean = '92' + clean;
  }

  return clean;
}

/**
 * True only for a real Pakistani MOBILE number: after normalization it must
 * start with '923' and be exactly 12 digits. Landlines (e.g. '042...',
 * which normalizePakistanPhone returns unchanged) fail this check, so a
 * wa.me link is never built for a number WhatsApp cannot reach.
 * normalizePakistanPhone itself is unchanged — other callers depend on it.
 */
export function isValidMobilePK(phone: string): boolean {
  const norm = normalizePakistanPhone(phone);
  return norm.startsWith('923') && norm.length === 12 && /^\d+$/.test(norm);
}

/** WhatsApp-ready number, or '' when the phone is not a valid PK mobile. */
export function toWhatsAppNumber(phone: string): string {
  return isValidMobilePK(phone) ? normalizePakistanPhone(phone) : '';
}

/** Format a Date as YYYY-MM-DD in Asia/Karachi (en-CA gives ISO order). */
export function toPKTDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Today's date in Asia/Karachi as YYYY-MM-DD. */
export function todayPKT(): string {
  return toPKTDate(new Date());
}

export interface AgingEntry {
  entryDate: string; // YYYY-MM-DD
  debit: number;
  credit: number;
  isVoid?: boolean;
  detail?: string;
  detailUrdu?: string;
  refType?: string;
}

export interface AgingOptions {
  /** Party opening balance. It has no server ledger row, so FIFO must seed
   * it explicitly or credits consume every sale lot and aging reads Rs 0
   * while a carried-forward balance remains (Samiullah, 2 Jan 2027). */
  openingBalance?: number;
  /** Date the opening balance arose (party created date when known).
   * Missing/invalid = carried-forward/oldest, i.e. the 30+ bucket. */
  openingDate?: string;
  /** Party current balance. When positive, any small unexplained
   * remainder (truncated history / missing old rows) is reconciled into
   * the buckets so their total ties to the balance the client sees. */
  targetBalance?: number;
}

/**
 * True for a VOID-reversal ledger row — the correcting row posted when an
 * invoice/receipt/purchase is deleted. The original row is marked void
 * (hidden) and the reversal carries the opposite amount; counting BOTH
 * the skip of the original AND the reversal double-counts the correction,
 * so khata display, totals, aging and the running-balance chain must all
 * exclude reversal rows exactly like void rows. A deleted mistake entry
 * then vanishes from the khata instead of looking like a refund
 * ("وائڈ واپسی"). Rows stay in the DB for audit (voids filter shows them).
 * New reversal rows are also posted with isVoid=true; the detail-prefix
 * check covers rows already in the database.
 */
export function isVoidReversalRow(e: { detail?: string; detailUrdu?: string }): boolean {
  return (
    (e.detail || '').startsWith('VOID reversal') ||
    (e.detailUrdu || '').startsWith('وائڈ واپسی')
  );
}

/**
 * Derive a party's current balance from its ledger chain:
 *   openingBalance + Σ(debit − credit) over the party's live rows.
 * Void rows and VOID-reversal rows are excluded (the pair nets to zero;
 * counting the reversal while skipping the original double-counts — see
 * isVoidReversalRow), and refType 'opening' rows are excluded because
 * openingBalance already carries them (counting both double-counts the
 * opening). Pure; used by the reconciler to self-heal a party balance
 * clobbered by a stale server row while a balance-affecting write is
 * still stuck in the outbox (Raja Imran, 27 Dec 2026: khata chain
 * 47,600 vs party row 5,000). Callers must only derive when the ledger
 * is known complete (not truncated by the fetch cap).
 */
export function derivePartyBalance(
  party: { id: string; openingBalance: number },
  entries: readonly {
    partyId: string;
    debit: number;
    credit: number;
    isVoid?: boolean;
    refType?: string;
    detail?: string;
    detailUrdu?: string;
  }[]
): number {
  let bal = party.openingBalance || 0;
  for (const e of entries) {
    if (e.partyId !== party.id) continue;
    if (e.isVoid || isVoidReversalRow(e) || e.refType === 'opening') continue;
    bal += (e.debit || 0) - (e.credit || 0);
  }
  return Math.round(bal);
}

export interface AgingBuckets {
  current: number; // 0-7 days old
  days8to15: number;
  days16to30: number;
  days30plus: number;
}

const parseISODate = (s: string): number => {
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return NaN;
  return Date.UTC(y, m - 1, d);
};

/**
 * FIFO aging buckets for one party's ledger. Non-void debit entries are
 * lots (oldest first); credits, in chronological order, consume the oldest
 * lots first. Whatever is left in each lot is bucketed by its age in days
 * vs `today` (0-7 current, 8-15, 16-30, 30+). Pure function.
 *
 * The party OPENING balance is seeded as the oldest lot (positive) or an
 * opening credit (negative): it has no server ledger row, and without it
 * lifetime credits consume every sale lot, leaving all buckets at Rs 0
 * while the carried-forward balance is still outstanding.
 */
export function computeAgingBuckets(
  entries: AgingEntry[],
  today: string,
  options: AgingOptions = {}
): AgingBuckets {
  const todayMs = parseISODate(today);
  const buckets: AgingBuckets = { current: 0, days8to15: 0, days16to30: 0, days30plus: 0 };
  if (Number.isNaN(todayMs)) return buckets;

  const opening = Math.round(options.openingBalance || 0);
  const openingMsRaw = options.openingDate ? parseISODate(options.openingDate.slice(0, 10)) : NaN;
  // No known opening date: carried-forward money is old money (30+).
  const openingMs = Number.isNaN(openingMsRaw) ? todayMs - 31 * 86400000 : openingMsRaw;

  const lots: { dateMs: number; amount: number }[] = [];
  if (opening > 0) lots.push({ dateMs: openingMs, amount: opening });
  for (const e of entries) {
    if (e.isVoid || isVoidReversalRow(e)) continue;
    // An opening row, when present locally, is the same money as
    // openingBalance — counting both would double the oldest lot.
    if (e.refType === 'opening' && opening !== 0) continue;
    const debit = e.debit || 0;
    if (debit > 0) {
      const dateMs = parseISODate(e.entryDate);
      if (!Number.isNaN(dateMs)) lots.push({ dateMs, amount: debit });
    }
  }
  lots.sort((a, b) => a.dateMs - b.dateMs);

  // Credits consume the oldest lots first (FIFO), in chronological order.
  // A negative opening balance is an opening credit and consumes first.
  const credits = entries
    .filter((e) => !e.isVoid && !isVoidReversalRow(e) && !(e.refType === 'opening' && opening !== 0) && (e.credit || 0) > 0)
    .map((e) => ({ dateMs: parseISODate(e.entryDate), amount: e.credit || 0 }))
    .filter((c) => !Number.isNaN(c.dateMs))
    .sort((a, b) => a.dateMs - b.dateMs);
  if (opening < 0) credits.unshift({ dateMs: openingMs, amount: Math.abs(opening) });
  let lotIdx = 0;
  for (const c of credits) {
    let remaining = c.amount;
    while (remaining > 0 && lotIdx < lots.length) {
      const take = Math.min(lots[lotIdx].amount, remaining);
      lots[lotIdx].amount -= take;
      remaining -= take;
      if (lots[lotIdx].amount <= 0) lotIdx++;
    }
  }

  for (const lot of lots) {
    if (lot.amount <= 0) continue;
    const ageDays = Math.floor((todayMs - lot.dateMs) / 86400000);
    if (ageDays <= 7) buckets.current += lot.amount;
    else if (ageDays <= 15) buckets.days8to15 += lot.amount;
    else if (ageDays <= 30) buckets.days16to30 += lot.amount;
    else buckets.days30plus += lot.amount;
  }

  // Tie to the party balance the client sees. A positive remainder the
  // visible lots cannot explain (history beyond the fetch cap, an old
  // manual adjustment) is old money -> 30+. An excess over the balance is
  // consumed oldest-first, mirroring FIFO. Negative (دینا ہے) balances do
  // not age as receivable lots.
  if (options.targetBalance !== undefined) {
    const target = Math.max(0, Math.round(options.targetBalance || 0));
    let total = buckets.current + buckets.days8to15 + buckets.days16to30 + buckets.days30plus;
    if (total < target) {
      buckets.days30plus += target - total;
    } else if (total > target) {
      let excess = total - target;
      for (const key of ['days30plus', 'days16to30', 'days8to15', 'current'] as const) {
        const take = Math.min(buckets[key], excess);
        buckets[key] -= take;
        excess -= take;
        if (excess <= 0) break;
      }
    }
  }
  return buckets;
}

/**
 * Formats a number in Pakistani Rupee format with commas
 */
export function formatPKR(val: number, includeSymbol = true, lang: 'en' | 'ur' = 'en'): string {
  const isNeg = val < 0;
  const absVal = Math.abs(Math.round(val));
  const formatted = absVal.toLocaleString('en-US');
  
  if (lang === 'ur') {
    if (includeSymbol) {
      return isNeg ? `${formatted}- روپے (دینا ہے)` : `${formatted} روپے`;
    }
    return isNeg ? `${formatted}-` : formatted;
  }
  
  if (includeSymbol) {
    return isNeg ? `-Rs ${formatted} (Payable)` : `Rs ${formatted}`;
  }
  return isNeg ? `-${formatted}` : formatted;
}

/**
 * Generates direct wa.me WhatsApp URL with bilingual formatted message
 */
export function generateInvoiceWhatsAppUrl(data: {
  phone: string;
  customerName: string;
  invoiceNumber: string;
  date: string;
  mandiRate: number;
  saleRate: number;
  kilo: number;
  total: number;
  receivedCash: number;
  receivedAC: number;
  previousBalance: number;
  newBalance: number;
  businessName?: string;
  shareUrl?: string;
  lang?: 'en' | 'ur';
  charges?: Array<{ name: string; amount: number }>;
  discountAmount?: number;
}): string {
  const normPhone = normalizePakistanPhone(data.phone);
  const bizName = data.businessName || 'نواز پولٹری (Nawaz Poultry)';
  const totRec = data.receivedCash + data.receivedAC;
  const charges = (data.charges ?? []).filter((c) => (c.amount || 0) > 0);
  const discountAmount = Math.max(0, Math.round(data.discountAmount || 0));
  // Gross bird value: total is already net of discount, so add it back.
  const birdTotal = data.total - charges.reduce((s, c) => s + c.amount, 0) + discountAmount;
  
  const balanceNote = data.newBalance < 0 
    ? `آپ کو دینا ہے (Payable to You): Rs ${Math.abs(data.newBalance).toLocaleString()}`
    : `بقایا لینا ہے (Net Receivable): Rs ${data.newBalance.toLocaleString()}`;

  const message = [
    `*${bizName}*`,
    `--------------------------------`,
    `*بل نمبر / Invoice #:* ${data.invoiceNumber}`,
    `*تاریخ / Date:* ${data.date}`,
    `*گاہک / Customer:* ${data.customerName}`,
    `--------------------------------`,
    `*وزن / Weight:* ${data.kilo} kg`,
    `*ریٹ فی 40 کلو / Rate:* Rs ${data.saleRate.toLocaleString()}/40kg`,
    charges.length > 0 || discountAmount > 0 ? `*مرغی کی رقم / Birds Total:* Rs ${birdTotal.toLocaleString()}` : null,
    ...charges.map((c) => `*${c.name}:* Rs ${c.amount.toLocaleString()}`),
    discountAmount > 0 ? `*رعایت / Discount:* -Rs ${discountAmount.toLocaleString()}` : null,
    `*کل رقم / Total Bill:* Rs ${data.total.toLocaleString()}`,
    `--------------------------------`,
    `*نقد وصولی / Cash Received:* Rs ${data.receivedCash.toLocaleString()}`,
    data.receivedAC > 0 ? `*آن لائن وصولی / AC Payment:* Rs ${data.receivedAC.toLocaleString()}` : null,
    `*کل وصولی / Total Paid:* Rs ${totRec.toLocaleString()}`,
    `--------------------------------`,
    `*سابقہ بقایا / Previous Balance:* Rs ${data.previousBalance.toLocaleString()}`,
    `*${balanceNote}*`,
    `--------------------------------`,
    data.shareUrl ? `📱 آن لائن بل دیکھنے کے لیے لنک:\n${data.shareUrl}` : null,
    `شکریہ! آپ کے کاروبار کا اعتماد ہمارا سرمایہ ہے۔`
  ].filter(Boolean).join('\n');

  return `https://wa.me/${normPhone}?text=${encodeURIComponent(message)}`;
}

const URDU_MONTHS = ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'];

/** "28 دسمبر" from a YYYY-MM-DD date string. */
export function urduShortDate(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${d} ${URDU_MONTHS[(m || 1) - 1]}`;
}

export interface KhataDetailEntry {
  entryDate: string;
  detail?: string;
  detailUrdu?: string;
  debit: number;
  credit: number;
  runningBalance?: number;
  refType?: string;
  rate?: number;
  weightKg?: number;
  isVoid?: boolean;
  createdAt?: string;
}

/**
 * Plain, simple last-7-days khata lines for the WhatsApp message — customers
 * asked for the full detail in the message itself ("ہمیں پوری ڈیٹیل چاہیے")
 * and could not follow the PDF. One short line per entry, chronological,
 * with the running balance after each line. Void/reversal rows excluded.
 */
export function buildLast7DaysKhataLines(
  entries: KhataDetailEntry[],
  partyType: 'customer' | 'supplier' = 'customer',
  today: string = todayPKT()
): string[] {
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 6);
  const fromStr = from.toISOString().split('T')[0];

  const recent = entries
    .filter((e) => !e.isVoid && !isVoidReversalRow(e) && e.entryDate >= fromStr && e.entryDate <= today)
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || (a.createdAt || '').localeCompare(b.createdAt || ''));

  if (recent.length === 0) return ['پچھلے 7 دن میں کوئی اندراج نہیں۔'];

  const capped = recent.slice(-20);
  const lines: string[] = [];
  if (recent.length > capped.length) lines.push('مزید تفصیل لنک میں ہے۔');

  for (const e of capped) {
    const date = urduShortDate(e.entryDate);
    const amount = Math.round(Math.max(e.debit || 0, e.credit || 0));
    const amt = `Rs ${amount.toLocaleString()}`;
    let what: string;
    switch (e.refType) {
      case 'invoice':
        what = e.weightKg
          ? `مرغی ${e.weightKg} کلو${e.rate ? `، ریٹ ${e.rate.toLocaleString()}/40کلو` : ''} — ${amt}`
          : `مرغی فروخت — ${amt}`;
        break;
      case 'purchase':
        what = e.weightKg
          ? `مال آیا ${e.weightKg} کلو${e.rate ? `، ریٹ ${e.rate.toLocaleString()}/40کلو` : ''} — ${amt}`
          : `مال آیا — ${amt}`;
        break;
      case 'receipt':
      case 'invoice_payment':
        what = partyType === 'supplier' ? `ادائیگی ${amt}` : `وصولی ${amt}`;
        break;
      case 'supplier_payment':
        what = `ادائیگی ${amt}`;
        break;
      case 'invoice_discount':
        what = `رعایت ${amt}`;
        break;
      case 'invoice_charge': {
        // detailUrdu looks like "اخراجات: لوڈنگ (17 روپے)" — keep just the name.
        const name = (e.detailUrdu || e.detail || 'خرچ').replace(/^اخراجات:\s*/, '').replace(/\s*\([\d,]+\s*روپے\)\s*$/, '').trim();
        what = `${name || 'خرچ'} ${amt}`;
        break;
      }
      default: {
        const name = (e.detailUrdu || e.detail || 'اندراج').split(':')[0].trim();
        what = `${name} ${amt}`;
      }
    }
    const bal = e.runningBalance !== undefined && e.runningBalance !== null
      ? ` — بقایا: Rs ${Math.round(e.runningBalance).toLocaleString()}`
      : '';
    lines.push(`${date}: ${what}${bal}`);
  }
  return lines;
}

/**
 * Generates WhatsApp URL for Party Ledger Statement
 */
export function generateLedgerWhatsAppUrl(data: {
  phone: string;
  partyName: string;
  asOfDate: string;
  currentBalance: number;
  partyType?: 'customer' | 'supplier';
  totalDebit: number;
  totalCredit: number;
  businessName?: string;
  shareUrl?: string;
  /** Party's ledger entries — last 7 days are listed plainly in the message. */
  recentEntries?: KhataDetailEntry[];
  today?: string;
}): string {
  const normPhone = normalizePakistanPhone(data.phone);
  const bizName = data.businessName || 'نواز پولٹری (Nawaz Poultry)';
  
  const balText = data.partyType === 'supplier'
    ? data.currentBalance < 0
      ? `آپ سے لینا ہے (Receivable from You): Rs ${Math.abs(data.currentBalance).toLocaleString()}`
      : `آپ کو دینا ہے (Payable to You): Rs ${data.currentBalance.toLocaleString()}`
    : data.currentBalance < 0
      ? `آپ کو دینا ہے (Payable to You): Rs ${Math.abs(data.currentBalance).toLocaleString()}`
      : `آپ کے ذمے کل بقایا لینا ہے (Total Receivable): Rs ${data.currentBalance.toLocaleString()}`;

  const message = [
    `*${bizName} - کھاتہ اسٹیٹمنٹ*`,
    `--------------------------------`,
    `*گاہک / Party:* ${data.partyName}`,
    `*تاریخ / Date:* ${data.asOfDate}`,
    `--------------------------------`,
    `*کل مال کی رقم (Debit):* Rs ${data.totalDebit.toLocaleString()}`,
    `*کل وصول شدہ رقم (Credit):* Rs ${data.totalCredit.toLocaleString()}`,
    `--------------------------------`,
    `*${balText}*`,
    `--------------------------------`,
    ...(data.recentEntries
      ? [`*پچھلے 7 دن کی تفصیل:*`, ...buildLast7DaysKhataLines(data.recentEntries, data.partyType ?? 'customer', data.today), `--------------------------------`]
      : []),
    data.shareUrl ? `📱 مکمل کھاتہ تفصیل لنک:\n${data.shareUrl}` : null,
    `کسی بھی تصدیق کے لیے رابطہ فرمائیں۔ شکریہ!`
  ].filter(Boolean).join('\n');

  return `https://wa.me/${normPhone}?text=${encodeURIComponent(message)}`;
}

import type { Invoice, PaymentMode, Purchase, ReceiptVoucher } from '../types';

/** Cash/bank/wallet COA account for a payment mode ('adjustment' moves no
 *  cash). Single source of truth: App.tsx account effects and the Reports
 *  cash/bank book both derive from this map, so they can never disagree. */
export const CASH_ACCOUNT_FOR_MODE: Record<PaymentMode, string | null> = {
  cash: '1010',
  bank_transfer: '1020',
  cheque: '1020',
  jazzcash: '1030',
  easypaisa: '1040',
  adjustment: null,
};

export interface TodayKpis {
  todaySalesAmount: number;
  todaySalesKg: number;
  todayCollections: number;
}

/**
 * "Today" dashboard KPIs, derived from the synced document collections.
 *
 * They must NOT come from dayClosing: dayClosing is a per-machine
 * accumulator — it only grows on the machine where the sale was entered,
 * and every refresh overwrites it with the stale server roznamcha. On any
 * other machine the dashboard showed Rs 0 for today's sales while the
 * reports table on the same page listed today's invoices. Invoices and
 * receipts sync, so deriving from them is correct on every machine.
 *
 * Collections mirror the dayClosing accumulation exactly: customer receipts
 * dated today, plus cash/account received at the point of sale on today's
 * invoices. Voided documents are excluded on both sides. `todayStr` uses
 * the same UTC date string the app stamps on invoices/receipts, so the
 * KPIs always agree with the trend charts and the reports table.
 * `liveInvoices` must already exclude voided invoices.
 */
export function computeTodayKpis(
  liveInvoices: Invoice[],
  receipts: ReceiptVoucher[],
  todayStr: string
): TodayKpis {
  const todayInvoices = liveInvoices.filter((inv) => inv.invoiceDate === todayStr);
  return {
    todaySalesAmount: todayInvoices.reduce((s, inv) => s + (inv.totalAmount || 0), 0),
    todaySalesKg: todayInvoices.reduce((s, inv) => s + (inv.netWeightKg || 0), 0),
    todayCollections:
      receipts
        .filter((r) => !r.isVoid && r.partyType === 'customer' && r.receiptDate === todayStr)
        .reduce((s, r) => s + (r.amount || 0), 0) +
      todayInvoices.reduce((s, inv) => s + (inv.receivedCash || 0) + (inv.receivedAC || 0), 0),
  };
}

export interface FifoInvoiceProfit {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  kg: number;
  revenue: number; // totalAmount (bird value + extra charges)
  birdRevenue: number; // totalAmount - chargesTotal
  charges: number; // extra charges (labour/loading) — service income, no purchase cost
  cogs: number; // purchase cost of the kg sold at the latest purchase rate (rounded Rs)
  profit: number; // revenue - cogs
  purchaseSaving: number; // (mandi - purchase) x kg / 40 — buying below mandi
  saleMargin: number; // (sale - mandi) x kg / 40 — selling above mandi
  estimatedKg: number; // kg with no purchase on/before the sale date, costed at the mandi proxy
  isEstimate: boolean;
}

export interface FifoProfitTotals {
  revenue: number;
  cogs: number;
  profit: number;
  purchaseSaving: number;
  saleMargin: number;
  charges: number;
  soldKg: number;
  estimatedKg: number;
  isEstimate: boolean;
}

export interface FifoClosingStock {
  kg: number; // kg bought minus kg sold (live only, never negative)
  value: number; // at the latest purchase rate (rounded Rs)
  avgCostPerKg: number; // 0 when no stock remains
}

export interface FifoProfitResult {
  perInvoice: FifoInvoiceProfit[];
  totals: FifoProfitTotals;
  closingStock: FifoClosingStock;
}

/**
 * SIMPLE profit: sale − purchase. Every kg sold is costed at the LATEST
 * recorded purchase rate on or before the sale date — the rate the shop
 * actually bought at — never at an older lot's rate, and never at the
 * mandi rate while a purchase exists. (Despite the historical name,
 * this is NOT a FIFO lot allocation anymore.)
 *
 * Why not FIFO lots (the old method)? A daily poultry shop buys fresh
 * stock every day and sells it the same day; FIFO charged today's sales
 * partly at older, higher lots. Proven 29 Nov 2026: today's 800 kg were
 * costed 118.5 kg @ 16,400 (PUR-114, 28 Nov) + 681.5 kg @ 16,000
 * (PUR-116, today) = Rs 321,185, while the day's stock was bought at
 * 16,000 = Rs 320,000 — a Rs 1,185 gap the client rightly called wrong.
 * Latest-rate costing gives Rs 320,000 / profit Rs 11,000, and it agrees
 * with the POS preview, which already used the latest rate.
 *
 * Per invoice: costRate = latest purchase rate on/before invoiceDate
 * (same-day purchase-then-sale counts). If no purchase exists at all,
 * the invoice's own mandi rate is the fallback and the row is flagged
 * isEstimate — the UI must label such profit as an estimate, never a
 * silently invented rate.
 * profit = revenue − cogs = purchaseSaving + saleMargin + charges, where
 * purchaseSaving = (mandi − costRate) × kg / 40 and
 * saleMargin = profit − charges − purchaseSaving.
 *
 * Example (the user's): buy 40 kg @ Rs 12,000, mandi Rs 15,000, sell
 * @ Rs 20,000 → cost 12,000, purchaseSaving 3,000, saleMargin 5,000,
 * profit 8,000.
 *
 * Day-bills cap (2 Dec 2026): when a day's sales exceed what was bought
 * that day, the excess kg came from older stock — but the client's daily
 * check is sale − that day's purchase bills (Suppliers Khata), so the
 * day's COGS is the day's purchase bills, scaled pro-rata across that
 * day's invoices (rounding residual on the largest row, so the day total
 * is exact). Proven live: 2 Dec sold 782 kg vs 780 kg bought @ 15,800
 * (PUR-119, Rs 308,100) — per-kg costing gave 308,890, Rs 790 over the
 * bill; 30 Nov sold 707 kg vs 706 kg @ 16,000 (PUR-117, Rs 282,400) —
 * Rs 400 over. Days where sold <= bought are untouched.
 *
 * Voided invoices are excluded. Mortality is NOT in COGS (it is not a
 * sale) — it is expensed separately via the Dr 5040 mortality JV.
 * `liveInvoices` should already exclude voided invoices; the helper
 * skips isVoid defensively.
 */
export function computeFifoProfit(
  liveInvoices: Invoice[],
  purchases: Purchase[]
): FifoProfitResult {
  // Live purchases, chronological: the latest rate on/before a sale date
  // is the last entry with date <= that date.
  const sorted: { date: string; createdAt: string; kg: number; ratePer40kg: number; total: number }[] = (
    purchases ?? []
  )
    .filter((p) => !p.isVoid && (p.netWeightKg || 0) > 0 && (p.ratePer40kg || 0) > 0)
    .map((p) => ({
      date: p.purchaseDate || '',
      createdAt: p.createdAt || '',
      kg: p.netWeightKg || 0,
      ratePer40kg: p.ratePer40kg || 0,
      total: Math.round(p.totalAmount || 0),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));

  const sales = (liveInvoices ?? [])
    .filter((i) => !i.isVoid && (i.netWeightKg || 0) > 0)
    .sort(
      (a, b) =>
        a.invoiceDate.localeCompare(b.invoiceDate) ||
        (a.createdAt || '').localeCompare(b.createdAt || '')
    );

  // Purchases are chronological; rateEnd only grows as invoices advance:
  // sorted[0..rateEnd) were bought on or before the current invoice date.
  let rateEnd = 0;
  // Raw rows first — the day-bills adjustment below needs each day's totals
  // before any row is finalised.
  const rawRows: { row: FifoInvoiceProfit; rawCogs: number; rawSaving: number }[] = [];

  for (const inv of sales) {
    const kg = inv.netWeightKg || 0;
    const mandi = inv.mandiRatePer40kg || 0;
    const charges = inv.chargesTotal || 0;
    const revenue = inv.totalAmount || 0;
    while (rateEnd < sorted.length && sorted[rateEnd].date <= inv.invoiceDate) rateEnd++;
    const latestRate = rateEnd > 0 ? sorted[rateEnd - 1].ratePer40kg : 0;
    // No purchase on/before the sale date: mandi proxy, flagged estimate.
    const costRate = latestRate > 0 ? latestRate : mandi;
    const isEstimate = latestRate <= 0;
    const rawCogs = (kg * costRate) / 40;
    const rawSaving = ((mandi - costRate) * kg) / 40;
    const cogs = Math.round(rawCogs);
    const profit = revenue - cogs;
    const purchaseSaving = Math.round(rawSaving);
    // saleMargin is the remainder so saving + margin + charges == profit
    // exactly (up to rounding) in every display.
    const saleMargin = profit - charges - purchaseSaving;
    rawRows.push({
      row: {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        kg,
        revenue,
        birdRevenue: revenue - charges,
        charges,
        cogs,
        profit,
        purchaseSaving,
        saleMargin,
        estimatedKg: isEstimate ? kg : 0,
        isEstimate,
      },
      rawCogs,
      rawSaving,
    });
  }

  // Day-bills rule (proven live 2 Dec 2026): when a day's sales exceed what
  // was bought that day, the excess kg came from older stock — but the
  // client's daily check is sale − that day's purchase bills (Suppliers
  // Khata). Per-kg costing charges the excess kg at today's latest rate
  // and overshoots the bills: 2 Dec sold 782 kg vs 780 kg bought @ 15,800
  // (PUR-119, Rs 308,100) → COGS 308,890, Rs 790 over the bill; 30 Nov
  // sold 707 kg vs 706 kg @ 16,000 (PUR-117, Rs 282,400) → Rs 400 over.
  // So on such a day the day's COGS is the day's purchase bills, scaled
  // pro-rata across that day's rows, with the rounding residual put on the
  // largest row so the day total is exact. Days where sold <= bought are
  // untouched (unsold kg stay in stock, costed when sold later), and days
  // with no purchase at all keep the mandi-proxy estimate.
  const perInvoice: FifoInvoiceProfit[] = [];
  const rowsByDay = new Map<string, typeof rawRows>();
  for (const entry of rawRows) {
    const day = rowsByDay.get(entry.row.invoiceDate) ?? [];
    day.push(entry);
    rowsByDay.set(entry.row.invoiceDate, day);
  }
  for (const [dateStr, dayRows] of rowsByDay) {
    const dayPurchases = sorted.filter((p) => p.date === dateStr);
    const dayPurchasedKg = dayPurchases.reduce((s, p) => s + p.kg, 0);
    const dayBills = dayPurchases.reduce((s, p) => s + p.total, 0);
    const daySoldKg = dayRows.reduce((s, e) => s + e.row.kg, 0);
    const dayRawCogs = dayRows.reduce((s, e) => s + e.rawCogs, 0);
    if (daySoldKg > dayPurchasedKg && dayBills > 0 && dayRawCogs > 0) {
      const scale = dayBills / dayRawCogs;
      const scaled = dayRows.map((e) => ({
        row: e.row,
        cogs: Math.round(e.rawCogs * scale),
        saving: Math.round(e.rawSaving * scale),
      }));
      // Rounding residual goes on the largest row: the day total must equal
      // the bills exactly, or the client's check fails by a rupee or two.
      const residual = dayBills - scaled.reduce((s, x) => s + x.cogs, 0);
      if (residual !== 0) {
        let largest = scaled[0];
        for (const x of scaled) if (x.cogs > largest.cogs) largest = x;
        largest.cogs += residual;
      }
      for (const { row, cogs, saving } of scaled) {
        const profit = row.revenue - cogs;
        perInvoice.push({
          ...row,
          cogs,
          profit,
          purchaseSaving: saving,
          saleMargin: profit - row.charges - saving,
        });
      }
    } else {
      for (const e of dayRows) perInvoice.push(e.row);
    }
  }

  const totals: FifoProfitTotals = {
    revenue: perInvoice.reduce((s, r) => s + r.revenue, 0),
    cogs: perInvoice.reduce((s, r) => s + r.cogs, 0),
    profit: perInvoice.reduce((s, r) => s + r.profit, 0),
    purchaseSaving: perInvoice.reduce((s, r) => s + r.purchaseSaving, 0),
    saleMargin: perInvoice.reduce((s, r) => s + r.saleMargin, 0),
    charges: perInvoice.reduce((s, r) => s + r.charges, 0),
    soldKg: perInvoice.reduce((s, r) => s + r.kg, 0),
    estimatedKg: perInvoice.reduce((s, r) => s + r.estimatedKg, 0),
    isEstimate: perInvoice.some((r) => r.isEstimate),
  };

  // Closing stock: kg bought minus kg sold (live only, never negative),
  // valued at the latest recorded purchase rate.
  const totalPurchasedKg = sorted.reduce((s, p) => s + Math.max(0, p.kg), 0);
  const totalSoldKg = perInvoice.reduce((s, r) => s + r.kg, 0);
  const closingKg = Math.max(0, totalPurchasedKg - totalSoldKg);
  const latestOverallRate = sorted.length > 0 ? sorted[sorted.length - 1].ratePer40kg : 0;
  const closingValue = Math.round((closingKg * latestOverallRate) / 40);
  const closingStock: FifoClosingStock = {
    kg: closingKg,
    value: closingValue,
    avgCostPerKg: closingKg > 0 ? closingValue / closingKg : 0,
  };

  return { perInvoice, totals, closingStock };
}

/**
 * Dashboard "خرید و فروخت کا حساب" card (client's design, 9 Dec 2026):
 * one section, three blocks, for a chosen period (day / week / month /
 * custom range):
 *   1. منافع کا حساب — purchase payment, total sale, profit.
 *   2. مال کا حساب — purchased kg, sold kg, shortage kg.
 *   3. مال کی پیمنٹ اور نقصان — purchase payment, per-kg purchase rate,
 *      cost of the short kg, financial loss of the shortage.
 *
 * Profit here is the CLIENT's definition, exactly as on their card:
 * profit = total sale − total purchase payment for the period (the same
 * check they do against Suppliers Khata). It is NOT the per-kg COGS
 * profit of computeFifoProfit / KPI 7: when sold kg < bought kg, the
 * unsold kg stay in stock, so per-kg costing would give a higher profit
 * (sale − soldKg × rate) while this card gives sale − purchase bills.
 * Example from the client's card: bought 842 kg for Rs 324,170, sold
 * 839 kg for Rs 347,300 → profit Rs 23,130.
 *
 * Shortage = purchased kg − sold kg (net weights on both sides; purchase
 * mortality is already excluded from netWeightKg). The shortage's cost
 * is shortageKg × weighted-average purchase rate for the period, rounded
 * to the rupee. That cost is ALREADY inside the purchase payment, so it
 * is shown for visibility and is NOT subtracted from profit again —
 * subtracting it would double-count it. (The client's card itself shows
 * it as a separate line under the profit, not deducted from it.)
 *
 * Note on the card's own arithmetic: it prints the 3 kg cost as Rs 1,154,
 * but 842 kg × Rs 385/kg = Rs 324,170 exactly, so the true per-kg rate
 * is Rs 385.00 and 3 kg = Rs 1,155. The software shows the exact 1,155.
 *
 * When sold kg exceeds bought kg, shortage is 0 and the excess is
 * reported separately (covered from opening stock). When the period has
 * sales but no purchase at all, isEstimate is true — profit is just the
 * sale figure and the UI must say so, never present it as a real profit.
 */
export type ShortageDisposition = 'wastage' | 'loss' | 'negative';

export interface PurchaseSaleSummary {
  startDate: string; // YYYY-MM-DD (PKT)
  endDate: string; // YYYY-MM-DD (PKT)
  purchasePayment: number; // Σ live purchase totalAmount in range
  purchaseKg: number; // Σ live purchase netWeightKg in range
  saleTotal: number; // Σ live invoice totalAmount in range
  saleKg: number; // Σ live invoice netWeightKg in range
  profit: number; // saleTotal − purchasePayment
  shortageKg: number; // max(0, purchaseKg − saleKg)
  excessKg: number; // max(0, saleKg − purchaseKg)
  avgPurchaseRatePerKg: number; // purchasePayment / purchaseKg, 0 if none
  shortageCost: number; // round(shortageKg × avgPurchaseRatePerKg)
  isEstimate: boolean; // sales exist but no purchase in the period
}

export function computePurchaseSaleSummary(
  liveInvoices: Invoice[],
  livePurchases: Purchase[],
  startDate: string,
  endDate: string
): PurchaseSaleSummary {
  const inRange = (d: string) => d >= startDate && d <= endDate;
  const purchasePayment = (livePurchases ?? [])
    .filter((p) => !p.isVoid && inRange(p.purchaseDate || ''))
    .reduce((s, p) => s + Math.round(p.totalAmount || 0), 0);
  const purchaseKg = (livePurchases ?? [])
    .filter((p) => !p.isVoid && inRange(p.purchaseDate || ''))
    .reduce((s, p) => s + (p.netWeightKg || 0), 0);
  const saleTotal = (liveInvoices ?? [])
    .filter((i) => !i.isVoid && inRange(i.invoiceDate || ''))
    .reduce((s, i) => s + Math.round(i.totalAmount || 0), 0);
  const saleKg = (liveInvoices ?? [])
    .filter((i) => !i.isVoid && inRange(i.invoiceDate || ''))
    .reduce((s, i) => s + (i.netWeightKg || 0), 0);

  const profit = saleTotal - purchasePayment;
  const shortageKg = Math.max(0, purchaseKg - saleKg);
  const excessKg = Math.max(0, saleKg - purchaseKg);
  const avgPurchaseRatePerKg = purchaseKg > 0 ? purchasePayment / purchaseKg : 0;
  const shortageCost = Math.round(shortageKg * avgPurchaseRatePerKg);
  const isEstimate = saleKg > 0 && purchaseKg <= 0;

  return {
    startDate,
    endDate,
    purchasePayment,
    purchaseKg,
    saleTotal,
    saleKg,
    profit,
    shortageKg,
    excessKg,
    avgPurchaseRatePerKg,
    shortageCost,
    isEstimate,
  };
}

export type PurchaseSalePeriod = 'today' | 'week' | 'month' | 'custom';

/** Shift a YYYY-MM-DD date by whole days (UTC arithmetic — no PKT rollover). */
export function shiftPKTDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(Date.UTC(y, m - 1, d) + days * 86400000).toISOString().split('T')[0];
}

/**
 * Date range for the purchase-sale card's period selector, anchored on
 * today's PKT date: today = today only; week = last 7 days incl. today;
 * month = 1st of the current month → today; custom = the chosen dates
 * (swapped if given backwards, defaulting to today when blank).
 */
export function getPurchaseSalePeriodRange(
  period: PurchaseSalePeriod,
  todayStr: string,
  customFrom?: string,
  customTo?: string
): { startDate: string; endDate: string } {
  if (period === 'week') return { startDate: shiftPKTDate(todayStr, -6), endDate: todayStr };
  if (period === 'month') return { startDate: todayStr.slice(0, 8) + '01', endDate: todayStr };
  if (period === 'custom') {
    const from = customFrom || todayStr;
    const to = customTo || todayStr;
    return from <= to ? { startDate: from, endDate: to } : { startDate: to, endDate: from };
  }
  return { startDate: todayStr, endDate: todayStr };
}

/**
 * Dashboard "پیسے کا چکر" (Paisa Circle) — the client's own question
 * (27 Dec 2026): cash in pocket (his example: Rs 5 lakh), money gone to
 * the shopkeepers (receivables / udhaar), money owed to the mandi
 * people (payables) — "total paisa circle mein kitna chal raha hai?"
 * A LIVE position (no period): where every rupee of the business is
 * sitting right now, and what is owed out of it.
 *
 *   کل پیسا جو چکر میں ہے =
 *     نقد کیش (COA 1010)
 *   + بینک + والٹ (COA 1020 + 1030 JazzCash + 1040 Easypaisa)
 *   + دکانداروں کے پاس ادھار (Σ positive customer balances)
 *   + منڈی والوں سے لینا ہے (Σ |negative supplier balances|)
 *   − منڈی والوں کو دینا ہے (Σ positive supplier balances)
 *   − گاہکوں کو دینا ہے (Σ |negative customer balances|)
 *
 * Stock value is NOT part of the circle (client instruction 28 Dec
 * 2026: "اسٹاک کی مالیت یہاں سے ہٹا دیں" — he could not see where the
 * stock figure came from and it confused the total). stockKg /
 * stockRatePerKg / stockValue are still computed for the Balance
 * Sheet and trial-balance integrity check, which value stock as an
 * asset; they just no longer enter this total.
 *
 * Derivations deliberately match the existing dashboard KPIs so the
 * section never disagrees with them: cash/bank/wallets are the same
 * account codes as the liquidity KPI (1010 / 1020 / 1030+1040 — NOT the
 * Balance Sheet's wider 112x bank set), receivables/advances are the
 * same positive/negative customer-balance split as the udhaar KPI, and
 * customerCount is all customers, exactly like that KPI's shop count.
 * Cash and bank keep their sign: a negative bank balance (live case:
 * cash Rs 1,155,942, bank Rs −594,900, liquidity Rs 561,042) is shown
 * honestly as a negative line, never clamped to zero or hidden.
 *
 * Stock value follows AccountingView's Balance Sheet derivation:
 * BR-LIVE kg × computeFifoProfit closingStock.avgCostPerKg, falling
 * back to the latest purchase rate / 40 when no closing cost exists,
 * and 0 (with rate 0) when no purchase rate is on record at all — a
 * rate is never invented. The UI labels it "سافٹ ویئر ریکارڈ کے مطابق"
 * because of the known ~1,005 kg opening-stock gap. (One tightening
 * vs AccountingView's fallback: voided purchases are skipped when
 * picking the latest rate.)
 *
 * Every component is rounded to the rupee and the total is the exact
 * sum of the rounded components, so the displayed breakdown always
 * adds up to the displayed total.
 */
export interface PaisaCircleInput {
  accounts: readonly { code: string; balance: number }[];
  parties: readonly { partyType: string; currentBalance: number }[];
  inventory: readonly { code: string; currentWeightKg: number }[];
  /** computeFifoProfit(...).closingStock.avgCostPerKg (0/omitted = none). */
  closingAvgCostPerKg?: number;
  /** For the stock-rate fallback when closingAvgCostPerKg is 0. */
  purchases?: readonly {
    purchaseDate: string;
    ratePer40kg: number;
    isVoid?: boolean;
  }[];
}

export interface PaisaCircle {
  cashInHand: number; // COA 1010, signed
  bankBalance: number; // COA 1020, signed
  walletsBalance: number; // COA 1030 + 1040, signed
  bankAndWallets: number; // bankBalance + walletsBalance, signed
  receivables: number; // Σ positive customer balances (≥ 0)
  customerAdvances: number; // Σ |negative customer balances| (≥ 0)
  supplierPayables: number; // Σ positive supplier balances (≥ 0)
  supplierAdvances: number; // Σ |negative supplier balances| (≥ 0)
  stockKg: number; // BR-LIVE currentWeightKg (signed, as recorded)
  stockRatePerKg: number; // cost rate used (0 = no rate on record)
  stockValue: number; // round(stockKg × stockRatePerKg), signed
  customerCount: number; // all customers — same as the udhaar KPI count
  receivableShopCount: number; // customers with balance > 0
  supplierCount: number; // all suppliers
  payableSupplierCount: number; // suppliers with balance > 0
  total: number; // کل پیسا جو چکر میں ہے (signed)
}

export function computePaisaCircle(input: PaisaCircleInput): PaisaCircle {
  const balanceOf = (code: string) =>
    Math.round(input.accounts.find((a) => a.code === code)?.balance ?? 0);
  const cashInHand = balanceOf('1010');
  const bankBalance = balanceOf('1020');
  const walletsBalance = balanceOf('1030') + balanceOf('1040');
  const bankAndWallets = bankBalance + walletsBalance;

  const customers = input.parties.filter((p) => p.partyType === 'customer');
  const suppliers = input.parties.filter((p) => p.partyType === 'supplier');
  const positiveSum = (list: typeof customers) =>
    Math.round(list.reduce((s, p) => s + Math.max(0, p.currentBalance || 0), 0));
  const negativeSum = (list: typeof customers) =>
    Math.round(list.reduce((s, p) => s + Math.abs(Math.min(0, p.currentBalance || 0)), 0));
  const receivables = positiveSum(customers);
  const customerAdvances = negativeSum(customers);
  const supplierPayables = positiveSum(suppliers);
  const supplierAdvances = negativeSum(suppliers);

  const stockKg = input.inventory.find((i) => i.code === 'BR-LIVE')?.currentWeightKg ?? 0;
  const stockRatePerKg =
    input.closingAvgCostPerKg && input.closingAvgCostPerKg > 0
      ? input.closingAvgCostPerKg
      : (() => {
          const latest = [...(input.purchases ?? [])]
            .filter((p) => !p.isVoid && (p.ratePer40kg || 0) > 0)
            .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate))[0];
          return latest ? latest.ratePer40kg / 40 : 0;
        })();
  const stockValue = stockRatePerKg > 0 ? Math.round(stockKg * stockRatePerKg) : 0;

  // Stock excluded from the circle total (client, 28 Dec 2026).
  const total =
    cashInHand +
    bankAndWallets +
    receivables +
    supplierAdvances -
    supplierPayables -
    customerAdvances;

  return {
    cashInHand,
    bankBalance,
    walletsBalance,
    bankAndWallets,
    receivables,
    customerAdvances,
    supplierPayables,
    supplierAdvances,
    stockKg,
    stockRatePerKg,
    stockValue,
    customerCount: customers.length,
    receivableShopCount: customers.filter((c) => (c.currentBalance || 0) > 0).length,
    supplierCount: suppliers.length,
    payableSupplierCount: suppliers.filter((s) => (s.currentBalance || 0) > 0).length,
    total,
  };
}

// ---------------------------------------------------------------------
// نقد و بینک بیلنس درستگی + سرمایہ (موری) — client requirements 28 Dec 2026.
// Pure journal-spec builders: App.tsx turns each spec into a
// GeneralJournalEntry and posts it through handleAddGeneralEntry, so
// account balances, trial balance, balance sheet and Paisa Circle all
// move together. The offset account is always مالک کا سرمایہ (3010):
// correcting a wrong cash/bank figure or adding/withdrawing capital
// changes what the owner has in the business, never a khata.
// ---------------------------------------------------------------------

export interface CapitalJournalSpec {
  debitAccountCode: string;
  creditAccountCode: string;
  amount: number;
  description: string;
  descriptionUrdu: string;
}

const CASH_BANK_LABELS: Record<string, { en: string; ur: string }> = {
  '1010': { en: 'Cash in Hand (Galla)', ur: 'نقد گلہ' },
  '1020': { en: 'Bank Balance', ur: 'بینک بیلنس' },
  '1030': { en: 'JazzCash Wallet', ur: 'جاز کیش والٹ' },
  '1040': { en: 'Easypaisa Wallet', ur: 'ایزی پیسہ والٹ' },
};

/**
 * Build the adjustment journals that move each cash/bank account from
 * its current balance to the owner-entered correct balance.
 * Increase → Dr cash/bank, Cr 3010. Decrease → Dr 3010, Cr cash/bank.
 * Accounts already at target produce no entry. Targets for unknown
 * codes are ignored (only 1010/1020/1030/1040 are correctable here).
 */
export function buildBalanceCorrectionSpecs(
  accounts: readonly { code: string; balance: number }[],
  targets: Readonly<Record<string, number>>
): CapitalJournalSpec[] {
  const specs: CapitalJournalSpec[] = [];
  for (const code of Object.keys(CASH_BANK_LABELS)) {
    if (!(code in targets)) continue;
    const current = Math.round(accounts.find((a) => a.code === code)?.balance ?? 0);
    const target = Math.round(targets[code] || 0);
    const diff = target - current;
    if (diff === 0) continue;
    const label = CASH_BANK_LABELS[code];
    specs.push({
      debitAccountCode: diff > 0 ? code : '3010',
      creditAccountCode: diff > 0 ? '3010' : code,
      amount: Math.abs(diff),
      description: `Balance correction: ${label.en} set to Rs ${target.toLocaleString('en-US')} (was Rs ${current.toLocaleString('en-US')})`,
      descriptionUrdu: `بیلنس درستگی: ${label.ur} Rs ${target.toLocaleString('en-US')} کر دیا گیا (پہلے Rs ${current.toLocaleString('en-US')} تھا)`,
    });
  }
  return specs;
}

/**
 * سرمایہ شامل کریں (موری) / سرمایہ نکالیں — owner puts money into the
 * business or takes it out, via نقد گلہ (1010) or بینک (1020).
 * Add → Dr cash/bank, Cr 3010. Withdraw → Dr 3010, Cr cash/bank.
 * Returns null for a non-positive amount or unknown account.
 */
export function buildCapitalMoveSpec(
  kind: 'add' | 'withdraw',
  accountCode: string,
  amount: number
): CapitalJournalSpec | null {
  const amt = Math.round(amount || 0);
  if (amt <= 0 || !(accountCode in CASH_BANK_LABELS)) return null;
  const label = CASH_BANK_LABELS[accountCode];
  return kind === 'add'
    ? {
        debitAccountCode: accountCode,
        creditAccountCode: '3010',
        amount: amt,
        description: `Capital added (Mori) via ${label.en}`,
        descriptionUrdu: `سرمایہ شامل (موری) — ${label.ur} میں`,
      }
    : {
        debitAccountCode: '3010',
        creditAccountCode: accountCode,
        amount: amt,
        description: `Capital withdrawn via ${label.en}`,
        descriptionUrdu: `سرمایہ نکالا — ${label.ur} سے`,
      };
}

/**
 * Shop-route sequence ordering (client, 28 Dec 2026): customers are
 * numbered by route sequence (پہلا نمبر، دوسرا نمبر…) and every list
 * shows them line-wise in that order. Numbered parties first
 * (ascending), unnumbered after, alphabetical within each group.
 * The sequence map is device-local (localStorage) — no DB column is
 * required and sync payloads are untouched.
 */
export function sortPartiesBySequence<T extends { id: string; name: string; urduName?: string }>(
  parties: readonly T[],
  sequence: Readonly<Record<string, number>>
): T[] {
  const seqOf = (p: T) => {
    const n = sequence[p.id];
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
  };
  return [...parties].sort((a, b) => {
    const sa = seqOf(a);
    const sb = seqOf(b);
    if (sa !== null && sb !== null && sa !== sb) return sa - sb;
    if (sa !== null && sb === null) return -1;
    if (sa === null && sb !== null) return 1;
    return (a.urduName || a.name).localeCompare(b.urduName || b.name, 'ur');
  });
}

/**
 * Numeric input text normalizer (client screenshot 31 Dec 2026: the
 * purchase weight field showed "01001" — typed 1001 after the default
 * 0 stuck as a prefix). Strips leading zeros while typing, keeps a
 * single decimal point ("0." stays so 0.5 can be typed), allows empty
 * while typing, optional leading minus for adjustment fields.
 */
export function normalizeNumericInput(
  raw: string,
  opts: { allowDecimal?: boolean; allowNegative?: boolean } = {}
): string {
  const allowDecimal = opts.allowDecimal !== false;
  let s = String(raw ?? '').replace(/,/g, '').trim();
  let sign = '';
  if (opts.allowNegative && s.startsWith('-')) {
    sign = '-';
    s = s.slice(1);
  }
  s = s.replace(allowDecimal ? /[^0-9.]/g : /[^0-9]/g, '');
  if (allowDecimal) {
    const firstDot = s.indexOf('.');
    if (firstDot !== -1) s = s.slice(0, firstDot + 1) + s.slice(firstDot + 1).replace(/\./g, '');
  }
  if (s === '' || s === '.') return sign + s;
  const [intPart, decPart] = s.split('.');
  const intNorm = intPart.replace(/^0+(?=\d)/, '');
  const intOut = intNorm === '' ? '0' : intNorm;
  return sign + intOut + (decPart !== undefined ? `.${decPart}` : '');
}

export type RoundFigureKind =
  | 'discount_received' // supplier paid less — رعایت ملی
  | 'extra_paid' // supplier paid more — اضافی ادائیگی
  | 'discount_given' // customer paid less — رعایت دی
  | 'extra_received'; // customer paid more — اضافی وصولی

export interface RoundFigureResult {
  /** balance − amount: what would remain without adjustment. */
  difference: number;
  /** balance − amount − adjustment. */
  finalBalance: number;
  /** Journal leg for the adjustment (null when adjustment is 0). */
  journal: { debitAccountCode: string; creditAccountCode: string; amount: number; kind: RoundFigureKind } | null;
}

/**
 * Round-figure settlement (client, 31 Dec 2026): payable 365,365 paid
 * as round 365,000 — the 365 difference is written off so the khata
 * closes at exactly 0. Cash/bank moves only the actual amount (the
 * receipt owns that); the adjustment posts by journal against the
 * party control account (2010 supplier / 1050 customer) and 5060
 * دیگر کاروباری اخراجات (credit = رعایت ملی/اضافی وصولی income side,
 * debit = رعایت دی/اضافی ادائیگی expense side). Adjustment sign:
 * positive writes off a remaining balance, negative absorbs an
 * overpayment. Default adjustment = difference (final balance 0);
 * the client can edit it up/down (اوپر نیچے خانہ).
 */
/**
 * Round a bill amount to the nearest step (client, 31 Dec 2026:
 * purchase bill Rs 34,088 — "راؤنڈ فگر کرنے کا آپشن ہو، یہ editable ہو").
 * 34,088 -> nearest 100 = 34,100, nearest 500 = 34,000,
 * nearest 1000 = 34,000. Half rounds up. Never negative.
 */
export function roundToNearest(amount: number, step: number): number {
  const amt = Math.max(0, Math.round(amount || 0));
  const s = Math.round(step || 0);
  if (s <= 1) return amt;
  return Math.round(amt / s) * s;
}

export interface FinalBillResult {
  /** Amount actually saved/owed. */
  finalAmount: number;
  /** final - computed (negative = کمی/رعایت, positive = زیادہ). */
  difference: number;
  /** True when the user typed/rounded a value different from computed. */
  isRounded: boolean;
}

/**
 * Purchase final bill: computed (weight x rate) until the user
 * overrides it by typing or tapping a round button; the override
 * then holds even if weight/rate change afterwards. Clearing the
 * override (null) returns to the computed bill.
 */
export function resolveFinalBill(
  computedAmount: number,
  overrideAmount: number | null
): FinalBillResult {
  const computed = Math.max(0, Math.round(computedAmount || 0));
  const finalAmount =
    overrideAmount === null || overrideAmount === undefined
      ? computed
      : Math.max(0, Math.round(overrideAmount || 0));
  return {
    finalAmount,
    difference: finalAmount - computed,
    isRounded: finalAmount !== computed,
  };
}

export function computeRoundFigure(
  partyType: 'customer' | 'supplier',
  balance: number,
  amount: number,
  adjustment: number
): RoundFigureResult {
  const bal = Math.round(balance || 0);
  const amt = Math.round(amount || 0);
  const adj = Math.round(adjustment || 0);
  const difference = bal - amt;
  const finalBalance = difference - adj;
  if (adj === 0) return { difference, finalBalance, journal: null };
  const control = partyType === 'supplier' ? '2010' : '1050';
  // adj > 0: balance must fall by adj more -> supplier Dr 2010 /
  // customer Cr 1050. adj < 0: balance rises back by |adj|.
  const balanceDown = adj > 0;
  const debitAccountCode =
    partyType === 'supplier'
      ? balanceDown ? control : '5060'
      : balanceDown ? '5060' : control;
  const creditAccountCode = debitAccountCode === control ? '5060' : control;
  const kind: RoundFigureKind =
    partyType === 'supplier'
      ? balanceDown ? 'discount_received' : 'extra_paid'
      : balanceDown ? 'discount_given' : 'extra_received';
  return {
    difference,
    finalBalance,
    journal: { debitAccountCode, creditAccountCode, amount: Math.abs(adj), kind },
  };
}

/**
 * Recent-invoices order: NEWEST first. Server fetch already returns
 * invoice_date/created_at descending, but sort explicitly so local
 * optimistic inserts (appended) and any source order still show the
 * latest invoice at the top. Tiebreak: createdAt desc, then numeric
 * part of invoice number desc.
 */
export function sortInvoicesNewestFirst<T extends { invoiceDate: string; createdAt?: string; invoiceNumber: string }>(
  invoices: T[]
): T[] {
  const num = (s: string) => {
    const m = String(s || '').match(/(\d+)\s*$/);
    return m ? parseInt(m[1], 10) : 0;
  };
  return [...invoices].sort((a, b) => {
    const d = String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || ''));
    if (d !== 0) return d;
    const c = String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    if (c !== 0) return c;
    return num(b.invoiceNumber) - num(a.invoiceNumber);
  });
}
