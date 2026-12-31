import { todayPKT } from './calculations';

/**
 * یاددہانی (reminders/notes) — standalone, deliberately NOT linked to any
 * accounting: a plain note that such-and-such person promised payment on
 * such-and-such date. Stored on this device only (localStorage), like the
 * customer route sequence numbers — no migration, no ledger effect.
 */
export interface Reminder {
  id: string;
  name: string; // free text party/person name (no party_id link)
  amount?: number; // optional Rs to take
  note: string; // free text, e.g. پیمنٹ کا وعدہ
  dueDate?: string; // optional YYYY-MM-DD promise date
  done: boolean;
  createdAt: string;
}

export const REMINDERS_KEY = 'mm_reminders_v1';
export const REMINDERS_CHANGED_EVENT = 'mm-reminders-changed';

export function loadReminders(): Reminder[] {
  try {
    const raw = localStorage.getItem(REMINDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Shape-validate every item: corrupt/old-shape storage must yield
    // an empty (or cleaned) list, never a render crash.
    return parsed
      .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
      .map((r) => ({
        id: typeof r.id === 'string' ? r.id : `rem-${Math.random().toString(36).slice(2, 9)}`,
        name: typeof r.name === 'string' ? r.name : '',
        amount: typeof r.amount === 'number' && Number.isFinite(r.amount) ? r.amount : undefined,
        note: typeof r.note === 'string' ? r.note : '',
        dueDate:
          typeof r.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dueDate)
            ? r.dueDate
            : undefined,
        done: r.done === true,
        createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
      }));
  } catch {
    return [];
  }
}

export function saveReminders(list: Reminder[]): void {
  try {
    localStorage.setItem(REMINDERS_KEY, JSON.stringify(list));
  } catch {
    /* storage full/unavailable — note simply won't persist */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(REMINDERS_CHANGED_EVENT));
  }
}

/** Whole days from today to dueDate (negative = overdue). */
export function daysUntil(dueDate: string, today: string = todayPKT()): number {
  const a = new Date(`${today}T00:00:00Z`).getTime();
  const b = new Date(`${dueDate}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

/** Overdue + due-today, not done — drives the tab badge and dashboard banner. */
export function dueReminderCount(list: Reminder[], today: string = todayPKT()): number {
  return list.filter((r) => !r.done && r.dueDate && daysUntil(r.dueDate, today) <= 0).length;
}

/** Overdue first, then today, then upcoming by date, then no-date; done last. */
export function sortReminders(list: Reminder[], today: string = todayPKT()): Reminder[] {
  const rank = (r: Reminder): [number, string] => {
    if (r.done) return [4, r.dueDate || '9999-12-31'];
    if (!r.dueDate) return [3, '9999-12-31'];
    const d = daysUntil(r.dueDate, today);
    if (d < 0) return [0, r.dueDate];
    if (d === 0) return [1, r.dueDate];
    return [2, r.dueDate];
  };
  return [...list].sort((a, b) => {
    const [ra, da] = rank(a);
    const [rb, db] = rank(b);
    return ra - rb || da.localeCompare(db) || a.createdAt.localeCompare(b.createdAt);
  });
}

/** آج / کل / X دن گزر گئے / X دن باقی */
export function relativeDueLabel(dueDate: string, today: string = todayPKT()): string {
  const d = daysUntil(dueDate, today);
  if (d === 0) return 'آج';
  if (d === 1) return 'کل';
  if (d === -1) return 'کل گزر گیا';
  if (d < 0) return `${-d} دن گزر گئے`;
  return `${d} دن باقی`;
}
