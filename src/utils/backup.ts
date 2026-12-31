// ============================================================================
// Murgh Mandi — complete backup format (src/utils/backup.ts)
//
// Pure serialize / validate helpers for the Settings backup & restore.
// Format v3 wraps the whole AppState plus device-local data (reminders,
// customer route sequence) with metadata (date, exported-by, counts) so a
// restore can show a proper preview before anything is touched.
//
// Restore safety (see lib/dataManagement.restoreBackupReplace): the server
// ledger is trigger-owned, so a restore never writes ledger_entries. It
// wipes via the owner-only clean_all_data RPC, re-inserts parties at their
// OPENING balance, replays live documents in date order (triggers re-post
// the khata and rebuild balances), then applies final party/account
// balances exactly as in the backup. Voided documents are skipped — their
// ledger pair nets to zero, so balances stay correct; only the void audit
// history is not recreated.
// ============================================================================

import type { AppState } from '../services/store';
import type { Reminder } from './reminders';

export const BACKUP_APP_TAG = 'nawaz-poultry-murgh-mandi';
export const BACKUP_VERSION = '3.0.0';
export const LAST_BACKUP_KEY = 'mm_last_backup_at';

export interface BackupCounts {
  parties: number;
  invoices: number;
  receipts: number;
  purchases: number;
  ledgerEntries: number;
  expenses: number;
  generalEntries: number;
  orders: number;
  vehicles: number;
  trips: number;
  inventory: number;
  accounts: number;
  employees: number;
  mandiRates: number;
  reminders: number;
  sequenceEntries: number;
  total: number;
}

export interface BackupFile {
  metadata: {
    app: string;
    software: string;
    version: string;
    exportedAt: string; // ISO
    exportedBy: string | null;
    counts: BackupCounts;
  };
  data: AppState;
  local: {
    reminders: Reminder[];
    partySequence: Record<string, number>;
  };
}

const len = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

export function backupCounts(
  state: AppState,
  reminders: Reminder[] = [],
  partySequence: Record<string, number> = {}
): BackupCounts {
  const counts = {
    parties: len(state.parties),
    invoices: len(state.invoices),
    receipts: len(state.receipts),
    purchases: len(state.purchases),
    ledgerEntries: len(state.ledgerEntries),
    expenses: len(state.expenses),
    generalEntries: len(state.generalEntries),
    orders: len(state.orders),
    vehicles: len(state.vehicles),
    trips: len(state.trips),
    inventory: len(state.inventory),
    accounts: len(state.accounts),
    employees: len(state.employees),
    mandiRates: len(state.mandiRates),
    reminders: reminders.length,
    sequenceEntries: Object.keys(partySequence).length,
    total: 0,
  };
  counts.total =
    counts.parties + counts.invoices + counts.receipts + counts.purchases +
    counts.expenses + counts.generalEntries + counts.orders + counts.vehicles +
    counts.trips + counts.inventory + counts.accounts + counts.employees +
    counts.mandiRates + counts.reminders;
  return counts;
}

export function buildBackup(
  state: AppState,
  opts: {
    exportedBy?: string | null;
    exportedAt?: Date;
    reminders?: Reminder[];
    partySequence?: Record<string, number>;
  } = {}
): BackupFile {
  const reminders = opts.reminders ?? [];
  const partySequence = opts.partySequence ?? {};
  return {
    metadata: {
      app: BACKUP_APP_TAG,
      software: 'Nawaz Poultry (Murgh Mandi) ERP',
      version: BACKUP_VERSION,
      exportedAt: (opts.exportedAt ?? new Date()).toISOString(),
      exportedBy: opts.exportedBy ?? null,
      counts: backupCounts(state, reminders, partySequence),
    },
    data: state,
    local: { reminders, partySequence },
  };
}

/** nawaz-poultry-backup-2026-12-31-1930.json (local date/time, date-wise). */
export function backupFilename(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `nawaz-poultry-backup-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}

export type ValidateResult =
  | { ok: true; backup: BackupFile; legacy: boolean }
  | { ok: false; error: string };

/**
 * Parse + validate a backup file's text. Accepts the v3 format and the
 * legacy export ({metadata:{software,version,exportedAt}, data}) so old
 * backups still restore; rejects corrupt JSON and other apps' files.
 */
export function validateBackup(rawText: string): ValidateResult {
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'فائل پڑھی نہیں جا سکی — یہ درست JSON بیک اپ نہیں ہے۔' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'بیک اپ فائل خالی یا خراب ہے۔' };
  }
  const meta = parsed.metadata;
  if (meta?.app && meta.app !== BACKUP_APP_TAG) {
    return { ok: false, error: 'یہ بیک اپ اس سافٹ ویئر کا نہیں ہے۔' };
  }
  const state: any = parsed.data ?? parsed;
  if (!Array.isArray(state?.parties) || !Array.isArray(state?.invoices)) {
    return { ok: false, error: 'بیک اپ میں گاہک/بلز کا ڈیٹا نہیں ملا — فائل نامکمل ہے۔' };
  }
  const reminders: Reminder[] = Array.isArray(parsed.local?.reminders)
    ? parsed.local.reminders
    : [];
  const partySequence: Record<string, number> =
    parsed.local?.partySequence && typeof parsed.local.partySequence === 'object'
      ? parsed.local.partySequence
      : {};
  const legacy = !meta?.app;
  return {
    ok: true,
    legacy,
    backup: {
      metadata: {
        app: BACKUP_APP_TAG,
        software: meta?.software ?? 'Nawaz Poultry (Murgh Mandi) ERP',
        version: meta?.version ?? 'legacy',
        exportedAt: meta?.exportedAt ?? '',
        exportedBy: meta?.exportedBy ?? null,
        // Recompute from the actual data — never trust file-declared counts.
        counts: backupCounts(state as AppState, reminders, partySequence),
      },
      data: state as AppState,
      local: { reminders, partySequence },
    },
  };
}

/**
 * Documents to replay on restore, in chronological order across types so
 * trigger-posted running balances follow the original khata order.
 * Voided documents are excluded (their ledger pair nets zero).
 */
export function restoreDocQueue(state: AppState): {
  queue: { table: 'invoices' | 'receipts' | 'purchases'; doc: any }[];
  skippedVoid: number;
} {
  const items: { table: 'invoices' | 'receipts' | 'purchases'; doc: any; date: string }[] = [];
  let skippedVoid = 0;
  for (const doc of state.invoices ?? []) {
    if ((doc as any).isVoid) { skippedVoid++; continue; }
    items.push({ table: 'invoices', doc, date: (doc as any).invoiceDate ?? '' });
  }
  for (const doc of state.receipts ?? []) {
    if ((doc as any).isVoid) { skippedVoid++; continue; }
    items.push({ table: 'receipts', doc, date: (doc as any).receiptDate ?? '' });
  }
  for (const doc of state.purchases ?? []) {
    if ((doc as any).isVoid) { skippedVoid++; continue; }
    items.push({ table: 'purchases', doc, date: (doc as any).purchaseDate ?? '' });
  }
  items.sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1
    : String(a.doc.createdAt ?? '') < String(b.doc.createdAt ?? '') ? -1 : 1
  );
  return { queue: items.map(({ table, doc }) => ({ table, doc })), skippedVoid };
}

// ============================================================================
// Auto-backup scheduling + retention (pure logic, unit-tested)
// Web-app reality: nothing runs while the app is closed, so the auto-backup
// check happens on app open (and hourly while open). A backup is due when
// the last auto-backup is >= 24h old. Retention: auto-backups older than
// 30 days are deleted so phone storage never fills; manual backups are
// kept unless the owner turns their محفوظ رکھیں (keep) toggle off.
// ============================================================================

export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const BACKUP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const AUTO_BACKUP_ENABLED_KEY = 'mm_auto_backup_enabled';
export const LAST_AUTO_BACKUP_KEY = 'mm_last_auto_backup_at';
export const BACKUP_STORAGE_WARNING_KEY = 'mm_backup_storage_warning';

export interface StoredBackupMeta {
  id: string;
  createdAt: string; // ISO
  type: 'auto' | 'manual';
  keep: boolean; // محفوظ رکھیں — exempt from 30-day deletion
  size: number; // bytes of stored JSON
  counts: BackupCounts;
  filename: string;
}

/** Due when never run, or last auto-backup is at least 24h old. */
export function isAutoBackupDue(
  lastAutoAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!lastAutoAt) return true;
  const last = new Date(lastAutoAt).getTime();
  if (Number.isNaN(last)) return true;
  return now.getTime() - last >= AUTO_BACKUP_INTERVAL_MS;
}

/** Next due time (ISO) given the last auto-backup, or null if due now. */
export function nextAutoBackupAt(
  lastAutoAt: string | null | undefined,
  now: Date = new Date()
): string | null {
  if (isAutoBackupDue(lastAutoAt, now)) return null;
  return new Date(new Date(lastAutoAt as string).getTime() + AUTO_BACKUP_INTERVAL_MS).toISOString();
}

/**
 * Which stored backups the 30-day retention should delete: auto-backups
 * strictly older than 30 days, plus manual ones older than 30 days whose
 * keep toggle is off. Exactly 30 days old is kept (boundary).
 */
export function selectBackupsToPrune(
  metas: StoredBackupMeta[],
  now: Date = new Date()
): StoredBackupMeta[] {
  return metas.filter((m) => {
    const created = new Date(m.createdAt).getTime();
    if (Number.isNaN(created)) return false;
    if (now.getTime() - created <= BACKUP_RETENTION_MS) return false;
    return m.type === 'auto' ? !m.keep : !m.keep;
  });
}
