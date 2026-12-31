// Shop-route sequence numbers for parties (client requirement,
// 28 Dec 2026): the client numbers customers by route sequence
// (پہلا نمبر یہ، دوسرا نمبر یہ) and wants every list line-wise in
// that order.
//
// Stored DEVICE-LOCALLY in localStorage (partyId -> sequence number).
// There is no sort_order column in the parties table, and including
// an unknown column in the outbox payload would break sync for every
// party write until a migration runs — so sequence deliberately never
// touches the sync payload. A prepared migration
// (supabase/migrations/20261228000001_party_sort_order.sql) can add
// the column later; code does not depend on it.
const STORAGE_KEY = 'murgh_mandi_party_sequence_v1';
export const PARTY_SEQUENCE_EVENT = 'murgh-mandi-party-sequence-changed';

export function loadPartySequence(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [id, n] of Object.entries(parsed)) {
      if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[id] = n;
    }
    return out;
  } catch {
    return {};
  }
}

export function getPartySequence(partyId: string): number | null {
  const n = loadPartySequence()[partyId];
  return typeof n === 'number' ? n : null;
}

/** Set (n > 0) or clear (n null/0) a party's route sequence number. */
export function setPartySequence(partyId: string, n: number | null): void {
  try {
    const map = loadPartySequence();
    if (n && Number.isFinite(n) && n > 0) map[partyId] = Math.round(n);
    else delete map[partyId];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(PARTY_SEQUENCE_EVENT));
  } catch {
    /* device storage unavailable — sequence simply won't persist */
  }
}
