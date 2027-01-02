import React, { useState, useMemo } from 'react';
import { Party, ReceiptVoucher, Invoice, LedgerEntry, UserRole } from '../../types';
import { formatPKR, generateLedgerWhatsAppUrl, isVoidReversalRow, sortPartiesBySequence } from '../../utils/calculations';
import { loadPartySequence } from '../../lib/partySequence';
import { useBusiness } from '../../context/BusinessContext';
import { 
  FileSpreadsheet, 
  Printer, 
  Download, 
  Plus, 
  Calendar, 
  Search, 
  Phone, 
  MapPin, 
  CheckCircle2, 
  Clock, 
  UserCheck, 
  DollarSign, 
  Building2, 
  ArrowUpRight,
  Send,
  Trash2
} from 'lucide-react';

interface DailySheetViewProps {
  parties: Party[];
  receipts: ReceiptVoucher[];
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  currentRole: UserRole;
  language: 'en' | 'ur';
  onOpenReceiptModal: (partyId?: string) => void;
  onDeleteReceipt?: (receiptId: string) => void;
}

export const DailySheetView: React.FC<DailySheetViewProps> = ({
  parties,
  receipts,
  invoices,
  ledgerEntries,
  currentRole,
  language,
  onOpenReceiptModal,
  onDeleteReceipt
}) => {
  const isUrdu = language === 'ur';
  const { settings: biz } = useBusiness();
  // Voiding a receipt reverses its balance/cash effects; the receipts list
  // shows Void to every role, so Roznamcha must too — otherwise a cashier
  // sees no delete button here at all and the voucher "won't delete".
  const canVoidReceipt = currentRole === 'owner' || currentRole === 'manager' || currentRole === 'accountant' || currentRole === 'cashier';
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeSubTab, setActiveSubTab] = useState<'collections' | 'pending' | 'print_preview'>('collections');

  // Customer map for fast lookup
  const customerMap = useMemo(() => {
    const map = new Map<string, Party>();
    parties.forEach((p) => map.set(p.id, p));
    return map;
  }, [parties]);

  // Real ledger totals for one party — never a fabricated offset. Void
  // originals and their reversal rows are both excluded (pair nets zero).
  const ledgerTotalsFor = (partyId: string) => {
    const entries = ledgerEntries.filter((e) => e.partyId === partyId && !e.isVoid && !isVoidReversalRow(e));
    return {
      totalDebit: entries.reduce((s, e) => s + (e.debit || 0), 0),
      totalCredit: entries.reduce((s, e) => s + (e.credit || 0), 0),
    };
  };

  // Consolidate all recoveries / ugrahi entries for selectedDate
  // 1. Receipts recorded via receipt vouchers
  // 2. Invoice on-the-spot collections (receivedCash + receivedAC)
  const dailyRecoveries = useMemo(() => {
    type RecoveryItem = {
      id: string;
      refNo: string;
      type: 'receipt' | 'invoice_payment';
      date: string;
      time: string;
      partyId: string;
      partyName: string;
      partyUrduName: string;
      route: string;
      phone: string;
      amount: number;
      cashAmount: number;
      bankAmount: number;
      paymentMode: string;
      bankName?: string;
      previousBalance: number;
      remainingBalance: number;
      collectedBy: string;
      notes: string;
    };

    const list: RecoveryItem[] = [];

    // Receipts for selected date (voided vouchers are excluded)
    receipts.filter(r => r.receiptDate === selectedDate && r.partyType === 'customer' && !r.isVoid).forEach((r) => {
      const party = customerMap.get(r.partyId);
      const isCash = r.paymentMode === 'cash';
      list.push({
        id: r.id,
        refNo: r.receiptNumber,
        type: 'receipt',
        date: r.receiptDate,
        time: new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        partyId: r.partyId,
        partyName: party?.name || 'Customer',
        partyUrduName: party?.urduName || '',
        route: party?.city || 'Local',
        phone: party?.phone || '',
        amount: r.amount,
        cashAmount: isCash ? r.amount : 0,
        bankAmount: isCash ? 0 : r.amount,
        paymentMode: r.paymentMode,
        bankName: r.bankName,
        previousBalance: r.previousBalance,
        // Remaining balance is the party's CURRENT balance — the stored
        // newBalance predates later activity on the same account.
        remainingBalance: party?.currentBalance ?? r.newBalance,
        collectedBy: r.collectedBy || 'منشی / کیشئر',
        notes: r.notes || (r.bankName ? `${r.bankName} (${r.refNo || ''})` : 'نقد وصولی')
      });
    });

    // Invoices with immediate cash/bank collections for selected date
    // (voided invoices are audit history only — their collections don't count)
    invoices.filter(inv => inv.invoiceDate === selectedDate && !inv.isVoid).forEach((inv) => {
      const recAmt = (inv.receivedCash || 0) + (inv.receivedAC || 0);
      if (recAmt > 0) {
        const party = customerMap.get(inv.customerId);
        const mode = inv.receivedCash > 0 && inv.receivedAC > 0 
          ? 'cash + bank' 
          : inv.receivedCash > 0 ? 'cash' : 'bank_transfer';

        list.push({
          id: `inv-rec-${inv.id}`,
          refNo: inv.invoiceNumber,
          type: 'invoice_payment',
          date: inv.invoiceDate,
          time: new Date(inv.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          partyId: inv.customerId,
          partyName: inv.customerName || party?.name || 'Customer',
          partyUrduName: inv.customerUrduName || party?.urduName || '',
          route: party?.city || 'Shop Sale',
          phone: party?.phone || '',
          amount: recAmt,
          cashAmount: inv.receivedCash || 0,
          bankAmount: inv.receivedAC || 0,
          paymentMode: mode,
          previousBalance: inv.previousBalance + inv.totalAmount,
          remainingBalance: party?.currentBalance ?? inv.newBalance,
          collectedBy: 'سیل کاؤنٹر منشی',
          notes: `سیل انوائس مال کے وقت وصولی (${inv.netWeightKg} کلو مرغ)`
        });
      }
    });

    return list;
  }, [receipts, invoices, selectedDate, customerMap]);

  // Filter recoveries by search query
  const filteredRecoveries = useMemo(() => {
    return dailyRecoveries.filter(item => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return item.partyName.toLowerCase().includes(q) ||
               item.partyUrduName.includes(q) ||
               item.refNo.toLowerCase().includes(q) ||
               item.collectedBy.toLowerCase().includes(q);
      }
      return true;
    });
  }, [dailyRecoveries, searchQuery]);

  // Customers with pending balance (مارکیٹ ادھار وصولی لسٹ)
  const partySeq = loadPartySequence();
  const pendingCustomers = useMemo(() => {
    // Route order (ترتیب نمبر) so اگرائی follows the shop line;
    // unnumbered customers last, alphabetical.
    return sortPartiesBySequence(
      parties.filter(p => p.partyType === 'customer' && p.currentBalance > 0),
      partySeq
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parties]);

  // Aggregate metrics — cash vs bank split per row, so a mixed cash+bank
  // collection is never counted entirely as bank.
  const totalRecovered = dailyRecoveries.reduce((sum, r) => sum + r.amount, 0);
  const totalCashRecovered = dailyRecoveries.reduce((sum, r) => sum + (r.cashAmount || 0), 0);
  const totalBankRecovered = dailyRecoveries.reduce((sum, r) => sum + (r.bankAmount || 0), 0);
  const totalMarketUdhar = pendingCustomers.reduce((sum, c) => sum + c.currentBalance, 0);

  // Quick export CSV
  const handleExportCSV = () => {
    const headers = [
      'Sr #',
      'Slip Ref #',
      'Date',
      'Time',
      'Customer Name',
      'Customer Urdu',
      'Route/Area',
      'Payment Mode',
      'Previous Balance',
      'Amount Recovered',
      'Remaining Balance',
      'Collected By',
      'Notes'
    ];

    const rows = filteredRecoveries.map((r, idx) => [
      idx + 1,
      r.refNo,
      r.date,
      r.time,
      `"${r.partyName.replace(/"/g, '""')}"`,
      `"${r.partyUrduName.replace(/"/g, '""')}"`,
      `"${r.route.replace(/"/g, '""')}"`,
      r.paymentMode,
      r.previousBalance,
      r.amount,
      r.remainingBalance,
      `"${r.collectedBy.replace(/"/g, '""')}"`,
      `"${r.notes.replace(/"/g, '""')}"`
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(row => row.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Murgh_Mandi_Daily_Ugrahi_${selectedDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Control Bar */}
      <div className="no-print bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-md">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
                <span>{isUrdu ? 'ڈیلی شیٹ و روزانہ اگرائی رجسٹر' : 'Daily Sheet & Ugrahi Recovery'}</span>
                <span className="text-xs bg-emerald-100 text-emerald-800 font-mono px-2 py-0.5 rounded-full font-bold">
                  {selectedDate}
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                {isUrdu 
                  ? 'روزانہ فیلڈ اگرائی، مارکیٹ دکانوں سے وصولیاں، نقد و بینک کلیکشن، اور تصدیقی پرنٹ شیٹ' 
                  : 'Daily field collections, cash/bank recoveries from chicken retail shops, and printable ledger sheet.'}
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Sub-tabs */}
          <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
            <button
              onClick={() => setActiveSubTab('collections')}
              className={`px-3 py-1.5 rounded-lg font-bold transition ${
                activeSubTab === 'collections' ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isUrdu ? 'آج کی اگرائی (وصولیاں)' : 'Recoveries Collected'}
            </button>
            <button
              onClick={() => setActiveSubTab('pending')}
              className={`px-3 py-1.5 rounded-lg font-bold transition ${
                activeSubTab === 'pending' ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isUrdu ? 'متوقع مارکیٹ ادھار' : 'Pending Route Ugrahi'}
            </button>
            <button
              onClick={() => setActiveSubTab('print_preview')}
              className={`px-3 py-1.5 rounded-lg font-bold transition ${
                activeSubTab === 'print_preview' ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isUrdu ? 'پرنٹ لے آؤٹ شیٹ' : 'Printable Sheet'}
            </button>
          </div>

          <button
            onClick={() => onOpenReceiptModal()}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md transition"
          >
            <Plus className="w-4 h-4" />
            <span>{isUrdu ? '+ نئی اگرائی درج کریں' : '+ Record Recovery'}</span>
          </button>

          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold shadow-sm transition"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{isUrdu ? 'پرنٹ شیٹ' : 'Print Sheet'}</span>
          </button>

          <button
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold transition"
            title="Download CSV"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">CSV</span>
          </button>
        </div>
      </div>

      {/* Date & Filter Toolbar */}
      <div className="no-print bg-white p-4 rounded-2xl border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
        <div className="sm:col-span-4 flex items-center gap-2">
          <label className="text-xs font-bold text-slate-700 whitespace-nowrap">
            {isUrdu ? 'تاریخ شیٹ:' : 'Sheet Date:'}
          </label>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-full px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800"
          />
          <button
            onClick={() => setSelectedDate(todayStr)}
            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold whitespace-nowrap"
          >
            {isUrdu ? 'آج' : 'Today'}
          </button>
        </div>

        <div className="sm:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isUrdu ? 'گاہک، دوکان، یا رسید نمبر تلاش کریں...' : 'Search customer or receipt ref...'}
            className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <div className="sm:col-span-3 text-right">
          <span className="text-xs text-slate-500 font-bold">
            {isUrdu ? `کل اندراجات: ${filteredRecoveries.length}` : `Entries: ${filteredRecoveries.length}`}
          </span>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="no-print grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              {isUrdu ? 'کل موصول شدہ اگرائی' : 'Total Recovered'}
            </span>
            <span className="p-1.5 bg-emerald-100 text-emerald-800 rounded-lg">
              <DollarSign className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl font-black text-emerald-700 font-mono">
            Rs {totalRecovered.toLocaleString()}
          </p>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
            <span>{dailyRecoveries.length} {isUrdu ? 'وصولیاں درج' : 'Receipts'}</span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              {isUrdu ? 'نقد روکڑ اگرائی (Cash)' : 'Cash Recovered'}
            </span>
            <span className="p-1.5 bg-blue-100 text-blue-800 rounded-lg">
              <UserCheck className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl font-black text-blue-800 font-mono">
            Rs {totalCashRecovered.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {isUrdu ? 'گلہ محفوظ کیش روکڑ' : 'Direct Cash in Hand'}
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              {isUrdu ? 'آن لائن و بینک وصولی' : 'Bank & Online'}
            </span>
            <span className="p-1.5 bg-purple-100 text-purple-800 rounded-lg">
              <Building2 className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl font-black text-purple-800 font-mono">
            Rs {totalBankRecovered.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {isUrdu ? 'میزان، حبیب یا ایزی پیسہ' : 'Direct Bank / Wallet'}
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-amber-200 bg-amber-50/30 shadow-sm">
          <div className="flex items-center justify-between text-amber-900 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              {isUrdu ? 'مارکیٹ کل باقی ادھار' : 'Market Outstanding'}
            </span>
            <span className="p-1.5 bg-amber-100 text-amber-800 rounded-lg">
              <Clock className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl font-black text-amber-900 font-mono">
            Rs {totalMarketUdhar.toLocaleString()}
          </p>
          <p className="text-[11px] text-amber-800 font-bold mt-1">
            {pendingCustomers.length} {isUrdu ? 'دوکانوں سے وصولی باقی' : 'Pending Shop Accounts'}
          </p>
        </div>
      </div>

      {/* SUB-TAB 1: TODAY'S RECOVERIES TABLE (اگرائی رجسٹر) */}
      {activeSubTab === 'collections' && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span>{isUrdu ? `تاریخ ${selectedDate} کی موصول شدہ اگرائی تفصیل` : `Collections Recorded on ${selectedDate}`}</span>
            </h3>
            <span className="text-xs text-slate-500">
              {filteredRecoveries.length} {isUrdu ? 'ٹرانزیکشنز' : 'Transactions'}
            </span>
          </div>

          {/* Mobile card rows (client videos 2 Jan 2027): the 11-column
              table overflowed phone width both sides and amounts/headers
              clipped while horizontal-scrolling. Cards show نام، سابقہ
              بقایا، وصول اگرائی، باقی بقایا without any sideways scroll;
              desktop/print keep the full table below. */}
          <div className="space-y-3 md:hidden print:hidden">
            {filteredRecoveries.length === 0 ? (
              <p className="p-6 text-center text-slate-400 text-xs">
                {isUrdu
                  ? `اس تاریخ (${selectedDate}) پر کوئی اگرائی یا وصولی ریکارڈ نہیں ہوئی۔`
                  : `No recoveries recorded on ${selectedDate}.`}
              </p>
            ) : (
              filteredRecoveries.map((r) => (
                <div key={r.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-extrabold text-sm text-slate-900 break-words">
                        {r.partyUrduName || r.partyName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        <span dir="ltr" className="font-mono font-bold">{r.refNo}</span>
                        {' · '}{r.time}{' · '}{r.route}{' · '}
                        <span className="uppercase font-bold">{r.paymentMode}</span>
                      </p>
                    </div>
                    {canVoidReceipt && onDeleteReceipt && r.type === 'receipt' && (
                      <button
                        onClick={() => {
                          const ok = window.confirm(
                            isUrdu
                              ? `کیا واقعی واؤچر ${r.refNo} وائڈ کرنا ہے؟ رقم کھاتے میں واپس جمع ہو جائے گی۔`
                              : `Void voucher ${r.refNo}? The amount will be added back to the khata.`
                          );
                          if (ok) onDeleteReceipt(r.id);
                        }}
                        className="p-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 shrink-0"
                        title={isUrdu ? 'واؤچر وائڈ کریں' : 'Void Voucher'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-white border border-slate-200 p-2">
                      <span className="block text-[10px] font-bold text-slate-500">{isUrdu ? 'سابقہ بقایا' : 'Prev'}</span>
                      <span dir="ltr" className="block font-mono font-bold text-slate-700 whitespace-nowrap">Rs {r.previousBalance.toLocaleString()}</span>
                    </div>
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2">
                      <span className="block text-[10px] font-bold text-emerald-700">{isUrdu ? 'وصول اگرائی' : 'Recovered'}</span>
                      <span dir="ltr" className="block font-mono font-black text-emerald-700 whitespace-nowrap">Rs {r.amount.toLocaleString()}</span>
                    </div>
                    <div className="rounded-xl bg-white border border-slate-200 p-2">
                      <span className="block text-[10px] font-bold text-slate-500">{isUrdu ? 'باقی بقایا' : 'Remaining'}</span>
                      <span dir="ltr" className={`block font-mono font-black whitespace-nowrap ${r.remainingBalance < 0 ? 'text-emerald-600' : 'text-amber-800'}`}>
                        Rs {Math.abs(r.remainingBalance).toLocaleString()}{r.remainingBalance < 0 ? (isUrdu ? ' دینا ہے' : ' Payable') : ''}
                      </span>
                    </div>
                  </div>
                  {(r.collectedBy || r.notes) && (
                    <p className="text-[11px] text-slate-500 break-words">
                      {r.collectedBy}{r.notes ? ` · ${r.notes}` : ''}
                    </p>
                  )}
                </div>
              ))
            )}
            {filteredRecoveries.length > 0 && (
              <div className="rounded-2xl bg-slate-900 text-white p-3 flex items-center justify-between gap-2">
                <span className="text-xs font-bold">{isUrdu ? 'میزان کل وصول شدہ اگرائی' : 'Grand Total'}</span>
                <span dir="ltr" className="font-mono font-black whitespace-nowrap">Rs {totalRecovered.toLocaleString()}</span>
              </div>
            )}
          </div>

          <div className="overflow-x-auto hidden md:block print:block">
            <table className="w-full text-xs text-left text-slate-700 border-collapse">
              <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[11px] border-b">
                <tr>
                  <th className="p-3 w-12 text-center">{isUrdu ? 'شمار' : 'Sr #'}</th>
                  <th className="p-3">{isUrdu ? 'رسید / واؤچر #' : 'Slip #'}</th>
                  <th className="p-3">{isUrdu ? 'گاہک و دوکان کا نام' : 'Customer & Shop'}</th>
                  <th className="p-3">{isUrdu ? 'علاقہ / روٹ' : 'Route / Area'}</th>
                  <th className="p-3">{isUrdu ? 'ذریعہ ادائیگی' : 'Mode'}</th>
                  <th className="p-3 text-right">{isUrdu ? 'سابقہ بقایا' : 'Prev Balance'}</th>
                  <th className="p-3 text-right text-emerald-700 font-extrabold">{isUrdu ? 'وصول اگرائی' : 'Recovered'}</th>
                  <th className="p-3 text-right">{isUrdu ? 'باقی بقایا' : 'Remaining'}</th>
                  <th className="p-3">{isUrdu ? 'وصول کنندہ' : 'Collected By'}</th>
                  <th className="p-3">{isUrdu ? 'نوٹ / تفصیل' : 'Notes'}</th>
                  {canVoidReceipt && onDeleteReceipt && (
                    <th className="p-3 text-center">{isUrdu ? 'اقدام' : 'Action'}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecoveries.length === 0 ? (
                  <tr>
                    <td colSpan={canVoidReceipt && onDeleteReceipt ? 11 : 10} className="p-8 text-center text-slate-400">
                      {isUrdu 
                        ? `اس تاریخ (${selectedDate}) پر کوئی اگرائی یا وصولی ریکارڈ نہیں ہوئی۔ "+ نئی اگرائی درج کریں" پر کلک کریں!` 
                        : `No recoveries recorded on ${selectedDate}. Click "+ Record Recovery" to add one!`}
                    </td>
                  </tr>
                ) : (
                  filteredRecoveries.map((r, idx) => (
                    <tr key={r.id} className="hover:bg-slate-50 transition">
                      <td className="p-3 text-center font-mono text-slate-400">{idx + 1}</td>
                      <td className="p-3 font-mono font-bold text-slate-900">
                        {r.refNo}
                        <span className="block text-[10px] text-slate-400 font-normal">{r.time}</span>
                      </td>
                      <td className="p-3 font-semibold text-slate-900">
                        <div className="flex flex-col">
                          <span>{r.partyUrduName || r.partyName}</span>
                          {r.partyUrduName && <span className="text-[10px] text-slate-500 font-normal">{r.partyName}</span>}
                        </div>
                      </td>
                      <td className="p-3 text-slate-600">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold">
                          {r.route}
                        </span>
                      </td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                          r.paymentMode === 'cash' 
                            ? 'bg-blue-50 text-blue-700' 
                            : 'bg-purple-50 text-purple-700'
                        }`}>
                          {r.paymentMode}
                        </span>
                      </td>
                      <td className="p-3 text-right font-mono text-slate-600 whitespace-nowrap">
                        Rs {r.previousBalance.toLocaleString()}
                      </td>
                      <td className="p-3 text-right font-mono font-black text-emerald-700 bg-emerald-50/50 whitespace-nowrap">
                        Rs {r.amount.toLocaleString()}
                      </td>
                      <td className={`p-3 text-right font-mono font-bold ${
                        r.remainingBalance < 0 ? 'text-emerald-600' : 'text-amber-800'
                      }`}>
                        Rs {Math.abs(r.remainingBalance).toLocaleString()} {r.remainingBalance < 0 ? 'دینا ہے' : ''}
                      </td>
                      <td className="p-3 font-medium text-slate-800 text-[11px]">
                        {r.collectedBy}
                      </td>
                      <td className="p-3 text-slate-500 text-[11px] max-w-xs truncate">
                        {r.notes}
                      </td>
                      {canVoidReceipt && onDeleteReceipt && (
                        <td className="p-3 text-center">
                          {r.type === 'receipt' ? (
                            <button
                              onClick={() => {
                                const ok = window.confirm(
                                  isUrdu
                                    ? `کیا واقعی واؤچر ${r.refNo} وائڈ کرنا ہے؟ رقم کھاتے میں واپس جمع ہو جائے گی۔`
                                    : `Void voucher ${r.refNo}? The amount will be added back to the khata.`
                                );
                                if (ok) onDeleteReceipt(r.id);
                              }}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 transition"
                              title={isUrdu ? 'واؤچر وائڈ کریں' : 'Void Voucher'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                  <td colSpan={6} className="p-3 text-right">
                    {isUrdu ? 'میزان کل وصول شدہ اگرائی:' : 'Grand Total Collections:'}
                  </td>
                  <td className="p-3 text-right font-mono text-emerald-800 font-black text-sm bg-emerald-100/50">
                    Rs {totalRecovered.toLocaleString()}
                  </td>
                  <td colSpan={canVoidReceipt && onDeleteReceipt ? 4 : 3} className="p-3 text-slate-500 text-[11px]">
                    (نقد: Rs {totalCashRecovered.toLocaleString()} | آن لائن: Rs {totalBankRecovered.toLocaleString()})
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: PENDING MARKET RECOVERIES (مارکیٹ سے متوقع وصولیاں) */}
      {activeSubTab === 'pending' && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Clock className="w-5 h-5 text-amber-600" />
                <span>{isUrdu ? 'مارکیٹ کے بقایا جات اور شیڈولڈ اگرائی لسٹ' : 'Scheduled Market Recoveries & Outstanding Balances'}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {isUrdu ? 'وہ تمام گاہک جن سے ادھار رقم وصول کرنی ہے۔ "اگرائی وصول کریں" پر کلک کر کے فوری اندراج کریں!' : 'List of retail customers with pending balances to recover on daily route.'}
              </p>
            </div>
            <div className="text-right">
              <span className="text-xs text-slate-500 block">{isUrdu ? 'کل بقایا رقم' : 'Total Pending'}</span>
              <span className="text-lg font-black text-amber-900 font-mono">Rs {totalMarketUdhar.toLocaleString()}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {pendingCustomers.map((c) => (
              <div key={c.id} className="p-4 rounded-2xl border border-slate-200 hover:border-emerald-300 hover:shadow-md transition bg-white flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-extrabold text-sm text-slate-900">
                        {partySeq[c.id] ? <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 mr-1 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-black">{partySeq[c.id]}</span> : null}
                        {c.urduName || c.name}
                      </h4>
                      {c.urduName && <p className="text-[11px] text-slate-500">{c.name}</p>}
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 font-mono">
                      Rs {c.currentBalance.toLocaleString()}
                    </span>
                  </div>

                  <div className="mt-3 space-y-1 text-xs text-slate-600">
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span className="truncate">{c.address || c.city || 'Lahore'}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span className="font-mono">{c.phone || '-'}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <a
                    href={generateLedgerWhatsAppUrl({
                      phone: c.phone || '',
                      partyName: c.urduName || c.name,
                      asOfDate: selectedDate,
                      currentBalance: c.currentBalance,
                      totalDebit: ledgerTotalsFor(c.id).totalDebit,
                      totalCredit: ledgerTotalsFor(c.id).totalCredit,
                      recentEntries: ledgerEntries.filter((e) => e.partyId === c.id),
                      businessName: `${biz.nameUr} (${biz.nameEn})`
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold transition flex items-center gap-1"
                    title="Send WhatsApp Reminder"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>

                  <button
                    onClick={() => onOpenReceiptModal(c.id)}
                    className="flex-1 py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition flex items-center justify-center gap-1 shadow-sm"
                  >
                    <span>{isUrdu ? 'اگرائی وصول کریں' : 'Collect Ugrahi'}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: AUTHENTIC PRINTABLE A4 SHEET VIEW (پراپر پرنٹ لے آؤٹ) */}
      {activeSubTab === 'print_preview' && (
        <div className="space-y-4">
          <div className="no-print flex items-center justify-between bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-xs text-emerald-950 font-bold">
            <span>{isUrdu ? 'یہ روایتی پاکستانی پرنٹ شیٹ کا نمونہ ہے جسے A4 سائز میں پرنٹ کیا جا سکتا ہے۔' : 'This is the traditional Pakistani daily recovery format optimized for A4 print.'}</span>
            <button
              onClick={() => window.print()}
              className="px-4 py-1.5 bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 font-bold flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isUrdu ? 'پرنٹ نکالیں' : 'Print Now'}</span>
            </button>
          </div>

          <div id="printable-daily-sheet" className="bg-white p-8 rounded-2xl border-2 border-slate-800 shadow-lg text-slate-900 font-serif max-w-4xl mx-auto space-y-6">
            {/* Header */}
            <div className="text-center border-b-2 border-slate-900 pb-4">
              <span className="text-xs font-urdu font-bold text-slate-600 block mb-1">
                بِسْمِ اللَّـهِ الرَّحْمَـٰنِ الرَّحِيمِ
              </span>
              <h1 className="text-2xl font-black text-slate-900 tracking-wide">
                {biz.nameUr} {biz.nameEn}
              </h1>
              <h2 className="text-base font-bold text-slate-700 font-urdu mt-0.5">
                روزانہ فیلڈ اگرائی و وصولی شیٹ (Daily Ugrahi & Recovery Statement)
              </h2>
              <div className="flex items-center justify-between text-xs font-mono font-bold mt-3 px-4 text-slate-700">
                <span>تاریخ شیٹ: {selectedDate}</span>
                <span>روٹ: تمام مارکیٹ و دوکانیں</span>
                <span>پرنٹ وقت: {new Date().toLocaleTimeString()}</span>
              </div>
            </div>

            {/* Recoveries Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse border border-slate-800">
                <thead>
                  <tr className="bg-slate-100 text-slate-900 border-b border-slate-800 font-bold text-center">
                    <th className="p-2 border border-slate-800 w-10">شمار</th>
                    <th className="p-2 border border-slate-800 w-24">رسید نمبر</th>
                    <th className="p-2 border border-slate-800 text-right">نام گاہک / دوکان</th>
                    <th className="p-2 border border-slate-800 w-20">علاقہ</th>
                    <th className="p-2 border border-slate-800 w-20">ذریعہ</th>
                    <th className="p-2 border border-slate-800 text-right w-24">سابقہ کھاتہ</th>
                    <th className="p-2 border border-slate-800 text-right w-24 bg-slate-200">وصول اگرائی</th>
                    <th className="p-2 border border-slate-800 text-right w-24">باقی بقایا</th>
                    <th className="p-2 border border-slate-800 w-28">وصول کنندہ</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyRecoveries.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-slate-500 border border-slate-800">
                        آج کی تاریخ پر کوئی وصولی درج نہیں کی گئی۔
                      </td>
                    </tr>
                  ) : (
                    dailyRecoveries.map((r, i) => (
                      <tr key={r.id} className="border-b border-slate-800 text-slate-800">
                        <td className="p-2 border border-slate-800 text-center font-mono">{i + 1}</td>
                        <td className="p-2 border border-slate-800 font-mono font-bold text-center">{r.refNo}</td>
                        <td className="p-2 border border-slate-800 text-right font-bold">{r.partyUrduName || r.partyName}</td>
                        <td className="p-2 border border-slate-800 text-center">{r.route}</td>
                        <td className="p-2 border border-slate-800 text-center font-mono uppercase">{r.paymentMode}</td>
                        <td className="p-2 border border-slate-800 text-right font-mono">{r.previousBalance.toLocaleString()}</td>
                        <td className="p-2 border border-slate-800 text-right font-mono font-black bg-slate-100">{r.amount.toLocaleString()}</td>
                        <td className="p-2 border border-slate-800 text-right font-mono font-bold">{r.remainingBalance.toLocaleString()}</td>
                        <td className="p-2 border border-slate-800 text-center text-[11px]">{r.collectedBy}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-200 font-bold border-t-2 border-slate-900 text-slate-900">
                    <td colSpan={6} className="p-2.5 border border-slate-800 text-center text-sm">
                      میزان کل اگرائی (Total Recoveries):
                    </td>
                    <td className="p-2.5 border border-slate-800 text-right font-mono text-base font-black">
                      Rs {totalRecovered.toLocaleString()}
                    </td>
                    <td colSpan={2} className="p-2.5 border border-slate-800 text-center text-[11px]">
                      (نقد: {totalCashRecovered.toLocaleString()} | بینک: {totalBankRecovered.toLocaleString()})
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Reconciliation & Signature Box */}
            <div className="pt-6 border-t-2 border-slate-800 space-y-8">
              <div className="grid grid-cols-3 gap-6 text-xs text-center">
                <div className="p-3 bg-slate-50 border border-slate-300 rounded-lg">
                  <span className="font-bold block mb-1">کل وصول شدہ نقد روکڑ:</span>
                  <span className="font-mono font-bold text-sm">Rs {totalCashRecovered.toLocaleString()}</span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-300 rounded-lg">
                  <span className="font-bold block mb-1">کل آن لائن / بینک ٹرانسفر:</span>
                  <span className="font-mono font-bold text-sm">Rs {totalBankRecovered.toLocaleString()}</span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-300 rounded-lg">
                  <span className="font-bold block mb-1">کل موصولہ اگرائی:</span>
                  <span className="font-mono font-bold text-sm text-emerald-800">Rs {totalRecovered.toLocaleString()}</span>
                </div>
              </div>

              {/* Signature Lines */}
              <div className="grid grid-cols-3 gap-8 pt-8 text-xs text-slate-700">
                <div className="text-center">
                  <div className="border-t border-slate-800 pt-1.5 font-bold">
                    دستخط وصول کنندہ / اگرائی بوائے
                  </div>
                  <span className="text-[10px] text-slate-500">(Recovery Officer)</span>
                </div>
                <div className="text-center">
                  <div className="border-t border-slate-800 pt-1.5 font-bold">
                    دستخط منشی / اکاؤنٹنٹ
                  </div>
                  <span className="text-[10px] text-slate-500">(Munshi / Cashier)</span>
                </div>
                <div className="text-center">
                  <div className="border-t border-slate-800 pt-1.5 font-bold">
                    دستخط مالک / پروپرائیٹر
                  </div>
                  <span className="text-[10px] text-slate-500">(Proprietor Signature)</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
