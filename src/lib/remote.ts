// Remote-sync integration helpers for App.tsx.
// Pattern: every mutation applies the existing local logic (instant, offline-capable)
// and then enqueues the base document into the IndexedDB outbox. The sync engine
// replays the outbox; afterwards the app re-fetches and reconciles with the
// server as the source of truth (DB triggers own ledger posting and balances).
import type { AppState } from '../services/store';
import type { OutboxEntry, OutboxOp } from './offline';
import { enqueueWrite, peekOutbox, saveSnapshot, isUuid, outboxEntityId } from './offline';
import { getSyncEngine, noteSyncProblem } from './sync';
import type { OutboxTable } from './db';
import { todayPKT, derivePartyBalance } from '../utils/calculations';

// Re-exported for existing importers (App.tsx).
export { isUuid };

/** Guarantee a UUID primary key for a newly created doc (views use local id schemes). */
export function withUuid<T extends { id: string }>(doc: T): T {
  return isUuid(doc.id) ? doc : { ...doc, id: crypto.randomUUID() };
}

/**
 * Queue a write for background sync and kick the engine (no-op when offline).
 * Never throws — local state is always the fallback.
 *
 * A transient enqueue failure (e.g. IndexedDB locked by another tab) used
 * to lose the change outright: it lived only in localStorage and the next
 * refresh overwrote it with server state. Retry twice with a short delay
 * before surfacing it — most IDB hiccups clear within a second.
 */
export async function persist(
  op: OutboxOp,
  table: OutboxTable,
  payload: any
): Promise<void> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await enqueueWrite(op, table, payload);
      getSyncEngine()?.syncNow().catch(() => {});
      return;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }
  // IndexedDB unavailable: the change is saved in localStorage only and
  // will never reach the server. Surface it instead of failing silently.
  console.error('persist: could not queue change for sync', lastErr);
  noteSyncProblem('Could not queue this change for sync — it is saved on this device only.');
}

/** Only sync docs that can exist server-side (skip local demo/seed ids). */
export function persistIfUuid(
  op: OutboxOp,
  table: OutboxTable,
  payload: { id: string }
): void {
  if (!isUuid(payload.id)) return;
  void persist(op, table, payload);
}

const TABLE_STATE_KEY: Record<string, keyof AppState> = {
  parties: 'parties',
  invoices: 'invoices',
  receipts: 'receipts',
  purchases: 'purchases',
  expenses: 'expenses',
  orders: 'orders',
  vehicles: 'vehicles',
  trips: 'trips',
  products: 'inventory',
  chart_of_accounts: 'accounts',
  employees: 'employees',
  journal_entries: 'generalEntries',
  // Void pseudo-tables map back to their document collections so a pending
  // void keeps the local voided doc, its ledger rows and the party balance
  // until the server RPC applies it. ledger_edits map to ledgerEntries so a
  // pending edit keeps the local edited row.
  invoice_voids: 'invoices',
  receipt_voids: 'receipts',
  purchase_voids: 'purchases',
  ledger_edits: 'ledgerEntries',
};

interface PendingOps {
  /**
   * Entity ids with an unpushed insert/update/upsert/void/edit: the local
   * row is fresher than whatever the server holds, so it wins the merge
   * until the outbox entry replays.
   */
  pending: Set<string>;
  /**
   * Entity ids with an unpushed hard delete: the server row must stay gone
   * instead of being resurrected by the refresh.
   */
  deleted: Set<string>;
}

/**
 * Group pending outbox entries (live AND quarantined — an unapplied local
 * change stays the freshest known state either way) by app-state collection.
 *
 * Also collects doc ids with a pending void: until the void RPC lands, the
 * server's ledger rows for that doc are stale, so the local voided originals
 * + reversal rows win, and the voided doc + its party balance stay local.
 *
 * And party ids with a pending cascade delete (party_deletes): until the
 * RPC lands, the server still holds the party and every document linked to
 * it, so the merge must drop all of those rows — not just the party row.
 *
 * Balance-affecting writes (invoice/receipt/purchase inserts, ledger
 * edits, journal entries, voids) also shield their PARTY row and are
 * collected in balancePartyIds: the server's parties.current_balance does
 * not include the unpushed write, so taking the server party row would
 * clobber the local balance while the local doc + optimistic ledger row
 * survive (proven 27 Dec 2026: stuck INV-2767 insert, Raja Imran khata
 * chain 47,600 but party row overwritten with the stale server 5,000).
 * Shielded parties additionally get their balance re-derived from the
 * merged ledger in reconcileState, which heals a row already clobbered
 * before this shield existed.
 */
function pendingByTable(pending: OutboxEntry[]): {
  byTable: Record<string, PendingOps>;
  voidRefIds: Set<string>;
  cascadePartyIds: Set<string>;
  balancePartyIds: Set<string>;
  deletedDocRefIds: Set<string>;
} {
  const byTable: Record<string, PendingOps> = {};
  const voidRefIds = new Set<string>();
  const cascadePartyIds = new Set<string>();
  const balancePartyIds = new Set<string>();
  // Docs with a pending hard delete (journal entries delete for real;
  // invoice/receipt/purchase included defensively): their server ledger
  // rows are stale and must not resurrect — otherwise the balance
  // re-derivation below would re-add a deleted JV's amount.
  const deletedDocRefIds = new Set<string>();
  const ops = (key: string): PendingOps =>
    (byTable[key] ??= { pending: new Set<string>(), deleted: new Set<string>() });
  // The unpushed write owns the party balance until the server applies
  // it: keep the local party row, and mark it for ledger re-derivation.
  const shieldParty = (partyId: unknown) => {
    if (typeof partyId === 'string' && partyId) {
      ops('parties').pending.add(partyId);
      balancePartyIds.add(partyId);
    }
  };
  for (const e of pending) {
    const id = outboxEntityId(e);
    if (!id) continue;
    if (e.table === 'invoice_voids' || e.table === 'receipt_voids' || e.table === 'purchase_voids') {
      voidRefIds.add(id);
      const key = TABLE_STATE_KEY[e.table];
      if (key) ops(key).pending.add(id);
      // The void owns the party balance until the server applies it.
      const p = e.payload as Record<string, unknown>;
      shieldParty(p.partyId);
      continue;
    }
    if (e.table === 'party_deletes') {
      // One entry wipes the party AND all its documents server-side.
      // Shield the party row via the deleted set, and shield its documents
      // via cascadePartyIds (merge drops any server row owned by that party).
      ops('parties').deleted.add(id);
      cascadePartyIds.add(id);
      continue;
    }
    const key = TABLE_STATE_KEY[e.table];
    if (!key) continue;
    if (e.op === 'delete') {
      ops(key).deleted.add(id);
      if (
        e.table === 'journal_entries' ||
        e.table === 'invoices' ||
        e.table === 'receipts' ||
        e.table === 'purchases'
      ) {
        deletedDocRefIds.add(id);
      }
    } else ops(key).pending.add(id);
    // Balance-affecting tables shield their party too (see header note).
    const p = e.payload as Record<string, unknown>;
    if (e.table === 'invoices') shieldParty(p.customerId);
    else if (e.table === 'receipts') shieldParty(p.partyId);
    else if (e.table === 'purchases') shieldParty(p.supplierId);
    else if (e.table === 'ledger_edits') shieldParty(p.partyId);
    else if (e.table === 'journal_entries') {
      const entry = p.entry as Record<string, unknown> | undefined;
      shieldParty(entry?.partyId ?? p.partyId);
    }
  }
  return { byTable, voidRefIds, cascadePartyIds, balancePartyIds, deletedDocRefIds };
}

/**
 * Server-wins merge that respects unpushed local writes.
 *
 * The old version only protected locally-created docs that don't exist on
 * the server yet — any update/delete/void/edit of an EXISTING doc was
 * silently clobbered by the stale server row on every refresh ("old data
 * reappears"). Now:
 *  - server row with a pending hard delete  -> dropped (stays deleted)
 *  - server row with a pending write        -> local row wins (it's fresher)
 *  - otherwise                              -> server row wins (unchanged)
 *  - local-only docs still in the outbox     -> kept (unchanged)
 *
 * When the outbox is empty this behaves exactly like the old server-wins
 * merge; the new behavior only kicks in for writes that haven't reached
 * the server yet.
 */
export function reconcileState(
  prev: AppState,
  remote: Partial<AppState>,
  pending: OutboxEntry[]
): AppState {
  const { byTable, voidRefIds, cascadePartyIds, balancePartyIds, deletedDocRefIds } =
    pendingByTable(pending);
  const EMPTY: PendingOps = { pending: new Set<string>(), deleted: new Set<string>() };
  const merge = <T,>(
    local: T[],
    server: T[] | undefined,
    stateKey: string,
    getId: (r: T) => string,
    getPartyId?: (r: T) => string | undefined
  ): T[] => {
    if (!server) return local;
    const p = byTable[stateKey] ?? EMPTY;
    // Reference slices the app never deletes from (accounts, inventory) must
    // not be wiped by an empty server result: PostgREST returns [] — not an
    // error — when RLS denies every row, so a permission hiccup would
    // silently zero the cash/stock cards while the badge stays clean Online.
    // An empty server result for these two collections is never a legitimate
    // app state (the Danger Zone wipe resets local state explicitly instead
    // of relying on the merge), so keep the local copy when there is nothing
    // pending to delete from it. Other collections are excluded: expenses,
    // parties, invoices, etc. all have real delete/void flows.
    if (
      server.length === 0 &&
      local.length > 0 &&
      (stateKey === 'accounts' || stateKey === 'inventory') &&
      p.deleted.size === 0
    ) {
      return local;
    }
    const serverIds = new Set(server.map(getId));
    const localById = new Map<string, T>();
    for (const r of local) localById.set(getId(r), r);
    const out: T[] = [];
    for (const s of server) {
      const id = getId(s);
      if (p.deleted.has(id)) continue;
      // A pending cascade delete owns every document of that party: the
      // server rows are stale the moment the user confirmed the delete, so
      // they must not resurrect on refresh while the RPC is still queued.
      const ownerId = getPartyId?.(s);
      if (ownerId && cascadePartyIds.has(ownerId)) continue;
      const l = localById.get(id);
      if (l !== undefined && p.pending.has(id)) {
        out.push(l);
        continue;
      }
      out.push(s);
    }
    for (const r of local) {
      const id = getId(r);
      if (!serverIds.has(id) && p.pending.has(id) && !p.deleted.has(id)) out.push(r);
    }
    return out;
  };
  const byId = <T extends { id: string }>(r: T) => r.id;

  // P1-17: the old code took the remote dayClosing and rate unconditionally
  // (server-wins, no date check), so a stale server closing (systemCash
  // 840,000 / physicalCash 840,000 from a past day) overwrote the local one
  // on every refresh — and the stale rate did the same. Accept the remote
  // closing only when it is for today (PKT); accept the remote rate only
  // when its market date is at least as fresh as the local one (or the
  // local rate is 0 / a date is missing, which keeps the old behaviour).
  const takeRemoteClosing =
    remote.dayClosing !== undefined && remote.dayClosing.date === todayPKT();
  const remoteRateDate = remote.mandiRateDate;
  const localRateDate = prev.mandiRateDate;
  const takeRemoteRate =
    remote.todayMandiRate !== undefined &&
    (prev.todayMandiRate === 0 ||
      !remoteRateDate ||
      !localRateDate ||
      remoteRateDate >= localRateDate);

  const next: AppState = {
    ...prev,
    parties: merge(prev.parties, remote.parties, 'parties', byId),
    invoices: merge(prev.invoices, remote.invoices, 'invoices', byId, (i) => i.customerId),
    receipts: merge(prev.receipts, remote.receipts, 'receipts', byId, (r) => r.partyId),
    purchases: merge(prev.purchases, remote.purchases, 'purchases', byId, (p) => p.supplierId),
    expenses: merge(prev.expenses, remote.expenses, 'expenses', byId),
    orders: merge(prev.orders, remote.orders, 'orders', byId, (o) => o.customerId),
    vehicles: merge(prev.vehicles, remote.vehicles, 'vehicles', byId),
    trips: merge(prev.trips, remote.trips, 'trips', byId),
    inventory: merge(prev.inventory, remote.inventory, 'inventory', byId),
    accounts: merge(prev.accounts, remote.accounts, 'accounts', (a) => a.code),
    employees: merge(prev.employees, remote.employees, 'employees', byId),
    generalEntries: merge(prev.generalEntries, remote.generalEntries, 'generalEntries', byId),
    dayClosing: takeRemoteClosing ? remote.dayClosing! : prev.dayClosing,
    todayMandiRate: takeRemoteRate ? remote.todayMandiRate! : prev.todayMandiRate,
    mandiRateDate: takeRemoteRate ? (remoteRateDate ?? localRateDate) : localRateDate,
    // Mandi history is reference data (no local writes queue against it):
    // server wins outright. An empty server result keeps the local copy,
    // mirroring the accounts/inventory guard — PostgREST returns [] (not
    // an error) when RLS denies every row, and wiping the history on a
    // permission hiccup would blank the rate-history report.
    mandiRates:
      remote.mandiRates !== undefined &&
      !(remote.mandiRates.length === 0 && (prev.mandiRates?.length ?? 0) > 0)
        ? remote.mandiRates
        : prev.mandiRates ?? [],
  };

  if (remote.ledgerEntries) {
    // Ledger rows are trigger-owned, so a local optimistic row whose refId
    // now exists on the server is normally superseded and dropped — EXCEPT
    // when the doc has a pending void (the server rows are pre-void and
    // stale, the local voided originals + reversals are the truth) or the
    // row itself has a pending ledger edit (the local edited row is fresher).
    const p = byTable['ledgerEntries'] ?? EMPTY;
    const serverIds = new Set(remote.ledgerEntries.map((e) => e.id));
    const serverDocIds = new Set<string>();
    for (const e of remote.ledgerEntries) if (e.refId) serverDocIds.add(e.refId);
    const localById = new Map(prev.ledgerEntries.map((e) => [e.id, e]));
    const out: typeof prev.ledgerEntries = [];
    for (const s of remote.ledgerEntries) {
      if (s.refId && voidRefIds.has(s.refId)) continue;
      // Pending hard delete (e.g. journal entry): server ledger rows for
      // the deleted doc are stale — dropping them keeps the khata and
      // the re-derived party balance at the post-delete figures.
      if (s.refId && deletedDocRefIds.has(s.refId)) continue;
      // The party's ledger rows die with it (ON DELETE CASCADE) once the
      // RPC lands; until then the server rows are stale.
      if (cascadePartyIds.has(s.partyId)) continue;
      const l = localById.get(s.id);
      if (l && p.pending.has(s.id)) {
        out.push(l);
        continue;
      }
      out.push(s);
    }
    // Optimistic receipt rows whose refId never matched the server doc
    // (double-submit minted a second local id for the same voucher) must
    // not survive beside the server-posted row: folio numbers are UNIQUE,
    // so party+folio+amount+date identifies the same collection. Server
    // rows themselves are never deduped here — if the server truly holds
    // two rows, both stay visible as evidence for correction.
    const serverReceiptKeys = new Set<string>();
    for (const e of remote.ledgerEntries) {
      if ((e.refType === 'receipt' || e.refType === 'supplier_payment') && e.folioNo) {
        serverReceiptKeys.add(`${e.partyId}|${e.folioNo}|${Math.round(e.credit || 0)}|${e.entryDate}`);
      }
    }
    const seenOptimisticReceiptKeys = new Set<string>();
    const kept = prev.ledgerEntries.filter((e) => {
      if (
        serverIds.has(e.id) ||
        p.deleted.has(e.id) ||
        (e.refId && deletedDocRefIds.has(e.refId)) ||
        (e.refId && serverDocIds.has(e.refId) && !voidRefIds.has(e.refId))
      ) {
        return false;
      }
      if ((e.refType === 'receipt' || e.refType === 'supplier_payment') && e.folioNo) {
        const key = `${e.partyId}|${e.folioNo}|${Math.round(e.credit || 0)}|${e.entryDate}`;
        if (serverReceiptKeys.has(key) && !(e.refId && voidRefIds.has(e.refId))) return false;
        if (seenOptimisticReceiptKeys.has(key)) return false;
        seenOptimisticReceiptKeys.add(key);
      }
      return true;
    });
    next.ledgerEntries = [...out, ...kept];
  }

  // Self-heal shielded parties: a party with a pending balance-affecting
  // write keeps its local row above, but that row may ALREADY have been
  // clobbered by an earlier refresh (before the shield existed, or on a
  // device where the local row was never updated). The merged ledger —
  // server rows plus the surviving optimistic rows — is the truth the
  // khata shows, so re-derive currentBalance from it. ONLY shielded
  // parties: for everyone else the server row stays authoritative.
  // Guard: fetchLedgerEntries caps at 5000 rows (newest first), so a
  // full-cap result may be truncated and derivation would understate
  // the balance — shield only, no derivation, in that case.
  if (
    balancePartyIds.size > 0 &&
    remote.ledgerEntries &&
    remote.ledgerEntries.length < 5000
  ) {
    next.parties = next.parties.map((p) =>
      balancePartyIds.has(p.id)
        ? { ...p, currentBalance: derivePartyBalance(p, next.ledgerEntries) }
        : p
    );
  }
  return next;
}

/** Persist a last-good snapshot of each collection for offline viewing. */
export async function snapshotState(state: AppState): Promise<void> {
  const snap: Record<string, unknown> = {
    parties: state.parties,
    invoices: state.invoices,
    receipts: state.receipts,
    ledgerEntries: state.ledgerEntries,
    purchases: state.purchases,
    expenses: state.expenses,
    generalEntries: state.generalEntries,
    orders: state.orders,
    vehicles: state.vehicles,
    trips: state.trips,
    inventory: state.inventory,
    accounts: state.accounts,
    employees: state.employees,
    dayClosing: state.dayClosing,
    todayMandiRate: state.todayMandiRate,
    mandiRates: state.mandiRates ?? [],
  };
  for (const [k, v] of Object.entries(snap)) {
    try {
      await saveSnapshot(k, v);
    } catch {
      /* ignore */
    }
  }
}
