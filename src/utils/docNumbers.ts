// Sequential document numbers (INV / REC / JV / ORD / PUR / EXP).
//
// NEVER derive a number from the list length: the list shrinks after
// deletes (cascade) and truncates at the fetch limit, so length-based
// numbers reuse values that still exist on the server — and invoice_number,
// receipt_number and voucher_number are UNIQUE, so the replay fails with a
// duplicate-key error the user can never fix by tapping retry. Random
// numbers are worse (REC/JV used to collide by birthday paradox; a JV
// collision was even swallowed as "already synced").
//
// max+1 over the numeric suffix is stable under deletes and truncation
// (numbers grow with time and the fetch is newest-first, so the max is in
// the local list). Residual risk: two devices creating the same doc type
// simultaneously while offline can still collide — only server-side
// numbering would close that, which needs a migration.
export function nextDocNumber(
  prefix: string,
  numbers: Array<string | undefined | null>,
  base: number
): string {
  let max = base;
  for (const n of numbers) {
    if (!n) continue;
    const m = n.match(/(\d+)\s*$/);
    if (m) {
      const v = parseInt(m[1], 10);
      if (Number.isFinite(v)) max = Math.max(max, v);
    }
  }
  return `${prefix}-${max + 1}`;
}

/** Split "INV-2767" into { prefix: 'INV', suffix: 2767 }; null if no
 * trailing number. The separator dash is not part of the prefix. */
export function parseDocNumber(
  n: string | undefined | null
): { prefix: string; suffix: number } | null {
  if (!n) return null;
  const m = n.trim().match(/^(.*?)-?(\d+)$/);
  if (!m) return null;
  const suffix = parseInt(m[2], 10);
  if (!Number.isFinite(suffix)) return null;
  return { prefix: m[1], suffix };
}

/**
 * Next free number for a document whose desired number collided with a
 * different document already on the server (two devices numbering offline,
 * or a device whose local list was behind — 27 Dec 2026: phone INV-2767
 * vs server INV-2767 belonging to another customer, outbox stuck forever
 * because invoice_number is UNIQUE and retry could never succeed).
 *
 * Returns max(existing same-prefix suffixes, desired suffix) + 1, so the
 * result is never in `existing` and never reuses the colliding number.
 * Numbers with a different prefix are ignored. A desired number without a
 * numeric suffix gets -2, -3, … until free.
 */
export function nextFreeDocNumber(
  desired: string,
  existing: Array<string | undefined | null>
): string {
  const taken = new Set<string>();
  for (const n of existing) if (n) taken.add(n.trim());
  const parsed = parseDocNumber(desired);
  if (!parsed) {
    let candidate = `${desired}-2`;
    let i = 2;
    while (taken.has(candidate)) candidate = `${desired}-${++i}`;
    return candidate;
  }
  let max = parsed.suffix;
  for (const n of taken) {
    const p = parseDocNumber(n);
    if (p && p.prefix === parsed.prefix) max = Math.max(max, p.suffix);
  }
  return `${parsed.prefix}-${max + 1}`;
}

/**
 * True when a Supabase/PostgREST error is a unique-violation (23505) on
 * the given document-number column — i.e. the number is taken by a
 * DIFFERENT document and renumbering is the recovery. A 23505 on the id
 * (same document already landed) or any other column returns false:
 * those must surface as errors, never renumber.
 */
export function isDocNumberCollision(error: unknown, column: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as Record<string, unknown>;
  if (String(e.code ?? '') !== '23505') return false;
  const haystack = [e.message, e.details, e.hint]
    .filter((v): v is string => typeof v === 'string')
    .join(' ');
  return haystack.includes(column);
}

/** Replace every occurrence of a document number inside free text
 * (ledger detail / detailUrdu strings embed e.g. "Discount on INV-2767").
 * Callers must scope this to rows belonging to the renumbered document —
 * another party's document may legitimately carry the old number. */
export function renumberText(
  text: string | undefined | null,
  from: string,
  to: string
): string {
  if (!text || !from || from === to) return text ?? '';
  return text.split(from).join(to);
}
