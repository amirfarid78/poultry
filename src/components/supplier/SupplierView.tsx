import React, { useState, useEffect } from 'react';
import { Party, Purchase, LedgerEntry, UserRole } from '../../types';
import { formatPKR, isVoidReversalRow, sortPartiesBySequence, roundToNearest, resolveFinalBill } from '../../utils/calculations';
import { loadPartySequence } from '../../lib/partySequence';
import { nextDocNumber } from '../../utils/docNumbers';
import { PartyModal } from '../common/PartyModal';
import { NumInput } from '../common/NumInput';
import { LedgerFilterBar } from '../ledger/LedgerFilterBar';
import { LedgerPrintModal } from '../ledger/LedgerPrintModal';
import { LedgerEntryEditModal, LedgerEditPatch } from '../ledger/LedgerEntryEditModal';
import {
  LedgerFilterState,
  DEFAULT_LEDGER_FILTER,
  filterLedgerEntries,
} from '../ledger/ledgerFilter';
import { Building2, Plus, Printer, UserPlus, Edit3, X, Pencil, Trash2 } from 'lucide-react';

interface SupplierViewProps {
  parties: Party[];
  purchases: Purchase[];
  ledgerEntries: LedgerEntry[];
  currentRole: UserRole;
  language: 'en' | 'ur';
  todayMandiRate?: number;
  onAddPurchase: (purchase: Purchase) => void;
  onDeletePurchase?: (purchaseId: string) => boolean | void;
  onOpenReceiptModal: (partyId?: string) => void;
  onAddParty?: (party: Party) => void;
  onUpdateParty?: (party: Party) => void;
  onDeleteParty?: (partyId: string) => boolean | void;
  onEditLedgerEntry?: (entryId: string, patch: LedgerEditPatch) => void;
}

export const SupplierView: React.FC<SupplierViewProps> = ({
  parties,
  purchases,
  ledgerEntries,
  currentRole,
  language,
  todayMandiRate,
  onAddPurchase,
  onDeletePurchase,
  onOpenReceiptModal,
  onAddParty,
  onUpdateParty,
  onDeleteParty,
  onEditLedgerEntry
}) => {
  const isUrdu = language === 'ur';
  // PKT calendar date (YYYY-MM-DD), not UTC.
  const todayPKT = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const partySeq = loadPartySequence();
  const suppliers = sortPartiesBySequence(parties.filter((p) => p.partyType === 'supplier'), partySeq);
  const canEditLedger = currentRole === 'owner' || currentRole === 'manager' || currentRole === 'accountant';
  // Purchase voids use the same roles as the void_purchase() RPC.
  const canDeletePurchase = currentRole === 'owner' || currentRole === 'manager' || currentRole === 'accountant';
  const showActions = (canEditLedger && onEditLedgerEntry) || (canDeletePurchase && onDeletePurchase);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(suppliers[0]?.id || '');
  const [filter, setFilter] = useState<LedgerFilterState>(DEFAULT_LEDGER_FILTER);
  const [editingEntry, setEditingEntry] = useState<LedgerEntry | null>(null);
  const [showPrintModal, setShowPrintModal] = useState(false);

  const [showAddPurchaseModal, setShowAddPurchaseModal] = useState(false);
  const [purchaseRate, setPurchaseRate] = useState<number>(todayMandiRate || 0);
  const [purchaseWeight, setPurchaseWeight] = useState<number>(0);
  const [birdCount, setBirdCount] = useState<number>(0);
  const [mortalityKg, setMortalityKg] = useState<number>(0);
  const [paidCash, setPaidCash] = useState<number>(0);
  const [paidBank, setPaidBank] = useState<number>(0);
  // Round-figure final bill (client 31 Dec 2026): null = follow the
  // computed weight x rate bill live; once typed/rounded, the value
  // holds until "اصل بل پر واپس" clears it.
  const [finalBillOverride, setFinalBillOverride] = useState<number | null>(null);

  const [isAddSupplierModalOpen, setIsAddSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Party | null>(null);

  const selectedSupplier = parties.find((p) => p.id === selectedSupplierId) || suppliers[0];

  // Ctrl+P prints the currently filtered statement.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        e.preventDefault();
        setShowPrintModal(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Deep filter: void visibility, entry-type group, date range, search.
  const supplierEntries = filterLedgerEntries(ledgerEntries, selectedSupplierId, filter);
  const totalDebit = supplierEntries.reduce((s, e) => s + (e.debit || 0), 0);
  const totalCredit = supplierEntries.reduce((s, e) => s + (e.credit || 0), 0);

  // Computed bill (اصل بل) vs final bill (حتمی بل) after round-figure edit.
  const netWeightKgNow = Math.max(0, (purchaseWeight || 0) - (mortalityKg || 0));
  const computedBill = Math.round(((purchaseRate || 0) * netWeightKgNow) / 40);
  const finalBill = resolveFinalBill(computedBill, finalBillOverride);
  const remainingPayable = finalBill.finalAmount - (paidCash || 0) - (paidBank || 0);

  const handleSavePurchase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplier) return;

    const netWeightKg = Math.max(0, (purchaseWeight || 0) - (mortalityKg || 0));
    const computedAmount = Math.round((purchaseRate * netWeightKg) / 40);
    // Saved amount is the final (possibly rounded) bill — supplier is
    // owed exactly this; stock kg and daily profit follow from it.
    const totalAmount = resolveFinalBill(computedAmount, finalBillOverride).finalAmount;
    if (netWeightKg > 0 && totalAmount <= 0) {
      alert(isUrdu ? 'حتمی بل صفر نہیں ہو سکتا — اصل بل پر واپس کریں یا درست رقم لکھیں۔' : 'Final bill cannot be zero.');
      return;
    }
    const totalPaid = (paidCash || 0) + (paidBank || 0);
    const prevBal = selectedSupplier.currentBalance;
    const newBal = prevBal + totalAmount - totalPaid;

    const newPurchase: Purchase = {
      id: `pur-${Date.now()}`,
      purchaseNumber: nextDocNumber('PUR', purchases.map((p) => p.purchaseNumber), 100),
      purchaseDate: todayPKT(),
      supplierId: selectedSupplier.id,
      supplierName: selectedSupplier.name,
      ratePer40kg: purchaseRate,
      grossWeightKg: purchaseWeight,
      mortalityKg: mortalityKg || 0,
      netWeightKg,
      birdCount,
      totalAmount,
      computedAmount: totalAmount !== computedAmount ? computedAmount : undefined,
      paidCash,
      paidBank,
      previousBalance: prevBal,
      newBalance: newBal,
      createdAt: new Date().toISOString()
    };

    onAddPurchase(newPurchase);
    setShowAddPurchaseModal(false);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <Building2 className="w-6 h-6 text-emerald-600" />
            <span>{isUrdu ? 'سپلائر کھاتہ و مرغ و فیڈ خریداری' : 'Supplier Ledger & Procurement'}</span>
          </h2>
          <p className="text-xs text-slate-500">
            {isUrdu 
              ? 'ہیچری اور فیڈ ملز سے خریداری، ادائیگیاں اور بقایا جات کھاتہ' 
              : 'Bird growers, hatcheries, feed mills purchases, supplier running ledger & payments.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setEditingSupplier(null);
              setIsAddSupplierModalOpen(true);
            }}
            className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white px-3 py-2 rounded-xl text-xs font-bold transition shadow-sm"
          >
            <UserPlus className="w-4 h-4 text-emerald-400" />
            <span>{isUrdu ? 'نیا سپلائر درج کریں' : '+ Add Supplier'}</span>
          </button>

          <button
            onClick={() => onOpenReceiptModal(selectedSupplier?.id)}
            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-xl text-xs font-bold transition shadow-sm"
          >
            <span>{isUrdu ? 'سپلائر کو ادائیگی درج کریں' : 'Make Payment to Supplier'}</span>
          </button>

          <button
            onClick={() => { setPurchaseWeight(0); setBirdCount(0); setMortalityKg(0); setPaidCash(0); setPaidBank(0); setFinalBillOverride(null); setPurchaseRate(todayMandiRate || 0); setShowAddPurchaseModal(true); }}
            className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2 rounded-xl text-xs font-bold shadow-md transition"
          >
            <Plus className="w-4 h-4" />
            <span>{isUrdu ? 'نئی خریداری درج کریں' : 'New Purchase'}</span>
          </button>

          <button
            onClick={() => setShowPrintModal(true)}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm"
            title={isUrdu ? 'کھاتہ پرنٹ (Ctrl+P)' : 'Print statement (Ctrl+P)'}
          >
            <Printer className="w-4 h-4" />
            <span>{isUrdu ? 'پرنٹ کھاتہ' : 'Print Ledger'}</span>
          </button>
        </div>
      </div>

      {/* Supplier Picker */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="w-full sm:w-80">
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-bold text-slate-700">
              {isUrdu ? 'سپلائر منتخب کریں:' : 'Select Supplier:'}
            </label>
            {selectedSupplier && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingSupplier(selectedSupplier);
                    setIsAddSupplierModalOpen(true);
                  }}
                  className="text-[11px] font-bold text-blue-700 hover:text-blue-800 flex items-center gap-1"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>{isUrdu ? 'ترمیم پروفائل' : 'Edit Profile'}</span>
                </button>
                {onDeleteParty && (
                  <button
                    type="button"
                    onClick={() => {
                      // The confirm (with linked-record counts) lives in
                      // handleDeleteParty — it owns the full picture.
                      const deleted = onDeleteParty(selectedSupplier.id);
                      if (deleted) {
                        const next = parties.find(
                          (p) => p.partyType === 'supplier' && p.id !== selectedSupplier.id
                        );
                        setSelectedSupplierId(next?.id || '');
                      }
                    }}
                    className="text-[11px] font-bold text-rose-700 hover:text-rose-800 flex items-center gap-1"
                  >
                    <X className="w-3 h-3" />
                    <span>{isUrdu ? 'کھاتہ حذف کریں' : 'Delete Account'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <select
            value={selectedSupplierId}
            onChange={(e) => setSelectedSupplierId(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-800 bg-white"
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {partySeq[s.id] ? `${partySeq[s.id]}. ` : ''}{s.urduName ? `${s.urduName} (${s.name})` : s.name} — Owed: Rs {s.currentBalance.toLocaleString()}
              </option>
            ))}
          </select>
        </div>

        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-right">
          <span className="text-[11px] font-bold text-amber-800 block">
            {isUrdu ? 'سپلائر کو دینا ہے (Payable):' : 'Total Payable to Supplier:'}
          </span>
          <span className="text-xl font-black text-amber-950 font-mono">
            Rs {selectedSupplier?.currentBalance.toLocaleString()}
          </span>
          <div className="mt-1 flex items-center justify-end gap-1.5 text-[11px]">
            <span className="text-slate-500 font-semibold">
              {isUrdu ? 'ابتدائی بیلنس:' : 'Opening:'} Rs {(selectedSupplier?.openingBalance || 0).toLocaleString()}
            </span>
            {canEditLedger && onEditLedgerEntry && (
              <button
                type="button"
                onClick={() => {
                  const openingRow = ledgerEntries.find(
                    (e) => e.partyId === selectedSupplierId && e.refType === 'opening' && !e.isVoid
                  );
                  if (openingRow) {
                    setEditingEntry(openingRow);
                  } else if (selectedSupplier) {
                    setEditingSupplier(selectedSupplier);
                    setIsAddSupplierModalOpen(true);
                  }
                }}
                className="font-bold text-blue-700 hover:text-blue-800 flex items-center gap-0.5"
                title={isUrdu ? 'ابتدائی بیلنس میں ترمیم' : 'Edit opening balance'}
              >
                <Pencil className="w-3 h-3" />
                <span>{isUrdu ? 'ترمیم' : 'Edit'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Deep filter: date presets + range, entry type, search, voided toggle */}
      <LedgerFilterBar filter={filter} onChange={setFilter} language={language} />

      {/* Supplier Ledger Table */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-800">
            {isUrdu ? 'سپلائر کا لین دین رجسٹر (خریداری و ادائیگیاں)' : 'Supplier Transactions & Ledgers'}
          </h3>
          <div className="flex items-center gap-3 text-[11px] font-mono font-bold">
            <span className="text-rose-700">Debit: Rs {totalDebit.toLocaleString()}</span>
            <span className="text-emerald-700">Credit: Rs {totalCredit.toLocaleString()}</span>
            <span className="text-slate-500">{supplierEntries.length} {isUrdu ? 'انٹریاں' : 'entries'}</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left text-slate-700 border-collapse">
            <thead className="bg-slate-100 text-slate-800 uppercase font-bold text-[11px]">
              <tr>
                <th className="p-3 border-b">{isUrdu ? 'تاریخ' : 'Date'}</th>
                <th className="p-3 border-b">{isUrdu ? 'تفصیل' : 'Detail'}</th>
                <th className="p-3 border-b">{isUrdu ? 'منڈی ریٹ' : 'Mandi Rate'}</th>
                <th className="p-3 border-b">{isUrdu ? 'رسید / بل #' : 'Ref #'}</th>
                <th className="p-3 border-b text-right text-rose-700">{isUrdu ? 'خریداری مال (Debit)' : 'Purchase (Debit)'}</th>
                <th className="p-3 border-b text-right text-emerald-700">{isUrdu ? 'ادائیگی رقم (Credit)' : 'Paid (Credit)'}</th>
                <th className="p-3 border-b text-right">{isUrdu ? 'بقایا (دینا ہے)' : 'Running Balance (Payable)'}</th>
                {showActions && (
                  <th className="p-3 border-b text-center no-print">{isUrdu ? 'ترمیم / حذف' : 'Edit / Delete'}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {supplierEntries.length === 0 ? (
                <tr>
                  <td colSpan={showActions ? 8 : 7} className="p-6 text-center text-slate-400">
                    {isUrdu ? 'اس سپلائر کی کوئی پرانی انٹری موجود نہیں ہے' : 'No recorded transactions yet for this supplier.'}
                  </td>
                </tr>
              ) : (
                supplierEntries.map((e) => (
                  <tr key={e.id} className={`hover:bg-slate-50 ${e.isVoid || isVoidReversalRow(e) ? 'opacity-60' : ''}`}>
                    <td className="p-3 font-mono">{e.entryDate}</td>
                    <td className="p-3 font-medium">
                      {isUrdu ? e.detailUrdu : e.detail}
                      {(e.isVoid || isVoidReversalRow(e)) && (
                        <span className="ml-1 text-[9px] font-bold text-rose-700 bg-rose-100 px-1.5 py-0.5 rounded">
                          {isUrdu ? 'وائڈ' : 'VOID'}
                        </span>
                      )}
                    </td>
                    <td className="p-3 font-mono font-bold text-amber-900">
                      {e.mandiRate ? `Rs ${e.mandiRate.toLocaleString()}` : '-'}
                    </td>
                    <td className="p-3 font-mono text-slate-500">{e.folioNo || '-'}</td>
                    <td className="p-3 text-right font-mono font-bold text-rose-700">
                      {e.debit > 0 ? `Rs ${e.debit.toLocaleString()}` : '-'}
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-emerald-700">
                      {e.credit > 0 ? `Rs ${e.credit.toLocaleString()}` : '-'}
                    </td>
                    <td className="p-3 text-right font-mono font-extrabold text-slate-900">
                      Rs {e.runningBalance.toLocaleString()}
                    </td>
                    {showActions && (
                      <td className="p-3 text-center no-print">
                        {!e.isVoid && !isVoidReversalRow(e) && (
                          <span className="inline-flex items-center gap-1">
                            {canEditLedger && onEditLedgerEntry && (
                              <button
                                type="button"
                                onClick={() => setEditingEntry(e)}
                                className="p-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 transition"
                                title={isUrdu ? 'انٹری میں ترمیم' : 'Edit entry'}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDeletePurchase && onDeletePurchase && e.refType === 'purchase' && e.refId && (
                              <button
                                type="button"
                                onClick={() => onDeletePurchase(e.refId!)}
                                className="p-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 transition"
                                title={isUrdu ? 'خریداری حذف کریں' : 'Delete purchase'}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Purchase Modal */}
      {showAddPurchaseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 text-slate-800 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900 mb-3">
              {isUrdu ? 'نئی خریداری درج کریں (برائلر مال یا فیڈ)' : 'Record Farm Purchase'}
            </h3>

            <form onSubmit={handleSavePurchase} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'خریداری ریٹ / 40 کلو:' : 'Purchase Rate / 40kg:'}
                  </label>
                  <NumInput
                    value={purchaseRate}
                    onValueChange={setPurchaseRate}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                    placeholder="0"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'مجموعی وزن (کلو):' : 'Gross Weight (Kg):'}
                  </label>
                  <NumInput
                    value={purchaseWeight}
                    onValueChange={setPurchaseWeight}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                    placeholder="0"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isUrdu ? 'اموات وزن (کلو):' : 'Mortality (Kg):'}
                </label>
                <NumInput
                  value={mortalityKg}
                  onValueChange={setMortalityKg}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  placeholder="0"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isUrdu ? 'مرغ تعداد (Birds):' : 'Bird Count:'}
                </label>
                <NumInput
                  value={birdCount}
                  onValueChange={(n) => setBirdCount(Math.round(n))}
                  integer
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  placeholder="0"
                />
              </div>

              {/* اصل بل + حتمی بل (راؤنڈ فگر) — client 31 Dec 2026 */}
              <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 space-y-2">
                <div className="flex justify-between font-bold">
                  <span>{isUrdu ? 'اصل بل (وزن × ریٹ):' : 'Computed Bill:'}</span>
                  <span className="font-mono text-slate-700">
                    Rs {computedBill.toLocaleString()}
                  </span>
                </div>
                <div>
                  <label className="block font-bold text-emerald-900 mb-1">
                    {isUrdu ? 'حتمی بل (راؤنڈ فگر کر سکتے ہیں):' : 'Final Bill (editable / round figure):'}
                  </label>
                  <NumInput
                    value={finalBill.finalAmount}
                    onValueChange={(n) => setFinalBillOverride(Math.round(n))}
                    integer
                    className="w-full px-3 py-2.5 rounded-xl border-2 border-emerald-400 bg-white text-base font-black font-mono text-emerald-900"
                    placeholder="0"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[100, 500, 1000].map((step) => {
                    const target = roundToNearest(computedBill, step);
                    return (
                      <button
                        key={step}
                        type="button"
                        disabled={computedBill <= 0}
                        onClick={() => setFinalBillOverride(target)}
                        className="flex-1 min-w-[92px] px-2 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white text-[11px] font-bold transition"
                      >
                        {isUrdu ? `قریب ${step.toLocaleString()}: ` : `Nearest ${step}: `}
                        <span className="font-mono">{target.toLocaleString()}</span>
                      </button>
                    );
                  })}
                </div>
                {finalBill.isRounded && (
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className={finalBill.difference < 0 ? 'text-emerald-800' : 'text-amber-800'}>
                      {isUrdu
                        ? `فرق: ${finalBill.difference < 0 ? '−' : '+'}Rs ${Math.abs(finalBill.difference).toLocaleString()} ${finalBill.difference < 0 ? '(کم — رعایت/کمی)' : '(زیادہ)'}`
                        : `Difference: ${finalBill.difference < 0 ? '−' : '+'}Rs ${Math.abs(finalBill.difference).toLocaleString()}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setFinalBillOverride(null)}
                      className="text-blue-700 hover:text-blue-900 underline"
                    >
                      {isUrdu ? 'اصل بل پر واپس' : 'Back to computed bill'}
                    </button>
                  </div>
                )}
                <p className="text-[10px] text-slate-500">
                  {isUrdu
                    ? 'سپلائر کو دینا ہے حتمی بل کے حساب سے ہوگا۔ وزن/ریٹ بدلیں تو حتمی بل خود بدلے گا، مگر ایک بار خود لکھ دیں تو وہی رہے گا۔'
                    : 'Payable follows the final bill. It auto-updates with weight/rate until you edit it.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'موقع پر ادا کیش:' : 'Cash Paid Now:'}
                  </label>
                  <NumInput
                    value={paidCash}
                    onValueChange={setPaidCash}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'بینک سے ادا رقم:' : 'Bank Paid Now:'}
                  </label>
                  <NumInput
                    value={paidBank}
                    onValueChange={setPaidBank}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                    placeholder="0"
                  />
                </div>
              </div>

              {finalBill.finalAmount > 0 && (
                <div className="flex justify-between text-[11px] font-bold px-1">
                  <span className="text-slate-600">
                    {isUrdu ? 'اس خریداری کا باقی دینا ہے:' : 'Remaining payable for this purchase:'}
                  </span>
                  <span className={`font-mono ${remainingPayable < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                    Rs {remainingPayable.toLocaleString()}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddPurchaseModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  {isUrdu ? 'منسوخ' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl"
                >
                  {isUrdu ? 'خریداری محفوظ کریں' : 'Save Purchase'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Supplier Modal */}
      <PartyModal
        isOpen={isAddSupplierModalOpen}
        onClose={() => {
          setIsAddSupplierModalOpen(false);
          setEditingSupplier(null);
        }}
        initialParty={editingSupplier}
        onSaveParty={(party) => {
          if (editingSupplier && onUpdateParty) {
            onUpdateParty(party);
          } else if (onAddParty) {
            onAddParty(party);
            setSelectedSupplierId(party.id);
          }
        }}
        defaultPartyType="supplier"
        language={language}
      />

      {/* Shared printable statement modal (PDF / WhatsApp / print) */}
      {showPrintModal && selectedSupplier && (
        <LedgerPrintModal
          party={selectedSupplier}
          entries={supplierEntries}
          startDate={filter.startDate || '…'}
          endDate={filter.endDate || new Date().toISOString().split('T')[0]}
          language={language}
          onClose={() => setShowPrintModal(false)}
        />
      )}

      {/* Ledger row edit modal */}
      {editingEntry && onEditLedgerEntry && (
        <LedgerEntryEditModal
          entry={editingEntry}
          partyName={selectedSupplier?.urduName || selectedSupplier?.name || ''}
          language={language}
          onClose={() => setEditingEntry(null)}
          onSave={(entryId, patch) => {
            onEditLedgerEntry(entryId, patch);
            setEditingEntry(null);
          }}
        />
      )}
    </div>
  );
};
