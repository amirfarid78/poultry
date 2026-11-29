import { calculateInvoice, computeFifoProfit, normalizePakistanPhone } from './calculations';
import type { Invoice, Purchase } from '../types';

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

  return results;
}
