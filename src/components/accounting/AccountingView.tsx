import React, { useState, useMemo, useEffect, useRef } from 'react';
import { 
  AccountItem, 
  DayClosing, 
  UserRole, 
  Invoice, 
  ReceiptVoucher, 
  Purchase, 
  ExpenseItem, 
  Party, 
  GeneralJournalEntry,
  InventoryItem,
  Employee
} from '../../types';
import { formatPKR } from '../../utils/calculations';
import {
  computeTrialBalance,
  computeAccountingChecks,
  computePeriodPnL,
  computeBalanceSheet,
  computeCashFlowSummary,
  computeOpeningPosition,
  validateJournalEntry,
  journalPartyEffect,
} from '../../utils/reports';
import {
  PeriodSelector,
  defaultPeriodState,
  periodRange,
  type PeriodState,
} from '../reports/PeriodSelector';
import { downloadFile } from '../../utils/exportImport';
import { nextDocNumber } from '../../utils/docNumbers';
import { CapitalToolsModal, type CapitalToolTab } from '../common/CapitalToolsModal';
import { 
  DollarSign, 
  Lock, 
  Unlock, 
  TrendingUp, 
  PieChart, 
  CheckCircle, 
  AlertCircle,
  FileText,
  Calendar,
  Layers,
  Printer,
  Download,
  Plus,
  Search,
  BookOpen,
  ArrowDownLeft,
  ArrowUpRight,
  ShieldAlert,
  X,
  Building2,
  Trash2,
  Check
} from 'lucide-react';

// --- Phase D formatting / export helpers (same pattern as ReportsView) ----
const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-US')}`;
const rsSigned = (n: number) =>
  n < 0 ? `-Rs ${Math.abs(Math.round(n)).toLocaleString('en-US')}` : rs(n);

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv =
    '\uFEFF' + [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  downloadFile(csv, filename, 'text/csv;charset=utf-8;');
}

const PrintCsvButtons: React.FC<{ isUrdu: boolean; onCsv?: () => void }> = ({ isUrdu, onCsv }) => (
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
  </div>
);

interface AccountingViewProps {
  accounts: AccountItem[];
  dayClosing: DayClosing;
  currentRole: UserRole;
  language: 'en' | 'ur';
  invoices?: Invoice[];
  receipts?: ReceiptVoucher[];
  purchases?: Purchase[];
  expenses?: ExpenseItem[];
  parties?: Party[];
  generalEntries?: GeneralJournalEntry[];
  inventory?: InventoryItem[];
  employees?: Employee[];
  onUpdateDayClosing: (closing: DayClosing) => void;
  onUpdateAccounts: (accounts: AccountItem[]) => void;
  onAddGeneralEntry?: (entry: GeneralJournalEntry) => void;
  onDeleteGeneralEntry?: (entryId: string) => void;
  onCorrectCashBankBalances?: (targets: Record<string, number>) => void;
  onCapitalMove?: (kind: 'add' | 'withdraw', accountCode: string, amount: number) => void;
}

export const AccountingView: React.FC<AccountingViewProps> = ({
  accounts,
  dayClosing,
  currentRole,
  language,
  invoices = [],
  receipts = [],
  purchases = [],
  expenses = [],
  parties = [],
  generalEntries = [],
  inventory = [],
  employees,
  onUpdateDayClosing,
  onUpdateAccounts,
  onAddGeneralEntry,
  onDeleteGeneralEntry,
  onCorrectCashBankBalances,
  onCapitalMove
}) => {
  const isUrdu = language === 'ur';
  // "Today" in PKT — the business day the owner counts cash against.
  const todayPKT = (): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const todayStr = todayPKT();

  const [activeTab, setActiveTab] = useState<
    'roznamcha' | 'chart' | 'trial_balance' | 'journal' | 'pnl' | 'balance_sheet' | 'cashflow'
  >('roznamcha');
  // Phase D period states: P&L defaults to all-time (previous behaviour),
  // cash-flow summary defaults to this month like the Reports tabs.
  const [pnlAllTime, setPnlAllTime] = useState(true);
  const [pnlPeriod, setPnlPeriod] = useState<PeriodState>(defaultPeriodState);
  const [cashPeriod, setCashPeriod] = useState<PeriodState>(defaultPeriodState);
  // JV register filters (blank = all dates).
  const [jvFrom, setJvFrom] = useState('');
  const [jvTo, setJvTo] = useState('');
  const [jvSearch, setJvSearch] = useState('');
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [typeFilter, setTypeFilter] = useState<'all' | 'cash' | 'sales' | 'purchases' | 'expenses' | 'journal'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  // W13: the cash-count field must NOT pre-fill from a stale closing. The
  // seed closing (2024-10-07) carried 840,000/840,000, so pre-filling made
  // "variance Rs 0" tautological. Only a closing dated for the selected day
  // counts; anything else starts the count at 0.
  const closingCashForDate = dayClosing.date === selectedDate ? dayClosing.physicalCash : 0;
  const [physicalCash, setPhysicalCash] = useState<number>(closingCashForDate);
  const prevClosingCashRef = useRef(closingCashForDate);
  const prevSelectedDateRef = useRef(selectedDate);
  // Re-sync the count when the viewed date changes, or when the stored
  // closing for the viewed date arrives/changes — never while the user is
  // typing a count for the same date.
  useEffect(() => {
    if (selectedDate !== prevSelectedDateRef.current || closingCashForDate !== prevClosingCashRef.current) {
      prevSelectedDateRef.current = selectedDate;
      prevClosingCashRef.current = closingCashForDate;
      setPhysicalCash(closingCashForDate);
    }
  }, [selectedDate, closingCashForDate]);
  const [closingNotice, setClosingNotice] = useState<string | null>(null);

  // Modal State for New General Journal Entry
  const [isJournalModalOpen, setIsJournalModalOpen] = useState(false);
  const [capitalTool, setCapitalTool] = useState<CapitalToolTab | null>(null);
  const [jEntryDate, setJEntryDate] = useState<string>(todayStr);
  const [jDescUrdu, setJDescUrdu] = useState<string>('');
  const [jDescEn, setJDescEn] = useState<string>('');
  const [jDebitCode, setJDebitCode] = useState<string>('5030');
  const [jCreditCode, setJCreditCode] = useState<string>('1020');
  const [jAmount, setJAmount] = useState<number>(0);
  const [jPartyId, setJPartyId] = useState<string>('');
  const [jRefNo, setJRefNo] = useState<string>('');

  // Chart of Accounts opening-balance editor (P0-4e): edits stay local until
  // Save, which hands the full updated array to the parent for persistence
  // (this component never persists accounts itself).
  const [editedBalances, setEditedBalances] = useState<Record<string, number>>({});
  const hasBalanceEdits = Object.keys(editedBalances).length > 0;
  const handleSaveBalances = () => {
    if (!hasBalanceEdits) return;
    onUpdateAccounts(accounts.map((a) =>
      editedBalances[a.code] !== undefined ? { ...a, balance: editedBalances[a.code] } : a
    ));
    setEditedBalances({});
  };

  const variance = physicalCash - dayClosing.systemCash;
  const isOwner = currentRole === 'owner';

  const handleSaveRoznamcha = (lock: boolean) => {
    const updated: DayClosing = {
      ...dayClosing,
      physicalCash,
      variance,
      isLocked: lock,
      lockedBy: currentRole === 'owner' ? 'Owner / مالک' : 'Cashier / منشی'
    };
    onUpdateDayClosing(updated);
    setClosingNotice(
      isUrdu 
        ? `روزنامچہ روزانہ اختتام محفوظ ہوگیا! فرق کیش: Rs ${variance.toLocaleString()}` 
        : `Daily Roznamcha closing updated! Cash Variance: Rs ${variance.toLocaleString()}`
    );
    setTimeout(() => setClosingNotice(null), 4000);
  };

  // JV form validation (Phase D): debit ≠ credit account, amount > 0.
  const jvValidation = validateJournalEntry({
    debitAccountCode: jDebitCode,
    creditAccountCode: jCreditCode,
    amount: jAmount,
  });
  const jvParty = parties.find((p) => p.id === jPartyId);
  const jvPartyEffect = jvParty
    ? journalPartyEffect(
        { debitAccountCode: jDebitCode, creditAccountCode: jCreditCode, amount: jAmount },
        jvParty.partyType
      )
    : null;

  // Submit General Journal Entry
  const handleSaveJournalEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!jvValidation.ok) return;

    const debitAcc = accounts.find(a => a.code === jDebitCode) || { name: 'Debit Account', urduName: 'ڈیبٹ کھاتہ' };
    const creditAcc = accounts.find(a => a.code === jCreditCode) || { name: 'Credit Account', urduName: 'کریڈٹ کھاتہ' };
    const party = parties.find(p => p.id === jPartyId);

    // Sequential max+1, never random: voucher_number is UNIQUE, and the old
    // random 200–999 scheme collided often — worse, a collision was treated
    // as "already synced" and the entry was silently dropped.
    const newEntry: GeneralJournalEntry = {
      id: `gen-${Date.now()}`,
      entryNumber: nextDocNumber('JV', generalEntries.map((g) => g.entryNumber), 200),
      entryDate: jEntryDate,
      description: jDescEn || jDescUrdu || 'Journal Adjustment Entry',
      descriptionUrdu: jDescUrdu || jDescEn || 'روزنامچہ جنرل اینٹری / کھاتہ ایڈجسٹمنٹ',
      debitAccountCode: jDebitCode,
      debitAccountName: `${debitAcc.name} (${debitAcc.urduName})`,
      creditAccountCode: jCreditCode,
      creditAccountName: `${creditAcc.name} (${creditAcc.urduName})`,
      amount: jAmount,
      partyId: party?.id,
      partyName: party?.name,
      refNo: jRefNo || `J-${Date.now().toString(36).slice(-4).toUpperCase()}`,
      createdBy: currentRole === 'owner' ? 'مالک / ایڈمن' : 'منشی / اکاؤنٹنٹ',
      createdAt: new Date().toISOString()
    };

    if (onAddGeneralEntry) {
      onAddGeneralEntry(newEntry);
    }

    setIsJournalModalOpen(false);
    setJDescUrdu('');
    setJDescEn('');
    setJAmount(0);
    setJRefNo('');
    setClosingNotice(isUrdu ? 'نئی روزنامچہ اینٹری کامیابی سے درج ہو گئی!' : 'Journal entry added successfully!');
    setTimeout(() => setClosingNotice(null), 3000);
  };

  // A cash/bank/wallet account by COA code. The seed COA has no 111x/112x
  // rows, but the check covers bank sub-accounts if one is added later.
  const isCashAccount = (code: string) =>
    code === '1010' || code === '1020' || code === '1030' || code === '1040' ||
    code.startsWith('111') || code.startsWith('112');

  // Pakistani Roznamcha Consolidated Chronological Daily Activities Feed
  type RoznamchaItem = {
    id: string;
    entryDate: string;
    time: string;
    voucherNo: string;
    category: 'cash_in' | 'cash_out' | 'sale' | 'purchase' | 'expense' | 'journal';
    categoryLabelUrdu: string;
    accountTitle: string;
    narration: string;
    narrationUrdu: string;
    debitAmount: number; // بنام (Naam / Payment / Outflow / Receivable)
    creditAmount: number; // جمع (Jama / Receipt / Inflow / Payable)
    isCash: boolean;
  };

  const allRoznamchaEntries = useMemo(() => {
    const list: RoznamchaItem[] = [];

    // 1. Receipts — customer collections are cash IN (Jama); a receipt to a
    // SUPPLIER is a payment out (Naam). The old code filed every receipt as
    // cash_in, so paying a supplier showed as receiving money from them and
    // the daybook's net cash was wrong by 2x the amount for that row.
    receipts.forEach((r) => {
      const party = parties.find(p => p.id === r.partyId);
      const isSupplierPayment = r.partyType === 'supplier';
      const isCash = r.paymentMode === 'cash';
      list.push({
        id: `rec-${r.id}`,
        entryDate: r.receiptDate,
        time: new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        voucherNo: r.receiptNumber,
        category: isSupplierPayment ? 'cash_out' : 'cash_in',
        categoryLabelUrdu: isSupplierPayment
          ? 'سپلائر کو ادائیگی'
          : isCash ? 'نقد وصولی (اگرائی)' : 'بینک وصولی (اگرائی)',
        accountTitle: party?.urduName || party?.name || 'کسٹمر کھاتہ',
        narration: isSupplierPayment
          ? `Payment made to supplier ${party?.name || 'Supplier'} via ${r.paymentMode}`
          : `Payment collected from ${party?.name || 'Customer'} via ${r.paymentMode}`,
        narrationUrdu: isSupplierPayment
          ? `${party?.urduName || party?.name || 'سپلائر'} کو ادائیگی بذریعہ ${r.paymentMode}`
          : `${party?.urduName || party?.name || 'گاہک'} سے وصولی بذریعہ ${r.paymentMode} ${r.collectedBy ? `(وصول کنندہ: ${r.collectedBy})` : ''}`,
        debitAmount: isSupplierPayment ? r.amount : 0, // بنام (Naam / cash out)
        creditAmount: isSupplierPayment ? 0 : r.amount, // جمع (Jama / cash in)
        isCash
      });
    });

    // 2. Invoices Cash & Online on-spot receipts -> Jama (جمع)
    invoices.forEach((inv) => {
      const totRec = (inv.receivedCash || 0) + (inv.receivedAC || 0);
      if (totRec > 0) {
        list.push({
          id: `inv-cash-${inv.id}`,
          entryDate: inv.invoiceDate,
          time: new Date(inv.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          voucherNo: inv.invoiceNumber,
          category: 'cash_in',
          categoryLabelUrdu: 'سیل انوائس وصولی',
          accountTitle: inv.customerUrduName || inv.customerName || 'سیل کھاتہ',
          narration: `Invoice collection for ${inv.netWeightKg}kg chicken`,
          narrationUrdu: `انوائس بل موقع وصولی (${inv.netWeightKg} کلو مرغ فروخت)`,
          debitAmount: 0,
          creditAmount: totRec, // جمع (Jama)
          isCash: inv.receivedCash > 0
        });
      }

      // Also list the sales dispatch (ادھار یا کل فروخت)
      list.push({
        id: `inv-sale-${inv.id}`,
        entryDate: inv.invoiceDate,
        time: new Date(inv.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        voucherNo: inv.invoiceNumber,
        category: 'sale',
        categoryLabelUrdu: 'مرغ فروخت بل',
        accountTitle: inv.customerUrduName || inv.customerName || 'سیل انوائس',
        narration: `Sale of ${inv.netWeightKg}kg @ ${inv.saleRatePer40kg}/40kg`,
        narrationUrdu: `مرغ فروخت: ${inv.netWeightKg} کلو، ریٹ Rs ${inv.saleRatePer40kg.toLocaleString()}`,
        debitAmount: inv.totalAmount, // بنام (Naam / Customer owes us)
        creditAmount: 0,
        isCash: false
      });
    });

    // 3. Expenses (روزمرہ اخراجات) -> Naam (بنام / Cash Out)
    expenses.forEach((e) => {
      const isCash = e.paymentMode === 'cash';
      list.push({
        id: `exp-${e.id}`,
        entryDate: e.date,
        time: new Date(e.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        voucherNo: e.expenseNumber,
        category: 'expense',
        categoryLabelUrdu: e.categoryUrduName || 'خرچہ',
        accountTitle: e.paidTo ? `${e.categoryUrduName} (${e.paidTo})` : e.categoryUrduName,
        narration: e.description,
        narrationUrdu: e.descriptionUrdu || e.description,
        debitAmount: e.amount, // بنام (Naam / Expense)
        creditAmount: 0,
        isCash
      });
    });

    // 4. Purchases (فارم خریداری) -> Supplier payments & Purchases
    purchases.forEach((pur) => {
      const paid = (pur.paidCash || 0) + (pur.paidBank || 0);
      if (paid > 0) {
        list.push({
          id: `pur-pay-${pur.id}`,
          entryDate: pur.purchaseDate,
          time: new Date(pur.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          voucherNo: pur.purchaseNumber,
          category: 'cash_out',
          categoryLabelUrdu: 'سپلائر نقد ادائیگی',
          accountTitle: pur.supplierName,
          narration: `Payment made to supplier ${pur.supplierName}`,
          narrationUrdu: `سپلائر ${pur.supplierName} کو ادائیگی برائے خریداری`,
          debitAmount: paid, // بنام (Naam / Cash Out)
          creditAmount: 0,
          isCash: pur.paidCash > 0
        });
      }

      list.push({
        id: `pur-${pur.id}`,
        entryDate: pur.purchaseDate,
        time: new Date(pur.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        voucherNo: pur.purchaseNumber,
        category: 'purchase',
        categoryLabelUrdu: 'مال خریداری انٹری',
        accountTitle: `سپلائر: ${pur.supplierName}`,
        narration: `Farm Purchase: ${pur.netWeightKg}kg @ ${pur.ratePer40kg}`,
        narrationUrdu: `فارم مرغ خریداری: ${pur.netWeightKg} کلو، ریٹ ${pur.ratePer40kg}`,
        debitAmount: pur.totalAmount,
        creditAmount: 0,
        isCash: false
      });
    });

    // 5. General Journal Entries (جنرل اینٹریز)
    generalEntries.forEach((g) => {
      // Only the CASH leg counts in the daybook totals: a JV that debits a
      // cash account is cash in, one that credits a cash account is cash out,
      // and a JV with no cash leg moves no cash (both 0). The full Dr/Cr
      // stays in the narration — the row still shows both accounts.
      const debitIsCash = isCashAccount(g.debitAccountCode);
      const creditIsCash = isCashAccount(g.creditAccountCode);
      list.push({
        id: `gen-${g.id}`,
        entryDate: g.entryDate,
        time: new Date(g.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        voucherNo: g.entryNumber,
        category: 'journal',
        categoryLabelUrdu: 'جنرل اینٹری (JV)',
        accountTitle: `${g.debitAccountName} / ${g.creditAccountName}`,
        narration: g.description,
        narrationUrdu: `${g.descriptionUrdu} [بنام: ${g.debitAccountName} | بہ جمع: ${g.creditAccountName}]`,
        debitAmount: creditIsCash ? g.amount : 0, // cash out only
        creditAmount: debitIsCash ? g.amount : 0, // cash in only
        isCash: debitIsCash || creditIsCash
      });
    });

    return list.sort((a, b) => b.entryDate.localeCompare(a.entryDate));
  }, [receipts, invoices, expenses, purchases, generalEntries, parties]);

  // Filtered by selectedDate and filter options
  const filteredRoznamcha = useMemo(() => {
    return allRoznamchaEntries.filter((item) => {
      if (selectedDate && item.entryDate !== selectedDate) return false;
      if (typeFilter === 'cash' && !item.isCash) return false;
      if (typeFilter === 'sales' && item.category !== 'sale') return false;
      if (typeFilter === 'purchases' && item.category !== 'purchase') return false;
      if (typeFilter === 'expenses' && item.category !== 'expense') return false;
      if (typeFilter === 'journal' && item.category !== 'journal') return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return item.accountTitle.toLowerCase().includes(q) ||
               item.narrationUrdu.includes(q) ||
               item.voucherNo.toLowerCase().includes(q);
      }
      return true;
    });
  }, [allRoznamchaEntries, selectedDate, typeFilter, searchQuery]);

  // Aggregate daily totals
  const totalJama = filteredRoznamcha.reduce((s, i) => s + i.creditAmount, 0);
  const totalNaam = filteredRoznamcha.reduce((s, i) => s + i.debitAmount, 0);

  // Cash In Hand calculation for selected day. JV rows already carry only
  // their cash effect in credit/debitAmount, so the category filter is
  // enough — the old accountTitle.includes('1010') check could never match
  // (titles carry names, not codes) and is gone.
  const cashInToday = filteredRoznamcha
    .filter(i => i.isCash && (i.category === 'cash_in' || i.category === 'journal'))
    .reduce((s, i) => s + i.creditAmount, 0);
  const cashOutToday = filteredRoznamcha
    .filter(i => i.isCash && (i.category === 'cash_out' || i.category === 'expense' || i.category === 'journal'))
    .reduce((s, i) => s + i.debitAmount, 0);

  // ---- Phase D derivations (pure functions in utils/reports.ts) ----------
  // P&L is derived from LIVE documents, not COA balances; COGS is the
  // latest-rate cost of the kg actually sold (computeFifoProfit inside
  // computePeriodPnL), mortality is the Dr 5040 JV total, and the
  // bills-based profit (sale − purchase bills) is shown alongside with
  // the difference = unsold-stock change, as in Reports tab 1.
  const pnlRange = pnlAllTime
    ? { startDate: '0000-01-01', endDate: '9999-12-31' }
    : periodRange(pnlPeriod);
  const pnl = computePeriodPnL(
    invoices, purchases, expenses, generalEntries, pnlRange.startDate, pnlRange.endDate
  );
  const cashRange = periodRange(cashPeriod);
  const cashFlow = computeCashFlowSummary(
    accounts,
    { invoices, receipts, purchases, expenses, generalEntries, parties },
    cashRange.startDate,
    cashRange.endDate
  );
  const trialBalance = computeTrialBalance(accounts);
  const accountingChecks = computeAccountingChecks({
    accounts, parties, invoices, receipts, purchases, expenses, generalEntries, inventory,
  });
  const checkByCode = new Map(accountingChecks.map((c) => [c.code, c]));
  const bs = computeBalanceSheet({
    accounts, parties, employees, inventory, invoices, purchases, generalEntries,
  });
  const opening = computeOpeningPosition({
    accounts, parties, employees, inventory, invoices, purchases, generalEntries,
  });
  // JV register rows (newest first), filtered by date range + search.
  const jvRows = [...generalEntries]
    .filter((g) => (!jvFrom || g.entryDate >= jvFrom) && (!jvTo || g.entryDate <= jvTo))
    .filter((g) => {
      const q = jvSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        g.entryNumber.toLowerCase().includes(q) ||
        (g.description || '').toLowerCase().includes(q) ||
        (g.descriptionUrdu || '').includes(q) ||
        (g.partyName || '').toLowerCase().includes(q) ||
        g.debitAccountCode.includes(q) ||
        g.creditAccountCode.includes(q)
      );
    })
    .sort((a, b) => b.entryDate.localeCompare(a.entryDate) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const accountLabel = (code: string, fallbackName: string) => {
    const acc = accounts.find((a) => a.code === code);
    return acc ? `${code} — ${acc.urduName || acc.name}` : `${code} — ${fallbackName}`;
  };
  const partyNameFor = (g: GeneralJournalEntry) =>
    g.partyName || parties.find((p) => p.id === g.partyId)?.urduName ||
    parties.find((p) => p.id === g.partyId)?.name || '—';

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <DollarSign className="w-6 h-6 text-emerald-600" />
            <span>{isUrdu ? 'روزنامچہ عمومی، روکڑ بہی و فنانشل اکاؤنٹس' : 'General Roznamcha Daybook & Double-Entry Accounts'}</span>
          </h2>
          <p className="text-xs text-slate-500">
            {isUrdu 
              ? 'پاکستانی روایتی اکاؤنٹنگ روزنامچہ: تمام یومیہ مالی سرگرمیاں، جنرل اینٹریز، جمع و بنام تقابلی میزان، اور روکڑ گلہ کاؤنٹ' 
              : 'Pakistan-standard Roznamcha Daybook: Complete daily activities feed, general journal entries, Jama/Naam reconciliation, and cash safe lock.'}
          </p>
        </div>

        {/* Sub Tabs & Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
            {[
              { id: 'roznamcha', labelEn: 'Roznamcha Daybook', labelUr: 'روزنامچہ بہی' },
              { id: 'chart', labelEn: 'Chart of Accounts', labelUr: 'کھاتہ جات لسٹ' },
              { id: 'trial_balance', labelEn: 'Trial Balance', labelUr: 'ٹرائل بیلنس' },
              { id: 'journal', labelEn: 'Journal Register', labelUr: 'جرنل رجسٹر' },
              { id: 'pnl', labelEn: 'Profit & Loss', labelUr: 'نفع و نقصان' },
              { id: 'balance_sheet', labelEn: 'Balance Sheet', labelUr: 'بیلنس شیٹ' },
              { id: 'cashflow', labelEn: 'Cash Flow', labelUr: 'کیش فلو خلاصہ' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id as any)}
                className={`px-3 py-1.5 rounded-lg font-bold transition ${
                  activeTab === t.id ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{isUrdu ? t.labelUr : t.labelEn}</span>
              </button>
            ))}
          </div>

          <button
            onClick={() => setIsJournalModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isUrdu ? '+ نئی جنرل اینٹری درج کریں' : '+ Add Journal Entry'}</span>
          </button>

          {currentRole === 'owner' && onCorrectCashBankBalances && onCapitalMove && (
            <>
              <button
                onClick={() => setCapitalTool('correct')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-md transition"
              >
                <span>{isUrdu ? 'نقد و بینک بیلنس درست کریں' : 'Correct Cash & Bank'}</span>
              </button>
              <button
                onClick={() => setCapitalTool('add')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-bold transition"
              >
                <span>{isUrdu ? 'سرمایہ شامل کریں (موری)' : 'Add Capital (Mori)'}</span>
              </button>
              <button
                onClick={() => setCapitalTool('withdraw')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 text-xs font-bold transition"
              >
                <span>{isUrdu ? 'سرمایہ نکالیں' : 'Withdraw Capital'}</span>
              </button>
            </>
          )}

          <button
            onClick={() => window.print()}
            className="flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition"
            title="Print Roznamcha Statement"
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isUrdu ? 'پرنٹ روزنامچہ' : 'Print'}</span>
          </button>
        </div>
      </div>

      {closingNotice && (
        <div className="p-3 bg-emerald-600 text-white rounded-xl text-xs font-medium flex items-center gap-2 animate-in fade-in shadow-md">
          <CheckCircle className="w-4 h-4" />
          <span>{closingNotice}</span>
        </div>
      )}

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

      {/* TAB 1: UPGRADED ROZNAMCHA DAYBOOK (پاکستانی روایتی روزنامچہ) */}
      {activeTab === 'roznamcha' && (
        <div className="space-y-6">
          {/* Daily Cash & Galla Summary Bar */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">
                {isUrdu ? 'سسٹم کا نقد بیلنس (System Cash)' : 'System Computed Cash'}
              </span>
              <p className="text-xl font-black text-slate-900 font-mono mt-1">
                Rs {dayClosing.systemCash.toLocaleString()}
              </p>
              <span className="text-[10px] text-slate-400 mt-0.5 block">
                {isUrdu ? 'سیلز، وصولیوں اور اخراجات کا نیٹ' : 'Net sales, receipts & expenses'}
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">
                {isUrdu ? 'گلہ میں اصل کیش کاؤنٹ' : 'Physical Cash Count'}
              </span>
              <div className="flex items-center gap-1.5 mt-1">
                <input
                  type="number"
                  value={physicalCash}
                  onChange={(e) => setPhysicalCash(parseFloat(e.target.value) || 0)}
                  disabled={dayClosing.isLocked && !isOwner}
                  className="w-full px-2.5 py-1 rounded-lg border border-slate-300 font-mono font-bold text-base text-slate-900"
                />
                <button
                  onClick={() => handleSaveRoznamcha(false)}
                  className="px-2 py-1 bg-slate-900 text-white rounded-lg text-xs font-bold whitespace-nowrap"
                  title="Update"
                >
                  {isUrdu ? 'محفوظ' : 'Save'}
                </button>
              </div>
              {dayClosing.date !== selectedDate && (
                <span className="text-[10px] text-amber-700 font-bold mt-1 block">
                  {isUrdu
                    ? `اس تاریخ کا کوئی اختتام محفوظ نہیں — گنتی 0 سے شروع`
                    : `No closing saved for ${selectedDate} — count starts at 0`}
                </span>
              )}
            </div>

            <div className={`p-4 rounded-2xl border shadow-sm ${
              variance === 0 
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950' 
                : variance > 0 
                ? 'bg-blue-50 border-blue-300 text-blue-950'
                : 'bg-rose-50 border-rose-300 text-rose-950'
            }`}>
              <span className="text-[11px] font-bold uppercase block">
                {isUrdu ? 'روکڑ فرق (Variance)' : 'Cash Variance'}
              </span>
              <p className="text-xl font-black font-mono mt-1">
                {variance >= 0 ? `+Rs ${variance.toLocaleString()}` : `-Rs ${Math.abs(variance).toLocaleString()}`}
              </p>
              <span className="text-[10px] font-bold block mt-0.5">
                {variance === 0 ? 'بیلنس برابر ہے' : variance > 0 ? 'کیش زیادہ ہے (Surplus)' : 'کیش کم ہے (Shortage)'}
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase">
                  {isUrdu ? 'دن لاک اسٹیٹس' : 'Day Lock Status'}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  dayClosing.isLocked ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {dayClosing.isLocked ? (isUrdu ? 'لاک ہے' : 'Locked') : (isUrdu ? 'کھلا ہے' : 'Open')}
                </span>
              </div>
              <button
                onClick={() => handleSaveRoznamcha(!dayClosing.isLocked)}
                className={`w-full py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition mt-2 ${
                  dayClosing.isLocked 
                    ? 'bg-amber-600 hover:bg-amber-700 text-white' 
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
              >
                {dayClosing.isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                <span>{dayClosing.isLocked ? (isUrdu ? 'دن کا لاک کھولیں' : 'Unlock Day') : (isUrdu ? 'دن مکمل و لاک کریں' : 'Lock Daily Roznamcha')}</span>
              </button>
            </div>
          </div>

          {/* Filter Toolbar for Roznamcha Activities */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-slate-700 whitespace-nowrap">
                {isUrdu ? 'تاریخ روزنامچہ:' : 'Roznamcha Date:'}
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800"
              />
              <button
                onClick={() => setSelectedDate(todayStr)}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold"
              >
                {isUrdu ? 'آج' : 'Today'}
              </button>
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs">
              {[
                { id: 'all', label: isUrdu ? 'تمام ایکٹیویٹیز' : 'All' },
                { id: 'cash', label: isUrdu ? 'صرف روکڑ کیش' : 'Cash Only' },
                { id: 'sales', label: isUrdu ? 'سیلز بلز' : 'Sales' },
                { id: 'purchases', label: isUrdu ? 'خریداریاں' : 'Purchases' },
                { id: 'expenses', label: isUrdu ? 'اخراجات' : 'Expenses' },
                { id: 'journal', label: isUrdu ? 'جنرل اینٹریز' : 'Journal Entries' },
              ].map((pill) => (
                <button
                  key={pill.id}
                  onClick={() => setTypeFilter(pill.id as any)}
                  className={`px-2.5 py-1 rounded-lg font-bold transition text-[11px] ${
                    typeFilter === pill.id ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative min-w-48">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isUrdu ? 'کھاتہ یا واؤچر تلاش کریں...' : 'Search entry or ref...'}
                className="w-full pl-8 pr-3 py-1 rounded-xl border border-slate-300 text-xs"
              />
            </div>
          </div>

          {/* MAIN ROZNAMCHA TABLE (روایتی روزنامچہ جدول) */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-emerald-600" />
                  <span>{isUrdu ? `روزنامچہ عمومی و روزمرہ بہی کھاتہ (تاریخ: ${selectedDate})` : `General Roznamcha Daybook for ${selectedDate}`}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  {isUrdu ? 'آمدن، وصولیاں، ادائیگیاں، اخراجات اور جنرل اینٹریز کا مکمل اندارج' : 'Chronological dual-sided record of all daily transactions.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold bg-slate-100 px-2.5 py-1 rounded-lg">
                  {filteredRoznamcha.length} {isUrdu ? 'اندراجات' : 'Records'}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse border border-slate-200">
                <thead className="bg-slate-100 text-slate-900 uppercase font-bold text-[11px]">
                  <tr className="border-b border-slate-300">
                    <th className="p-3 w-10 text-center border-r">{isUrdu ? 'شمار' : 'Sr'}</th>
                    <th className="p-3 w-24 border-r">{isUrdu ? 'وقت / واؤچر #' : 'Voucher #'}</th>
                    <th className="p-3 w-32 border-r">{isUrdu ? 'نوعیت اینٹری' : 'Category'}</th>
                    <th className="p-3 border-r">{isUrdu ? 'کھاتہ کا نام و تفصیل' : 'Account Title & Narration'}</th>
                    <th className="p-3 w-32 text-right border-r bg-rose-50 text-rose-950 font-extrabold">{isUrdu ? 'بنام / خرچ (Naam / Debit)' : 'Debit (Naam)'}</th>
                    <th className="p-3 w-32 text-right bg-emerald-50 text-emerald-950 font-extrabold">{isUrdu ? 'بہ جمع / آمدن (Jama / Credit)' : 'Credit (Jama)'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoznamcha.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-400">
                        {isUrdu 
                          ? `اس تاریخ (${selectedDate}) پر کوئی سرگرمی ریکارڈ نہیں ہے۔ آپ اوپر "+ نئی جنرل اینٹری درج کریں" پر کلک کر کے اینٹری ڈال سکتے ہیں۔` 
                          : `No activities recorded for ${selectedDate}.`}
                      </td>
                    </tr>
                  ) : (
                    filteredRoznamcha.map((item, idx) => (
                      <tr key={item.id} className="hover:bg-slate-50 transition">
                        <td className="p-3 text-center font-mono text-slate-400 border-r">{idx + 1}</td>
                        <td className="p-3 font-mono font-bold text-slate-900 border-r">
                          {item.voucherNo}
                          <span className="block text-[10px] text-slate-400 font-normal">{item.time}</span>
                        </td>
                        <td className="p-3 border-r">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            item.category === 'cash_in' 
                              ? 'bg-emerald-100 text-emerald-800' 
                              : item.category === 'cash_out' || item.category === 'expense'
                              ? 'bg-rose-100 text-rose-800'
                              : item.category === 'sale'
                              ? 'bg-blue-100 text-blue-800'
                              : item.category === 'purchase'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-purple-100 text-purple-800'
                          }`}>
                            {item.categoryLabelUrdu}
                          </span>
                        </td>
                        <td className="p-3 border-r">
                          <div className="font-bold text-slate-900">
                            {item.accountTitle}
                          </div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            {item.narrationUrdu}
                          </div>
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-rose-700 bg-rose-50/30 border-r">
                          {item.debitAmount > 0 ? `Rs ${item.debitAmount.toLocaleString()}` : '-'}
                        </td>
                        <td className="p-3 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                          {item.creditAmount > 0 ? `Rs ${item.creditAmount.toLocaleString()}` : '-'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-200 font-bold border-t-2 border-slate-400 text-slate-900">
                    <td colSpan={4} className="p-3 text-right border-r">
                      {isUrdu ? 'میزان کل (Grand Totals):' : 'Grand Totals:'}
                    </td>
                    <td className="p-3 text-right font-mono text-rose-900 font-black text-sm bg-rose-100/60 border-r">
                      Rs {totalNaam.toLocaleString()}
                    </td>
                    <td className="p-3 text-right font-mono text-emerald-900 font-black text-sm bg-emerald-100/60">
                      Rs {totalJama.toLocaleString()}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Roznamcha Print & Audit Footnote */}
            <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between text-xs text-slate-500">
              <div>
                <span>{isUrdu ? 'دستخط منشی / اکاؤنٹنٹ: _________________' : 'Accountant Signature: _________________'}</span>
              </div>
              <div>
                <span>{isUrdu ? 'دستخط مالک / کیشئر: _________________' : 'Owner / Cashier Signature: _________________'}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CHART OF ACCOUNTS (Phase D: category subtotals, normal
          balance, derived-vs-COA badges, opening-position explainer) */}
      {activeTab === 'chart' && (
        <div className="space-y-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {isUrdu ? 'پاکستان چارٹ آف اکاؤنٹس (Chart of Accounts)' : 'Chart of Accounts'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isUrdu
                  ? 'افتتاحی بیلنس ایک بار درج کریں — نقد، بینک، ادھار، واجبات جیسا گنا گیا۔ تبدیلی کے بعد محفوظ کریں۔ نیا کھاتہ بنانا/حذف کرنا ابھی دستیاب نہیں (مستقبل میں)۔'
                  : 'Set opening balances once — cash, bank, receivables, payables as counted. Press Save after editing. Creating/deleting accounts is not available yet (future).'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <PrintCsvButtons
                isUrdu={isUrdu}
                onCsv={() =>
                  downloadCsv(
                    `Chart_of_Accounts_${todayStr}.csv`,
                    ['Code', 'Account', 'Urdu Name', 'Category', 'Normal Balance', 'Balance (PKR)', 'Derived (PKR)', 'Difference (PKR)'],
                    trialBalance.rows.map((r) => {
                      const chk = checkByCode.get(r.code);
                      return [
                        r.code, r.name, r.urduName, r.category,
                        r.normalBalance === 'debit' ? 'Debit' : 'Credit',
                        r.balance,
                        chk ? chk.derivedBalance : '',
                        chk ? chk.difference : '',
                      ];
                    })
                  )
                }
              />
              <button
                onClick={handleSaveBalances}
                disabled={!hasBalanceEdits}
                className={`px-4 py-2 rounded-xl text-xs font-bold shadow-sm transition ${
                  hasBalanceEdits
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                }`}
              >
                {isUrdu ? 'بیلنس محفوظ کریں' : 'Save Balances'}
                {hasBalanceEdits && (
                  <span className="ml-1.5 text-[10px] bg-white/25 px-1.5 py-0.5 rounded-full">
                    {isUrdu ? 'غیر محفوظ تبدیلیاں' : 'unsaved changes'}
                  </span>
                )}
              </button>
            </div>
          </div>
          {accounts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
              {isUrdu
                ? 'ابھی کوئی کھاتہ نہیں — اگلی ریفریش پر کھاتے خود بخود بن جائیں گے۔'
                : 'No accounts yet — they are created automatically on the next refresh.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left text-slate-700 border-collapse">
                <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[11px]">
                  <tr>
                    <th className="p-3 border-b">{isUrdu ? 'کوڈ' : 'Code'}</th>
                    <th className="p-3 border-b">{isUrdu ? 'اکاؤنٹ کا نام' : 'Account Name'}</th>
                    <th className="p-3 border-b">{isUrdu ? 'معمول بیلنس' : 'Normal Balance'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'دستاویزات سے اخذ شدہ' : 'Derived from Records'}</th>
                    <th className="p-3 border-b text-right">{isUrdu ? 'بیلنس (روپے)' : 'Balance (PKR)'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {trialBalance.groups.map((group) => (
                    <React.Fragment key={group.category}>
                      <tr className="bg-emerald-50">
                        <td colSpan={5} className="p-2 font-black text-emerald-900">
                          {group.category === 'asset' ? (isUrdu ? 'اثاثہ جات (Assets)' : 'Assets')
                            : group.category === 'liability' ? (isUrdu ? 'واجبات (Liabilities)' : 'Liabilities')
                            : group.category === 'equity' ? (isUrdu ? 'سرمایہ (Equity)' : 'Equity')
                            : group.category === 'revenue' ? (isUrdu ? 'آمدنی (Revenue)' : 'Revenue')
                            : (isUrdu ? 'اخراجات (Expenses)' : 'Expenses')}
                        </td>
                      </tr>
                      {group.rows.map((row) => {
                        const acc = accounts.find((a) => a.code === row.code)!;
                        const chk = checkByCode.get(row.code);
                        return (
                          <tr key={row.code} className="hover:bg-slate-50">
                            <td className="p-3 font-mono font-bold text-slate-900">{row.code}</td>
                            <td className="p-3 font-medium">
                              <span>{row.name}</span>
                              <span className="font-urdu text-emerald-800 mr-2 text-[13px]"> ({row.urduName})</span>
                              {row.flipped && (
                                <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                  {isUrdu ? 'الٹی طرف بیلنس' : 'opposite-side balance'}
                                </span>
                              )}
                            </td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${row.normalBalance === 'debit' ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                {row.normalBalance === 'debit' ? (isUrdu ? 'ڈیبٹ (بنام)' : 'Debit') : (isUrdu ? 'کریڈٹ (بہ جمع)' : 'Credit')}
                              </span>
                            </td>
                            <td className="p-3 text-right font-mono">
                              {chk ? (
                                <span>
                                  {rsSigned(chk.derivedBalance)}
                                  <span className={`block text-[10px] font-bold ${chk.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
                                    {chk.ok
                                      ? (isUrdu ? '✓ کھاتے سے ملتا ہے' : '✓ matches COA')
                                      : `${isUrdu ? 'فرق' : 'diff'} ${rsSigned(chk.difference)}`}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                            <td className="p-3 text-right">
                              <input
                                type="number"
                                value={editedBalances[acc.code] ?? acc.balance}
                                onChange={(e) => setEditedBalances((prev) => ({
                                  ...prev,
                                  [acc.code]: parseFloat(e.target.value) || 0,
                                }))}
                                className={`w-32 px-2 py-1 rounded-lg border text-right font-mono font-bold text-slate-900 ${
                                  editedBalances[acc.code] !== undefined
                                    ? 'border-amber-400 bg-amber-50'
                                    : 'border-slate-300'
                                }`}
                                aria-label={`Balance for ${acc.name}`}
                              />
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="bg-slate-50 font-bold text-slate-900">
                        <td colSpan={4} className="p-2 text-right">
                          {isUrdu ? 'ذیلی میزان:' : 'Subtotal:'}
                        </td>
                        <td className="p-2 text-right font-mono">
                          {rsSigned(group.rows.reduce((s, r) => s + r.balance, 0))}
                        </td>
                      </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Opening balances explainer + position summary (read-only) */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            {isUrdu ? 'ابتدائی بیلنس — رہنمائی و خلاصہ' : 'Opening Balances — Guide & Summary'}
          </h3>
          <div className="text-xs text-slate-600 space-y-1.5 leading-relaxed">
            <p>
              {isUrdu
                ? 'ابتدائی بیلنس چار جگہ درج ہوتے ہیں اور چاروں کا آپس میں ملنا ضروری ہے: (1) ہر گاہک/سپلائر کا ابتدائی بیلنس اس کے کھاتے میں، (2) نقد/بینک/سرمایہ اوپر والے چارٹ میں، (3) مرغ اسٹاک (BR-LIVE کلو)، (4) کوئیک سیٹ اپ میں ابتدائی کیش۔'
                : 'Opening balances live in four places and all four must agree: (1) each customer/supplier opening balance in their khata, (2) cash/bank/capital in the chart above, (3) bird stock (BR-LIVE kg), (4) opening cash in quick setup.'}
            </p>
            <p>
              {isUrdu
                ? 'اہم: گاہک/سپلائر کے ابتدائی بیلنس خود بخود 1050/2010 میں درج نہیں ہوتے، اس لیے ٹرائل بیلنس کا فرق اکثر یہی ابتدائی رقوم ہوتی ہیں۔ نیچے کا خلاصہ صرف پڑھنے کے لیے ہے — یہاں سے کوئی تبدیلی محفوظ نہیں ہوتی۔ نقد/بینک موجودہ بیلنس ہیں (ابتداء کے بعد کی تجارت سمیت)، اس لیے فرق میں محفوظ منافع بھی شامل ہے۔'
                : 'Important: party opening balances do not post to 1050/2010 automatically, so the trial-balance difference is often exactly those opening amounts. The summary below is read-only. Cash/bank are current balances (including trading since opening), so the difference also contains retained profit.'}
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <div className="flex justify-between"><span>{isUrdu ? 'گاہکوں کا ابتدائی ادھار' : 'Customer opening udhaar'}</span><span className="font-mono font-bold">{rs(opening.customerOpeningReceivables)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'گاہکوں کو ابتدائی دینا ہے' : 'Customer opening payable'}</span><span className="font-mono font-bold">{rs(opening.customerOpeningAdvances)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'سپلائرز کا ابتدائی دینا' : 'Supplier opening payables'}</span><span className="font-mono font-bold">{rs(opening.supplierOpeningPayables)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'سپلائرز سے ابتدائی لینا ہے' : 'Supplier opening receivable'}</span><span className="font-mono font-bold">{rs(opening.supplierOpeningAdvances)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'اسٹاک (سافٹ ویئر ریکارڈ کے مطابق)' : 'Stock (per software record)'}</span><span className="font-mono font-bold">{opening.stockKg.toLocaleString()} kg · {rs(opening.stockValue)}</span></div>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between"><span>{isUrdu ? 'نقد+بینک+والٹ (1010–1040)' : 'Cash+bank+wallets (1010–1040)'}</span><span className="font-mono font-bold">{rsSigned(opening.cashBankWallets)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'بقایا جات کھاتہ (1050)' : 'Receivables COA (1050)'}</span><span className="font-mono font-bold">{rsSigned(opening.coaReceivables)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'واجبات کھاتہ (2010)' : 'Payables COA (2010)'}</span><span className="font-mono font-bold">{rsSigned(opening.coaPayables)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'مالک کا سرمایہ (3010)' : 'Owner capital (3010)'}</span><span className="font-mono font-bold">{rsSigned(opening.ownerCapital)}</span></div>
              <div className="flex justify-between border-t pt-1.5"><span>{isUrdu ? 'ابتدائی اثاثے (خلاصہ)' : 'Opening assets (summary)'}</span><span className="font-mono font-bold">{rsSigned(opening.openingAssets)}</span></div>
              <div className="flex justify-between"><span>{isUrdu ? 'ابتدائی واجبات (خلاصہ)' : 'Opening liabilities (summary)'}</span><span className="font-mono font-bold">{rsSigned(opening.openingLiabilities)}</span></div>
              <div className={`flex justify-between rounded-lg px-2 py-1.5 font-black ${opening.difference === 0 ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
                <span>{isUrdu ? 'فرق (اثاثے − واجبات − سرمایہ)' : 'Difference (assets − liabilities − capital)'}</span>
                <span className="font-mono">{rsSigned(opening.difference)}</span>
              </div>
            </div>
          </div>
        </div>
        </div>
      )}

      {/* TAB: TRIAL BALANCE + INTEGRITY CHECKS (Phase D) */}
      {activeTab === 'trial_balance' && (
        <div className="space-y-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {isUrdu ? 'ٹرائل بیلنس (Trial Balance)' : 'Trial Balance'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isUrdu
                    ? 'تمام کھاتے معمول بیلنس کی طرف؛ منفی بیلنس الٹی طرف دکھایا گیا ہے۔ فرق چھپایا نہیں گیا — نیچے جانچ پینل وجہ بتاتا ہے۔'
                    : 'Every account on its normal-balance side; negative balances flip side. The difference is shown honestly — the checks panel below explains it.'}
                </p>
              </div>
              <PrintCsvButtons
                isUrdu={isUrdu}
                onCsv={() =>
                  downloadCsv(
                    `Trial_Balance_${todayStr}.csv`,
                    ['Code', 'Account', 'Urdu Name', 'Category', 'Normal Balance', 'Debit (PKR)', 'Credit (PKR)'],
                    [
                      ...trialBalance.rows.map((r) => [
                        r.code, r.name, r.urduName, r.category,
                        r.normalBalance === 'debit' ? 'Debit' : 'Credit',
                        r.debit || '', r.credit || '',
                      ]),
                      ['', 'TOTAL', '', '', '', trialBalance.totalDebit, trialBalance.totalCredit],
                      ['', 'DIFFERENCE (Dr-Cr)', '', '', '', trialBalance.difference, ''],
                    ]
                  )
                }
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse border border-slate-200">
                <thead className="bg-slate-100 font-bold text-[11px] uppercase">
                  <tr>
                    <th className="p-2.5 border-r">{isUrdu ? 'کوڈ' : 'Code'}</th>
                    <th className="p-2.5 border-r">{isUrdu ? 'کھاتہ' : 'Account'}</th>
                    <th className="p-2.5 border-r text-right bg-rose-50 text-rose-950">{isUrdu ? 'ڈیبٹ / بنام (Dr)' : 'Debit (Dr)'}</th>
                    <th className="p-2.5 text-right bg-emerald-50 text-emerald-950">{isUrdu ? 'کریڈٹ / بہ جمع (Cr)' : 'Credit (Cr)'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {trialBalance.groups.map((group) => (
                    <React.Fragment key={group.category}>
                      <tr className="bg-emerald-50">
                        <td colSpan={4} className="p-2 font-black text-emerald-900">
                          {group.category === 'asset' ? (isUrdu ? 'اثاثہ جات (Assets)' : 'Assets')
                            : group.category === 'liability' ? (isUrdu ? 'واجبات (Liabilities)' : 'Liabilities')
                            : group.category === 'equity' ? (isUrdu ? 'سرمایہ (Equity)' : 'Equity')
                            : group.category === 'revenue' ? (isUrdu ? 'آمدنی (Revenue)' : 'Revenue')
                            : (isUrdu ? 'اخراجات (Expenses)' : 'Expenses')}
                        </td>
                      </tr>
                      {group.rows.map((r) => (
                        <tr key={r.code} className="hover:bg-slate-50">
                          <td className="p-2.5 font-mono font-bold border-r">{r.code}</td>
                          <td className="p-2.5 border-r">
                            <span className="font-medium">{r.name}</span>
                            <span className="font-urdu text-emerald-800 mr-2"> ({r.urduName})</span>
                            {r.flipped && (
                              <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                {isUrdu ? 'الٹی طرف' : 'flipped'}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 text-right font-mono font-bold text-rose-700 border-r">
                            {r.debit > 0 ? rs(r.debit) : '—'}
                          </td>
                          <td className="p-2.5 text-right font-mono font-bold text-emerald-700">
                            {r.credit > 0 ? rs(r.credit) : '—'}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold">
                        <td colSpan={2} className="p-2 text-right border-r">{isUrdu ? 'ذیلی میزان:' : 'Subtotal:'}</td>
                        <td className="p-2 text-right font-mono border-r">{rs(group.debitTotal)}</td>
                        <td className="p-2 text-right font-mono">{rs(group.creditTotal)}</td>
                      </tr>
                    </React.Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-200 font-black border-t-2 border-slate-400">
                    <td colSpan={2} className="p-3 text-right border-r">{isUrdu ? 'کل میزان:' : 'Grand Total:'}</td>
                    <td className="p-3 text-right font-mono border-r">{rs(trialBalance.totalDebit)}</td>
                    <td className="p-3 text-right font-mono">{rs(trialBalance.totalCredit)}</td>
                  </tr>
                  <tr className={trialBalance.balanced ? 'bg-emerald-100 font-black text-emerald-950' : 'bg-amber-100 font-black text-amber-950'}>
                    <td colSpan={2} className="p-3 text-right border-r">
                      {trialBalance.balanced
                        ? (isUrdu ? '✓ ٹرائل بیلنس برابر ہے' : '✓ Trial balance agrees')
                        : (isUrdu ? 'فرق (ڈیبٹ − کریڈٹ) — وجہ نیچے جانچ میں دیکھیں:' : 'Difference (Dr − Cr) — see checks below:')}
                    </td>
                    <td colSpan={2} className="p-3 text-right font-mono">{rsSigned(trialBalance.difference)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Integrity checks */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">
                {isUrdu ? 'کھاتوں کی جانچ (Integrity Checks)' : 'Integrity Checks'}
                <span className="mr-2 text-[11px] font-bold text-slate-500">
                  {accountingChecks.filter((c) => c.ok).length}/{accountingChecks.length} {isUrdu ? 'درست' : 'OK'}
                </span>
              </h3>
              <PrintCsvButtons
                isUrdu={isUrdu}
                onCsv={() =>
                  downloadCsv(
                    `Accounting_Checks_${todayStr}.csv`,
                    ['Code', 'Check', 'COA Balance (PKR)', 'Derived (PKR)', 'Difference (PKR)', 'Status'],
                    accountingChecks.map((c) => [
                      c.code, c.titleEn, c.coaBalance, c.derivedBalance, c.difference,
                      c.ok ? 'OK' : 'DIFFERENCE',
                    ])
                  )
                }
              />
            </div>
            <div className="space-y-2">
              {accountingChecks.map((c) => (
                <div
                  key={c.id}
                  className={`p-3 rounded-xl border text-xs ${c.ok ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black text-slate-900">
                      {c.ok ? '✓' : '✗'} {isUrdu ? c.titleUr : c.titleEn}
                    </span>
                    <span className="font-mono font-bold">
                      {isUrdu ? 'کھاتہ' : 'COA'} {rsSigned(c.coaBalance)} · {isUrdu ? 'اخذ شدہ' : 'Derived'} {rsSigned(c.derivedBalance)}
                      {!c.ok && <span className="text-amber-800"> · {isUrdu ? 'فرق' : 'Diff'} {rsSigned(c.difference)}</span>}
                    </span>
                  </div>
                  <p className="text-slate-600 mt-1">{isUrdu ? c.detailUr : c.detailEn}</p>
                  {!c.ok && (
                    <p className="text-amber-900 mt-1">
                      <span className="font-bold">{isUrdu ? 'ممکنہ وجہ: ' : 'Likely cause: '}</span>
                      {isUrdu ? c.causeUr : c.causeEn}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: JOURNAL REGISTER (Phase D) */}
      {activeTab === 'journal' && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-black text-slate-900">
                {isUrdu ? 'جرنل رجسٹر (Journal Register)' : 'Journal Register'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isUrdu
                  ? 'تمام جنرل اینٹریز — حذف کرنے سے کھاتہ اور منسلک پارٹی بیلنس دونوں الٹ جاتے ہیں۔'
                  : 'All general journal entries — deleting reverses the COA and the linked party balance.'}
              </p>
            </div>
            <PrintCsvButtons
              isUrdu={isUrdu}
              onCsv={() =>
                downloadCsv(
                  `Journal_Register_${jvFrom || 'all'}_${jvTo || todayStr}.csv`,
                  ['Entry No', 'Date', 'Debit Account', 'Credit Account', 'Amount (PKR)', 'Party', 'Narration'],
                  jvRows.map((g) => [
                    g.entryNumber, g.entryDate,
                    accountLabel(g.debitAccountCode, g.debitAccountName),
                    accountLabel(g.creditAccountCode, g.creditAccountName),
                    Math.round(g.amount), partyNameFor(g),
                    g.descriptionUrdu || g.description,
                  ])
                )
              }
            />
          </div>
          <div className="no-print flex flex-wrap items-center gap-2 text-xs">
            <label className="font-bold text-slate-700">{isUrdu ? 'سے:' : 'From:'}</label>
            <input type="date" value={jvFrom} onChange={(e) => setJvFrom(e.target.value)}
              className="px-2 py-1.5 rounded-lg border border-slate-300" />
            <label className="font-bold text-slate-700">{isUrdu ? 'تک:' : 'To:'}</label>
            <input type="date" value={jvTo} onChange={(e) => setJvTo(e.target.value)}
              className="px-2 py-1.5 rounded-lg border border-slate-300" />
            {(jvFrom || jvTo) && (
              <button onClick={() => { setJvFrom(''); setJvTo(''); }}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg font-bold">
                {isUrdu ? 'تمام مدت' : 'All dates'}
              </button>
            )}
            <div className="relative min-w-48">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input type="text" value={jvSearch} onChange={(e) => setJvSearch(e.target.value)}
                placeholder={isUrdu ? 'اینٹری، پارٹی یا تفصیل تلاش کریں...' : 'Search entry, party, narration...'}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300" />
            </div>
            <span className="font-mono font-bold bg-slate-100 px-2.5 py-1 rounded-lg">
              {jvRows.length} {isUrdu ? 'اندراجات' : 'entries'} · {rs(jvRows.reduce((s, g) => s + g.amount, 0))}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse border border-slate-200">
              <thead className="bg-slate-100 font-bold text-[11px] uppercase">
                <tr>
                  <th className="p-2.5 border-r">{isUrdu ? 'اینٹری #' : 'Entry #'}</th>
                  <th className="p-2.5 border-r">{isUrdu ? 'تاریخ' : 'Date'}</th>
                  <th className="p-2.5 border-r bg-rose-50 text-rose-950">{isUrdu ? 'بنام کھاتہ (Dr)' : 'Debit Account'}</th>
                  <th className="p-2.5 border-r bg-emerald-50 text-emerald-950">{isUrdu ? 'بہ جمع کھاتہ (Cr)' : 'Credit Account'}</th>
                  <th className="p-2.5 border-r text-right">{isUrdu ? 'رقم' : 'Amount'}</th>
                  <th className="p-2.5 border-r">{isUrdu ? 'پارٹی' : 'Party'}</th>
                  <th className="p-2.5 border-r">{isUrdu ? 'تفصیل' : 'Narration'}</th>
                  <th className="p-2.5 no-print">{isUrdu ? 'عمل' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jvRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400">
                      {isUrdu ? 'اس مدت میں کوئی جنرل اینٹری نہیں۔' : 'No journal entries in this range.'}
                    </td>
                  </tr>
                ) : (
                  jvRows.map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50">
                      <td className="p-2.5 font-mono font-bold border-r">{g.entryNumber}</td>
                      <td className="p-2.5 font-mono border-r">{g.entryDate}</td>
                      <td className="p-2.5 border-r">{accountLabel(g.debitAccountCode, g.debitAccountName)}</td>
                      <td className="p-2.5 border-r">{accountLabel(g.creditAccountCode, g.creditAccountName)}</td>
                      <td className="p-2.5 text-right font-mono font-bold border-r">{rs(g.amount)}</td>
                      <td className="p-2.5 border-r">{partyNameFor(g)}</td>
                      <td className="p-2.5 border-r">
                        {g.descriptionUrdu || g.description}
                        {g.refNo && <span className="block text-[10px] text-slate-400 font-mono">{g.refNo}</span>}
                      </td>
                      <td className="p-2.5 no-print">
                        {onDeleteGeneralEntry && (
                          <button
                            onClick={() => {
                              const msg = isUrdu
                                ? `اینٹری ${g.entryNumber} حذف کریں؟ کھاتہ بیلنس اور منسلک پارٹی بیلنس الٹ جائیں گے۔`
                                : `Delete entry ${g.entryNumber}? COA and linked party balances will be reversed.`;
                              if (window.confirm(msg)) onDeleteGeneralEntry(g.id);
                            }}
                            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold"
                            title={isUrdu ? 'حذف کریں' : 'Delete'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {isUrdu ? 'حذف' : 'Delete'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PROFIT & LOSS STATEMENT (Phase D: period selector) */}
      {activeTab === 'pnl' && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4 max-w-3xl mx-auto">
          <div className="border-b pb-3 text-center space-y-2">
            <h3 className="text-lg font-black text-slate-900">
              {isUrdu ? 'گوشوارہ نفع و نقصان (Profit & Loss Statement)' : 'Profit & Loss Statement'}
            </h3>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                onClick={() => setPnlAllTime(true)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition ${
                  pnlAllTime
                    ? 'bg-emerald-600 text-white shadow'
                    : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200'
                }`}
              >
                {isUrdu ? 'تمام مدت' : 'All time'}
              </button>
              <div className={pnlAllTime ? 'opacity-50' : ''}>
              <PeriodSelector
                value={pnlPeriod}
                onChange={(next) => { setPnlPeriod(next); setPnlAllTime(false); }}
                language={language}
              />
              </div>
              <PrintCsvButtons
                isUrdu={isUrdu}
                onCsv={() =>
                  downloadCsv(
                    `Profit_Loss_${pnlAllTime ? 'all' : `${pnlRange.startDate}_${pnlRange.endDate}`}.csv`,
                    ['Line', 'Amount (PKR)'],
                    [
                      ['Revenue', pnl.revenue],
                      ['COGS (kg sold)', pnl.cogs],
                      ['Gross profit', pnl.grossProfit],
                      ...pnl.expenseHeads.map((h) => [h.nameEn, -h.amount] as (string | number)[]),
                      ['Mortality & weight loss', -pnl.mortality],
                      ['Net profit', pnl.netProfit],
                      ['Purchase bills (period)', pnl.purchaseBills],
                      ['Bills-based net profit', pnl.billsNetProfit],
                      ['Difference (unsold stock change)', pnl.billsDifference],
                    ]
                  )
                }
              />
            </div>
            <span className="block text-xs text-slate-500 font-mono">
              {pnlAllTime
                ? (isUrdu ? 'لائیو انوائسز، خریداریوں اور اخراجات سے — تمام ریکارڈ شدہ مدت' : 'From live invoices, purchases & expenses — all recorded')
                : `${pnlRange.startDate} → ${pnlRange.endDate}`}
              {pnl.isEstimate && (
                <span className="block text-amber-700 font-bold">
                  {isUrdu
                    ? `⚠ ${pnl.estimatedKg.toLocaleString()} کلو کی لاگت تخمینہ ہے (خریداری ریکارڈ نہیں، منڈی ریٹ استعمال ہوا)`
                    : `⚠ ${pnl.estimatedKg.toLocaleString()} kg costed at mandi proxy (no purchase on record) — estimate`}
                </span>
              )}
            </span>
          </div>

          <div className="space-y-1 text-xs divide-y divide-slate-100">
            <div className="flex justify-between py-2 text-sm font-bold text-slate-900">
              <span>{isUrdu ? 'آمدنی / مرغ فروخت (Revenue)' : 'Total Revenue (Chicken Sales):'}
                <span className="block text-[10px] text-slate-400 font-normal">{pnl.soldKg.toLocaleString()} kg</span>
              </span>
              <span className="font-mono text-emerald-700">{rs(pnl.revenue)}</span>
            </div>
            <div className="flex justify-between py-2 text-slate-600">
              <span>{isUrdu ? 'منفی: بکے ہوئے مال کی لاگت (COGS):' : 'Less: Cost of Birds Sold (COGS):'}</span>
              <span className="font-mono text-rose-700">- {rs(pnl.cogs)}</span>
            </div>
            <div className="flex justify-between py-2 font-bold bg-slate-50 px-2 rounded-lg">
              <span>{isUrdu ? 'خام نفع (Gross Profit):' : 'Gross Profit:'}
                <span className="text-[10px] text-slate-400 font-normal"> ({pnl.grossMarginPct.toFixed(1)}%)</span>
              </span>
              <span className="font-mono text-emerald-800">{rsSigned(pnl.grossProfit)}</span>
            </div>
            {pnl.expenseHeads.map((h) => (
              <div key={h.category} className="flex justify-between py-1.5 text-slate-600">
                <span>{isUrdu ? h.nameUr : h.nameEn}{h.count > 0 && <span className="text-[10px] text-slate-400"> ({h.count})</span>}</span>
                <span className="font-mono">- {rs(h.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between py-2 text-slate-600">
              <span>{isUrdu ? 'اموات و وزن کمی (Mortality & Weight Loss):' : 'Mortality & Weight Loss:'}</span>
              <span className="font-mono">- {rs(pnl.mortality)}</span>
            </div>
            <div className="flex justify-between py-3 text-base font-black bg-emerald-50 px-3 rounded-xl border border-emerald-200 text-emerald-950">
              <span>{isUrdu ? 'خالص منافع (Net Profit):' : 'Net Profit:'}</span>
              <span className="font-mono text-emerald-700">{rsSigned(pnl.netProfit)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-900 text-white flex items-center justify-between">
              <span>{isUrdu ? 'فی کلو منافع:' : 'Profit / kg:'}</span>
              <span className="font-mono font-bold text-emerald-400">{rsSigned(pnl.profitPerKg)} / kg</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-900 text-white flex items-center justify-between">
              <span>{isUrdu ? 'منافع مارجن:' : 'Net margin:'}</span>
              <span className="font-mono font-bold text-emerald-400">{pnl.marginPct.toFixed(1)}%</span>
            </div>
          </div>

          {/* Bills-based profit alongside (client's daily check) */}
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1.5">
            <div className="font-black text-amber-950">
              {isUrdu ? 'بلز کی بنیاد پر منافع (فروخت − خریداری بلز)' : 'Bills-based profit (sale − purchase bills)'}
            </div>
            <div className="flex justify-between"><span>{isUrdu ? 'مدت کی خریداری بلز:' : 'Purchase bills in period:'}</span><span className="font-mono font-bold">{rs(pnl.purchaseBills)}</span></div>
            <div className="flex justify-between"><span>{isUrdu ? 'بلز بنیاد خام منافع:' : 'Bills-based gross:'}</span><span className="font-mono font-bold">{rsSigned(pnl.billsGrossProfit)}</span></div>
            <div className="flex justify-between"><span>{isUrdu ? 'بلز بنیاد خالص منافع (اخراجات و اموات کے بعد):' : 'Bills-based net (after expenses & mortality):'}</span><span className="font-mono font-bold">{rsSigned(pnl.billsNetProfit)}</span></div>
            <div className="flex justify-between border-t border-amber-200 pt-1.5">
              <span>{isUrdu ? 'فرق = نہ بکے اسٹاک کی مالیت میں تبدیلی:' : 'Difference = unsold-stock value change:'}</span>
              <span className="font-mono font-black">{rsSigned(pnl.billsDifference)}</span>
            </div>
            <p className="text-amber-900">
              {isUrdu
                ? 'مال خریدا مگر نہ بکا تو بلز والا منافع کم دکھتا ہے؛ پرانے اسٹاک سے بکا تو زیادہ۔ اصل منافع اوپر والا ہے۔'
                : 'Bought-but-unsold stock understates bills profit; selling old stock overstates it. The net profit above is the true figure.'}
            </p>
          </div>
        </div>
      )}

      {/* TAB 4: BALANCE SHEET (Phase D: advances classified correctly,
          staff advances as asset, paisa-circle tie-in) */}
      {activeTab === 'balance_sheet' && (
        <div className="space-y-3 max-w-4xl mx-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-black text-slate-900">
              {isUrdu ? 'بیلنس شیٹ (Balance Sheet)' : 'Balance Sheet'}
              <span className="block text-[11px] font-normal text-slate-500">
                {isUrdu ? `تاریخ: ${todayStr} — لائیو ریکارڈ سے` : `As of ${todayStr} — from live records`}
              </span>
            </h3>
            <PrintCsvButtons
              isUrdu={isUrdu}
              onCsv={() =>
                downloadCsv(
                  `Balance_Sheet_${todayStr}.csv`,
                  ['Section', 'Line', 'Amount (PKR)'],
                  [
                    ['Assets', 'Cash in hand (1010)', bs.cashInHand],
                    ['Assets', 'Bank (1020)', bs.bankBalance],
                    ['Assets', 'Wallets (1030+1040)', bs.walletsBalance],
                    ['Assets', 'Customer udhaar', bs.receivables],
                    ['Assets', 'Receivable from suppliers', bs.supplierAdvances],
                    ['Assets', 'Staff loans receivable', bs.staffAdvances],
                    ['Assets', `Bird stock ${bs.stockKg} kg`, bs.stockValue],
                    ['Assets', 'TOTAL ASSETS', bs.totalAssets],
                    ['Liabilities', 'Supplier payables', bs.supplierPayables],
                    ['Liabilities', 'Payable to customers', bs.customerAdvances],
                    ['Liabilities', 'Staff payable', bs.staffPayable],
                    ['Liabilities', 'TOTAL LIABILITIES', bs.totalLiabilities],
                    ['Equity', 'Owner capital (3010)', bs.ownerCapital],
                    ['Equity', 'Retained earnings (balancing figure)', bs.retainedEarnings],
                    ['Equity', 'TOTAL LIABILITIES + EQUITY', bs.totalLiabilitiesEquity],
                  ]
                )
              }
            />
          </div>
          {accounts.length === 0 && (
            <div className="p-4 text-center text-xs text-slate-500 bg-white rounded-2xl border border-slate-200 shadow-sm">
              {isUrdu
                ? 'ابھی کوئی کھاتہ نہیں — اعداد تب ظاہر ہوں گے جب چارٹ آف اکاؤنٹس بن جائے۔'
                : 'No accounts on record yet — figures will appear once the chart of accounts is set up.'}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Assets */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <h4 className="text-sm font-bold border-b pb-2 text-emerald-800">
                {isUrdu ? 'اثاثہ جات (Assets)' : 'Assets'}
              </h4>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between"><span>{isUrdu ? 'نقد گلہ' : 'Cash in Hand'} · 1010</span><span className="font-mono font-bold">{rsSigned(bs.cashInHand)}</span></div>
                <div className="flex justify-between"><span>{isUrdu ? 'بینک بیلنس' : 'Bank'} · 1020</span><span className="font-mono font-bold">{rsSigned(bs.bankBalance)}</span></div>
                <div className="flex justify-between"><span>{isUrdu ? 'جاز کیش / ایزی پیسہ' : 'Wallets'} · 1030+1040</span><span className="font-mono font-bold">{rsSigned(bs.walletsBalance)}</span></div>
                {bs.otherBankBalance !== 0 && (
                  <div className="flex justify-between"><span>{isUrdu ? 'دیگر بینک کھاتے' : 'Other bank accounts'} · 112x</span><span className="font-mono font-bold">{rsSigned(bs.otherBankBalance)}</span></div>
                )}
                <div className="flex justify-between"><span>{isUrdu ? 'گاہکوں کا ادھار بقایا' : 'Customer Udhaar'}</span><span className="font-mono font-bold">{rs(bs.receivables)}</span></div>
                <div className="flex justify-between"><span>{isUrdu ? 'منڈی والوں سے لینا ہے' : 'Receivable from Suppliers'}</span><span className="font-mono font-bold">{rs(bs.supplierAdvances)}</span></div>
                <div className="flex justify-between">
                  <span>{isUrdu ? 'ملازمین سے لینا ہے (قرض)' : 'Staff Loans Receivable'}
                    {!employees && <span className="block text-[10px] text-slate-400 font-normal">employee data not loaded</span>}
                  </span>
                  <span className="font-mono font-bold">{rs(bs.staffAdvances)}</span>
                </div>
                <div className="flex justify-between">
                  <span>
                    {isUrdu ? 'مرغ اسٹاک' : 'Farm Bird Stock'}
                    <span className="block text-[10px] text-slate-400 font-normal">
                      {bs.stockKg.toLocaleString()} kg BR-LIVE
                      {bs.stockRatePerKg > 0
                        ? ` @ ${rs(Math.round(bs.stockRatePerKg * 40))}/40kg (${isUrdu ? 'خریداری لاگت' : 'purchase cost'})`
                        : ` — ${isUrdu ? 'خریداری ریٹ ریکارڈ نہیں، مالیت 0' : 'no purchase cost on record, valued at 0'}`}
                      <span className="block">{isUrdu ? 'سافٹ ویئر ریکارڈ کے مطابق' : 'Per software record'}</span>
                    </span>
                  </span>
                  <span className="font-mono font-bold">{rsSigned(bs.stockValue)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t font-bold text-emerald-900 text-sm">
                  <span>{isUrdu ? 'کل اثاثے:' : 'Total Assets:'}</span>
                  <span className="font-mono">{rsSigned(bs.totalAssets)}</span>
                </div>
              </div>
            </div>

            {/* Liabilities & Equity */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <h4 className="text-sm font-bold border-b pb-2 text-rose-800">
                {isUrdu ? 'واجبات و سرمایہ (Liabilities & Equity)' : 'Liabilities & Equity'}
              </h4>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between"><span>{isUrdu ? 'سپلائرز کے واجبات' : 'Supplier Payables'}</span><span className="font-mono font-bold">{rs(bs.supplierPayables)}</span></div>
                <div className="flex justify-between"><span>{isUrdu ? 'گاہکوں کو دینا ہے' : 'Payable to Customers'}</span><span className="font-mono font-bold">{rs(bs.customerAdvances)}</span></div>
                {bs.staffPayable > 0 && (
                  <div className="flex justify-between"><span>{isUrdu ? 'ملازمین کو دینا' : 'Payable to Staff'}</span><span className="font-mono font-bold">{rs(bs.staffPayable)}</span></div>
                )}
                <div className="flex justify-between pt-1 border-t font-bold text-rose-900">
                  <span>{isUrdu ? 'کل واجبات:' : 'Total Liabilities:'}</span>
                  <span className="font-mono">{rs(bs.totalLiabilities)}</span>
                </div>
                <div className="flex justify-between pt-2"><span>{isUrdu ? 'مالک کا سرمایہ' : 'Owner Capital'} · 3010</span><span className="font-mono font-bold">{rsSigned(bs.ownerCapital)}</span></div>
                <div className="flex justify-between">
                  <span>
                    {isUrdu ? 'محفوظ منافع (بیلنسنگ رقم)' : 'Retained Earnings (balancing figure)'}
                    <span className="block text-[10px] text-slate-400 font-normal">
                      {isUrdu
                        ? 'یہ ناپی ہوئی رقم نہیں — اثاثے − واجبات − سرمایہ۔ اس میں اصل منافع کے ساتھ ابتدائی بیلنس اور یک طرفہ اندراجات کا فرق بھی شامل ہے؛ تفصیل ٹرائل بیلنس کی جانچ میں ہے۔'
                        : 'Not a measured amount — assets − liabilities − capital. It absorbs retained profit plus opening/one-sided gaps; see the trial-balance checks.'}
                    </span>
                    <button
                      onClick={() => setActiveTab('trial_balance')}
                      className="no-print text-[11px] font-bold text-emerald-700 hover:text-emerald-900 underline"
                    >
                      {isUrdu ? 'ٹرائل بیلنس جانچ دیکھیں ←' : 'See trial-balance checks →'}
                    </button>
                  </span>
                  <span className="font-mono font-bold">{rsSigned(bs.retainedEarnings)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t font-bold text-slate-900 text-sm">
                  <span>{isUrdu ? 'کل واجبات + سرمایہ:' : 'Total Liabilities + Equity:'}</span>
                  <span className="font-mono">{rsSigned(bs.totalLiabilitiesEquity)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Equation + paisa-circle tie-in */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm text-xs space-y-2">
            <div className={`flex flex-wrap justify-between gap-2 rounded-xl px-3 py-2 font-black ${bs.equationDifference === 0 ? 'bg-emerald-50 text-emerald-950' : 'bg-rose-50 text-rose-950'}`}>
              <span>{isUrdu ? 'اثاثے = واجبات + سرمایہ' : 'Assets = Liabilities + Equity'}</span>
              <span className="font-mono">{rsSigned(bs.totalAssets)} = {rsSigned(bs.totalLiabilitiesEquity)}{bs.equationDifference !== 0 && ` (فرق ${rsSigned(bs.equationDifference)})`}</span>
            </div>
            <div className="flex justify-between"><span>{isUrdu ? 'کل پیسا جو چکر میں ہے (ڈیش بورڈ پیسہ چکر، اسٹاک سمیت):' : 'Paisa circle total (dashboard, incl. stock):'}</span><span className="font-mono font-bold">{rsSigned(bs.paisaCircleTotal)}</span></div>
            <div className="flex justify-between"><span>{isUrdu ? 'منفی: اسٹاک مالیت:' : 'Less: stock value:'}</span><span className="font-mono">- {rsSigned(bs.stockValue)}</span></div>
            <div className="flex justify-between"><span>{isUrdu ? 'جمع: ملازمین قرض (خالص) و دیگر بینک:' : 'Add: staff loans (net) & other bank:'}</span><span className="font-mono">{rsSigned(bs.staffAdvances - bs.staffPayable + bs.otherBankBalance)}</span></div>
            <div className="flex justify-between border-t pt-2 font-black text-slate-900">
              <span>{isUrdu ? 'خالص ورکنگ کیپیٹل (اسٹاک کے بغیر چکر کا پیسا):' : 'Net working capital (circle money excl. stock):'}</span>
              <span className="font-mono">{rsSigned(bs.netWorkingCapital)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>{isUrdu ? 'جانچ: ورکنگ کیپیٹل + اسٹاک = اثاثے − واجبات:' : 'Check: working capital + stock = assets − liabilities:'}</span>
              <span className="font-mono font-bold">
                {rsSigned(bs.netWorkingCapital + bs.stockValue)} = {rsSigned(bs.assetsMinusLiabilities)}
                {bs.netWorkingCapital + bs.stockValue === bs.assetsMinusLiabilities ? ' ✓' : ' ✗'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TAB: CASH FLOW SUMMARY (Phase D) */}
      {activeTab === 'cashflow' && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4 max-w-3xl mx-auto">
          <div className="border-b pb-3 text-center space-y-2">
            <h3 className="text-lg font-black text-slate-900">
              {isUrdu ? 'کیش فلو خلاصہ (Cash Flow Summary)' : 'Cash Flow Summary'}
            </h3>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <PeriodSelector value={cashPeriod} onChange={setCashPeriod} language={language} />
              <PrintCsvButtons
                isUrdu={isUrdu}
                onCsv={() =>
                  downloadCsv(
                    `Cash_Flow_${cashRange.startDate}_${cashRange.endDate}.csv`,
                    ['Line', 'Amount (PKR)'],
                    [
                      ['Collections (receipt vouchers)', cashFlow.collectionsReceipts],
                      ['Collections at sale', cashFlow.collectionsAtSale],
                      ['Total inflows', cashFlow.totalInflows],
                      ['Supplier paid at purchase', -cashFlow.supplierPaidAtPurchase],
                      ['Supplier paid (vouchers)', -cashFlow.supplierPaidVouchers],
                      ['Employee payments', -cashFlow.employeePayments],
                      ...cashFlow.expenseHeads.map((h) => [h.nameEn, -h.amount] as (string | number)[]),
                      ['Operating net', cashFlow.operatingNet],
                      ['Journal cash movements (net)', cashFlow.journalCashNet],
                      ['Net cash movement', cashFlow.netCashMovement],
                      ['Cash/bank book movement', cashFlow.bookMovement],
                      ['Opening cash+bank+wallets', cashFlow.openingBalance],
                      ['Closing cash+bank+wallets', cashFlow.closingBalance],
                    ]
                  )
                }
              />
            </div>
            <span className="block text-xs text-slate-500 font-mono">{cashRange.startDate} → {cashRange.endDate}</span>
          </div>

          <div className="text-xs space-y-1 divide-y divide-slate-100">
            <div className="font-black text-emerald-900 pt-1">{isUrdu ? 'آمدن (وصولیاں)' : 'Inflows (collections)'}</div>
            <div className="flex justify-between py-1.5"><span>{isUrdu ? 'گاہکوں سے وصولی واؤچرز:' : 'Customer receipt vouchers:'}</span><span className="font-mono font-bold text-emerald-700">{rs(cashFlow.collectionsReceipts)}</span></div>
            <div className="flex justify-between py-1.5"><span>{isUrdu ? 'فروخت پر موقع وصولی (نقد+بینک):' : 'Received at sale (cash+bank):'}</span><span className="font-mono font-bold text-emerald-700">{rs(cashFlow.collectionsAtSale)}</span></div>
            <div className="flex justify-between py-2 font-bold bg-emerald-50 px-2 rounded-lg"><span>{isUrdu ? 'کل آمدن:' : 'Total inflows:'}</span><span className="font-mono text-emerald-800">{rs(cashFlow.totalInflows)}</span></div>

            <div className="font-black text-rose-900 pt-2">{isUrdu ? 'اخراجات و ادائیگیاں' : 'Outflows'}</div>
            <div className="flex justify-between py-1.5"><span>{isUrdu ? 'خریداری پر سپلائر کو ادائیگی:' : 'Supplier paid at purchase:'}</span><span className="font-mono">- {rs(cashFlow.supplierPaidAtPurchase)}</span></div>
            <div className="flex justify-between py-1.5"><span>{isUrdu ? 'سپلائر ادائیگی واؤچرز:' : 'Supplier payment vouchers:'}</span><span className="font-mono">- {rs(cashFlow.supplierPaidVouchers)}</span></div>
            {cashFlow.employeePayments > 0 && (
              <div className="flex justify-between py-1.5"><span>{isUrdu ? 'ملازمین کو ادائیگی:' : 'Employee payments:'}</span><span className="font-mono">- {rs(cashFlow.employeePayments)}</span></div>
            )}
            {cashFlow.expenseHeads.map((h) => (
              <div key={h.category} className="flex justify-between py-1.5 text-slate-600">
                <span>{isUrdu ? h.nameUr : h.nameEn}</span>
                <span className="font-mono">- {rs(h.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between py-2 font-bold bg-rose-50 px-2 rounded-lg"><span>{isUrdu ? 'کل اخراجات و ادائیگیاں:' : 'Total outflows:'}</span><span className="font-mono text-rose-800">- {rs(cashFlow.totalOutflows)}</span></div>

            <div className="flex justify-between py-2 font-bold"><span>{isUrdu ? 'آپریٹنگ نیٹ (آمدن − اخراجات):' : 'Operating net:'}</span><span className="font-mono">{rsSigned(cashFlow.operatingNet)}</span></div>
            <div className="flex justify-between py-2"><span>{isUrdu ? 'جرنل اینٹریوں سے کیش حرکت (نیٹ):' : 'Journal cash movements (net):'}</span><span className="font-mono">{rsSigned(cashFlow.journalCashNet)}</span></div>
            <div className="flex justify-between py-3 text-base font-black bg-emerald-50 px-3 rounded-xl border border-emerald-200 text-emerald-950">
              <span>{isUrdu ? 'نیٹ کیش حرکت:' : 'Net cash movement:'}</span>
              <span className="font-mono">{rsSigned(cashFlow.netCashMovement)}</span>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
            <div className="flex justify-between"><span>{isUrdu ? 'مدت کے آغاز پر نقد+بینک+والٹ:' : 'Opening cash+bank+wallets:'}</span><span className="font-mono font-bold">{rsSigned(cashFlow.openingBalance)}</span></div>
            <div className="flex justify-between"><span>{isUrdu ? 'مدت کے اختتام پر:' : 'Closing:'}</span><span className="font-mono font-bold">{rsSigned(cashFlow.closingBalance)}</span></div>
            <div className="flex justify-between border-t pt-1.5">
              <span>{isUrdu ? 'کیش/بینک بک حرکت سے ملان:' : 'Tie to cash/bank book movement:'}</span>
              <span className={`font-mono font-black ${cashFlow.tieDifference === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {rsSigned(cashFlow.bookMovement)} {cashFlow.tieDifference === 0 ? '✓' : `✗ (فرق ${rsSigned(cashFlow.tieDifference)})`}
              </span>
            </div>
            {(cashFlow.adjustmentCollections > 0 || cashFlow.adjustmentSupplierPayments > 0 || cashFlow.adjustmentExpenses > 0) && (
              <p className="text-amber-800">
                {isUrdu
                  ? `نوٹ: ایڈجسٹمنٹ موڈ کی دستاویزات میں کیش نہیں چلتا، اس لیے شامل نہیں — وصولیاں ${rs(cashFlow.adjustmentCollections)}، سپلائر ادائیگیاں ${rs(cashFlow.adjustmentSupplierPayments)}، اخراجات ${rs(cashFlow.adjustmentExpenses)}۔ یہ یک طرفہ اندراجات ٹرائل بیلنس کے فرق کی ایک وجہ ہیں۔`
                  : `Note: 'adjustment'-mode documents move no cash and are excluded — collections ${rs(cashFlow.adjustmentCollections)}, supplier payments ${rs(cashFlow.adjustmentSupplierPayments)}, expenses ${rs(cashFlow.adjustmentExpenses)}. These one-sided postings are one cause of the trial-balance difference.`}
              </p>
            )}
          </div>
        </div>
      )}

      {/* MODAL: ADD GENERAL JOURNAL ENTRY (نیا روزنامچہ اندراج فارم) */}
      {isJournalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 text-slate-800 shadow-2xl animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b pb-3 mb-4">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {isUrdu ? 'نیا روزنامچہ و جنرل اینٹری اندراج' : 'Record General Journal Entry'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isUrdu ? 'رعایت، بینک جمع، مرغ مورٹیلٹی نقصان، یا کھاتہ ایڈجسٹمنٹ' : 'Double-entry adjustment for discounts, bank deposits, or farm losses'}
                  </p>
                </div>
              </div>
              <button onClick={() => setIsJournalModalOpen(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveJournalEntry} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'تاریخ:' : 'Date:'}
                  </label>
                  <input
                    type="date"
                    value={jEntryDate}
                    onChange={(e) => setJEntryDate(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-bold"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'رقم (PKR):' : 'Amount (PKR):'}
                  </label>
                  <input
                    type="number"
                    value={jAmount}
                    onChange={(e) => setJAmount(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-mono font-bold text-emerald-800"
                    required
                  />
                </div>
              </div>

              {/* Debit & Credit Accounts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-rose-700 mb-1">
                    {isUrdu ? 'بنام کھاتہ (Debit Account):' : 'Debit Account:'}
                  </label>
                  <select
                    value={jDebitCode}
                    onChange={(e) => setJDebitCode(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-rose-300 bg-rose-50/30 text-xs font-bold"
                  >
                    {accounts.map(a => (
                      <option key={a.code} value={a.code}>
                        {a.code} - {a.urduName || a.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-emerald-700 mb-1">
                    {isUrdu ? 'بہ جمع کھاتہ (Credit Account):' : 'Credit Account:'}
                  </label>
                  <select
                    value={jCreditCode}
                    onChange={(e) => setJCreditCode(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-emerald-300 bg-emerald-50/30 text-xs font-bold"
                  >
                    {accounts.map(a => (
                      <option key={a.code} value={a.code}>
                        {a.code} - {a.urduName || a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional Party Link */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isUrdu ? 'منسلک گاہک یا سپلائر (اختیاری):' : 'Associated Party (Optional):'}
                </label>
                <select
                  value={jPartyId}
                  onChange={(e) => setJPartyId(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="">{isUrdu ? '-- کوئی مخصوص کھاتہ نہیں --' : '-- None --'}</option>
                  {parties.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.urduName || p.name} ({p.partyType === 'customer' ? 'گاہک' : 'سپلائر'})
                    </option>
                  ))}
                </select>
                {jvParty && jvPartyEffect && (
                  <p className={`mt-1.5 text-[11px] font-bold ${jvPartyEffect.applies ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {jvPartyEffect.applies
                      ? (isUrdu
                          ? `یہ اینٹری ${jvParty.urduName || jvParty.name} کا کھاتہ بیلنس ${jvPartyEffect.balanceDelta >= 0 ? 'بڑھائے گی' : 'کم کرے گی'} (${rsSigned(jvPartyEffect.balanceDelta)})`
                          : `This entry will move ${jvParty.name}'s khata balance by ${rsSigned(jvPartyEffect.balanceDelta)}`)
                      : (isUrdu
                          ? `⚠ منتخب کھاتے پارٹی کی قسم سے نہیں ملتے — ${jvParty.urduName || jvParty.name} کا کھاتہ بیلنس نہیں بدلے گا۔ گاہک کے لیے 1050 اور سپلائر کے لیے 2010 استعمال کریں۔`
                          : `⚠ Accounts don't match the party type — ${jvParty.name}'s khata will not move. Use 1050 for customers, 2010 for suppliers.`)}
                  </p>
                )}
              </div>

              {/* Description */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isUrdu ? 'تفصیل برائے روزنامچہ (اردو):' : 'Narration / Description (Urdu):'}
                </label>
                <input
                  type="text"
                  value={jDescUrdu}
                  onChange={(e) => setJDescUrdu(e.target.value)}
                  placeholder="مثال: گاہک کو نقد بل پر 500 روپے رعایت / چھوٹ دی"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    {isUrdu ? 'ریفرنس / سلپ نمبر:' : 'Ref / Slip #:'}
                  </label>
                  <input
                    type="text"
                    value={jRefNo}
                    onChange={(e) => setJRefNo(e.target.value)}
                    placeholder="JV-01"
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    {isUrdu ? 'اندراج کنندہ:' : 'Recorded By:'}
                  </label>
                  <input
                    type="text"
                    value={currentRole === 'owner' ? 'مالک / ایڈمن' : 'منشی / اکاؤنٹنٹ'}
                    readOnly
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-500 font-bold"
                  />
                </div>
              </div>

              {!jvValidation.ok && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-bold text-[11px] space-y-0.5">
                  {jvValidation.errors.includes('same_account') && (
                    <p>{isUrdu ? '⚠ بنام اور بہ جمع کھاتہ ایک ہی نہیں ہو سکتا — دو مختلف کھاتے منتخب کریں۔' : '⚠ Debit and credit account cannot be the same — pick two different accounts.'}</p>
                  )}
                  {jvValidation.errors.includes('amount_not_positive') && (
                    <p>{isUrdu ? '⚠ رقم صفر سے زیادہ درج کریں۔' : '⚠ Enter an amount greater than zero.'}</p>
                  )}
                  {jvValidation.errors.includes('missing_account') && (
                    <p>{isUrdu ? '⚠ دونوں کھاتے منتخب کریں۔' : '⚠ Select both accounts.'}</p>
                  )}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsJournalModalOpen(false)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  {isUrdu ? 'منسوخ' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={!jvValidation.ok}
                  className={`px-5 py-2 font-bold rounded-xl shadow-md ${
                    jvValidation.ok
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {isUrdu ? 'روزنامچہ میں درج کریں' : 'Post Journal Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
