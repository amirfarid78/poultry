// ============================================================================
// Murgh Mandi — on-device backup store + auto-backup runner.
//
// Auto-backups live in IndexedDB (db `mm_backups`, separate from the sync
// outbox DB) as plain JSON with metadata in a second store so listing them
// in Settings never loads megabytes of payload. Retention (30 days) and
// the 24h due-check are pure functions in utils/backup.ts.
//
// Web-app reality: nothing executes while the app is closed. The runner is
// called on app open (owner session) and hourly while open; if the last
// auto-backup is >= 24h old it silently creates a new one. Every failure
// here is swallowed into a Settings warning — backup must never crash the
// app or block entries.
// ============================================================================

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AppState } from '../services/store';
import {
  buildBackup,
  backupFilename,
  isAutoBackupDue,
  selectBackupsToPrune,
  AUTO_BACKUP_ENABLED_KEY,
  LAST_AUTO_BACKUP_KEY,
  LAST_BACKUP_KEY,
  BACKUP_STORAGE_WARNING_KEY,
  type StoredBackupMeta,
} from '../utils/backup';
import { loadReminders } from '../utils/reminders';
import { loadPartySequence } from './partySequence';

interface MmBackupsDb extends DBSchema {
  meta: { key: string; value: StoredBackupMeta };
  data: { key: string; value: string }; // backup JSON text
}

const DB_NAME = 'mm_backups';
let dbPromise: Promise<IDBPDatabase<MmBackupsDb>> | null = null;

function getDb(): Promise<IDBPDatabase<MmBackupsDb>> {
  if (!dbPromise) {
    dbPromise = openDB<MmBackupsDb>(DB_NAME, 1, {
      upgrade(db) {
        db.createObjectStore('meta', { keyPath: 'id' });
        db.createObjectStore('data');
      },
      blocked() { /* another tab holds an older version — writes retry later */ },
      terminated() { dbPromise = null; },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

const lsGet = (k: string): string | null => {
  try { return localStorage.getItem(k); } catch { return null; }
};
const lsSet = (k: string, v: string) => {
  try { localStorage.setItem(k, v); } catch { /* ignore */ }
};
const lsDel = (k: string) => {
  try { localStorage.removeItem(k); } catch { /* ignore */ }
};

export function autoBackupEnabled(): boolean {
  return lsGet(AUTO_BACKUP_ENABLED_KEY) !== '0'; // default ON
}
export function setAutoBackupEnabled(on: boolean): void {
  lsSet(AUTO_BACKUP_ENABLED_KEY, on ? '1' : '0');
}
export function lastAutoBackupAt(): string | null {
  return lsGet(LAST_AUTO_BACKUP_KEY);
}
export function backupStorageWarning(): string | null {
  return lsGet(BACKUP_STORAGE_WARNING_KEY);
}

export async function listStoredBackups(): Promise<StoredBackupMeta[]> {
  try {
    const db = await getDb();
    const metas = await db.getAll('meta');
    return metas.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch {
    return [];
  }
}

export async function getStoredBackupJson(id: string): Promise<string | null> {
  try {
    const db = await getDb();
    return (await db.get('data', id)) ?? null;
  } catch {
    return null;
  }
}

export async function deleteStoredBackup(id: string): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction(['meta', 'data'], 'readwrite');
    await tx.objectStore('meta').delete(id);
    await tx.objectStore('data').delete(id);
    await tx.done;
  } catch { /* ignore */ }
}

export async function setStoredBackupKeep(id: string, keep: boolean): Promise<void> {
  try {
    const db = await getDb();
    const meta = await db.get('meta', id);
    if (meta) await db.put('meta', { ...meta, keep });
  } catch { /* ignore */ }
}

/** Delete every backup past the 30-day retention. Returns count deleted. */
export async function pruneOldBackups(now: Date = new Date()): Promise<number> {
  const metas = await listStoredBackups();
  const doomed = selectBackupsToPrune(metas, now);
  for (const m of doomed) await deleteStoredBackup(m.id);
  return doomed.length;
}

async function putBackup(meta: StoredBackupMeta, json: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['meta', 'data'], 'readwrite');
  await tx.objectStore('meta').put(meta);
  await tx.objectStore('data').put(json, meta.id);
  await tx.done;
}

/**
 * Save a backup into the on-device list. On quota/write failure, prune the
 * oldest auto-backups (never the one being saved) and retry once; if it
 * still fails, record an Urdu warning for Settings instead of throwing.
 */
export async function saveStoredBackup(
  meta: StoredBackupMeta,
  json: string
): Promise<{ ok: boolean; warning: string | null }> {
  try {
    await putBackup(meta, json);
    lsDel(BACKUP_STORAGE_WARNING_KEY);
    return { ok: true, warning: null };
  } catch {
    // Storage full/blocked: free space from oldest auto-backups, retry once.
    try {
      const metas = await listStoredBackups();
      const oldestAuto = metas
        .filter((m) => m.type === 'auto' && !m.keep && m.id !== meta.id)
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
      for (const m of oldestAuto.slice(0, 5)) await deleteStoredBackup(m.id);
      await putBackup(meta, json);
      lsDel(BACKUP_STORAGE_WARNING_KEY);
      return { ok: true, warning: null };
    } catch {
      const warning =
        'فون کی اسٹوریج بھری ہوئی ہے — نیا بیک اپ محفوظ نہیں ہو سکا۔ پرانے بیک اپ حذف کر کے جگہ بنائیں۔';
      lsSet(BACKUP_STORAGE_WARNING_KEY, warning);
      return { ok: false, warning };
    }
  }
}

function newBackupId(type: 'auto' | 'manual'): string {
  return `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Build a backup of current state and store it in the on-device list. */
export async function createAndStoreBackup(
  state: AppState,
  type: 'auto' | 'manual',
  exportedBy: string | null
): Promise<{ meta: StoredBackupMeta; json: string; ok: boolean; warning: string | null }> {
  const backup = buildBackup(state, {
    exportedBy,
    reminders: loadReminders(),
    partySequence: loadPartySequence(),
  });
  const json = JSON.stringify(backup);
  const meta: StoredBackupMeta = {
    id: newBackupId(type),
    createdAt: backup.metadata.exportedAt,
    type,
    keep: type === 'manual', // manual kept until owner un-toggles; auto pruned at 30d
    size: new Blob([json]).size,
    counts: backup.metadata.counts,
    filename: backupFilename(new Date(backup.metadata.exportedAt)),
  };
  const { ok, warning } = await saveStoredBackup(meta, json);
  if (ok) {
    lsSet(LAST_BACKUP_KEY, meta.createdAt);
    if (type === 'auto') lsSet(LAST_AUTO_BACKUP_KEY, meta.createdAt);
  }
  return { meta, json, ok, warning };
}

let autoRunning = false;

/**
 * Silent auto-backup: runs on app open + hourly while open (owner only,
 * enforced by caller). Creates a backup when >= 24h since the last auto
 * one, then prunes >30-day backups. Never throws, never blocks the UI.
 * Skips an empty state (app still loading / fresh install) so a blank
 * backup never replaces a good one in the list's newest slot.
 */
export async function runAutoBackupIfDue(
  state: AppState,
  exportedBy: string | null
): Promise<'created' | 'not-due' | 'disabled' | 'empty' | 'failed'> {
  if (autoRunning) return 'not-due';
  if (!autoBackupEnabled()) return 'disabled';
  if (!isAutoBackupDue(lastAutoBackupAt())) {
    // Still enforce retention even when no new backup is due.
    void pruneOldBackups().catch(() => {});
    return 'not-due';
  }
  if ((state.parties?.length ?? 0) === 0 && (state.invoices?.length ?? 0) === 0) {
    return 'empty';
  }
  autoRunning = true;
  try {
    const { ok } = await createAndStoreBackup(state, 'auto', exportedBy);
    await pruneOldBackups().catch(() => 0);
    return ok ? 'created' : 'failed';
  } catch {
    return 'failed';
  } finally {
    autoRunning = false;
  }
}
