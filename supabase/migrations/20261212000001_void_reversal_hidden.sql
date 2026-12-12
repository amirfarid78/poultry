-- MURGH MANDI ERP: HIDE VOID-REVERSAL ROWS FROM THE KHATA
-- Client report 12 Dec 2026 (Zaheer Khan REC-9204): a duplicate receipt
-- created by the receipt form carrying the previous party's amount was
-- deleted, and the khata then showed a "VOID reversal / وائڈ واپسی" line
-- that reads like a refund, with no proof of the real payment and totals
-- inflated by the voided amount.
--
-- Root model fix: when a document is voided, the original ledger row is
-- marked is_void (hidden) AND a reversal row is posted. Counting the
-- reversal while skipping the original double-counts the correction —
-- khata totals, aging and the running-balance chain (edit_ledger_entry
-- recompute) all drift from the party balance by the voided amount.
-- Marking the reversal row is_void = true as well makes the pair net to
-- zero everywhere: a deleted mistake entry simply vanishes from the
-- khata, totals stay clean, and both rows remain in the table for audit.
--
-- This migration:
--   1. Backfills existing reversal rows to is_void = true.
--   2. Redefines void_invoice / void_receipt / void_purchase (bodies
--      copied verbatim from 20261023000001 / 20261122000002 /
--      20261126000002) so new reversal rows are inserted is_void = true.
-- Party balances are maintained incrementally by the RPCs and are NOT
-- changed by this migration. Safe to run more than once.

-- 1. Backfill: every existing reversal row becomes void like its original.
UPDATE public.ledger_entries
SET is_void = true
WHERE detail LIKE 'VOID reversal%'
  AND COALESCE(is_void, false) = false;

-- 2a. void_invoice(): reversal rows inserted is_void = true.
CREATE OR REPLACE FUNCTION public.void_invoice(p_invoice_id UUID, p_reason TEXT DEFAULT 'Voided by user')
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
    v_inv RECORD;
    v_tot_rec NUMERIC(14,2);
    v_bal NUMERIC(14,2);
    v_led RECORD;
BEGIN
    SELECT role::TEXT INTO v_role FROM public.profiles WHERE id = auth.uid();
    IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'accountant') THEN
        RAISE EXCEPTION 'void_invoice: role % is not permitted to void invoices', COALESCE(v_role, 'none');
    END IF;

    SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'void_invoice: invoice % not found', p_invoice_id;
    END IF;
    IF COALESCE(v_inv.is_void, false) THEN
        RETURN; -- already void: idempotent no-op
    END IF;

    UPDATE public.invoices
    SET is_void = true, void_reason = p_reason
    WHERE id = p_invoice_id;

    -- Void the trigger-posted rows (kept for audit).
    UPDATE public.ledger_entries
    SET is_void = true
    WHERE ref_id = p_invoice_id
      AND ref_type IN ('invoice', 'invoice_payment', 'invoice_charge')
      AND COALESCE(is_void, false) = false;

    -- Post reversal rows, newest first, so running balances stay truthful.
    -- Reversals are is_void = true: hidden from the khata with their
    -- originals (the pair nets to zero), kept for audit.
    SELECT current_balance INTO v_bal FROM public.parties WHERE id = v_inv.customer_id FOR UPDATE;
    v_tot_rec := COALESCE(v_inv.received_cash, 0) + COALESCE(v_inv.received_ac, 0);

    FOR v_led IN
        SELECT * FROM public.ledger_entries
        WHERE ref_id = p_invoice_id AND ref_type IN ('invoice', 'invoice_payment', 'invoice_charge')
          AND detail NOT LIKE 'VOID reversal%'
        ORDER BY created_at DESC
    LOOP
        v_bal := v_bal - COALESCE(v_led.debit, 0) + COALESCE(v_led.credit, 0);
        INSERT INTO public.ledger_entries (
            party_id, entry_date, detail, detail_urdu, folio_no,
            debit, credit, running_balance, ref_type, ref_id, is_void, created_by
        ) VALUES (
            v_led.party_id,
            CURRENT_DATE,
            'VOID reversal: ' || v_led.detail,
            'وائڈ واپسی: ' || v_led.detail_urdu,
            v_led.folio_no,
            COALESCE(v_led.credit, 0), COALESCE(v_led.debit, 0),
            v_bal,
            v_led.ref_type, p_invoice_id, true,
            auth.uid()
        );
    END LOOP;

    UPDATE public.parties SET current_balance = v_bal WHERE id = v_inv.customer_id;

    -- Restore the broiler stock this sale consumed (app convention: BR-LIVE).
    UPDATE public.products
    SET current_weight_kg = COALESCE(current_weight_kg, 0) + COALESCE(v_inv.net_weight_kg, 0),
        current_bird_count = COALESCE(current_bird_count, 0) + COALESCE(v_inv.bird_count, 0)
    WHERE code = 'BR-LIVE';
END;
$$;

-- 2b. void_receipt(): reversal row inserted is_void = true.
CREATE OR REPLACE FUNCTION public.void_receipt(p_receipt_id UUID, p_reason TEXT DEFAULT 'Voided by user')
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
    v_rec RECORD;
    v_bal NUMERIC(14,2);
    v_rev_debit NUMERIC(14,2);
    v_rev_credit NUMERIC(14,2);
BEGIN
    SELECT role::TEXT INTO v_role FROM public.profiles WHERE id = auth.uid();
    IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'accountant') THEN
        RAISE EXCEPTION 'void_receipt: role % is not permitted to void receipts', COALESCE(v_role, 'none');
    END IF;

    SELECT * INTO v_rec FROM public.receipts WHERE id = p_receipt_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'void_receipt: receipt % not found', p_receipt_id;
    END IF;
    IF COALESCE(v_rec.is_void, false) THEN
        RETURN; -- already void: idempotent no-op
    END IF;

    UPDATE public.receipts
    SET is_void = true, void_reason = p_reason
    WHERE id = p_receipt_id;

    UPDATE public.ledger_entries
    SET is_void = true
    WHERE ref_id = p_receipt_id
      AND ref_type IN ('receipt', 'supplier_payment')
      AND COALESCE(is_void, false) = false;

    SELECT current_balance INTO v_bal FROM public.parties WHERE id = v_rec.party_id FOR UPDATE;
    v_bal := v_bal + COALESCE(v_rec.amount, 0);

    -- Mirror the original row's debit/credit. The corrected original posts
    -- a supplier payment as credit=amount, so its reversal is debit=amount
    -- (was credit for suppliers, mirroring the old wrong original).
    IF v_rec.party_type::TEXT = 'customer' THEN
        v_rev_debit := COALESCE(v_rec.amount, 0); v_rev_credit := 0;
    ELSE
        v_rev_debit := COALESCE(v_rec.amount, 0); v_rev_credit := 0;
    END IF;

    -- is_void = true: hidden from the khata with the original (pair nets
    -- to zero), kept for audit. A deleted mistake is not a refund.
    INSERT INTO public.ledger_entries (
        party_id, entry_date, detail, detail_urdu, folio_no,
        debit, credit, running_balance, ref_type, ref_id, is_void, created_by
    ) VALUES (
        v_rec.party_id,
        CURRENT_DATE,
        'VOID reversal: payment ' || v_rec.receipt_number || ' (' || COALESCE(v_rec.amount, 0) || ')',
        'وائڈ واپسی: ادائیگی ' || v_rec.receipt_number,
        v_rec.receipt_number,
        v_rev_debit, v_rev_credit,
        v_bal,
        CASE WHEN v_rec.party_type::TEXT = 'customer' THEN 'receipt' ELSE 'supplier_payment' END,
        p_receipt_id, true,
        auth.uid()
    );

    UPDATE public.parties SET current_balance = v_bal WHERE id = v_rec.party_id;
END;
$$;

-- 2c. void_purchase(): reversal rows inserted is_void = true.
CREATE OR REPLACE FUNCTION public.void_purchase(p_purchase_id UUID, p_reason TEXT DEFAULT 'Voided by user')
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT;
    v_pur RECORD;
    v_bal NUMERIC(14,2);
    v_led RECORD;
BEGIN
    SELECT role::TEXT INTO v_role FROM public.profiles WHERE id = auth.uid();
    IF v_role IS NULL OR v_role NOT IN ('owner', 'manager', 'accountant') THEN
        RAISE EXCEPTION 'void_purchase: role % is not permitted to void purchases', COALESCE(v_role, 'none');
    END IF;

    SELECT * INTO v_pur FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'void_purchase: purchase % not found', p_purchase_id;
    END IF;
    IF COALESCE(v_pur.is_void, false) THEN
        RETURN; -- already void: idempotent no-op
    END IF;

    UPDATE public.purchases
    SET is_void = true, void_reason = p_reason
    WHERE id = p_purchase_id;

    -- Void the trigger-posted row (kept for audit).
    UPDATE public.ledger_entries
    SET is_void = true
    WHERE ref_id = p_purchase_id
      AND ref_type = 'purchase'
      AND COALESCE(is_void, false) = false;

    -- Post reversal rows, newest first, so running balances stay truthful.
    -- Reversals are is_void = true: hidden from the khata with their
    -- originals (the pair nets to zero), kept for audit.
    SELECT current_balance INTO v_bal FROM public.parties WHERE id = v_pur.supplier_id FOR UPDATE;

    FOR v_led IN
        SELECT * FROM public.ledger_entries
        WHERE ref_id = p_purchase_id AND ref_type = 'purchase'
          AND detail NOT LIKE 'VOID reversal%'
        ORDER BY created_at DESC
    LOOP
        v_bal := v_bal - COALESCE(v_led.debit, 0) + COALESCE(v_led.credit, 0);
        INSERT INTO public.ledger_entries (
            party_id, entry_date, detail, detail_urdu, folio_no,
            debit, credit, running_balance, ref_type, ref_id, is_void, created_by
        ) VALUES (
            v_led.party_id,
            CURRENT_DATE,
            'VOID reversal: ' || v_led.detail,
            'وائڈ واپسی: ' || v_led.detail_urdu,
            v_led.folio_no,
            COALESCE(v_led.credit, 0), COALESCE(v_led.debit, 0),
            v_bal,
            'purchase', p_purchase_id, true,
            auth.uid()
        );
    END LOOP;

    UPDATE public.parties SET current_balance = v_bal WHERE id = v_pur.supplier_id;

    -- Take the stock this purchase added back out (app convention: BR-LIVE).
    UPDATE public.products
    SET current_weight_kg = GREATEST(0, COALESCE(current_weight_kg, 0) - COALESCE(v_pur.net_weight_kg, 0)),
        current_bird_count = GREATEST(0, COALESCE(current_bird_count, 0) - COALESCE(v_pur.bird_count, 0))
    WHERE code = 'BR-LIVE';
END;
$$;
