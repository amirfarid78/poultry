// ============================================================================
// Murgh Mandi ERP — offline persistence (src/lib/offline.ts)
//
// IndexedDB (via idb) backing two stores:
//   * mm_outbox — durable write queue; every offline mutation is enqueued here
//     and replayed against Supabase by the sync engine (src/lib/sync.ts).
//   * mm_cache  — offline bootstrap snapshots (e.g. last good fetchAll result).
// ============================================================================

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type OutboxOp = 'insert' | 'update' | 'delete' | 'upsert';

export interface OutboxEntry {
  /** Queue id (random UUID, keyPath). */
  id: string;
  op: OutboxOp;
  /** Server table name, e.g. 'invoices'. See OutboxTable in db.ts. */
  table: string;
  /** camelCase app payload (the sync engine maps it to a DB row). */
  payload: Record<string, unknown>;
  /** Client-generated entity id used for idempotent replay. */
  idempotency_key: string;
  created_at: string;
  attempts: number;
  last_error: string | null;
  /**
   * Quarantined after MAX_SYNC_ATTEMPTS consecutive failures: no longer
   * retried automatically, excluded from the pending count (so one poison
   * entry can't wedge the whole queue or block the post-sync refresh), and
   * surfaced in the UI with its error + a manual retry action.
   */
  dead?: boolean;
}

/**
 * Consecutive replay failures before an entry is quarantined as dead.
 * At the 30s sync tick this is ~12 minutes of continuous failure. 8 was too
 * small: a phone that is "online" but unreachable (dead zone, captive
 * portal) burned through it in ~4 minutes and quarantined legit entries.
 * The engine continues past failures either way, so a longer fuse only
 * delays the manual-retry surfacing — it never wedges the queue.
 */
export const MAX_SYNC_ATTEMPTS = 24;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && UUID_RE.test(v);

const strOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v ? v : null;

/**
 * The entity id an outbox entry acts on. The void/edit pseudo-tables carry
 * it under their own payload key (invoiceId / receiptId / entryId), not `id`.
 */
export function outboxEntityId(entry: OutboxEntry): string | null {
  const p = entry.payload as Record<string, unknown>;
  switch (entry.table) {
    case 'invoice_voids':
      return strOrNull(p.invoiceId) ?? strOrNull(p.id);
    case 'receipt_voids':
      return strOrNull(p.receiptId) ?? strOrNull(p.id);
    case 'purchase_voids':
      return strOrNull(p.purchaseId) ?? strOrNull(p.id);
    case 'ledger_edits':
      return strOrNull(p.entryId) ?? strOrNull(p.id);
    case 'party_deletes':
      return strOrNull(p.partyId) ?? strOrNull(p.id);
    case 'journal_entries': {
      // Inserts wrap the entry ({ entry }); deletes carry { id, partyId }.
      // Without the nested fallback a pending JV was invisible to the
      // reconciler (no doc shield, no party shield).
      const entry = p.entry as Record<string, unknown> | undefined;
      return strOrNull(p.id) ?? strOrNull(entry?.id);
    }
    default:
      return strOrNull(p.id);
  }
}

export interface CacheEntry {
  key: string;
  data: unknown;
  updated_at: string;
}

interface MmDb extends DBSchema {
  mm_outbox: {
    key: string;
    value: OutboxEntry;
    indexes: { 'by-created': string };
  };
  mm_cache: {
    key: string;
    value: CacheEntry;
  };
}

const DB_NAME = 'murgh-mandi-erp';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<MmDb>> | null = null;

/** A live connection that later closes leaves the cached promise pointing
 * at a dead connection, so every later transaction throws "The database
 * connection is closing." until page reload. Reset the cache so the next
 * call opens a fresh connection. */
function resetDbPromise(): void {
  dbPromise = null;
}

/** True when an IndexedDB error means the connection is closing/closed
 * (as opposed to genuinely unavailable storage). */
function isClosingError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /closing|closed/i.test(msg);
}

function getDb(): Promise<IDBPDatabase<MmDb>> {
  if (!dbPromise) {
    // A single transient open failure used to poison the whole session:
    // the rejected promise was cached forever, so every later sync/refresh
    // call failed with no retry. Reset on rejection so the next call tries
    // to open IndexedDB again.
    dbPromise = openDB<MmDb>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('mm_outbox')) {
          const outbox = db.createObjectStore('mm_outbox', { keyPath: 'id' });
          outbox.createIndex('by-created', 'created_at', { unique: false });
        }
        if (!db.objectStoreNames.contains('mm_cache')) {
          db.createObjectStore('mm_cache', { keyPath: 'key' });
        }
      },
    })
      .then((db) => {
        // Attach close listeners to the live connection: a connection that
        // closes after a successful open (e.g. another tab deletes the
        // database, browser eviction) must not leave dbPromise pointing
        // at a dead IDBDatabase. idb proxies event methods to the native
        // database, so addEventListener works on the wrapped instance.
        const native = db as unknown as IDBDatabase;
        native.addEventListener('close', resetDbPromise);
        native.addEventListener('versionchange', resetDbPromise);
        return db;
      })
      .catch((e) => {
        dbPromise = null;
        throw e;
      });
  }
  return dbPromise;
}

/**
 * Run an IndexedDB operation, retrying once with a fresh connection when
 * the failure is a closing/closed connection. Truly unavailable storage
 * (open failures, quota, private mode) still throws, so the sync engine's
 * "Sync storage unavailable" error path is unchanged.
 */
async function withDb<T>(fn: (db: IDBPDatabase<MmDb>) => Promise<T>): Promise<T> {
  try {
    return await fn(await getDb());
  } catch (e) {
    if (!isClosingError(e)) throw e;
    resetDbPromise();
    return fn(await getDb());
  }
}

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/**
 * Queue a write for later replay. Returns the queue entry id.
 *
 * Idempotent enqueue: if the same (op, table, entity) is already queued,
 * the existing entry is refreshed with the newest payload and revived
 * instead of adding a second entry. Duplicate queue entries for one
 * receipt/invoice/purchase replay the document twice; with BEFORE INSERT
 * ledger triggers that double-posts the khata (REC-9450 twice, 2 Jan
 * 2027). The read-check-write runs in ONE IndexedDB transaction, so two
 * tabs enqueueing at once cannot both slip through.
 */
export async function enqueueWrite(
  op: OutboxOp,
  table: string,
  payload: Record<string, unknown>
): Promise<string> {
  const entityId = outboxEntityId({
    id: '',
    op,
    table,
    payload,
    idempotency_key: '',
    created_at: '',
    attempts: 0,
    last_error: null,
  });
  return withDb(async (db) => {
    const tx = db.transaction('mm_outbox', 'readwrite');
    if (entityId) {
      const all = await tx.store.getAll();
      const existing = all.find(
        (e) => e.op === op && e.table === table && outboxEntityId(e) === entityId
      );
      if (existing) {
        existing.payload = payload;
        existing.dead = false;
        await tx.store.put(existing);
        await tx.done;
        return existing.id;
      }
    }
    const entry: OutboxEntry = {
      id: newId(),
      op,
      table,
      payload,
      idempotency_key: entityId || str(payload.id) || newId(),
      created_at: new Date().toISOString(),
      attempts: 0,
      last_error: null,
      dead: false,
    };
    await tx.store.put(entry);
    await tx.done;
    return entry.id;
  });
}

/** Number of writes still waiting to be replayed (dead entries excluded). */
export async function getPendingCount(): Promise<number> {
  const all = await withDb((db) => db.getAll('mm_outbox'));
  return all.filter((e) => !e.dead).length;
}

/**
 * All queued writes, oldest first.
 * @param includeDead when true, quarantined entries are included too —
 *   the reconciler needs them so unapplied local changes keep winning
 *   over stale server rows even after quarantine.
 */
export async function peekOutbox(includeDead = false): Promise<OutboxEntry[]> {
  const all = await withDb((db) => db.getAllFromIndex('mm_outbox', 'by-created'));
  return includeDead ? all : all.filter((e) => !e.dead);
}

/** Quarantined entries, oldest first (for the failure UI). */
export async function peekDeadEntries(): Promise<OutboxEntry[]> {
  const all = await withDb((db) => db.getAllFromIndex('mm_outbox', 'by-created'));
  return all.filter((e) => e.dead);
}

/** Number of quarantined entries. */
export async function getDeadCount(): Promise<number> {
  const all = await withDb((db) => db.getAll('mm_outbox'));
  return all.filter((e) => e.dead).length;
}

/**
 * Move quarantined entries back to the live queue (manual "retry failed").
 * Returns how many were revived.
 */
export async function reviveDeadEntries(): Promise<number> {
  return withDb(async (db) => {
    const tx = db.transaction('mm_outbox', 'readwrite');
    const dead = (await tx.store.getAll()).filter((e) => e.dead);
    for (const e of dead) {
      e.dead = false;
      e.attempts = 0;
      e.last_error = null;
      await tx.store.put(e);
    }
    await tx.done;
    return dead.length;
  });
}

/** Store a snapshot (e.g. last good fetchAll) for offline bootstrap. */
export async function saveSnapshot(key: string, data: unknown): Promise<void> {
  await withDb((db) =>
    db.put('mm_cache', {
      key,
      data,
      updated_at: new Date().toISOString(),
    })
  );
}

/** Read a snapshot; null when never cached. */
export async function getSnapshot<T = unknown>(key: string): Promise<{ data: T; updated_at: string } | null> {
  const entry = await withDb((db) => db.get('mm_cache', key));
  return entry ? { data: entry.data as T, updated_at: entry.updated_at } : null;
}

/** Replace a queued entry's payload in place (attempts/error preserved).
 * Used when sync renumbers a document after a number collision: the new
 * number must survive in the queue so a later retry doesn't collide with
 * the old number all over again. */
export async function updateOutboxPayload(
  id: string,
  payload: Record<string, unknown>
): Promise<void> {
  await withDb(async (db) => {
    const entry = await db.get('mm_outbox', id);
    if (!entry) return;
    entry.payload = payload;
    await db.put('mm_outbox', entry);
  });
}

/** Drop a queue entry after a successful replay. */
export async function removeOutbox(id: string): Promise<void> {
  await withDb((db) => db.delete('mm_outbox', id));
}

/** Record a failed replay attempt. Quarantines the entry after
 * MAX_SYNC_ATTEMPTS consecutive failures so one poison entry can't wedge
 * the queue forever (it stays visible via peekDeadEntries for manual retry). */
export async function markOutboxError(id: string, msg: string): Promise<void> {
  await withDb(async (db) => {
    const entry = await db.get('mm_outbox', id);
    if (!entry) return;
    entry.attempts += 1;
    entry.last_error = msg;
    if (entry.attempts >= MAX_SYNC_ATTEMPTS) entry.dead = true;
    await db.put('mm_outbox', entry);
  });
}

/** Danger zone: clear the whole outbox (e.g. after user-confirmed discard). */
export async function clearOutbox(): Promise<void> {
  await withDb((db) => db.clear('mm_outbox'));
}
