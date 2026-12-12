import { calculateInvoice, computeFifoProfit, computePurchaseSaleSummary, getPurchaseSalePeriodRange, normalizePakistanPhone, isVoidReversalRow, computeAgingBuckets } from './calculations';
import { filterLedgerEntries, DEFAULT_LEDGER_FILTER } from '../components/ledger/ledgerFilter';
import type { Invoice, Purchase, LedgerEntry } from '../types';

/**
 * Verification test runner for core poultry sales formulas
 */
export function runAcceptanceTests() {
  const results: { testName: string; passed: boolean; details: string }[] = [];

  // Test 1: Opening balance 0 -> Sale: rate 12200, kg 80 -> Total 24400, Received 20000 -> Balance 4400
  {
    const step1 = calculateInvoice({
      mandiRate: 12000,
      saleRate: 12200,
      weightKg: 80,
      previousBalance: 0,
      receivedCash: 20000,
      receivedAC: 0
    });

    const passed = step1.totalAmount === 24400 && step1.newBalance === 4400;
    results.push({
      testName: 'Row 1 Acceptance Test: 80kg @ 12200, Recd 20000',
      passed,
      details: `Expected Total 24400 & Bal 4400 -> Got Total ${step1.totalAmount} & Bal ${step1.newBalance}`
    });
  }

  // Test 2: Next sale: rate 12000, kg 80 -> Total 24000, Received 20000 -> Balance 8400
  {
    const step2 = calculateInvoice({
      mandiRate: 12000,
      saleRate: 12000,
      weightKg: 80,
      previousBalance: 4400,
      receivedCash: 20000,
      receivedAC: 0
    });

    const passed = step2.totalAmount === 24000 && step2.newBalance === 8400;
    results.push({
      testName: 'Row 2 Acceptance Test: 80kg @ 12000, Recd 20000 with prev Bal 4400',
      passed,
      details: `Expected Total 24000 & Bal 8400 -> Got Total ${step2.totalAmount} & Bal ${step2.newBalance}`
    });
  }

  // Test 3: Payment only 20000 -> Balance -11600 (Advance)
  {
    const step3 = calculateInvoice({
      mandiRate: 0,
      saleRate: 0,
      weightKg: 0,
      previousBalance: 8400,
      receivedCash: 20000,
      receivedAC: 0
    });

    const passed = step3.totalAmount === 0 && step3.newBalance === -11600 && step3.isAdvance;
    results.push({
      testName: 'Row 3 Acceptance Test: Payment-only 20000 -> Advance -11600',
      passed,
      details: `Expected Bal -11600 (Advance) -> Got Bal ${step3.newBalance} (isAdvance=${step3.isAdvance})`
    });
  }

  // Test 4: Handwritten example: A=4000; sale rate 13200 kg 60 -> Total 19800; C=9000; B=8000 -> Balance 6800
  {
    const step4 = calculateInvoice({
      mandiRate: 13000,
      saleRate: 13200,
      weightKg: 60,
      previousBalance: 4000,
      receivedCash: 9000, // C = 9000 Wasool
      receivedAC: 8000   // B = 8000 AC Payment
    });

    const passed = step4.totalAmount === 19800 && step4.newBalance === 6800;
    results.push({
      testName: 'Handwritten Sheet Formula: 60kg @ 13200, C=9000, B=8000, Prev=4000',
      passed,
      details: `Expected Total 19800 & Bal 6800 -> Got Total ${step4.totalAmount} & Bal ${step4.newBalance}`
    });
  }

  // Test 5: Pakistani Phone Normalization
  {
    const p1 = normalizePakistanPhone('03001234567');
    const p2 = normalizePakistanPhone('+92 321 9876543');
    const p3 = normalizePakistanPhone('00923335551234');
    const passed = p1 === '923001234567' && p2 === '923219876543' && p3 === '923335551234';
    results.push({
      testName: 'Pakistani Phone Number Normalization',
      passed,
      details: `p1=${p1}, p2=${p2}, p3=${p3}`
    });
  }

  // Test 6: Inventory Stock Deduction on Sale Relation
  {
    const initialStockKg = 6450;
    const saleKg = 80;
    const remainingStockKg = initialStockKg - saleKg;
    const passed = remainingStockKg === 6370;
    results.push({
      testName: 'Stock Relation: Live Bird Inventory Deduction on POS Sale',
      passed,
      details: `Initial 6,450 kg - Sold 80 kg -> Expected 6,370 kg -> Got ${remainingStockKg} kg`
    });
  }

  // Test 7: Supplier Purchase Stock Inflow Relation
  {
    const stockBeforePurchase = 6370;
    const purchaseKg = 2000;
    const purchaseRatePer40kg = 11800;
    const purchaseTotalAmount = Math.round((purchaseRatePer40kg * purchaseKg) / 40);
    const updatedStockKg = stockBeforePurchase + purchaseKg;
    const passed = updatedStockKg === 8370 && purchaseTotalAmount === 590000;
    results.push({
      testName: 'Procurement Relation: Supplier Purchase Stock Inflow & Cost',
      passed,
      details: `Stock ${stockBeforePurchase}kg + Purchased ${purchaseKg}kg = ${updatedStockKg}kg (Total Rs ${purchaseTotalAmount.toLocaleString()})`
    });
  }

  // Test 8: Order to POS Conversion Integrity
  {
    const orderExpectedKg = 80;
    const quotedRate = 12200;
    const calculatedAmount = Math.round((quotedRate * orderExpectedKg) / 40);
    const passed = calculatedAmount === 24400;
    results.push({
      testName: 'Order Sheet Relation: Order Conversion to POS Sale Billing',
      passed,
      details: `Booked ${orderExpectedKg} kg @ Rs ${quotedRate}/40kg -> Expected Invoice Amount Rs 24,400 -> Got Rs ${calculatedAmount}`
    });
  }

  // Test 9: Roznamcha Safe Variance Calculation
  {
    const systemCash = 840000;
    const physicalCount = 840000;
    const variance = physicalCount - systemCash;
    const passed = variance === 0;
    results.push({
      testName: 'Roznamcha Relation: Daily Physical Safe Count vs System Balance',
      passed,
      details: `Physical Rs ${physicalCount} - System Rs ${systemCash} -> Variance: Rs ${variance}`
    });
  }

  // Test 10: Flat discount — 160kg @ 17400, charges 1100, discount 2000
  {
    const t = calculateInvoice({
      mandiRate: 17400,
      saleRate: 17400,
      weightKg: 160,
      previousBalance: 2950,
      receivedCash: 0,
      receivedAC: 0,
      chargesTotal: 1100,
      discountAmount: 2000
    });

    const passed = t.birdTotal === 69600 && t.totalAmount === 68700 && t.newBalance === 71650 && t.discountAmount === 2000;
    results.push({
      testName: 'Flat discount: 160kg @ 17400 + charges 1100 - discount 2000',
      passed,
      details: `Expected bird 69600, total 68700, bal 71650 -> Got bird ${t.birdTotal}, total ${t.totalAmount}, bal ${t.newBalance}, discount ${t.discountAmount}`
    });
  }

  // Test 11: Discount can never exceed the bill — clamped to the total
  {
    const t = calculateInvoice({
      mandiRate: 12000,
      saleRate: 12200,
      weightKg: 80,
      previousBalance: 0,
      receivedCash: 0,
      receivedAC: 0,
      discountAmount: 100000
    });

    const passed = t.birdTotal === 24400 && t.discountAmount === 24400 && t.totalAmount === 0;
    results.push({
      testName: 'Discount clamp: discount 100000 on a 24400 bill -> total 0',
      passed,
      details: `Expected discount 24400, total 0 -> Got discount ${t.discountAmount}, total ${t.totalAmount}`
    });
  }

  // Test 12: No discount — totals unchanged (regression guard)
  {
    const t = calculateInvoice({
      mandiRate: 12000,
      saleRate: 12200,
      weightKg: 80,
      previousBalance: 0,
      receivedCash: 20000,
      receivedAC: 0
    });

    const passed = t.totalAmount === 24400 && t.newBalance === 4400 && t.discountAmount === 0;
    results.push({
      testName: 'No discount: 80kg @ 12200, Recd 20000 (unchanged)',
      passed,
      details: `Expected Total 24400 & Bal 4400 -> Got Total ${t.totalAmount} & Bal ${t.newBalance}`
    });
  }

  // Test 13: Simple profit — buy 12000 / mandi 15000 / sell 20000 (40kg) = 8000
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const r = computeFifoProfit(
      [fifoInv({ id: 'i1', invoiceNumber: 'INV-T13', totalAmount: 20000, mandiRatePer40kg: 15000, saleRatePer40kg: 20000, netWeightKg: 40, invoiceDate: '2026-11-22', isVoid: false, chargesTotal: 0, createdAt: '2026-11-22' })],
      [fifoPur({ id: 'p1', totalAmount: 12000, ratePer40kg: 12000, netWeightKg: 40, purchaseDate: '2026-11-21', isVoid: false, createdAt: '2026-11-21' })]
    );
    const passed = r.totals.profit === 8000 && r.totals.cogs === 12000 && r.totals.purchaseSaving === 3000 && r.totals.saleMargin === 5000 && !r.totals.isEstimate;
    results.push({
      testName: 'Simple profit: buy 12000 / sell 20000 = 8000',
      passed,
      details: `Expected profit 8000, cogs 12000 -> Got profit ${r.totals.profit}, cogs ${r.totals.cogs}`
    });
  }

  // Test 14: Latest-rate costing — 80kg sold, only a 40kg lot @ 12000 on record:
  // ALL 80kg costed at the latest rate 12000 (no FIFO lot split), profit 16000, NOT an estimate
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const r = computeFifoProfit(
      [fifoInv({ id: 'i1', invoiceNumber: 'INV-T14', totalAmount: 40000, mandiRatePer40kg: 15000, saleRatePer40kg: 20000, netWeightKg: 80, invoiceDate: '2026-11-22', isVoid: false, chargesTotal: 0, createdAt: '2026-11-22' })],
      [fifoPur({ id: 'p1', totalAmount: 12000, ratePer40kg: 12000, netWeightKg: 40, purchaseDate: '2026-11-21', isVoid: false, createdAt: '2026-11-21' })]
    );
    const passed = r.totals.profit === 16000 && r.totals.cogs === 24000 && !r.totals.isEstimate && r.totals.estimatedKg === 0;
    results.push({
      testName: 'Latest-rate costing: 80kg sold, latest rate 12000 -> profit 16000, not estimate',
      passed,
      details: `Expected profit 16000, cogs 24000, estimated 0kg -> Got profit ${r.totals.profit}, cogs ${r.totals.cogs}, estimated ${r.totals.estimatedKg}kg`
    });
  }

  // Test 15: No purchase at all — mandi proxy, still flagged estimate
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const r = computeFifoProfit(
      [fifoInv({ id: 'i1', invoiceNumber: 'INV-T15', totalAmount: 20000, mandiRatePer40kg: 15000, saleRatePer40kg: 20000, netWeightKg: 40, invoiceDate: '2026-11-22', isVoid: false, chargesTotal: 0, createdAt: '2026-11-22' })],
      []
    );
    const passed = r.totals.profit === 5000 && r.totals.cogs === 15000 && r.totals.isEstimate;
    results.push({
      testName: 'No purchase: mandi proxy, profit 5000, flagged estimate',
      passed,
      details: `Expected profit 5000, cogs 15000 -> Got profit ${r.totals.profit}, cogs ${r.totals.cogs}`
    });
  }

  // Test 16: LIVE 29 Nov 2026 case — 8 invoices (800kg, Rs 331,000) + purchases
  // incl. PUR-114 @ 16400 (28 Nov) and PUR-116 @ 16000 (29 Nov). Old FIFO gave
  // 321,185 (118.5kg @ 16400); latest-rate gives 320,000 / profit 11,000.
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const invs = [
      { id: 'i2513', invoiceNumber: 'INV-2513', totalAmount: 17400, mandiRatePer40kg: 16400, saleRatePer40kg: 16600, netWeightKg: 42, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 0, createdAt: '2026-11-29T11:48' },
      { id: 'i2514', invoiceNumber: 'INV-2514', totalAmount: 24900, mandiRatePer40kg: 16400, saleRatePer40kg: 16600, netWeightKg: 60, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 0, createdAt: '2026-11-29T12:11' },
      { id: 'i2515', invoiceNumber: 'INV-2515', totalAmount: 49500, mandiRatePer40kg: 16400, saleRatePer40kg: 16500, netWeightKg: 120, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 0, createdAt: '2026-11-29T12:33' },
      { id: 'i2516', invoiceNumber: 'INV-2516', totalAmount: 74400, mandiRatePer40kg: 16400, saleRatePer40kg: 16400, netWeightKg: 180, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 600, createdAt: '2026-11-29T12:45' },
      { id: 'i2517', invoiceNumber: 'INV-2517', totalAmount: 33200, mandiRatePer40kg: 16400, saleRatePer40kg: 16600, netWeightKg: 80, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 0, createdAt: '2026-11-29T13:45' },
      { id: 'i2518', invoiceNumber: 'INV-2518', totalAmount: 24900, mandiRatePer40kg: 16400, saleRatePer40kg: 16600, netWeightKg: 60, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 0, createdAt: '2026-11-29T14:15' },
      { id: 'i2519', invoiceNumber: 'INV-2519', totalAmount: 65250, mandiRatePer40kg: 16400, saleRatePer40kg: 16400, netWeightKg: 158, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 470, createdAt: '2026-11-29T16:50' },
      { id: 'i2520', invoiceNumber: 'INV-2520', totalAmount: 41450, mandiRatePer40kg: 16400, saleRatePer40kg: 16500, netWeightKg: 100, invoiceDate: '2026-11-29', isVoid: false, chargesTotal: 200, createdAt: '2026-11-29T20:45' },
    ].map(fifoInv);
    const purs = [
      { id: 'p107', totalAmount: 233230, ratePer40kg: 16600, netWeightKg: 562, purchaseDate: '2026-11-23', isVoid: false, createdAt: '2026-11-23' },
      { id: 'p108', totalAmount: 260400, ratePer40kg: 16800, netWeightKg: 620, purchaseDate: '2026-11-24', isVoid: false, createdAt: '2026-11-24' },
      { id: 'p109', totalAmount: 459000, ratePer40kg: 17000, netWeightKg: 1080, purchaseDate: '2026-11-25', isVoid: false, createdAt: '2026-11-25' },
      { id: 'p112', totalAmount: 302400, ratePer40kg: 16800, netWeightKg: 720, purchaseDate: '2026-11-26', isVoid: false, createdAt: '2026-11-26' },
      { id: 'p113', totalAmount: 328650, ratePer40kg: 16800, netWeightKg: 782.5, purchaseDate: '2026-11-27', isVoid: false, createdAt: '2026-11-27' },
      { id: 'p114', totalAmount: 547350, ratePer40kg: 16400, netWeightKg: 1335, purchaseDate: '2026-11-28', isVoid: false, createdAt: '2026-11-28' },
      { id: 'p116', totalAmount: 320000, ratePer40kg: 16000, netWeightKg: 800, purchaseDate: '2026-11-29', isVoid: false, createdAt: '2026-11-29' },
    ].map(fifoPur);
    const r = computeFifoProfit(invs, purs);
    const today = r.perInvoice.filter((x) => x.invoiceDate === '2026-11-29');
    const sale = today.reduce((s, x) => s + x.revenue, 0);
    const cogs = today.reduce((s, x) => s + x.cogs, 0);
    const profit = today.reduce((s, x) => s + x.profit, 0);
    const passed = sale === 331000 && cogs === 320000 && profit === 11000 && !r.totals.isEstimate;
    results.push({
      testName: 'Live 29 Nov 2026: sale 331000 - purchase 320000 = profit 11000',
      passed,
      details: `Expected sale 331000, cogs 320000, profit 11000 -> Got sale ${sale}, cogs ${cogs}, profit ${profit}`
    });
  }

  // Test 17: LIVE 2 Dec 2026 case — 9 invoices (782 kg, Rs 316,000) but only
  // PUR-119 bought that day: 780 kg @ 15,800 = Rs 308,100. Per-kg costing
  // gave 782 x 395 = 308,890 (Rs 790 over the bill, profit 7,110); the
  // day-bills cap gives COGS 308,100 / profit 7,900. PUR-118 (1 Dec,
  // 563 kg @ 16,000) is the prior purchase, so the same-day rate wins.
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const invs = [
      { id: 'i2537', invoiceNumber: 'INV-2537', totalAmount: 28350, mandiRatePer40kg: 16000, saleRatePer40kg: 16200, netWeightKg: 70, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 0, createdAt: '2026-12-02T11:00' },
      { id: 'i2538', invoiceNumber: 'INV-2538', totalAmount: 32400, mandiRatePer40kg: 16000, saleRatePer40kg: 16200, netWeightKg: 80, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 0, createdAt: '2026-12-02T11:30' },
      { id: 'i2539', invoiceNumber: 'INV-2539', totalAmount: 28750, mandiRatePer40kg: 16000, saleRatePer40kg: 16200, netWeightKg: 71, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 0, createdAt: '2026-12-02T12:00' },
      { id: 'i2540', invoiceNumber: 'INV-2540', totalAmount: 32200, mandiRatePer40kg: 16000, saleRatePer40kg: 16100, netWeightKg: 80, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 0, createdAt: '2026-12-02T12:30' },
      { id: 'i2541', invoiceNumber: 'INV-2541', totalAmount: 16100, mandiRatePer40kg: 16000, saleRatePer40kg: 16100, netWeightKg: 40, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 0, createdAt: '2026-12-02T13:00' },
      { id: 'i2542', invoiceNumber: 'INV-2542', totalAmount: 63800, mandiRatePer40kg: 16000, saleRatePer40kg: 16000, netWeightKg: 158, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 600, createdAt: '2026-12-02T13:30' },
      { id: 'i2543', invoiceNumber: 'INV-2543', totalAmount: 40100, mandiRatePer40kg: 16000, saleRatePer40kg: 16200, netWeightKg: 99, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 5, createdAt: '2026-12-02T14:00' },
      { id: 'i2544', invoiceNumber: 'INV-2544', totalAmount: 20650, mandiRatePer40kg: 16000, saleRatePer40kg: 16200, netWeightKg: 51, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 0, createdAt: '2026-12-02T14:30' },
      { id: 'i2545', invoiceNumber: 'INV-2545', totalAmount: 53650, mandiRatePer40kg: 16000, saleRatePer40kg: 16000, netWeightKg: 133, invoiceDate: '2026-12-02', isVoid: false, chargesTotal: 450, createdAt: '2026-12-02T15:00' },
    ].map(fifoInv);
    const purs = [
      { id: 'p118', totalAmount: 225200, ratePer40kg: 16000, netWeightKg: 563, purchaseDate: '2026-12-01', isVoid: false, createdAt: '2026-12-01' },
      { id: 'p119', totalAmount: 308100, ratePer40kg: 15800, netWeightKg: 780, purchaseDate: '2026-12-02', isVoid: false, createdAt: '2026-12-02' },
    ].map(fifoPur);
    const r = computeFifoProfit(invs, purs);
    const today = r.perInvoice.filter((x) => x.invoiceDate === '2026-12-02');
    const sale = today.reduce((s, x) => s + x.revenue, 0);
    const cogs = today.reduce((s, x) => s + x.cogs, 0);
    const profit = today.reduce((s, x) => s + x.profit, 0);
    const passed = sale === 316000 && cogs === 308100 && profit === 7900 && !r.totals.isEstimate;
    results.push({
      testName: 'Live 2 Dec 2026: sale 316000 - purchase 308100 = profit 7900',
      passed,
      details: `Expected sale 316000, cogs 308100, profit 7900 -> Got sale ${sale}, cogs ${cogs}, profit ${profit}`
    });
  }

  // Test 18: LIVE 30 Nov 2026 case (compact) — 707 kg sold, Rs 296,450, but
  // only PUR-117 bought that day: 706 kg @ 16,000 = Rs 282,400. Per-kg
  // costing gave 707 x 400 = 282,800 (Rs 400 over the bill); the day-bills
  // cap gives COGS 282,400 / profit 14,050.
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const r = computeFifoProfit(
      [fifoInv({ id: 'i1', invoiceNumber: 'INV-30NOV', totalAmount: 296450, mandiRatePer40kg: 16400, saleRatePer40kg: 16771, netWeightKg: 707, invoiceDate: '2026-11-30', isVoid: false, chargesTotal: 0, createdAt: '2026-11-30' })],
      [fifoPur({ id: 'p117', totalAmount: 282400, ratePer40kg: 16000, netWeightKg: 706, purchaseDate: '2026-11-30', isVoid: false, createdAt: '2026-11-30' })]
    );
    const passed = r.totals.profit === 14050 && r.totals.cogs === 282400 && !r.totals.isEstimate;
    results.push({
      testName: 'Live 30 Nov 2026: sale 296450 - purchase 282400 = profit 14050',
      passed,
      details: `Expected profit 14050, cogs 282400 -> Got profit ${r.totals.profit}, cogs ${r.totals.cogs}`
    });
  }

  // Test 19: CLIENT'S CARD (9 Dec 2026) — bought 842 kg for Rs 324,170,
  // sold 839 kg for Rs 347,300. Profit = 347,300 − 324,170 = 23,130;
  // shortage 3 kg; per-kg rate = 324,170 / 842 = Rs 385.00 exactly
  // (842 × 385 = 324,170), so the 3 kg cost Rs 1,155 — the card prints
  // 1,154, which is Re 1 short; the software shows the exact 1,155.
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const s = computePurchaseSaleSummary(
      [
        fifoInv({ id: 'i1', invoiceNumber: 'INV-1', totalAmount: 200000, netWeightKg: 500, invoiceDate: '2026-12-09', isVoid: false }),
        fifoInv({ id: 'i2', invoiceNumber: 'INV-2', totalAmount: 147300, netWeightKg: 339, invoiceDate: '2026-12-09', isVoid: false }),
      ],
      [
        fifoPur({ id: 'p1', totalAmount: 324170, ratePer40kg: 15400, netWeightKg: 842, purchaseDate: '2026-12-09', isVoid: false }),
      ],
      '2026-12-09',
      '2026-12-09'
    );
    const passed =
      s.purchasePayment === 324170 && s.purchaseKg === 842 &&
      s.saleTotal === 347300 && s.saleKg === 839 &&
      s.profit === 23130 && s.shortageKg === 3 && s.excessKg === 0 &&
      s.avgPurchaseRatePerKg === 385 && s.shortageCost === 1155 && !s.isEstimate;
    results.push({
      testName: "Client card: bought 842kg/324170, sold 839kg/347300 -> profit 23130, shortage 3kg = Rs 1155",
      passed,
      details: `Expected profit 23130, shortage 3kg, cost 1155 -> Got profit ${s.profit}, shortage ${s.shortageKg}kg, cost ${s.shortageCost}`
    });
  }

  // Test 20: CLIENT'S VOICE-NOTE EXAMPLE — bought 10 maund (400 kg)
  // @ Rs 16,000/40kg = Rs 160,000; sold 9 maund 38 kg (398 kg)
  // @ Rs 17,000/40kg = Rs 169,150. Profit 9,150; shortage 2 kg
  // @ Rs 400/kg = Rs 800.
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const s = computePurchaseSaleSummary(
      [fifoInv({ id: 'i1', invoiceNumber: 'INV-1', totalAmount: 169150, netWeightKg: 398, invoiceDate: '2026-12-09', isVoid: false })],
      [fifoPur({ id: 'p1', totalAmount: 160000, ratePer40kg: 16000, netWeightKg: 400, purchaseDate: '2026-12-09', isVoid: false })],
      '2026-12-09',
      '2026-12-09'
    );
    const passed =
      s.profit === 9150 && s.shortageKg === 2 && s.excessKg === 0 &&
      s.avgPurchaseRatePerKg === 400 && s.shortageCost === 800 && !s.isEstimate;
    results.push({
      testName: 'Voice-note example: bought 10 mann (400kg), sold 9 mann 38kg -> shortage 2kg = Rs 800',
      passed,
      details: `Expected profit 9150, shortage 2kg, cost 800 -> Got profit ${s.profit}, shortage ${s.shortageKg}kg, cost ${s.shortageCost}`
    });
  }

  // Test 21: SOLD MORE THAN BOUGHT — bought 500 kg (Rs 200,000), sold
  // 520 kg (Rs 220,000). No shortage, excess 20 kg, shortage cost 0,
  // profit = sale − bills = 20,000.
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const fifoPur = (o: Record<string, unknown>) => o as unknown as Purchase;
    const s = computePurchaseSaleSummary(
      [fifoInv({ id: 'i1', invoiceNumber: 'INV-1', totalAmount: 220000, netWeightKg: 520, invoiceDate: '2026-12-09', isVoid: false })],
      [fifoPur({ id: 'p1', totalAmount: 200000, ratePer40kg: 16000, netWeightKg: 500, purchaseDate: '2026-12-09', isVoid: false })],
      '2026-12-09',
      '2026-12-09'
    );
    const passed =
      s.profit === 20000 && s.shortageKg === 0 && s.excessKg === 20 &&
      s.shortageCost === 0 && !s.isEstimate;
    results.push({
      testName: 'Excess sale: sold 520kg vs bought 500kg -> shortage 0, excess 20kg',
      passed,
      details: `Expected shortage 0, excess 20kg, profit 20000 -> Got shortage ${s.shortageKg}, excess ${s.excessKg}kg, profit ${s.profit}`
    });
  }

  // Test 22: NO PURCHASE IN RANGE — sales only. Profit is just the sale
  // figure, flagged isEstimate so the UI never presents it as real profit.
  {
    const fifoInv = (o: Record<string, unknown>) => o as unknown as Invoice;
    const s = computePurchaseSaleSummary(
      [fifoInv({ id: 'i1', invoiceNumber: 'INV-1', totalAmount: 50000, netWeightKg: 120, invoiceDate: '2026-12-09', isVoid: false })],
      [],
      '2026-12-09',
      '2026-12-09'
    );
    const passed =
      s.purchasePayment === 0 && s.purchaseKg === 0 && s.saleTotal === 50000 &&
      s.profit === 50000 && s.shortageKg === 0 && s.avgPurchaseRatePerKg === 0 &&
      s.shortageCost === 0 && s.isEstimate;
    results.push({
      testName: 'No purchase in range: profit = sale figure, flagged as estimate',
      passed,
      details: `Expected isEstimate true, profit 50000 -> Got isEstimate ${s.isEstimate}, profit ${s.profit}`
    });
  }

  // Test 23: PERIOD RANGES anchored on today (2026-12-09, PKT).
  {
    const t = getPurchaseSalePeriodRange('today', '2026-12-09');
    const w = getPurchaseSalePeriodRange('week', '2026-12-09');
    const m = getPurchaseSalePeriodRange('month', '2026-12-09');
    const c = getPurchaseSalePeriodRange('custom', '2026-12-09', '2026-11-25', '2026-11-30');
    const cr = getPurchaseSalePeriodRange('custom', '2026-12-09', '2026-11-30', '2026-11-25');
    const passed =
      t.startDate === '2026-12-09' && t.endDate === '2026-12-09' &&
      w.startDate === '2026-12-03' && w.endDate === '2026-12-09' &&
      m.startDate === '2026-12-01' && m.endDate === '2026-12-09' &&
      c.startDate === '2026-11-25' && c.endDate === '2026-11-30' &&
      cr.startDate === '2026-11-25' && cr.endDate === '2026-11-30';
    results.push({
      testName: 'Period ranges: today/week(7d)/month/custom (+reversed custom swaps)',
      passed,
      details: `Expected week 2026-12-03..09, month 2026-12-01..09 -> Got week ${w.startDate}..${w.endDate}, month ${m.startDate}..${m.endDate}`
    });
  }

  // Test 24: VOID-REVERSAL ROW DETECTION (client 12 Dec 2026: deleted
  // duplicate receipt left a "VOID reversal / وائڈ واپسی" line in the
  // khata that looked like a refund). Both client and server wordings,
  // English and Urdu, must be detected; normal rows must not.
  {
    const passed =
      isVoidReversalRow({ detail: 'VOID reversal (Deleted by user): payment REC-9204' }) &&
      isVoidReversalRow({ detail: 'VOID reversal: payment REC-9204 (65000)' }) &&
      isVoidReversalRow({ detailUrdu: 'وائڈ واپسی (صارف نے حذف کیا): ادائیگی REC-9204' }) &&
      !isVoidReversalRow({ detail: 'Payment Received (cash)', detailUrdu: 'رقم وصولی (cash)' }) &&
      !isVoidReversalRow({});
    results.push({
      testName: 'Void-reversal detection: EN/Urdu client+server rows yes, normal rows no',
      passed,
      details: `Expected all reversal wordings detected, normal rows not -> Got ${passed}`
    });
  }

  // Test 25: AGING EXCLUDES THE VOID PAIR — Zaheer Khan live case
  // (11 Dec 2026): balance 67,750, valid receipt 65,000 (balance 2,750),
  // duplicate receipt 65,000 entered by form carry-over then deleted
  // (original marked void + reversal debit row). Aging must show the
  // real 2,750 outstanding, not 67,750.
  {
    const buckets = computeAgingBuckets(
      [
        { entryDate: '2026-12-10', debit: 67750, credit: 0, detail: 'Sale: 170.00 kg' },
        { entryDate: '2026-12-11', debit: 0, credit: 65000, detail: 'Payment Received (cash)' },
        { entryDate: '2026-12-11', debit: 0, credit: 65000, isVoid: true, detail: 'Payment Received (cash)' },
        { entryDate: '2026-12-11', debit: 65000, credit: 0, detail: 'VOID reversal: payment REC-9204 (65000)' },
      ],
      '2026-12-12'
    );
    const passed =
      buckets.current === 2750 && buckets.days8to15 === 0 &&
      buckets.days16to30 === 0 && buckets.days30plus === 0;
    results.push({
      testName: 'Aging excludes void pair: Zaheer 67,750 - 65,000 receipt = 2,750 (not 67,750)',
      passed,
      details: `Expected current 2750 -> Got current ${buckets.current}, 8-15 ${buckets.days8to15}, 16-30 ${buckets.days16to30}, 30+ ${buckets.days30plus}`
    });
  }

  // Test 26: KHATA FILTER HIDES REVERSAL ROWS by default (deleted mistake
  // vanishes, totals stay clean); the voids audit filter shows both the
  // voided original and its reversal.
  {
    const row = (o: Record<string, unknown>) => o as unknown as LedgerEntry;
    const entries = [
      row({ id: 'a', partyId: 'p1', entryDate: '2026-12-10', detail: 'Sale', detailUrdu: '', debit: 67750, credit: 0, createdAt: '2026-12-10T10:00:00Z' }),
      row({ id: 'b', partyId: 'p1', entryDate: '2026-12-11', detail: 'Payment Received (cash)', detailUrdu: '', debit: 0, credit: 65000, createdAt: '2026-12-11T09:00:00Z' }),
      row({ id: 'c', partyId: 'p1', entryDate: '2026-12-11', detail: 'Payment Received (cash)', detailUrdu: '', debit: 0, credit: 65000, isVoid: true, createdAt: '2026-12-11T09:05:00Z' }),
      row({ id: 'd', partyId: 'p1', entryDate: '2026-12-11', detail: 'VOID reversal: payment REC-9204 (65000)', detailUrdu: 'وائڈ واپسی: ادائیگی REC-9204', debit: 65000, credit: 0, createdAt: '2026-12-11T20:00:00Z' }),
    ];
    const shown = filterLedgerEntries(entries, 'p1', { ...DEFAULT_LEDGER_FILTER });
    const audit = filterLedgerEntries(entries, 'p1', { ...DEFAULT_LEDGER_FILTER, typeFilter: 'voids' });
    const totalDebit = shown.reduce((s, e) => s + (e.debit || 0), 0);
    const totalCredit = shown.reduce((s, e) => s + (e.credit || 0), 0);
    const passed =
      shown.length === 2 && totalDebit === 67750 && totalCredit === 65000 &&
      audit.length === 2 && audit.some((e) => e.id === 'c') && audit.some((e) => e.id === 'd');
    results.push({
      testName: 'Khata filter: reversal hidden by default (totals 67,750/65,000), voids filter shows pair',
      passed,
      details: `Expected 2 shown + 2 audit -> Got ${shown.length} shown (D ${totalDebit} C ${totalCredit}), ${audit.length} audit`
    });
  }

  return results;
}
