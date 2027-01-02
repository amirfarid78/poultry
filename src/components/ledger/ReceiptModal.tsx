import React, { useState, useEffect, useRef } from 'react';
import { Party, ReceiptVoucher, PaymentMode } from '../../types';
import { formatPKR, todayPKT, computeRoundFigure } from '../../utils/calculations';
import { NumInput } from '../common/NumInput';
import { nextDocNumber } from '../../utils/docNumbers';
import { Receipt, X, CheckCircle, CreditCard, Banknote, Building } from 'lucide-react';

interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  parties: Party[];
  receipts?: ReceiptVoucher[];
  preselectedPartyId?: string;
  onSaveReceipt: (receipt: ReceiptVoucher, roundAdjustment?: number) => void;
  language: 'en' | 'ur';
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  isOpen,
  onClose,
  parties,
  receipts = [],
  preselectedPartyId,
  onSaveReceipt,
  language
}) => {
  const isUrdu = language === 'ur';

  const [partyId, setPartyId] = useState<string>(preselectedPartyId || parties[0]?.id || '');
  const [receiptDate, setReceiptDate] = useState<string>(todayPKT());
  const [amount, setAmount] = useState<number>(0); // blank — user types the actual received amount
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [bankName, setBankName] = useState<string>('');
  const [refNo, setRefNo] = useState<string>('');
  const [collectedBy, setCollectedBy] = useState<string>('');
  const [notes, setNotes] = useState<string>('نقد وصولی برائے کھاتہ');
  // Round-figure settlement (client, 31 Dec 2026): فرق ختم کریں toggle
  // + اوپر نیچے adjustment field. Adjustment auto-fills with the
  // remaining difference until the user edits it by hand.
  const [roundOn, setRoundOn] = useState<boolean>(false);
  // One tap = one voucher. A double-tap / Enter+click before the modal
  // unmounts used to invoke handleSubmit twice; each call minted a new
  // UUID with the SAME receipt number, posting the collection twice
  // (REC-9450 twice in Samiullah's khata, 2 Jan 2027).
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [adjustment, setAdjustment] = useState<number>(0);
  const [adjEdited, setAdjEdited] = useState<boolean>(false);

  // Reset the WHOLE form every time the modal opens. The modal stays
  // mounted between uses, so without this the previous customer's amount
  // stayed pre-filled for the next party — one stray tap on Save created
  // a duplicate receipt for the wrong party (client-reported 12 Dec 2026:
  // Zaheer's amount carried into the next receipt, then deleting the
  // duplicate left a VOID line in the khata).
  useEffect(() => {
    if (!isOpen) return;
    if (preselectedPartyId) setPartyId(preselectedPartyId);
    setReceiptDate(todayPKT());
    setAmount(0);
    setPaymentMode('cash');
    setBankName('');
    setRefNo('');
    setCollectedBy('');
    setNotes('نقد وصولی برائے کھاتہ');
    submittingRef.current = false;
    setSubmitting(false);
    setRoundOn(false);
    setAdjustment(0);
    setAdjEdited(false);
  }, [isOpen, preselectedPartyId]);

  // NOTE: every hook must stay ABOVE the `if (!isOpen) return null`
  // below. This modal stays mounted while closed; a hook after the
  // early return changes the hook count on open and React crashes
  // the whole app (error #310, client crash 31 Dec 2026 when the
  // round-figure auto-fill effect was added after the return).
  const selectedParty = parties.find((p) => p.id === partyId) || parties[0];
  const curBal = selectedParty?.currentBalance || 0;

  // Auto-fill adjustment = remaining difference (final balance 0)
  // until the user edits the اوپر نیچے field by hand.
  useEffect(() => {
    if (roundOn && !adjEdited) setAdjustment(curBal - (amount || 0));
  }, [roundOn, adjEdited, curBal, amount]);

  if (!isOpen) return null;
  
  // New balance calculation:
  // If customer: paying reduces their balance: curBal - amount
  // If supplier: paying reduces our payable: curBal - amount
  const newBalance = curBal - (amount || 0);
  const isSupplier = selectedParty?.partyType === 'supplier';
  const round = computeRoundFigure(
    isSupplier ? 'supplier' : 'customer',
    curBal,
    amount || 0,
    roundOn ? adjustment : 0
  );
  const finalBalance = round.finalBalance;
  const showRound = curBal > 0 && amount > 0 && round.difference !== 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!selectedParty || amount <= 0) return;
    submittingRef.current = true;
    setSubmitting(true);

    // Sequential max+1, never random: receipt_number is UNIQUE, and the old
    // random 1000–9999 scheme collided by birthday paradox — the colliding
    // receipt then failed replay forever (retry can never fix a duplicate).
    const receiptNo = nextDocNumber('REC', receipts.map((r) => r.receiptNumber), 1000);
    const token = `tok-rec-${Date.now().toString(36)}`;

    const newReceipt: ReceiptVoucher = {
      id: `rec-${Date.now()}`,
      receiptNumber: receiptNo,
      receiptDate,
      partyId: selectedParty.id,
      partyType: selectedParty.partyType,
      amount,
      paymentMode,
      bankName: paymentMode !== 'cash' ? bankName : undefined,
      refNo,
      notes,
      collectedBy,
      previousBalance: curBal,
      newBalance,
      shareToken: token,
      createdAt: new Date().toISOString()
    };

    onSaveReceipt(newReceipt, roundOn && adjustment !== 0 ? Math.round(adjustment) : undefined);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 text-slate-800 shadow-2xl animate-in fade-in zoom-in-95">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                {isSupplier ? (isUrdu ? 'سپلائر کو ادائیگی واؤچر' : 'Supplier Payment Voucher') : (isUrdu ? 'صرف رقم وصولی واؤچر (کوئی مال نہیں)' : 'Payment Only Receipt Voucher')}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isSupplier ? (isUrdu ? 'منڈی والے کو نقد یا آن لائن ادائیگی کا اندراج' : 'Record payment to supplier directly to khata') : (isUrdu ? 'کھاتہ میں نقد یا آن لائن رقم کی براہ راست وصولی کا اندراج' : 'Record cash or online collection directly to khata')}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Party Selection */}
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              {isUrdu ? 'گاہک یا سپلائر منتخب کریں:' : 'Select Party:'}
            </label>
            <select
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-800"
            >
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.urduName ? `${p.urduName} (${p.name})` : p.name}{p.partyType === 'supplier' ? (isUrdu ? ' — سپلائر' : ' — Supplier') : ''} — {isUrdu ? 'بقایا' : 'Bal'}: {formatPKR(p.currentBalance, true, language)}
                </option>
              ))}
            </select>
          </div>

          {/* Date & Amount */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isUrdu ? 'تاریخ:' : 'Date:'}
              </label>
              <input
                type="date"
                value={receiptDate}
                onChange={(e) => setReceiptDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-slate-800"
                required
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                {isSupplier ? (isUrdu ? 'ادائیگی رقم (روپے):' : 'Payment Amount (PKR):') : (isUrdu ? 'وصول شدہ رقم (روپے):' : 'Amount Received (PKR):')}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-400 font-bold">Rs</span>
                <NumInput
                  value={amount}
                  onValueChange={setAmount}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 font-mono text-sm font-bold text-slate-900"
                  placeholder="0"
                  required
                />
              </div>
            </div>
          </div>

          {/* Payment Mode */}
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              {isSupplier ? (isUrdu ? 'ادائیگی کا ذریعہ:' : 'Payment Mode:') : (isUrdu ? 'وصولی کا ذریعہ:' : 'Collection Mode:')}
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['cash', 'bank_transfer', 'jazzcash'] as PaymentMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPaymentMode(mode)}
                  className={`p-2 rounded-xl border text-center font-bold capitalize transition ${
                    paymentMode === mode 
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800' 
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {mode === 'cash' ? (isUrdu ? 'نقد (Cash)' : 'Cash') : mode === 'bank_transfer' ? (isUrdu ? 'بینک' : 'Bank') : 'JazzCash / Easy'}
                </button>
              ))}
            </div>
          </div>

          {/* Bank / Reference Details if non-cash */}
          {paymentMode !== 'cash' && (
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {isUrdu ? 'بینک / والٹ کا نام:' : 'Bank / Wallet:'}
                </label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {isUrdu ? 'ٹرانزیکشن / سلپ نمبر:' : 'Trx Ref #:'}
                </label>
                <input
                  type="text"
                  value={refNo}
                  onChange={(e) => setRefNo(e.target.value)}
                  placeholder="TXN-12345"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
              </div>
            </div>
          )}

          {/* Collected By (اگرائی کنندہ) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isUrdu ? 'وصول کنندہ / اگرائی بوائے:' : 'Collected By (Recovery Staff):'}
              </label>
              <select
                value={collectedBy}
                onChange={(e) => setCollectedBy(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-bold bg-white text-xs"
              >
                <option value="">{isUrdu ? '— منتخب کریں —' : '— Select —'}</option>
                <option value="منشی راشد (Munshi)">منشی راشد (Munshi)</option>
                <option value="محمد طارق (Driver)">محمد طارق (Driver)</option>
                <option value="نوید اختر (Driver)">نوید اختر (Driver)</option>
                <option value="وقاص احمد (اگرائی بوائے)">وقاص احمد (اگرائی بوائے)</option>
                <option value="آن لائن / بینک ٹرانسفر">آن لائن / بینک ٹرانسفر</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {isUrdu ? 'تفصیل / نوٹ:' : 'Narration / Notes:'}
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
              />
            </div>
          </div>

          {/* Round-figure settlement: فرق ختم کریں (راؤنڈ فگر) */}
          {showRound && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={roundOn}
                  onChange={(e) => {
                    setRoundOn(e.target.checked);
                    setAdjEdited(false);
                  }}
                  className="w-4 h-4 accent-emerald-700"
                />
                <span className="font-black text-amber-950">
                  {isUrdu ? 'فرق ختم کریں (راؤنڈ فگر)' : 'Write off difference (round figure)'}
                </span>
                <span className="text-[11px] font-bold text-amber-800">
                  {isSupplier
                    ? (isUrdu ? `دینا ہے Rs ${curBal.toLocaleString()}` : `Payable Rs ${curBal.toLocaleString()}`)
                    : (isUrdu ? `لینا ہے Rs ${curBal.toLocaleString()}` : `Receivable Rs ${curBal.toLocaleString()}`)}
                </span>
              </label>
              {roundOn && (
                <>
                  <div className="flex items-center gap-2">
                    <label className="font-bold text-slate-700 whitespace-nowrap">
                      {isUrdu ? 'فرق اوپر نیچے (روپے):' : 'Adjustment +/- (Rs):'}
                    </label>
                    <NumInput
                      value={adjustment}
                      onValueChange={(n) => {
                        setAdjEdited(true);
                        setAdjustment(Math.round(n));
                      }}
                      allowNegative
                      integer
                      className="w-32 px-3 py-1.5 rounded-xl border border-amber-300 font-mono text-sm font-bold text-slate-900 bg-white"
                      placeholder="0"
                    />
                    <span className="text-[11px] font-bold text-amber-900">
                      {adjustment > 0
                        ? (isSupplier ? (isUrdu ? 'رعایت ملی' : 'Discount received') : (isUrdu ? 'رعایت دی' : 'Discount given'))
                        : adjustment < 0
                          ? (isSupplier ? (isUrdu ? 'اضافی ادائیگی' : 'Extra paid') : (isUrdu ? 'اضافی وصولی' : 'Extra received'))
                          : ''}
                    </span>
                  </div>
                  <p className="text-[11px] font-bold text-slate-700">
                    {isSupplier
                      ? (isUrdu
                          ? `ادائیگی Rs ${amount.toLocaleString()}، فرق Rs ${adjustment.toLocaleString()}، باقی دینا ہے Rs ${finalBalance.toLocaleString()}`
                          : `Payment Rs ${amount.toLocaleString()}, difference Rs ${adjustment.toLocaleString()}, remaining payable Rs ${finalBalance.toLocaleString()}`)
                      : (isUrdu
                          ? `وصولی Rs ${amount.toLocaleString()}، فرق Rs ${adjustment.toLocaleString()}، باقی لینا ہے Rs ${finalBalance.toLocaleString()}`
                          : `Received Rs ${amount.toLocaleString()}, difference Rs ${adjustment.toLocaleString()}, remaining receivable Rs ${finalBalance.toLocaleString()}`)}
                  </p>
                </>
              )}
            </div>
          )}

          {/* Preview of Balance Change */}
          <div className="p-3 rounded-xl bg-slate-900 text-white flex items-center justify-between font-mono">
            <div>
              <span className="text-[10px] text-slate-400 uppercase block">
                {isUrdu ? 'سابقہ بقایا' : 'Previous Balance'}
              </span>
              <span className="text-sm font-bold text-slate-200">
                {formatPKR(curBal, true, language)}
              </span>
            </div>
            <div className="text-center text-emerald-400 font-bold">
              → (-Rs {amount.toLocaleString()}{roundOn && adjustment !== 0 ? ` ${adjustment > 0 ? '−' : '+'} فرق Rs ${Math.abs(adjustment).toLocaleString()}` : ''}) →
            </div>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 uppercase block">
                {isUrdu ? 'نیا بقایا' : 'New Balance'}
              </span>
              <span className={`text-base font-black ${finalBalance < 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {formatPKR(finalBalance, true, language)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-xl"
            >
              {isUrdu ? 'منسوخ' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-lg transition"
            >
              {isSupplier ? (isUrdu ? 'ادائیگی محفوظ کریں' : 'Save Payment') : (isUrdu ? 'وصولی محفوظ کریں' : 'Save Receipt Voucher')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
