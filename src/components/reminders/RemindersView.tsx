import React, { useMemo, useState } from 'react';
import { BellRing, CalendarDays, Check, Plus, Trash2, Undo2 } from 'lucide-react';
import { todayPKT, urduShortDate } from '../../utils/calculations';
import {
  Reminder,
  daysUntil,
  loadReminders,
  relativeDueLabel,
  saveReminders,
  sortReminders,
} from '../../utils/reminders';

interface RemindersViewProps {
  language: 'en' | 'ur';
  /** Existing party names, offered as typing suggestions only — the note
   *  stores plain text and is never linked to a party/account. */
  partyNames: string[];
}

/**
 * یاددہانی — standalone notes/reminders (e.g. "فلاں گاہک کا فلاں تاریخ کا
 * پیمنٹ کا وعدہ"). Deliberately NOT connected to accounting: no balance,
 * ledger or party link. Saved on this device only.
 */
export const RemindersView: React.FC<RemindersViewProps> = ({ language, partyNames }) => {
  const isUrdu = language === 'ur';
  const [reminders, setReminders] = useState<Reminder[]>(() => loadReminders());
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [dueDate, setDueDate] = useState('');
  const today = todayPKT();

  const sorted = useMemo(() => sortReminders(reminders, today), [reminders, today]);

  const persist = (list: Reminder[]) => {
    setReminders(list);
    saveReminders(list);
  };

  const addReminder = () => {
    if (!name.trim() && !note.trim()) return;
    const amt = parseFloat(amount);
    persist([
      {
        id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: name.trim(),
        amount: Number.isFinite(amt) && amt > 0 ? Math.round(amt) : undefined,
        note: note.trim(),
        dueDate: dueDate || undefined,
        done: false,
        createdAt: new Date().toISOString(),
      },
      ...reminders,
    ]);
    setName('');
    setAmount('');
    setNote('');
    setDueDate('');
  };

  const toggleDone = (id: string) =>
    persist(reminders.map((r) => (r.id === id ? { ...r, done: !r.done } : r)));

  const remove = (r: Reminder) => {
    if (window.confirm(isUrdu ? `یہ یاددہانی حذف کر دیں؟\n${r.name} ${r.note}` : 'Delete this reminder?')) {
      persist(reminders.filter((x) => x.id !== r.id));
    }
  };

  const inputCls =
    'w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-emerald-900 text-white p-5 rounded-2xl shadow-sm">
        <h2 className="text-lg font-extrabold flex items-center gap-2">
          <BellRing className="w-5 h-5 text-amber-400" />
          {isUrdu ? 'یاددہانی' : 'Reminders / Notes'}
        </h2>
        <p className="text-xs text-emerald-100/90 mt-1">
          {isUrdu
            ? 'کس بندے سے کتنے پیسے لینے ہیں، کس نے کس تاریخ کا وعدہ کیا — یہاں لکھ کر محفوظ کر لیں۔ یہ صرف یاددہانی ہے، حساب کتاب سے اس کا کوئی تعلق نہیں۔'
            : 'Note who promised what and by when. Reminders only — not linked to accounting.'}
        </p>
      </div>

      {/* Add form */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {isUrdu ? 'نام / پارٹی' : 'Name / Party'}
            </label>
            <input
              className={inputCls}
              value={name}
              onChange={(e) => setName(e.target.value)}
              list="reminder-party-names"
              placeholder={isUrdu ? 'مثلاً: راجہ عمران' : 'e.g. Raja Imran'}
            />
            <datalist id="reminder-party-names">
              {partyNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {isUrdu ? 'رقم (روپے) — اختیاری' : 'Amount (Rs) — optional'}
            </label>
            <input
              className={inputCls}
              type="number"
              inputMode="numeric"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {isUrdu ? 'نوٹ' : 'Note'}
            </label>
            <input
              className={inputCls}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={isUrdu ? 'مثلاً: پیمنٹ کا وعدہ' : 'e.g. payment promised'}
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              {isUrdu ? 'تاریخ وعدہ — اختیاری' : 'Promise date — optional'}
            </label>
            <input
              className={inputCls}
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
        </div>
        <button
          onClick={addReminder}
          disabled={!name.trim() && !note.trim()}
          className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white text-sm font-bold flex items-center gap-1.5 shadow-sm transition"
        >
          <Plus className="w-4 h-4" />
          {isUrdu ? 'یاددہانی محفوظ کریں' : 'Save reminder'}
        </button>
      </div>

      {/* List */}
      {sorted.length === 0 ? (
        <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center text-sm text-slate-500">
          {isUrdu ? 'ابھی کوئی یاددہانی نہیں ہے۔ اوپر سے پہلی یاددہانی لکھیں۔' : 'No reminders yet.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {sorted.map((r) => {
            const d = r.dueDate ? daysUntil(r.dueDate, today) : null;
            const overdue = !r.done && d !== null && d < 0;
            const dueToday = !r.done && d === 0;
            return (
              <div
                key={r.id}
                className={`p-4 rounded-2xl border shadow-sm flex items-start gap-3 ${
                  r.done
                    ? 'bg-slate-50 border-slate-200 opacity-60'
                    : overdue
                      ? 'bg-rose-50 border-rose-300'
                      : dueToday
                        ? 'bg-amber-50 border-amber-300'
                        : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`font-extrabold text-slate-900 ${r.done ? 'line-through' : ''}`}>
                      {r.name || '—'}
                    </span>
                    {r.amount ? (
                      <span className="font-mono font-bold text-emerald-800 text-sm">
                        Rs {r.amount.toLocaleString()}
                      </span>
                    ) : null}
                    {r.dueDate && (
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          overdue
                            ? 'bg-rose-600 text-white'
                            : dueToday
                              ? 'bg-amber-500 text-white'
                              : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        <CalendarDays className="w-3 h-3" />
                        {urduShortDate(r.dueDate)} — {relativeDueLabel(r.dueDate, today)}
                      </span>
                    )}
                  </div>
                  {r.note && (
                    <p className={`text-sm text-slate-600 mt-1 ${r.done ? 'line-through' : ''}`}>{r.note}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => toggleDone(r.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition ${
                      r.done
                        ? 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {r.done ? <Undo2 className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                    {r.done ? (isUrdu ? 'واپس' : 'Undo') : isUrdu ? 'مکمل' : 'Done'}
                  </button>
                  <button
                    onClick={() => remove(r)}
                    className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 transition"
                    title={isUrdu ? 'حذف کریں' : 'Delete'}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
