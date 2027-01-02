// ============================================================================
// Murgh Mandi ERP — sync engine (src/lib/sync.ts)
//
// Replays the IndexedDB outbox (src/lib/offline.ts) against Supabase.
//
// Replay semantics
//   * Outbox entries are replayed oldest-first.
//   * insert/upsert -> upsert with onConflict of the table's unique key,
//     EXCEPT trigger-posted documents (invoices/receipts/purchases): those
//     replay as existence-check + plain INSERT, never upsert. Their
//     BEFORE INSERT triggers post ledger rows and move the party balance
//     as side effects, and Postgres fires BEFORE INSERT triggers for the
//     proposed row even when ON CONFLICT turns it into an update — so
//     replaying an already-landed receipt via upsert posted its khata
//     credit a SECOND time while the receipts table kept one row
//     (REC-9450 twice in Samiullah's khata, one voucher in the daily
//     sheet, 2 Jan 2027).
//   * update        -> update().eq('id', payload.id)
//   * delete        -> delete().eq('id', payload.id)
//   * trip_pings    -> plain INSERT (append-only BIGSERIAL id, no conflict key).
//   * party_deletes -> delete_party_cascade RPC: the party and every linked
//     document (invoices, receipts, orders, purchases) in one transaction.
//     Plain deletes can't do this — RLS forbids hard-deleting invoices and
//     receipts — so the RPC owns it, like the void RPCs below.
//   * journal_entries -> insertJournalEntry, which owns the duplicate-key
//     semantics: a replay of an entry that already landed returns normally,
//     while a voucher_number collision with a different entry throws a
//     plain error so it surfaces as failed instead of being silently
//     dropped (dropping a collision loses the whole entry on refresh).
//   * One failing entry does NOT stop the run: attempts/last_error are
//     recorded and the engine continues with the rest.
//   * An entry failing MAX_SYNC_ATTEMPTS times in a row is quarantined
//     ("dead"): it leaves the live queue so one poison entry can't wedge
//     syncing forever, and the UI surfaces it with its error plus a manual
//     retry. Dead entries still shield their local changes in the
//     reconciler (see remote.ts) until they replay.
//   * replayOne returns false to defer an entry quietly (stays queued, no
//     failure recorded): a ledger edit whose optimistic led-… row can't be
//     resolved yet waits for its doc's insert to land first.
//   * Invoice edits are chained: the reissued invoice waits until its void
//     has replayed, so a failed void can never double-count the sale on the
//     server.
//   * Document-number collisions self-heal: invoice_number / receipt_number
//     / purchase_number are UNIQUE, and two devices numbering offline (or a
//     device whose local list was behind) can assign a number that already
//     exists server-side under a different document. The upsert then fails
//     23505 forever and Retry can never succeed (27 Dec 2026: phone
//     INV-2767 vs server INV-2767 of another customer). On a 23505 against
//     the *_number column the engine renumbers the document to the next
//     free number (server + queued numbers considered), persists the new
//     number into the outbox payload, records a visible renumber note for
//     the SyncBadge panel, and retries — capped at MAX_RENUMBER_ATTEMPTS.
//     It NEVER upserts onConflict on the number column, so the other
//     party's document can never be overwritten.
//
// Conflict rule (documented): last-write-wins with the SERVER as the source
// of truth. Replay upserts overwrite the server row for the same key, so the
// most recently replayed offline write wins over older server state. After a
// sync the client always re-fetches, so whatever the server holds is what the
// UI shows. Concurrent edits from two devices resolve to "whoever reached the
// server last wins" — there is no field-level merge.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  mapToDbRow,
  conflictTarget,
  insertJournalEntry,
  type OutboxTable,
} from './db';
import type { GeneralJournalEntry } from '../types';
import {
  peekOutbox,
  getPendingCount,
  peekDeadEntries,
  getDeadCount,
  reviveDeadEntries,
  removeOutbox,
  markOutboxError,
  updateOutboxPayload,
  isUuid,
  outboxEntityId,
  type OutboxEntry,
} from './offline';
import {
  nextFreeDocNumber,
  isDocNumberCollision,
  renumberText,
} from '../utils/docNumbers';

/** One stuck outbox entry, described for the sync-problems panel. */
export interface SyncProblem {
  /** Outbox entry id (queue id, not the document id). */
  id: string;
  /** Document label: invoice/receipt/purchase/voucher number, else table. */
  label: string;
  partyName: string | null;
  amount: number | null;
  table: string;
  op: string;
  attempts: number;
  createdAt: string;
  lastError: string | null;
  /** Quarantined after MAX_SYNC_ATTEMPTS failures (manual retry only). */
  dead: boolean;
}

const strField = (v: unknown): string | null =>
  typeof v === 'string' && v ? v : null;

const numField = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * Describe one outbox entry for display: which document is stuck, whose
 * it is, how much, and why it failed. Pure. The error used to live only
 * in a tooltip (invisible on mobile), so a stuck invoice insert could
 * sit unnoticed while its party balance looked wrong (27 Dec 2026).
 */
export function describeOutboxEntry(e: OutboxEntry): SyncProblem {
  const p = e.payload as Record<string, unknown>;
  // journal_entries payloads wrap the entry: { entry } (delete: { id, partyId }).
  const entry =
    p.entry && typeof p.entry === 'object'
      ? (p.entry as Record<string, unknown>)
      : null;
  const label =
    strField(p.invoiceNumber) ??
    strField(p.receiptNumber) ??
    strField(p.purchaseNumber) ??
    strField(entry?.entryNumber) ??
    e.table;
  const partyName =
    strField(p.customerName) ??
    strField(p.supplierName) ??
    strField(p.partyName) ??
    strField(entry?.partyName);
  const amount =
    numField(p.totalAmount) ?? numField(p.amount) ?? numField(entry?.amount);
  return {
    id: e.id,
    label,
    partyName,
    amount,
    table: e.table,
    op: e.op,
    attempts: e.attempts,
    createdAt: e.created_at,
    lastError: e.last_error,
    dead: !!e.dead,
  };
}

/** Entries worth surfacing: quarantined, retried, or carrying an error. */
function collectProblems(all: OutboxEntry[]): SyncProblem[] {
  return all
    .filter((e) => e.dead || e.attempts > 0 || e.last_error)
    .map(describeOutboxEntry);
}

/** A document renumbered during sync after a number collision. Surfaced
 * in the SyncBadge panel so the change is never silent — a printed bill
 * may still carry the old number. Persisted across reloads until cleared. */
export interface SyncRenumber {
  table: string;
  /** Document id (the renumbered doc, never the other party's). */
  docId: string;
  from: string;
  to: string;
  partyName: string | null;
  at: string;
}

export interface SyncStatus {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  /** Quarantined entries (failed MAX_SYNC_ATTEMPTS times, awaiting manual retry). */
  deadCount: number;
  /** First quarantined entry's error, for the failure UI. */
  deadError: string | null;
  /** Stuck entries (dead / retried / errored) for the problems panel. */
  problems: SyncProblem[];
  /** Recent document renumbers (newest first) for the panel + app state. */
  renumbers: SyncRenumber[];
  lastSyncAt: string | null;
  lastError: string | null;
}

export interface SyncEngine {
  getStatus(): SyncStatus;
  subscribe(fn: (status: SyncStatus) => void): () => void;
  syncNow(): Promise<void>;
  /** Move quarantined entries back to the live queue and sync immediately. */
  retryFailed(): Promise<void>;
  /** Dismiss the renumber notes shown in the sync panel. */
  clearRenumberNotes(): void;
}

const SYNC_INTERVAL_MS = 30_000;

const errMsg = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);

const strOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v ? v : null;

/** Doc tables that post ledger rows, keyed by ledger ref_type. */
const LEDGER_DOC_TABLE: Record<string, string> = {
  invoice: 'invoices',
  invoice_charge: 'invoices',
  invoice_payment: 'invoices',
  receipt: 'receipts',
  purchase: 'purchases',
};

type RowResolution =
  | { kind: 'found'; id: string }
  | { kind: 'missing' } // no server row (yet?)
  | { kind: 'ambiguous' }; // several rows match; cannot pick safely

/**
 * Resolve an optimistic local ledger id (led-…) to the trigger-posted server
 * row. edit_ledger_entry takes a UUID p_entry_id — sending a non-UUID raises
 * PostgREST 22P02 before the function body runs, which used to poison the
 * outbox permanently. Never send a non-UUID.
 */
async function resolveLedgerRowId(
  db: SupabaseClient,
  p: { refId?: string; refType?: string; partyId?: string; debit?: number; credit?: number }
): Promise<RowResolution> {
  if (!p.refId || !p.refType || !p.partyId) return { kind: 'ambiguous' };
  const { data, error } = await db
    .from('ledger_entries')
    .select('id,debit,credit')
    .eq('ref_id', p.refId)
    .eq('ref_type', p.refType)
    .eq('party_id', p.partyId)
    .eq('is_void', false);
  if (error) throw error;
  const rows = data ?? [];
  if (rows.length === 1) return { kind: 'found', id: rows[0].id as string };
  if (rows.length > 1) {
    // One invoice can post several invoice_charge rows sharing
    // (ref_id, ref_type): disambiguate by amount (amounts are locked on
    // document rows, so the payload amount is the row's amount).
    const r = (v: unknown) => Math.round(Number(v) || 0);
    const byAmt = rows.filter(
      (x) => r(x.debit) === r(p.debit) && r(x.credit) === r(p.credit)
    );
    if (byAmt.length === 1) return { kind: 'found', id: byAmt[0].id as string };
    return { kind: 'ambiguous' };
  }
  return { kind: 'missing' };
}

/** Tables whose document number is UNIQUE server-side and can collide
 * across devices. Maps table -> DB column + camelCase payload field. */
const NUMBERED_TABLES: Record<string, { column: string; field: string }> = {
  invoices: { column: 'invoice_number', field: 'invoiceNumber' },
  receipts: { column: 'receipt_number', field: 'receiptNumber' },
  purchases: { column: 'purchase_number', field: 'purchaseNumber' },
};

/** Renumber-and-retry cap per replay: each collision reveals one more
 * taken number, so this converges in 1 attempt in practice; the cap only
 * guards against a pathological loop. */
const MAX_RENUMBER_ATTEMPTS = 5;

interface ReplayContext {
  pendingInserts: Set<string>;
  /** Live queue snapshot (for local doc numbers + same-doc payload fixes). */
  queue: OutboxEntry[];
  onRenumber: (r: SyncRenumber) => void;
}

/**
 * Write one numbered document, renumbering on a *_number unique collision.
 * `write` performs the actual upsert/update for a payload and returns the
 * PostgREST error (or null). On collision: fetch server numbers for the
 * prefix, pick the next free (server + queued local numbers considered),
 * persist the new number into this entry's outbox payload and into any
 * other queued payload referencing this document (ledger-edit detail
 * strings, same-doc updates), record a visible renumber note, retry.
 * The other party's document is never touched: conflict target stays 'id'.
 */
async function writeNumberedDoc(
  db: SupabaseClient,
  entry: OutboxEntry,
  ctx: ReplayContext,
  write: (payload: Record<string, unknown>) => Promise<unknown>
): Promise<void> {
  const spec = NUMBERED_TABLES[entry.table];
  const payload = entry.payload as Record<string, unknown>;
  const knownTaken = new Set<string>();
  let current = strField(payload[spec.field]);

  for (let attempt = 0; ; attempt++) {
    const error = await write(payload);
    if (!error) return;
    if (!current || attempt >= MAX_RENUMBER_ATTEMPTS || !isDocNumberCollision(error, spec.column)) {
      throw error;
    }
    knownTaken.add(current);
    const prefix = current.replace(/-?\d+$/, '');
    // Server numbers for this prefix, newest first (numbers grow with
    // time, so the max suffix is in the recent window; the retry loop
    // learns any straggler from the next collision itself).
    const { data, error: qErr } = await db
      .from(entry.table)
      .select(spec.column)
      .like(spec.column, `${prefix}-%`)
      .order('created_at', { ascending: false })
      .limit(1000);
    if (qErr) throw error; // surface the collision; entry stays queued
    const serverNumbers = (data ?? []).map(
      (r) => (r as unknown as Record<string, unknown>)[spec.column] as string
    );
    const queuedNumbers = ctx.queue
      .filter((e) => e.table === entry.table)
      .map((e) => strField((e.payload as Record<string, unknown>)[spec.field]))
      .filter((n): n is string => !!n);
    const next = nextFreeDocNumber(current, [
      ...serverNumbers,
      ...queuedNumbers,
      ...knownTaken,
    ]);

    // Renumber this payload and persist it into the queue, so a later
    // retry (or app restart) never replays the colliding number.
    payload[spec.field] = next;
    await updateOutboxPayload(entry.id, payload).catch(() => {});
    // Fix other queued payloads referencing THIS document: same-doc
    // writes carry the number field; ledger edits embed it in detail text.
    const docId = strField(payload.id);
    for (const other of ctx.queue) {
      if (other.id === entry.id) continue;
      const op = other.payload as Record<string, unknown>;
      let changed = false;
      if (other.table === entry.table && docId && op.id === docId && op[spec.field] === current) {
        op[spec.field] = next;
        changed = true;
      }
      if (other.table === 'ledger_edits' && docId && op.refId === docId) {
        for (const k of ['detail', 'detailUrdu'] as const) {
          if (typeof op[k] === 'string' && (op[k] as string).includes(current)) {
            op[k] = renumberText(op[k] as string, current, next);
            changed = true;
          }
        }
      }
      if (changed) await updateOutboxPayload(other.id, op).catch(() => {});
    }
    ctx.onRenumber({
      table: entry.table,
      docId: docId ?? '',
      from: current,
      to: next,
      partyName:
        strField(payload.customerName) ??
        strField(payload.supplierName) ??
        strField(payload.partyName),
      at: new Date().toISOString(),
    });
    current = next;
  }
}

/**
 * Replay one entry. Returns true when the entry was handled and can be
 * removed, false to defer it quietly (stays queued for a later run without
 * counting as a failure).
 */
async function replayOne(
  db: SupabaseClient,
  entry: OutboxEntry,
  ctx: ReplayContext
): Promise<boolean> {
  const pendingInserts = ctx.pendingInserts;
  const table = entry.table as OutboxTable;

  // party_deletes: route to the SECURITY DEFINER cascade RPC — it
  // hard-deletes the party and every linked document in one transaction
  // (invoices and receipts can never be hard-deleted through RLS, so the
  // client can't do this with plain deletes). Idempotent: the RPC no-ops
  // when the party is already gone, so a retry can never poison the queue.
  if (table === 'party_deletes') {
    const p = entry.payload as { partyId?: string };
    if (!p.partyId) return true;
    const { error } = await db.rpc('delete_party_cascade', {
      p_party_id: p.partyId,
    });
    if (error) throw error;
    return true;
  }

  // Void pseudo-tables: route to the SECURITY DEFINER void RPCs (they own
  // the ledger reversals; the client never writes ledger_entries directly).
  // ledger_edits: route to the edit_ledger_entry RPC (it owns the running-
  // balance recompute on the server).
  if (table === 'invoice_voids' || table === 'receipt_voids' || table === 'purchase_voids' || table === 'ledger_edits') {
    if (table === 'ledger_edits') {
      const p = entry.payload as {
        entryId?: string;
        entryDate?: string;
        detail?: string;
        detailUrdu?: string;
        debit?: number;
        credit?: number;
        refId?: string;
        refType?: string;
        partyId?: string;
      };
      if (!p.entryDate) return true; // nothing to apply; drop
      let rpcId: string | null = null;
      if (isUuid(p.entryId)) {
        rpcId = p.entryId;
      } else {
        // Optimistic local id (led-…): the trigger-posted server row carries
        // the real UUID — resolve it exactly, never guess.
        const res = await resolveLedgerRowId(db, p);
        if (res.kind === 'found') {
          rpcId = res.id;
        } else if (res.kind === 'missing') {
          // The doc itself hasn't synced yet: leave the edit queued — it
          // resolves on a later run once the doc's insert replays. But if no
          // insert of the doc is pending either, the doc is never coming:
          // drop the edit instead of waiting forever.
          const docTable = p.refType ? LEDGER_DOC_TABLE[p.refType] : undefined;
          const docKey = docTable && p.refId ? `${docTable}:${p.refId}` : null;
          if (docKey && pendingInserts.has(docKey)) return false; // defer quietly
          return true; // drop
        } else {
          // Ambiguous (e.g. twin charge rows with equal amounts): editing
          // the wrong row would corrupt the khata, so drop rather than guess.
          return true;
        }
      }
      const { error } = await db.rpc('edit_ledger_entry', {
        p_entry_id: rpcId,
        p_entry_date: p.entryDate,
        p_detail: p.detail ?? '',
        p_detail_urdu: p.detailUrdu ?? null,
        p_debit: p.debit ?? 0,
        p_credit: p.credit ?? 0,
        p_ref_id: p.refId ?? null,
        p_ref_type: p.refType ?? null,
        p_party_id: p.partyId ?? null,
      });
      if (error) throw error;
      return true;
    }
    const p = entry.payload as { invoiceId?: string; receiptId?: string; purchaseId?: string; reason?: string };
    const reason = typeof p.reason === 'string' && p.reason ? p.reason : 'Voided by user';
    if (table === 'invoice_voids') {
      if (!p.invoiceId) return true;
      const { error } = await db.rpc('void_invoice', {
        p_invoice_id: p.invoiceId,
        p_reason: reason,
      });
      if (error) throw error;
      return true;
    }
    if (table === 'purchase_voids') {
      if (!p.purchaseId) return true;
      const { error } = await db.rpc('void_purchase', {
        p_purchase_id: p.purchaseId,
        p_reason: reason,
      });
      if (error) throw error;
      return true;
    }
    if (!p.receiptId) return true;
    const { error } = await db.rpc('void_receipt', {
      p_receipt_id: p.receiptId,
      p_reason: reason,
    });
    if (error) throw error;
    return true;
  }

  // journal_entries needs account-code resolution + line inserts.
  // insertJournalEntry owns the duplicate-key semantics: a replay of an
  // entry that already landed returns normally (safe to drop), while a
  // voucher_number collision with a DIFFERENT entry throws a plain error
  // (NOT a duplicate-key error) so the entry surfaces as failed instead of
  // being silently dropped — dropping a collision loses the whole entry on
  // the next refresh.
  if (table === 'journal_entries') {
    if (entry.op === 'delete') {
      const id = (entry.payload as { id?: string }).id;
      if (!id) return true;
      // Delete lines first (FK), then the entry itself.
      const { error: lineErr } = await db
        .from('journal_lines')
        .delete()
        .eq('journal_entry_id', id);
      if (lineErr) throw lineErr;
      const { error } = await db.from('journal_entries').delete().eq('id', id);
      if (error) throw error;
      return true;
    }
    // Accept both { entry } (App + import path) and the raw entry (defensive).
    const je =
      (entry.payload as { entry?: GeneralJournalEntry }).entry ??
      (entry.payload as unknown as GeneralJournalEntry);
    await insertJournalEntry(db, je);
    return true;
  }

  if (entry.op === 'delete') {
    const id = (entry.payload as Record<string, unknown>).id;
    const { error } = await db.from(table).delete().eq('id', id);
    if (error) throw error;
    return true;
  }

  if (entry.op === 'update') {
    const writeUpdate = async (payload: Record<string, unknown>) => {
      const { id, ...rest } = mapToDbRow(table, payload);
      // Strip ONLY undefined (absent fields in a partial update). null means
      // "clear this field" and must reach the server: stripping nulls made
      // every cleared phone/address/note silently resurrect on the next
      // refresh, because the server kept the old value. The row mappers emit
      // undefined (not null) for absent fields, so partial updates stay safe.
      const cleaned = Object.fromEntries(
        Object.entries(rest).filter(([, v]) => v !== undefined)
      );
      const { error } = await db.from(table).update(cleaned).eq('id', id);
      return error;
    };
    if (NUMBERED_TABLES[table]) {
      await writeNumberedDoc(db, entry, ctx, writeUpdate);
    } else {
      const error = await writeUpdate(entry.payload as Record<string, unknown>);
      if (error) throw error;
    }
    return true;
  }

  // insert | upsert
  const target = conflictTarget(table);
  if (target === null) {
    // trip_pings: append-only, no conflict key.
    const { error } = await db.from(table).insert(mapToDbRow(table, entry.payload));
    if (error) throw error;
    return true;
  }
  const writeUpsert = async (payload: Record<string, unknown>) => {
    // Trigger-posted documents: NEVER upsert (see header). If the row
    // already landed (response lost, second tab, duplicate queue entry),
    // the insert is already done — re-inserting would fire the BEFORE
    // INSERT ledger trigger again and double-post the khata. Plain
    // INSERT keeps the race safe too: a concurrent winner makes this
    // attempt fail 23505 on the id, the whole statement (trigger side
    // effects included) rolls back, and we treat it as landed.
    if (NUMBERED_TABLES[table]) {
      const docId = strField(payload.id);
      if (docId) {
        const { data: existing, error: checkErr } = await db
          .from(table)
          .select('id')
          .eq('id', docId)
          .maybeSingle();
        if (checkErr) return checkErr;
        if (existing) return null; // already landed; do not re-post
      }
      const { error } = await db.from(table).insert(mapToDbRow(table, payload));
      if (
        error &&
        String((error as unknown as Record<string, unknown>).code ?? '') === '23505' &&
        !isDocNumberCollision(error, NUMBERED_TABLES[table].column)
      ) {
        // Unique violation NOT on the document number = the id itself:
        // this same document landed first. Landed = done.
        return null;
      }
      return error;
    }
    const { error } = await db
      .from(table)
      .upsert(mapToDbRow(table, payload), { onConflict: target });
    return error;
  };
  if (NUMBERED_TABLES[table]) {
    await writeNumberedDoc(db, entry, ctx, writeUpsert);
  } else {
    const error = await writeUpsert(entry.payload as Record<string, unknown>);
    if (error) throw error;
  }
  return true;
}

let singleton: SyncEngine | null = null;

/** Set inside startSyncEngine: lets code outside a sync run (persist(),
 * refreshFromServer) surface a storage/sync failure in the navbar badge. */
let reportSyncProblem: ((patch: Partial<SyncStatus>) => void) | null = null;

/** Surface a storage/sync failure visibly; no-op before the engine starts. */
export function noteSyncProblem(message: string): void {
  reportSyncProblem?.({ lastError: message });
}

/**
 * Starts (or returns) the process-wide sync engine. Safe to call repeatedly;
 * the first call's client is kept.
 */
const RENUMBER_STORAGE_KEY = 'mm_doc_renumbers';
const MAX_RENUMBER_NOTES = 10;

function loadRenumberNotes(): SyncRenumber[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(RENUMBER_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as SyncRenumber[]) : [];
  } catch {
    return [];
  }
}

function saveRenumberNotes(notes: SyncRenumber[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(RENUMBER_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    /* storage unavailable; notes still show for this session */
  }
}

export function startSyncEngine(db: SupabaseClient): SyncEngine {
  if (singleton) return singleton;

  const listeners = new Set<(s: SyncStatus) => void>();
  const state: SyncStatus = {
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
    isSyncing: false,
    pendingCount: 0,
    deadCount: 0,
    deadError: null,
    problems: [],
    renumbers: loadRenumberNotes(),
    lastSyncAt: null,
    lastError: null,
  };

  // The snapshot handed to useSyncExternalStore MUST be referentially stable:
  // a fresh object on every getStatus() call makes React think the store
  // changed on every render -> infinite re-render loop (React error #185).
  let snapshot: SyncStatus = { ...state };

  const emit = () => {
    listeners.forEach((fn) => fn(snapshot));
  };

  const setState = (patch: Partial<SyncStatus>) => {
    Object.assign(state, patch);
    snapshot = { ...state };
    emit();
  };

  reportSyncProblem = setState;

  const refreshPending = async () => {
    try {
      const all = await peekOutbox(true);
      const dead = all.filter((e) => e.dead);
      const problems = collectProblems(all);
      setState({
        pendingCount: all.length - dead.length,
        deadCount: dead.length,
        deadError: dead.length > 0 ? dead[0].last_error : null,
        problems,
        // Seed lastError from the stored failure so a fresh page load
        // shows WHY an entry is stuck, not just a pending count. Only
        // seed when nothing fresher is showing: syncNow owns clearing
        // it after a run, and noteSyncProblem errors (no outbox entry)
        // must not be wiped by the 30s tick.
        ...(problems.length > 0 && !state.lastError
          ? { lastError: problems[0].lastError }
          : {}),
      });
    } catch {
      /* IndexedDB unavailable; leave counts as-is */
    }
  };

  async function syncNow(): Promise<void> {
    if (state.isSyncing) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await refreshPending();
      return;
    }
    setState({ isSyncing: true, lastError: null });
    try {
      let entries: OutboxEntry[];
      try {
        entries = await peekOutbox();
      } catch (e) {
        // IndexedDB unreadable: nothing can replay, and the old code left
        // no trace of it anywhere. Say so instead of looking synced.
        setState({
          lastError: `Sync storage unavailable — changes stay on this device only (${errMsg(e)})`,
          lastSyncAt: new Date().toISOString(),
        });
        return;
      }
      // Invoice edits enqueue (void old, insert reissue) as a pair: the
      // reissue must never land while its void is still pending, or the
      // server would hold both invoices active (double sale, double ledger
      // rows, wrong balances). Collect voided doc ids from the full queue
      // (live + quarantined) — a quarantined void also blocks its reissue.
      const voidedIds = new Set<string>();
      try {
        for (const e of await peekOutbox(true)) {
          if (e.table === 'invoice_voids') {
            const id = outboxEntityId(e);
            if (id) voidedIds.add(id);
          }
        }
      } catch {
        /* fall back to the live peek below */
      }
      // Doc (table:id) keys with a pending insert/upsert — used to defer a
      // ledger edit whose optimistic row can't resolve yet.
      const pendingInserts = new Set<string>();
      for (const e of entries) {
        if (e.op === 'insert' || e.op === 'upsert') {
          const id = outboxEntityId(e);
          if (id) pendingInserts.add(`${e.table}:${id}`);
        }
      }
      const voidDone = new Set<string>();
      let lastError: string | null = null;
      for (const entry of entries) {
        // Chaining: a reissued invoice waits for its void to land first.
        if (entry.table === 'invoices' && (entry.op === 'insert' || entry.op === 'upsert')) {
          const vid = strOrNull((entry.payload as Record<string, unknown>).voidsInvoiceId);
          if (vid && voidedIds.has(vid) && !voidDone.has(vid)) continue;
        }
        try {
          const done = await replayOne(db, entry, {
            pendingInserts,
            queue: entries,
            onRenumber: (r) => {
              const notes = [r, ...state.renumbers].slice(0, MAX_RENUMBER_NOTES);
              saveRenumberNotes(notes);
              setState({ renumbers: notes });
            },
          });
          if (done) {
            await removeOutbox(entry.id);
            if (entry.table === 'invoice_voids') {
              const id = outboxEntityId(entry);
              if (id) voidDone.add(id);
            }
          }
          // !done: deferred quietly — stays queued for a later run without
          // counting as a failure.
        } catch (e) {
          const msg = errMsg(e);
          lastError = msg;
          await markOutboxError(entry.id, msg).catch(() => {});
          // continue with the rest of the queue
        }
      }
      const [pendingCount, dead, all] = await Promise.all([
        getPendingCount().catch(() => state.pendingCount),
        peekDeadEntries().catch(() => [] as OutboxEntry[]),
        peekOutbox(true).catch(() => null),
      ]);
      setState({
        pendingCount,
        deadCount: dead.length,
        deadError: dead.length > 0 ? dead[0].last_error : state.deadError,
        ...(all ? { problems: collectProblems(all) } : {}),
        lastSyncAt: new Date().toISOString(),
        lastError,
      });
    } finally {
      setState({ isSyncing: false });
    }
  }

  const engine: SyncEngine = {
    getStatus: () => snapshot,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    syncNow,
    retryFailed: async () => {
      try {
        await reviveDeadEntries();
      } catch {
        /* IndexedDB unavailable; just sync */
      }
      await refreshPending();
      await syncNow();
    },
    clearRenumberNotes: () => {
      saveRenumberNotes([]);
      setState({ renumbers: [] });
    },
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      setState({ isOnline: true });
      void syncNow();
    });
    window.addEventListener('offline', () => setState({ isOnline: false }));
  }

  // Initial count, then a 30s tick that refreshes the count and syncs when online.
  void refreshPending();
  const timer = setInterval(() => {
    void refreshPending();
    if (typeof navigator === 'undefined' || navigator.onLine) void syncNow();
  }, SYNC_INTERVAL_MS);
  // Don't keep a node/bun process alive for tests.
  if (typeof timer === 'object' && 'unref' in timer) (timer as { unref(): void }).unref();

  singleton = engine;
  return engine;
}

/** The running engine, or null when startSyncEngine has not been called yet. */
export function getSyncEngine(): SyncEngine | null {
  return singleton;
}

/** Test/SSR escape hatch: drop the singleton so a fresh engine can start. */
export function resetSyncEngine(): void {
  singleton = null;
}
