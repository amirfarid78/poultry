import React, { useEffect, useState } from 'react';
import { AccountItem } from '../../types';
import { X, Check, Wallet, Landmark, PlusCircle, MinusCircle, Scale } from 'lucide-react';
import { normalizeNumericInput } from '../../utils/calculations';

// نقد و بینک بیلنس درستگی + سرمایہ (موری) — client requirements,
// 28 Dec 2026. One owner-facing modal with three simple jobs:
//  1. نقد و بینک بیلنس درست کریں — type the CORRECT cash/bank figure;
//     the difference adjusts against مالک کا سرمایہ (3010) by journal.
//  2. سرمایہ شامل کریں (موری) — owner puts money into the business.
//  3. سرمایہ نکالیں — owner takes money out.
// All posting happens in App.tsx via journal entries, so Paisa
// Circle, dashboard, trial balance and balance sheet stay tied.

export type CapitalToolTab = 'correct' | 'add' | 'withdraw';

interface CapitalToolsModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: AccountItem[];
  language: 'en' | 'ur';
  initialTab?: CapitalToolTab;
  onCorrectBalances: (targets: Record<string, number>) => void;
  onCapitalMove: (kind: 'add' | 'withdraw', accountCode: string, amount: number) => void;
}

const ROWS: { code: string; ur: string; en: string }[] = [
  { code: '1010', ur: 'نقد گلہ', en: 'Cash in Hand (Galla)' },
  { code: '1020', ur: 'بینک بیلنس', en: 'Bank Balance' },
  { code: '1030', ur: 'جاز کیش والٹ', en: 'JazzCash Wallet' },
  { code: '1040', ur: 'ایزی پیسہ والٹ', en: 'Easypaisa Wallet' },
];

export const CapitalToolsModal: React.FC<CapitalToolsModalProps> = ({
  isOpen,
  onClose,
  accounts,
  language,
  initialTab = 'correct',
  onCorrectBalances,
  onCapitalMove,
}) => {
  const isUrdu = language === 'ur';
  const [tab, setTab] = useState<CapitalToolTab>(initialTab);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [moveAmount, setMoveAmount] = useState<string>('');
  const [moveAccount, setMoveAccount] = useState<string>('1010');
  const [savedNote, setSavedNote] = useState<string>('');

  const balanceOf = (code: string) =>
    Math.round(accounts.find((a) => a.code === code)?.balance ?? 0);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setSavedNote('');
      setMoveAmount('');
      setMoveAccount('1010');
      const t: Record<string, string> = {};
      for (const r of ROWS) t[r.code] = String(balanceOf(r.code));
      setTargets(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const handleCorrect = () => {
    const parsed: Record<string, number> = {};
    for (const r of ROWS) {
      const v = Number((targets[r.code] ?? '').replace(/,/g, ''));
      if (Number.isFinite(v)) parsed[r.code] = v;
    }
    onCorrectBalances(parsed);
    setSavedNote(
      isUrdu
        ? 'بیلنس درست ہو گیا ہے — فرق مالک کے سرمائے میں ایڈجسٹ ہو گیا۔'
        : 'Balances corrected — the difference adjusted against owner capital.'
    );
  };

  const handleMove = () => {
    const amt = Number(moveAmount.replace(/,/g, ''));
    if (!Number.isFinite(amt) || amt <= 0) return;
    onCapitalMove(tab === 'add' ? 'add' : 'withdraw', moveAccount, amt);
    setSavedNote(
      tab === 'add'
        ? isUrdu
          ? 'سرمایہ (موری) شامل ہو گیا ہے۔'
          : 'Capital (Mori) added.'
        : isUrdu
          ? 'سرمایہ نکال لیا گیا ہے۔'
          : 'Capital withdrawn.'
    );
    setMoveAmount('');
  };

  const tabBtn = (key: CapitalToolTab, ur: string, en: string, Icon: typeof Scale) => (
    <button
      type="button"
      onClick={() => { setTab(key); setSavedNote(''); }}
      className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2.5 rounded-xl text-xs font-black transition ${
        tab === key ? 'bg-emerald-700 text-white shadow' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
      }`}
    >
      <Icon className="w-4 h-4" />
      <span>{isUrdu ? ur : en}</span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3" dir={isUrdu ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h3 className="text-base font-black text-slate-900">
            {isUrdu ? 'نقد، بینک اور سرمایہ' : 'Cash, Bank & Capital'}
          </h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <div className="flex gap-2">
            {tabBtn('correct', 'بیلنس درست کریں', 'Correct Balances', Scale)}
            {tabBtn('add', 'سرمایہ شامل کریں (موری)', 'Add Capital (Mori)', PlusCircle)}
            {tabBtn('withdraw', 'سرمایہ نکالیں', 'Withdraw Capital', MinusCircle)}
          </div>

          {savedNote && (
            <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold rounded-xl px-3 py-2.5">
              <Check className="w-4 h-4 shrink-0" />
              <span>{savedNote}</span>
            </div>
          )}

          {tab === 'correct' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 font-semibold leading-relaxed">
                {isUrdu
                  ? 'موجودہ بیلنس کے سامنے درست رقم لکھیں۔ جو فرق ہوگا وہ خود بخود مالک کے سرمائے میں ایڈجسٹ ہو جائے گا — کھاتے نہیں بگڑیں گے۔'
                  : 'Type the correct figure next to each balance. The difference adjusts against owner capital automatically — khatas stay untouched.'}
              </p>
              {ROWS.map((r) => (
                <div key={r.code} className="flex items-center gap-3 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5">
                  <span className="flex items-center gap-1.5 text-xs font-black text-slate-700 w-28 shrink-0">
                    {r.code === '1010' ? <Wallet className="w-4 h-4 text-emerald-700" /> : <Landmark className="w-4 h-4 text-blue-700" />}
                    {isUrdu ? r.ur : r.en}
                  </span>
                  <span className="text-[11px] text-slate-500 font-mono whitespace-nowrap">
                    {isUrdu ? 'موجودہ:' : 'Now:'} Rs {balanceOf(r.code).toLocaleString()}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={targets[r.code] ?? ''}
                    onChange={(e) => setTargets((t) => ({ ...t, [r.code]: normalizeNumericInput(e.target.value) }))}
                    className="flex-1 min-w-0 border border-slate-300 rounded-lg px-2 py-1.5 text-sm font-mono font-bold text-left"
                    dir="ltr"
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={handleCorrect}
                className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-black text-sm py-3 rounded-xl shadow transition"
              >
                {isUrdu ? 'بیلنس درست کر کے محفوظ کریں' : 'Save Corrected Balances'}
              </button>
            </div>
          )}

          {tab !== 'correct' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 font-semibold leading-relaxed">
                {tab === 'add'
                  ? isUrdu
                    ? 'کاروبار میں مزید پیسے ڈالنے ہوں تو رقم لکھیں اور منتخب کریں کہ نقد گلے میں آئے یا بینک میں۔ نقد/بینک بھی بڑھے گا اور مالک کا سرمایہ بھی۔'
                    : 'Putting more money into the business? Enter the amount and where it lands — cash/bank and owner capital both increase.'
                  : isUrdu
                    ? 'کاروبار سے پیسے نکالنے ہوں تو رقم لکھیں اور منتخب کریں کہ نقد گلے سے نکلے یا بینک سے۔'
                    : 'Taking money out of the business? Enter the amount and where it comes from.'}
              </p>
              <div className="flex gap-2">
                {(['1010', '1020'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setMoveAccount(code)}
                    className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-black border transition ${
                      moveAccount === code
                        ? 'bg-emerald-700 text-white border-emerald-700 shadow'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-500'
                    }`}
                  >
                    {code === '1010' ? <Wallet className="w-4 h-4" /> : <Landmark className="w-4 h-4" />}
                    <span>{isUrdu ? (code === '1010' ? 'نقد گلہ' : 'بینک') : code === '1010' ? 'Cash (Galla)' : 'Bank'}</span>
                    <span className="font-mono font-bold opacity-80">Rs {balanceOf(code).toLocaleString()}</span>
                  </button>
                ))}
              </div>
              <input
                type="text"
                inputMode="numeric"
                value={moveAmount}
                onChange={(e) => setMoveAmount(normalizeNumericInput(e.target.value))}
                placeholder={isUrdu ? 'رقم لکھیں — مثال: 200000' : 'Amount — e.g. 200000'}
                className="w-full border border-slate-300 rounded-xl px-3 py-3 text-base font-mono font-bold text-left"
                dir="ltr"
              />
              <button
                type="button"
                onClick={handleMove}
                className={`w-full text-white font-black text-sm py-3 rounded-xl shadow transition ${
                  tab === 'add' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                {tab === 'add'
                  ? isUrdu ? 'سرمایہ شامل کریں (موری)' : 'Add Capital (Mori)'
                  : isUrdu ? 'سرمایہ نکالیں' : 'Withdraw Capital'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
