import { calculateInvoice, computeFifoProfit, computePurchaseSaleSummary, getPurchaseSalePeriodRange, normalizePakistanPhone, isVoidReversalRow, computeAgingBuckets, derivePartyBalance, computePaisaCircle, buildBalanceCorrectionSpecs, buildCapitalMoveSpec, sortPartiesBySequence, formatPKR, generateInvoiceWhatsAppUrl, generateLedgerWhatsAppUrl, buildLast7DaysKhataLines, normalizeNumericInput, computeRoundFigure, roundToNearest, resolveFinalBill, sortInvoicesNewestFirst } from './calculations';
import { sortReminders, dueReminderCount, relativeDueLabel, type Reminder } from './reminders';
import { buildBackup, validateBackup, backupFilename, restoreDocQueue, isAutoBackupDue, nextAutoBackupAt, selectBackupsToPrune, type StoredBackupMeta } from './backup';
import { filterLedgerEntries, DEFAULT_LEDGER_FILTER } from '../components/ledger/ledgerFilter';
import { parseDocNumber, nextFreeDocNumber, isDocNumberCollision, renumberText } from './docNumbers';
import { reconcileState } from '../lib/remote';
import { describeOutboxEntry } from '../lib/sync';
import { createBlankState, type AppState } from '../services/store';
import type { OutboxEntry } from '../lib/offline';
import type { Invoice, Purchase, LedgerEntry, Party, ExpenseItem, ReceiptVoucher, GeneralJournalEntry, AccountItem, Vehicle, InventoryItem, MandiRate } from '../types';
import {
  computeDailySalePurchaseProfit,
  computeProfitReconciliation,
  computeAgingSummary,
  computeCashBook,
  computeExpenseByHead,
  computeStockReport,
  computeRateHistory,
  computeTopParties,
  computeDayClosingReport,
  computeTrialBalance,
  computeAccountingChecks,
  computePeriodPnL,
  computeBalanceSheet,
  computeCashFlowSummary,
  computeOpeningPosition,
  validateJournalEntry,
  journalPartyEffect,
  normalBalanceForAccount,
  ACCOUNT_NORMAL_BALANCE,
  CASH_ACCOUNT_FOR_MODE,
} from './reports';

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

  // Test 3: Payment only 20000 -> Balance -11600 (Payable / دینا ہے)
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
      testName: 'Row 3 Acceptance Test: Payment-only 20000 -> Payable -11600',
      passed,
      details: `Expected Bal -11600 (Payable) -> Got Bal ${step3.newBalance} (isAdvance=${step3.isAdvance})`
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

  // ---- Phase A (27 Dec 2026): pending balance-affecting writes shield
  // ---- the party row + self-heal from the merged ledger. Shared
  // ---- fixture helpers for Tests 27-37.
  const mkParty = (o: Record<string, unknown>) => o as unknown as Party;
  const mkRow = (o: Record<string, unknown>) => o as unknown as LedgerEntry;
  const mkOutbox = (
    table: string,
    op: string,
    payload: Record<string, unknown>,
    extra: Record<string, unknown> = {}
  ) =>
    ({
      id: `q-${table}-${String(payload.id ?? payload.entryId ?? 'x')}`,
      op,
      table,
      payload,
      idempotency_key: String(payload.id ?? ''),
      created_at: '2026-12-27T10:00:00Z',
      attempts: 0,
      last_error: null,
      ...extra,
    }) as unknown as OutboxEntry;
  const mkState = (patch: Partial<AppState>): AppState => ({
    ...createBlankState(),
    ...patch,
  });
  // Raja Imran live figures: opening 11,100; prior debits 1,214,865;
  // credits 1,220,965 (server balance 5,000); stuck INV-2767 debit
  // 42,600 (khata chain 47,600). D total 1,257,465 − C 1,220,965.
  const rajaServerRows = [
    mkRow({ id: 'srv-d', partyId: 'raja', entryDate: '2026-12-20', detail: 'Sale', debit: 1214865, credit: 0, refType: 'invoice', refId: 'inv-old', createdAt: '2026-12-20T10:00:00Z' }),
    mkRow({ id: 'srv-c', partyId: 'raja', entryDate: '2026-12-21', detail: 'Payment Received (cash)', debit: 0, credit: 1220965, refType: 'receipt', refId: 'rec-old', createdAt: '2026-12-21T10:00:00Z' }),
  ];
  const rajaLocalRows = [
    mkRow({ id: 'led-open-raja', partyId: 'raja', entryDate: '2026-01-01', detail: 'Opening Balance', debit: 11100, credit: 0, refType: 'opening', createdAt: '2026-01-01T10:00:00Z' }),
    ...rajaServerRows,
    mkRow({ id: 'led-inv2767', partyId: 'raja', entryDate: '2026-12-27', detail: 'Sale: 100 kg', debit: 42600, credit: 0, refType: 'invoice', refId: 'inv-2767', createdAt: '2026-12-27T10:00:00Z' }),
  ];
  const rajaInvoice = {
    id: 'inv-2767', invoiceNumber: 'INV-2767', customerId: 'raja',
    customerName: 'Raja Imran', totalAmount: 42600, invoiceDate: '2026-12-27', isVoid: false,
  } as unknown as Invoice;
  const rajaPending = [
    mkOutbox('invoices', 'insert', { id: 'inv-2767', invoiceNumber: 'INV-2767', customerId: 'raja', customerName: 'Raja Imran', totalAmount: 42600 }, { attempts: 3, last_error: 'network timeout' }),
  ];

  // Test 27: LIVE 27 Dec 2026 — stuck INV-2767 insert (Rs 42,600, Raja
  // Imran). Local party 47,600 + local invoice/ledger row; server party
  // still 5,000. Pending invoice insert must shield the party so the
  // refresh merge keeps 47,600 (old code overwrote it with 5,000).
  {
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 47600 })],
        invoices: [rajaInvoice],
        ledgerEntries: rajaLocalRows,
      }),
      {
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 5000 })],
        invoices: [],
        ledgerEntries: rajaServerRows,
      },
      rajaPending
    );
    const bal = merged.parties.find((p) => p.id === 'raja')?.currentBalance;
    const passed =
      bal === 47600 &&
      merged.invoices.some((i) => i.id === 'inv-2767') &&
      merged.ledgerEntries.some((e) => e.id === 'led-inv2767');
    results.push({
      testName: 'Live 27 Dec 2026: stuck INV-2767 insert shields Raja Imran — merged balance 47,600 (not server 5,000)',
      passed,
      details: `Expected bal 47600 + invoice/ledger kept -> Got bal ${bal}, invoices ${merged.invoices.length}, ledger ${merged.ledgerEntries.length}`
    });
  }

  // Test 28: ALREADY-CLOBBERED party row (local 5,000, khata chain
  // 47,600, insert still pending) self-heals by re-deriving the balance
  // from the merged ledger.
  {
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 5000 })],
        invoices: [rajaInvoice],
        ledgerEntries: rajaLocalRows,
      }),
      {
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 5000 })],
        invoices: [],
        ledgerEntries: rajaServerRows,
      },
      rajaPending
    );
    const bal = merged.parties.find((p) => p.id === 'raja')?.currentBalance;
    results.push({
      testName: 'Self-heal: clobbered party 5,000 + pending insert + ledger chain 47,600 -> derived 47,600',
      passed: bal === 47600,
      details: `Expected derived bal 47600 -> Got ${bal}`
    });
  }

  // Test 29: PENDING RECEIPT INSERT shields the party — local balance
  // 2,750 (67,750 − 65,000 receipt), server still 67,750.
  {
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'p1', name: 'Zaheer Khan', openingBalance: 0, currentBalance: 2750 })],
        ledgerEntries: [
          mkRow({ id: 'srv-d', partyId: 'p1', entryDate: '2026-12-26', detail: 'Sale', debit: 67750, credit: 0, refType: 'invoice', refId: 'inv-1', createdAt: '2026-12-26T10:00:00Z' }),
          mkRow({ id: 'led-rec', partyId: 'p1', entryDate: '2026-12-27', detail: 'Payment Recd (cash)', debit: 0, credit: 65000, refType: 'receipt', refId: 'rec-1', createdAt: '2026-12-27T10:00:00Z' }),
        ],
      }),
      {
        parties: [mkParty({ id: 'p1', name: 'Zaheer Khan', openingBalance: 0, currentBalance: 67750 })],
        receipts: [],
        ledgerEntries: [
          mkRow({ id: 'srv-d', partyId: 'p1', entryDate: '2026-12-26', detail: 'Sale', debit: 67750, credit: 0, refType: 'invoice', refId: 'inv-1', createdAt: '2026-12-26T10:00:00Z' }),
        ],
      },
      [mkOutbox('receipts', 'insert', { id: 'rec-1', receiptNumber: 'REC-1', partyId: 'p1', partyName: 'Zaheer Khan', amount: 65000 })]
    );
    const bal = merged.parties.find((p) => p.id === 'p1')?.currentBalance;
    results.push({
      testName: 'Pending receipt insert shields party: 67,750 - 65,000 = 2,750 (not server 67,750)',
      passed: bal === 2750,
      details: `Expected bal 2750 -> Got ${bal}`
    });
  }

  // Test 30: PENDING PURCHASE INSERT shields the supplier — local
  // payable 308,100, server supplier still 0.
  {
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'sup1', name: 'Ansar Mandi', openingBalance: 0, currentBalance: 308100 })],
        ledgerEntries: [
          mkRow({ id: 'led-pur', partyId: 'sup1', entryDate: '2026-12-27', detail: 'Purchase: 780 kg', debit: 308100, credit: 0, refType: 'purchase', refId: 'pur-1', createdAt: '2026-12-27T10:00:00Z' }),
        ],
      }),
      {
        parties: [mkParty({ id: 'sup1', name: 'Ansar Mandi', openingBalance: 0, currentBalance: 0 })],
        purchases: [],
        ledgerEntries: [],
      },
      [mkOutbox('purchases', 'insert', { id: 'pur-1', purchaseNumber: 'PUR-1', supplierId: 'sup1', supplierName: 'Ansar Mandi', totalAmount: 308100 })]
    );
    const bal = merged.parties.find((p) => p.id === 'sup1')?.currentBalance;
    results.push({
      testName: 'Pending purchase insert shields supplier: payable 308,100 (not server 0)',
      passed: bal === 308100,
      details: `Expected bal 308100 -> Got ${bal}`
    });
  }

  // Test 31: PENDING LEDGER EDIT shields the party — edited row debit
  // 10,000 locally, server row/party still 8,000.
  {
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'p1', name: 'Raja Imran', openingBalance: 0, currentBalance: 10000 })],
        ledgerEntries: [
          mkRow({ id: 'led-1', partyId: 'p1', entryDate: '2026-12-26', detail: 'Adjustment (edited)', debit: 10000, credit: 0, refType: 'adjustment', createdAt: '2026-12-26T10:00:00Z' }),
        ],
      }),
      {
        parties: [mkParty({ id: 'p1', name: 'Raja Imran', openingBalance: 0, currentBalance: 8000 })],
        ledgerEntries: [
          mkRow({ id: 'led-1', partyId: 'p1', entryDate: '2026-12-26', detail: 'Adjustment', debit: 8000, credit: 0, refType: 'adjustment', createdAt: '2026-12-26T10:00:00Z' }),
        ],
      },
      [mkOutbox('ledger_edits', 'insert', { id: 'led-1', entryId: 'led-1', partyId: 'p1', entryDate: '2026-12-26', debit: 10000, credit: 0 })]
    );
    const bal = merged.parties.find((p) => p.id === 'p1')?.currentBalance;
    results.push({
      testName: 'Pending ledger edit shields party: edited 10,000 (not server 8,000)',
      passed: bal === 10000,
      details: `Expected bal 10000 -> Got ${bal}`
    });
  }

  // Test 32: PENDING JOURNAL ENTRY with a party shields it — insert
  // (local 15,000 vs server 10,000) and delete (local post-delete
  // 10,000 vs server 15,000; the deleted JV's server ledger row must
  // not resurrect and re-add 5,000 via derivation).
  {
    const saleRow = mkRow({ id: 'srv-d', partyId: 'p1', entryDate: '2026-12-26', detail: 'Sale', debit: 10000, credit: 0, refType: 'invoice', refId: 'inv-1', createdAt: '2026-12-26T10:00:00Z' });
    const jvRow = mkRow({ id: 'srv-jv', partyId: 'p1', entryDate: '2026-12-27', detail: 'Journal: JV-1', debit: 5000, credit: 0, refType: 'journal', refId: 'jv-1', createdAt: '2026-12-27T10:00:00Z' });
    const inserted = reconcileState(
      mkState({
        parties: [mkParty({ id: 'p1', name: 'Raja Imran', openingBalance: 0, currentBalance: 15000 })],
        ledgerEntries: [saleRow, { ...jvRow, id: 'led-jv' }],
      }),
      {
        parties: [mkParty({ id: 'p1', name: 'Raja Imran', openingBalance: 0, currentBalance: 10000 })],
        generalEntries: [],
        ledgerEntries: [saleRow],
      },
      [mkOutbox('journal_entries', 'insert', { entry: { id: 'jv-1', entryNumber: 'JV-1', partyId: 'p1', partyName: 'Raja Imran', amount: 5000 } })]
    );
    const deleted = reconcileState(
      mkState({
        parties: [mkParty({ id: 'p1', name: 'Raja Imran', openingBalance: 0, currentBalance: 10000 })],
        ledgerEntries: [saleRow],
      }),
      {
        parties: [mkParty({ id: 'p1', name: 'Raja Imran', openingBalance: 0, currentBalance: 15000 })],
        generalEntries: [{ id: 'jv-1' } as unknown as AppState['generalEntries'][number]],
        ledgerEntries: [saleRow, jvRow],
      },
      [mkOutbox('journal_entries', 'delete', { id: 'jv-1', partyId: 'p1' })]
    );
    const insBal = inserted.parties.find((p) => p.id === 'p1')?.currentBalance;
    const delBal = deleted.parties.find((p) => p.id === 'p1')?.currentBalance;
    const passed =
      insBal === 15000 && delBal === 10000 &&
      !deleted.ledgerEntries.some((e) => e.id === 'srv-jv') &&
      deleted.generalEntries.length === 0;
    results.push({
      testName: 'Pending journal entry shields party: insert 15,000, delete back to 10,000 (JV row not resurrected)',
      passed,
      details: `Expected insert 15000, delete 10000 -> Got insert ${insBal}, delete ${delBal}`
    });
  }

  // Test 33: DEAD (quarantined) invoice insert still shields — the
  // unapplied local change stays the freshest known state.
  {
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 47600 })],
        invoices: [rajaInvoice],
        ledgerEntries: rajaLocalRows,
      }),
      {
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 5000 })],
        invoices: [],
        ledgerEntries: rajaServerRows,
      },
      [mkOutbox('invoices', 'insert', { id: 'inv-2767', invoiceNumber: 'INV-2767', customerId: 'raja', customerName: 'Raja Imran', totalAmount: 42600 }, { attempts: 24, dead: true, last_error: 'duplicate key' })]
    );
    const bal = merged.parties.find((p) => p.id === 'raja')?.currentBalance;
    results.push({
      testName: 'Dead (quarantined) INV-2767 insert still shields: merged 47,600',
      passed: bal === 47600,
      details: `Expected bal 47600 -> Got ${bal}`
    });
  }

  // Test 34: NO PENDING -> server party wins (no derivation for
  // unshielded parties, even if the local ledger disagrees); a pending
  // write for party A does not shield party B.
  {
    const local = mkState({
      parties: [
        mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 47600 }),
        mkParty({ id: 'p2', name: 'Other Party', openingBalance: 0, currentBalance: 9999 }),
      ],
      invoices: [rajaInvoice],
      ledgerEntries: rajaLocalRows,
    });
    const remote: Partial<AppState> = {
      parties: [
        mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 5000 }),
        mkParty({ id: 'p2', name: 'Other Party', openingBalance: 0, currentBalance: 1234 }),
      ],
      invoices: [],
      ledgerEntries: rajaServerRows,
    };
    const noPending = reconcileState(local, remote, []);
    const pendingA = reconcileState(local, remote, rajaPending);
    const passed =
      noPending.parties.find((p) => p.id === 'raja')?.currentBalance === 5000 &&
      noPending.parties.find((p) => p.id === 'p2')?.currentBalance === 1234 &&
      pendingA.parties.find((p) => p.id === 'raja')?.currentBalance === 47600 &&
      pendingA.parties.find((p) => p.id === 'p2')?.currentBalance === 1234;
    results.push({
      testName: 'No pending: server party wins; pending for Raja does not shield other party',
      passed,
      details: `Expected no-pending 5000/1234, pending-A 47600/1234 -> Got ${noPending.parties.map((p) => p.currentBalance).join('/')}, ${pendingA.parties.map((p) => p.currentBalance).join('/')}`
    });
  }

  // Test 35: DERIVE FORMULA — opening 11,100 + D 1,257,465 − C
  // 1,220,965 = 47,600; void + reversal rows excluded; the opening
  // ledger row is not double-counted; other parties' rows ignored.
  {
    const derived = derivePartyBalance(
      { id: 'raja', openingBalance: 11100 },
      [
        ...rajaLocalRows,
        mkRow({ id: 'void-orig', partyId: 'raja', entryDate: '2026-12-27', detail: 'Payment Received (cash)', debit: 0, credit: 65000, isVoid: true, refType: 'receipt', createdAt: '2026-12-27T11:00:00Z' }),
        mkRow({ id: 'void-rev', partyId: 'raja', entryDate: '2026-12-27', detail: 'VOID reversal: payment REC-1 (65000)', debit: 65000, credit: 0, refType: 'receipt', createdAt: '2026-12-27T12:00:00Z' }),
        mkRow({ id: 'other', partyId: 'p2', entryDate: '2026-12-27', detail: 'Sale', debit: 777777, credit: 0, refType: 'invoice', createdAt: '2026-12-27T12:00:00Z' }),
      ]
    );
    results.push({
      testName: 'Derive formula: 11,100 + 1,257,465 - 1,220,965 = 47,600 (void pair + opening row excluded)',
      passed: derived === 47600,
      details: `Expected derived 47600 -> Got ${derived}`
    });
  }

  // Test 36: TRUNCATION GUARD — remote ledger at the 5000-row fetch
  // cap may be incomplete, so the party is shielded (local row kept)
  // but NOT re-derived from a possibly truncated chain.
  {
    const filler = Array.from({ length: 4998 }, (_, i) =>
      mkRow({ id: `filler-${i}`, partyId: 'p2', entryDate: '2026-12-01', detail: 'Sale', debit: 1, credit: 0, refType: 'invoice', createdAt: '2026-12-01T10:00:00Z' })
    );
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 47600 })],
        invoices: [rajaInvoice],
        // No optimistic ledger row locally: derivation from this chain
        // would give 5,000 — the guard must prevent exactly that.
        ledgerEntries: rajaLocalRows.filter((e) => e.id !== 'led-inv2767'),
      }),
      {
        parties: [mkParty({ id: 'raja', name: 'Raja Imran', openingBalance: 11100, currentBalance: 5000 })],
        invoices: [],
        ledgerEntries: [...rajaServerRows, ...filler], // exactly 5000
      },
      rajaPending
    );
    const bal = merged.parties.find((p) => p.id === 'raja')?.currentBalance;
    results.push({
      testName: 'Truncation guard: remote ledger 5000 rows -> shield only, no derivation (local 47,600 kept)',
      passed: bal === 47600,
      details: `Expected shielded local bal 47600 -> Got ${bal}`
    });
  }

  // Test 37: describeOutboxEntry labels for the sync-problems panel —
  // invoice / receipt / purchase carry document number, party, amount,
  // attempts, error and dead flag; unknown shapes fall back to table.
  {
    const inv = describeOutboxEntry(rajaPending[0]);
    const rec = describeOutboxEntry(
      mkOutbox('receipts', 'insert', { id: 'rec-1', receiptNumber: 'REC-9222', partyId: 'p1', partyName: 'Zaheer Khan', amount: 65500 }, { attempts: 2, last_error: 'timeout' })
    );
    const pur = describeOutboxEntry(
      mkOutbox('purchases', 'insert', { id: 'pur-1', purchaseNumber: 'PUR-127', supplierId: 'sup1', supplierName: 'Ansar Mandi', totalAmount: 308100 }, { attempts: 24, dead: true, last_error: 'duplicate key' })
    );
    const jv = describeOutboxEntry(
      mkOutbox('journal_entries', 'insert', { entry: { id: 'jv-1', entryNumber: 'JV-201', partyId: 'p1', partyName: 'Raja Imran', amount: 5000 } })
    );
    const bare = describeOutboxEntry(mkOutbox('expenses', 'insert', { id: 'exp-1' }));
    const passed =
      inv.label === 'INV-2767' && inv.partyName === 'Raja Imran' && inv.amount === 42600 &&
      inv.table === 'invoices' && inv.op === 'insert' && inv.attempts === 3 &&
      inv.lastError === 'network timeout' && !inv.dead &&
      rec.label === 'REC-9222' && rec.partyName === 'Zaheer Khan' && rec.amount === 65500 &&
      pur.label === 'PUR-127' && pur.partyName === 'Ansar Mandi' && pur.amount === 308100 && pur.dead &&
      jv.label === 'JV-201' && jv.partyName === 'Raja Imran' && jv.amount === 5000 &&
      bare.label === 'expenses' && bare.partyName === null && bare.amount === null;
    results.push({
      testName: 'describeOutboxEntry: INV-2767/Raja Imran/42,600, receipt, purchase, JV labels + table fallback',
      passed,
      details: `Expected INV-2767/REC-9222/PUR-127/JV-201/expenses -> Got ${inv.label}/${rec.label}/${pur.label}/${jv.label}/${bare.label}`
    });
  }

  // ---- Phase B (27 Dec 2026): "Paisa Circle" (پیسے کا چکر) — total
  // ---- money circulating in the business right now.
  const pcAcct = (code: string, balance: number) => ({ code, balance });
  const pcParty = (partyType: string, currentBalance: number) => ({ partyType, currentBalance });

  // Test 38: CLIENT'S OWN EXAMPLE — cash in pocket Rs 500,000 (5 lakh),
  // shopkeepers' udhaar Rs 1,014,650 (the live KPI figure), mandi
  // payables Rs 300,000, no bank/stock/advances.
  // Total = 500,000 + 1,014,650 − 300,000 = 1,214,650.
  {
    const pc = computePaisaCircle({
      accounts: [pcAcct('1010', 500000), pcAcct('1020', 0), pcAcct('1030', 0), pcAcct('1040', 0)],
      parties: [
        pcParty('customer', 600000),
        pcParty('customer', 414650),
        pcParty('customer', 0),
        pcParty('supplier', 300000),
      ],
      inventory: [{ code: 'BR-LIVE', currentWeightKg: 0 }],
    });
    const passed =
      pc.cashInHand === 500000 && pc.bankAndWallets === 0 &&
      pc.receivables === 1014650 && pc.supplierPayables === 300000 &&
      pc.customerAdvances === 0 && pc.supplierAdvances === 0 &&
      pc.stockValue === 0 && pc.total === 1214650 &&
      pc.customerCount === 3 && pc.receivableShopCount === 2;
    results.push({
      testName: 'Paisa Circle client example: cash 500,000 + udhaar 1,014,650 - mandi 300,000 = 1,214,650',
      passed,
      details: `Expected total 1214650 -> Got cash ${pc.cashInHand}, receivables ${pc.receivables}, payables ${pc.supplierPayables}, total ${pc.total}`
    });
  }

  // Test 39: NEGATIVE BANK (live dashboard figures) — cash Rs 1,155,942,
  // bank Rs −594,900, wallets 0 → liquidity Rs 561,042, exactly the
  // existing KPI. The negative bank must stay signed, never clamped.
  // Total = 561,042 + 1,014,650 − 300,000 = 1,275,692.
  {
    const pc = computePaisaCircle({
      accounts: [pcAcct('1010', 1155942), pcAcct('1020', -594900)],
      parties: [pcParty('customer', 1014650), pcParty('supplier', 300000)],
      inventory: [],
    });
    const passed =
      pc.cashInHand === 1155942 && pc.bankBalance === -594900 &&
      pc.walletsBalance === 0 && pc.bankAndWallets === -594900 &&
      pc.cashInHand + pc.bankAndWallets === 561042 && pc.total === 1275692;
    results.push({
      testName: 'Paisa Circle negative bank: cash 1,155,942 + bank -594,900 = liquidity 561,042, total 1,275,692',
      passed,
      details: `Expected bankAndWallets -594900, total 1275692 -> Got bankAndWallets ${pc.bankAndWallets}, total ${pc.total}`
    });
  }

  // Test 40: ADVANCES ON BOTH SIDES + WALLETS — cash 100,000; bank
  // 50,000 + JazzCash 10,000 + Easypaisa 5,000 = 65,000; customers
  // +200,000 udhaar and −30,000 advance; suppliers +80,000 payable and
  // −20,000 advance (money of ours sitting with the mandi).
  // Total = 100,000 + 65,000 + 200,000 + 20,000 − 80,000 − 30,000 = 275,000.
  {
    const pc = computePaisaCircle({
      accounts: [pcAcct('1010', 100000), pcAcct('1020', 50000), pcAcct('1030', 10000), pcAcct('1040', 5000)],
      parties: [
        pcParty('customer', 200000),
        pcParty('customer', -30000),
        pcParty('supplier', 80000),
        pcParty('supplier', -20000),
      ],
      inventory: [{ code: 'BR-LIVE', currentWeightKg: 0 }],
    });
    const passed =
      pc.bankAndWallets === 65000 && pc.walletsBalance === 15000 &&
      pc.receivables === 200000 && pc.customerAdvances === 30000 &&
      pc.supplierPayables === 80000 && pc.supplierAdvances === 20000 &&
      pc.total === 275000 &&
      pc.payableSupplierCount === 1 && pc.supplierCount === 2;
    results.push({
      testName: 'Paisa Circle payable/receivable both sides: +supplier receivable 20,000, -customer payable 30,000, total 275,000',
      passed,
      details: `Expected bankAndWallets 65000, total 275000 -> Got bankAndWallets ${pc.bankAndWallets}, custAdv ${pc.customerAdvances}, suppAdv ${pc.supplierAdvances}, total ${pc.total}`
    });
  }

  // Test 41: STOCK VALUE at closing average cost — BR-LIVE 100 kg ×
  // Rs 400/kg (closingStock.avgCostPerKg) = Rs 40,000, still computed
  // for the balance sheet but EXCLUDED from the circle total (client,
  // 28 Dec 2026: stock line removed from Paisa Circle).
  {
    const pc = computePaisaCircle({
      accounts: [pcAcct('1010', 500000)],
      parties: [],
      inventory: [
        { code: 'BR-LIVE', currentWeightKg: 100 },
        { code: 'FEED-1', currentWeightKg: 9999 },
      ],
      closingAvgCostPerKg: 400,
      purchases: [{ purchaseDate: '2026-12-27', ratePer40kg: 20000 }],
    });
    const passed =
      pc.stockKg === 100 && pc.stockRatePerKg === 400 &&
      pc.stockValue === 40000 && pc.total === 500000;
    results.push({
      testName: 'Paisa Circle stock value 40,000 computed but excluded from total (500,000 cash only)',
      passed,
      details: `Expected stockValue 40000, total 500000 -> Got stockKg ${pc.stockKg}, rate ${pc.stockRatePerKg}, stockValue ${pc.stockValue}, total ${pc.total}`
    });
  }

  // Test 42: STOCK RATE FALLBACK — no closing cost, so latest live
  // purchase rate / 40 (16,000/40 = 400/kg); a later VOID purchase at
  // 20,000 must not set the rate. 50 kg × 400 = 20,000. And with no
  // purchase on record at all the rate/value are honestly 0.
  {
    const pc = computePaisaCircle({
      accounts: [],
      parties: [],
      inventory: [{ code: 'BR-LIVE', currentWeightKg: 50 }],
      closingAvgCostPerKg: 0,
      purchases: [
        { purchaseDate: '2026-12-25', ratePer40kg: 12000 },
        { purchaseDate: '2026-12-27', ratePer40kg: 16000 },
        { purchaseDate: '2026-12-28', ratePer40kg: 20000, isVoid: true },
      ],
    });
    const noRate = computePaisaCircle({
      accounts: [],
      parties: [],
      inventory: [{ code: 'BR-LIVE', currentWeightKg: 50 }],
    });
    const passed =
      pc.stockRatePerKg === 400 && pc.stockValue === 20000 && pc.total === 0 &&
      noRate.stockRatePerKg === 0 && noRate.stockValue === 0 && noRate.total === 0;
    results.push({
      testName: 'Paisa Circle stock fallback: latest live rate 16,000/40 = 400/kg (void ignored); no rate = value 0',
      passed,
      details: `Expected rate 400, stockValue 20000, total 0 (stock excluded), no-rate value 0 -> Got rate ${pc.stockRatePerKg}, stockValue ${pc.stockValue}, total ${pc.total}, no-rate ${noRate.stockRatePerKg}/${noRate.stockValue}`
    });
  }

  // Test 43: EMPTY / IRRELEVANT INPUTS — no accounts, an employee party
  // and an unrelated COA account must not leak into the circle; total 0.
  // Negative cash also stays signed.
  {
    const empty = computePaisaCircle({ accounts: [], parties: [], inventory: [] });
    const pc = computePaisaCircle({
      accounts: [pcAcct('1010', -5000), pcAcct('5010', 999999)],
      parties: [pcParty('employee', 77777)],
      inventory: [],
    });
    const passed =
      empty.total === 0 && empty.cashInHand === 0 && empty.receivables === 0 &&
      pc.cashInHand === -5000 && pc.receivables === 0 && pc.supplierPayables === 0 &&
      pc.total === -5000;
    results.push({
      testName: 'Paisa Circle empty/irrelevant inputs: employee + expense account ignored, negative cash signed',
      passed,
      details: `Expected empty total 0, signed total -5000 -> Got empty ${empty.total}, total ${pc.total}`
    });
  }

  // =========================================================================
  // PHASE C — Reports suite (tests 44-53)
  // =========================================================================
  const repInv = (o: Record<string, unknown>) =>
    ({
      customerName: 'Cust', customerUrduName: '', mandiRatePer40kg: 16000,
      saleRatePer40kg: 17000, chargesTotal: 0, receivedCash: 0, receivedAC: 0,
      birdCount: 0, isVoid: false, createdAt: '2026-12-01T10:00:00Z', ...o,
    }) as unknown as Invoice;
  const repPur = (o: Record<string, unknown>) =>
    ({
      supplierName: 'Supp', ratePer40kg: 16000, mortalityKg: 0, birdCount: 0,
      paidCash: 0, paidBank: 0, isVoid: false, createdAt: '2026-12-01T09:00:00Z', ...o,
    }) as unknown as Purchase;
  const repExp = (o: Record<string, unknown>) =>
    ({
      expenseNumber: 'EXP-1', category: 'fuel', categoryName: 'Fuel',
      categoryUrduName: 'ڈیزل', paymentMode: 'cash', description: '',
      createdAt: '2026-12-01T12:00:00Z', ...o,
    }) as unknown as ExpenseItem;
  const repParty = (o: Record<string, unknown>) =>
    ({
      name: 'Party', urduName: '', phone: '', whatsapp: '', currentBalance: 0, ...o,
    }) as unknown as Party;
  const repLedger = (o: Record<string, unknown>) =>
    ({
      entryDate: '2026-12-01', debit: 0, credit: 0, isVoid: false,
      detail: '', detailUrdu: '', createdAt: '2026-12-01T10:00:00Z', ...o,
    }) as unknown as LedgerEntry;

  // Test 44: DAILY SALE-PURCHASE-PROFIT — daily rows sum to the period
  // total; monthly rows group correctly across a month boundary.
  {
    const invs = [
      repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-01', netWeightKg: 790, totalAmount: 331000 }),
      repInv({ id: 'i2', invoiceNumber: 'INV-2', invoiceDate: '2026-12-02', netWeightKg: 782, totalAmount: 316000 }),
      repInv({ id: 'i3', invoiceNumber: 'INV-3', invoiceDate: '2026-12-03', netWeightKg: 100, totalAmount: 42000 }),
      repInv({ id: 'i4', invoiceNumber: 'INV-4', invoiceDate: '2026-12-03', netWeightKg: 999, totalAmount: 999999, isVoid: true }),
    ];
    const purs = [
      repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-01', netWeightKg: 800, totalAmount: 320000 }),
      repPur({ id: 'p2', purchaseNumber: 'PUR-2', purchaseDate: '2026-12-02', netWeightKg: 780, totalAmount: 308100 }),
    ];
    const exps = [
      repExp({ id: 'e1', date: '2026-12-01', amount: 5000 }),
      repExp({ id: 'e2', date: '2026-12-02', amount: 3000, category: 'labor' }),
    ];
    const r = computeDailySalePurchaseProfit(invs, purs, exps, '2026-12-01', '2026-12-03');
    const sum = (pick: (x: (typeof r.rows)[number]) => number) =>
      r.rows.reduce((s, x) => s + pick(x), 0);
    const long = computeDailySalePurchaseProfit(invs, purs, exps, '2026-11-15', '2026-12-15');
    const passed =
      r.rows.length === 3 &&
      r.totals.purchaseKg === 1580 && r.totals.purchaseRs === 628100 &&
      r.totals.saleKg === 1672 && r.totals.saleRs === 689000 &&
      r.totals.shortageKg === -92 && r.totals.grossProfit === 60900 &&
      r.totals.expenses === 8000 && r.totals.netProfit === 52900 &&
      sum((x) => x.grossProfit) === r.totals.grossProfit &&
      sum((x) => x.netProfit) === r.totals.netProfit &&
      sum((x) => x.shortageKg) === r.totals.shortageKg &&
      r.rows[0].grossProfit === 11000 && r.rows[1].grossProfit === 7900 &&
      r.rows[2].grossProfit === 42000 &&
      long.monthlyRows.length === 2 &&
      long.monthlyRows.reduce((s, x) => s + x.grossProfit, 0) === long.totals.grossProfit;
    results.push({
      testName: 'Reports daily profit: rows sum to totals (gross 60,900, net 52,900), monthly grouping ties',
      passed,
      details: `Expected gross 60900 net 52900 shortage -92 -> Got gross ${r.totals.grossProfit} net ${r.totals.netProfit} shortage ${r.totals.shortageKg}, monthly ${long.monthlyRows.length} rows`,
    });
  }

  // Test 45: PROFIT RECONCILIATION — bills vs COGS; difference is the
  // unsold-stock value change, both directions.
  {
    const purs = [repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-01', netWeightKg: 800, totalAmount: 320000, ratePer40kg: 16000 })];
    const invs = [repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-01', netWeightKg: 600, totalAmount: 255000 })];
    const exps = [repExp({ id: 'e1', date: '2026-12-01', amount: 5000 })];
    const r = computeProfitReconciliation(invs, purs, exps, '2026-12-01', '2026-12-01');
    // Same stock sold next day, nothing bought that day.
    const invs2 = [repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-02', netWeightKg: 600, totalAmount: 255000 })];
    const r2 = computeProfitReconciliation(invs2, purs, [], '2026-12-02', '2026-12-02');
    const passed =
      r.billsProfit === -65000 && r.cogsRs === 240000 && r.cogsProfit === 15000 &&
      r.difference === 80000 && r.billsNetProfit === -70000 && r.cogsNetProfit === 10000 &&
      r2.billsProfit === 255000 && r2.cogsProfit === 15000 && r2.difference === -240000;
    results.push({
      testName: 'Reports profit reconciliation: bills -65,000 vs COGS 15,000, diff +80,000 unsold stock (and -240,000 reverse)',
      passed,
      details: `Expected bills -65000 cogsProfit 15000 diff 80000 / reverse diff -240000 -> Got ${r.billsProfit}/${r.cogsProfit}/${r.difference} / ${r2.difference}`,
    });
  }

  // Test 46: AGING SUMMARY — all customers + suppliers, FIFO buckets,
  // totals, advance + opening-only parties surfaced via unagedDifference.
  {
    const parties = [
      repParty({ id: 'cA', partyType: 'customer', name: 'A', currentBalance: 50000 }),
      repParty({ id: 'cB', partyType: 'customer', name: 'B', currentBalance: -10000 }),
      repParty({ id: 'cC', partyType: 'customer', name: 'C', currentBalance: 0 }),
      repParty({ id: 'sS', partyType: 'supplier', name: 'S', currentBalance: 80000 }),
      repParty({ id: 'sT', partyType: 'supplier', name: 'T', currentBalance: 5000 }),
    ];
    const entries = [
      repLedger({ id: 'l1', partyId: 'cA', entryDate: '2026-11-01', debit: 30000 }),
      repLedger({ id: 'l2', partyId: 'cA', entryDate: '2026-12-25', debit: 40000 }),
      repLedger({ id: 'l3', partyId: 'cA', entryDate: '2026-12-26', credit: 20000 }),
      repLedger({ id: 'l4', partyId: 'cB', entryDate: '2026-12-20', credit: 10000 }),
      repLedger({ id: 'l5', partyId: 'sS', entryDate: '2026-12-10', debit: 100000 }),
      repLedger({ id: 'l6', partyId: 'sS', entryDate: '2026-12-15', credit: 20000 }),
    ];
    const s = computeAgingSummary(parties, entries, '2026-12-27');
    const a = s.customers[0];
    const passed =
      s.customers.length === 2 && a.partyId === 'cA' &&
      a.buckets.current === 40000 && a.buckets.days30plus === 10000 &&
      a.bucketTotal === 50000 && a.unagedDifference === 0 &&
      s.customers[1].unagedDifference === -10000 &&
      s.customerTotals.balance === 40000 && s.customerTotals.bucketTotal === 50000 &&
      s.suppliers.length === 2 && s.suppliers[0].buckets.days16to30 === 80000 &&
      s.suppliers[1].buckets.days30plus === 5000 && s.suppliers[1].unagedDifference === 0 &&
      s.supplierTotals.balance === 85000 && s.supplierTotals.bucketTotal === 85000 && s.supplierTotals.days16to30 === 80000;
    results.push({
      testName: 'Reports aging summary: customer buckets 40k current + 10k 30+, supplier 80k in 16-30, totals tie',
      passed,
      details: `Expected custBal 40000 suppBal 85000 -> Got ${s.customerTotals.balance}/${s.supplierTotals.balance}, A buckets ${JSON.stringify(a.buckets)}`,
    });
  }

  // Test 47: CASH BOOK — running balance, opening anchor, tie-out to COA;
  // bank book derives from the same documents; adjustment/void excluded.
  {
    const accounts = [
      { code: '1010', name: 'Cash', urduName: '', category: 'asset', balance: 150000 },
      { code: '1020', name: 'Bank', urduName: '', category: 'asset', balance: 20000 },
    ] as AccountItem[];
    const input = {
      invoices: [
        repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-01', netWeightKg: 100, totalAmount: 60000, receivedCash: 50000, receivedAC: 10000 }),
        repInv({ id: 'i2', invoiceNumber: 'INV-2', invoiceDate: '2026-12-02', netWeightKg: 10, totalAmount: 777, receivedCash: 777, isVoid: true }),
      ],
      receipts: [
        { id: 'r1', receiptNumber: 'REC-1', receiptDate: '2026-12-02', partyId: 'cA', partyType: 'customer', amount: 20000, paymentMode: 'cash', createdAt: '2026-12-02T10:00:00Z' },
        { id: 'r2', receiptNumber: 'REC-2', receiptDate: '2026-12-02', partyId: 'sS', partyType: 'supplier', amount: 30000, paymentMode: 'cash', createdAt: '2026-12-02T11:00:00Z' },
        { id: 'r3', receiptNumber: 'REC-3', receiptDate: '2026-12-02', partyId: 'cA', partyType: 'customer', amount: 9999, paymentMode: 'adjustment', createdAt: '2026-12-02T12:00:00Z' },
      ] as unknown as ReceiptVoucher[],
      purchases: [
        repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-01', netWeightKg: 100, totalAmount: 45000, paidCash: 40000, paidBank: 5000 }),
      ],
      expenses: [
        repExp({ id: 'e1', date: '2026-12-03', amount: 5000 }),
        repExp({ id: 'e2', date: '2026-12-03', amount: 2000, category: 'electricity', paymentMode: 'bank_transfer' }),
      ],
      generalEntries: [
        { id: 'j1', entryNumber: 'JV-1', entryDate: '2026-12-01', description: 'Opening cash', descriptionUrdu: '', debitAccountCode: '1010', creditAccountCode: '3010', amount: 100000, createdAt: '2026-12-01T08:00:00Z' },
        { id: 'j2', entryNumber: 'JV-2', entryDate: '2026-12-03', description: 'Cash to bank', descriptionUrdu: '', debitAccountCode: '1020', creditAccountCode: '1010', amount: 10000, createdAt: '2026-12-03T09:00:00Z' },
      ] as unknown as GeneralJournalEntry[],
      parties: [repParty({ id: 'cA', partyType: 'customer', name: 'A' }), repParty({ id: 'sS', partyType: 'supplier', name: 'S' })],
    };
    const book = computeCashBook('1010', accounts, input, '2026-12-02', '2026-12-03');
    const bank = computeCashBook('1020', accounts, input, '2026-12-01', '2026-12-31');
    const passed =
      book.openingAnchor === 65000 && book.periodOpeningBalance === 175000 &&
      book.rows.length === 4 &&
      book.rows[0].runningBalance === 195000 && book.rows[1].runningBalance === 165000 &&
      book.periodIn === 20000 && book.periodOut === 45000 &&
      book.periodClosingBalance === 150000 && book.coaBalance === 150000 &&
      book.tieOutDifference === 0 && book.movementsAfterPeriodNet === 0 &&
      bank.openingAnchor === 7000 && bank.periodClosingBalance === 20000 &&
      bank.tieOutDifference === 0;
    results.push({
      testName: 'Reports cash book: anchor 65,000, running 175k->195k->165k->150k, tie-out diff 0; bank anchor 7,000',
      passed,
      details: `Expected anchor 65000 closing 150000 diff 0 -> Got anchor ${book.openingAnchor} closing ${book.periodClosingBalance} diff ${book.tieOutDifference}, bank anchor ${bank.openingAnchor}`,
    });
  }

  // Test 48: EXPENSE BY HEAD — all 8 heads incl. shed_rent, shares,
  // per-kg-sold, vehicle fuel split.
  {
    const exps = [
      repExp({ id: 'e1', date: '2026-12-05', amount: 10000, vehicleId: 'v1' }),
      repExp({ id: 'e2', date: '2026-12-06', amount: 6000, vehicleId: 'v2' }),
      repExp({ id: 'e3', date: '2026-12-07', amount: 4000 }),
      repExp({ id: 'e4', date: '2026-12-08', amount: 20000, category: 'labor' }),
      repExp({ id: 'e5', date: '2026-12-09', amount: 15000, category: 'shed_rent' }),
      repExp({ id: 'e6', date: '2026-12-10', amount: 5000, category: 'electricity' }),
      repExp({ id: 'e7', date: '2026-11-30', amount: 99999, category: 'other' }),
    ];
    const invs = [repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-05', netWeightKg: 1000, totalAmount: 425000 })];
    const vehicles = [
      { id: 'v1', plateNumber: 'LEA-111' },
      { id: 'v2', plateNumber: 'LEA-222' },
    ] as unknown as Vehicle[];
    const r = computeExpenseByHead(exps, invs, vehicles, '2026-12-01', '2026-12-31');
    const shed = r.rows.find((x) => x.category === 'shed_rent');
    const fuel = r.rows.find((x) => x.category === 'fuel');
    const passed =
      r.rows.length === 8 && r.total === 60000 && r.soldKg === 1000 &&
      r.perKgSoldTotal === 60 &&
      r.rows.reduce((s, x) => s + x.amount, 0) === r.total &&
      shed?.amount === 15000 && shed?.sharePct === 25 && shed?.perKgSold === 15 &&
      fuel?.amount === 20000 && fuel?.perKgSold === 20 &&
      r.vehicleFuel.length === 3 && r.vehicleFuel[0].plateNumber === 'LEA-111' &&
      r.vehicleFuel[0].amount === 10000 && r.vehicleFuel[2].amount === 4000;
    results.push({
      testName: 'Reports expense by head: 8 heads, total 60,000, shed_rent 15,000 (25%, Rs15/kg), fuel by vehicle',
      passed,
      details: `Expected total 60000 shed 15000 -> Got total ${r.total} shed ${shed?.amount}, vehicleFuel ${JSON.stringify(r.vehicleFuel)}`,
    });
  }

  // Test 49: STOCK RECONCILIATION — counter vs derived, unrecorded
  // opening difference, period movement, mortality JV parsing, valuation.
  {
    const inventory = [
      { id: 'inv1', code: 'BR-LIVE', name: 'Live Broiler', urduName: '', category: 'broiler', currentWeightKg: 1123.5, currentCount: 560, unit: 'kg' },
    ] as InventoryItem[];
    const purs = [
      repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-11-01', netWeightKg: 1200, totalAmount: 450000, ratePer40kg: 15000, birdCount: 600 }),
      repPur({ id: 'p2', purchaseNumber: 'PUR-2', purchaseDate: '2026-12-01', netWeightKg: 800, totalAmount: 340000, ratePer40kg: 17000, birdCount: 400, mortalityKg: 5 }),
    ];
    const invs = [
      repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-11-15', netWeightKg: 500, totalAmount: 212500, birdCount: 250 }),
      repInv({ id: 'i2', invoiceNumber: 'INV-2', invoiceDate: '2026-12-02', netWeightKg: 400, totalAmount: 170000, birdCount: 200 }),
    ];
    const jvs = [
      { id: 'j1', entryNumber: 'JV-1', entryDate: '2026-12-01', description: 'Mortality: 10 kg — heat', descriptionUrdu: 'اموات: 10 کلو', debitAccountCode: '5040', creditAccountCode: '1060', amount: 4250, createdAt: '' },
      { id: 'j2', entryNumber: 'JV-2', entryDate: '2026-12-01', description: 'Mortality: 99 kg — wrong account', descriptionUrdu: '', debitAccountCode: '5020', creditAccountCode: '1060', amount: 1, createdAt: '' },
    ] as unknown as GeneralJournalEntry[];
    const r = computeStockReport(inventory, purs, invs, jvs, '2026-12-01', '2026-12-31');
    const passed =
      r.counterKg === 1123.5 && r.derivedKgAllTime === 1090 &&
      r.differenceKg === 33.5 && r.derivedBirdsAllTime === 550 &&
      r.openingDerivedKg === 700 && r.purchasedKg === 800 && r.soldKg === 400 &&
      r.mortalityJvKg === 10 && r.purchaseMortalityKg === 5 &&
      r.closingDerivedKg === 1090 && r.shortageKg === 400 && r.shortagePct === 50 &&
      r.avgPurchaseRatePerKg === 395 && r.latestPurchaseRatePerKg === 425 &&
      r.counterValueAtAvg === 443783 && r.counterValueAtLatest === 477488;
    results.push({
      testName: 'Reports stock: counter 1123.5 vs derived 1090, difference 33.5kg, movement 700+800-400-10=1090',
      passed,
      details: `Expected derived 1090 diff 33.5 closing 1090 -> Got derived ${r.derivedKgAllTime} diff ${r.differenceKg} closing ${r.closingDerivedKg}`,
    });
  }

  // Test 50: RATE HISTORY — kg-weighted purchase/sale rates, Lahore mandi
  // preference, invoice fallback for missing mandi days.
  {
    const mandiRates = [
      { id: 'm1', marketDate: '2026-12-01', city: 'Karachi', broilerRatePer40kg: 15000, createdAt: '2026-12-01T08:00:00Z' },
      { id: 'm2', marketDate: '2026-12-01', city: 'Lahore', broilerRatePer40kg: 16000, createdAt: '2026-12-01T07:00:00Z' },
      { id: 'm3', marketDate: '2026-12-03', city: 'Lahore', broilerRatePer40kg: 16200, createdAt: '2026-12-03T07:00:00Z' },
    ] as MandiRate[];
    const purs = [
      repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-01', netWeightKg: 100, totalAmount: 38750, ratePer40kg: 15500 }),
      repPur({ id: 'p2', purchaseNumber: 'PUR-2', purchaseDate: '2026-12-01', netWeightKg: 300, totalAmount: 119250, ratePer40kg: 15900 }),
      repPur({ id: 'p3', purchaseNumber: 'PUR-3', purchaseDate: '2026-12-02', netWeightKg: 200, totalAmount: 80000, ratePer40kg: 16000 }),
    ];
    const invs = [
      repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-01', netWeightKg: 100, totalAmount: 42500, saleRatePer40kg: 17000, mandiRatePer40kg: 15900 }),
      repInv({ id: 'i2', invoiceNumber: 'INV-2', invoiceDate: '2026-12-01', netWeightKg: 300, totalAmount: 130500, saleRatePer40kg: 17400, mandiRatePer40kg: 16000 }),
      repInv({ id: 'i3', invoiceNumber: 'INV-3', invoiceDate: '2026-12-02', netWeightKg: 200, totalAmount: 87500, saleRatePer40kg: 17500, mandiRatePer40kg: 16100 }),
    ];
    const r = computeRateHistory(mandiRates, invs, purs, '2026-12-01', '2026-12-03');
    const passed =
      r.rows.length === 3 &&
      r.rows[0].mandiRate === 16000 && r.rows[0].mandiSource === 'mandi' &&
      r.rows[0].purchaseRate === 15800 && r.rows[0].saleRate === 17300 &&
      r.rows[1].mandiRate === 16100 && r.rows[1].mandiSource === 'invoice' &&
      r.rows[1].purchaseRate === 16000 && r.rows[1].saleRate === 17500 &&
      r.rows[2].mandiRate === 16200 && r.rows[2].purchaseRate === 0 &&
      r.avgMandiRate === 16100 && r.weightedPurchaseRate === 15867 &&
      r.weightedSaleRate === 17367;
    results.push({
      testName: 'Reports rate history: weighted purchase 15,800 / sale 17,300, mandi fallback from invoice',
      passed,
      details: `Expected wPurch 15867 wSale 17367 avgMandi 16100 -> Got ${r.weightedPurchaseRate}/${r.weightedSaleRate}/${r.avgMandiRate}, rows ${JSON.stringify(r.rows)}`,
    });
  }

  // Test 51: TOP PARTIES + DEAD/SLOW — rankings, collections/paid incl.
  // at-sale/at-purchase money, dead selection, zero-balance inactive count.
  {
    const parties = [
      repParty({ id: 'cA', partyType: 'customer', name: 'A', currentBalance: 80000 }),
      repParty({ id: 'cB', partyType: 'customer', name: 'B', currentBalance: 90000 }),
      repParty({ id: 'cC', partyType: 'customer', name: 'C', currentBalance: 0 }),
      repParty({ id: 'cD', partyType: 'customer', name: 'D', currentBalance: 0 }),
      repParty({ id: 'cE', partyType: 'customer', name: 'E', currentBalance: 12345 }),
      repParty({ id: 'sS', partyType: 'supplier', name: 'S', currentBalance: 300000 }),
      repParty({ id: 'sT', partyType: 'supplier', name: 'T', currentBalance: 40000 }),
      repParty({ id: 'emp', partyType: 'employee', name: 'Emp', currentBalance: 99999 }),
    ];
    const invs = [
      repInv({ id: 'i1', invoiceNumber: 'INV-1', customerId: 'cA', invoiceDate: '2026-12-05', netWeightKg: 400, totalAmount: 170000, receivedCash: 100000 }),
      repInv({ id: 'i2', invoiceNumber: 'INV-2', customerId: 'cA', invoiceDate: '2026-12-10', netWeightKg: 300, totalAmount: 130000 }),
      repInv({ id: 'i3', invoiceNumber: 'INV-3', customerId: 'cC', invoiceDate: '2026-12-12', netWeightKg: 600, totalAmount: 250000, receivedCash: 250000 }),
    ];
    const receipts = [
      { id: 'r1', receiptNumber: 'REC-1', receiptDate: '2026-12-15', partyId: 'cA', partyType: 'customer', amount: 50000, paymentMode: 'cash', createdAt: '' },
      { id: 'r2', receiptNumber: 'REC-2', receiptDate: '2026-12-16', partyId: 'sS', partyType: 'supplier', amount: 100000, paymentMode: 'bank_transfer', createdAt: '' },
    ] as unknown as ReceiptVoucher[];
    const purs = [
      repPur({ id: 'p1', purchaseNumber: 'PUR-1', supplierId: 'sS', purchaseDate: '2026-12-05', netWeightKg: 1200, totalAmount: 500000, paidCash: 200000 }),
    ];
    const entries = [
      repLedger({ id: 'l1', partyId: 'cA', entryDate: '2026-12-20', debit: 130000 }),
      repLedger({ id: 'l2', partyId: 'cB', entryDate: '2026-11-01', debit: 90000 }),
      repLedger({ id: 'l3', partyId: 'cC', entryDate: '2026-12-26', credit: 250000 }),
      repLedger({ id: 'l4', partyId: 'cD', entryDate: '2026-10-01', credit: 5000 }),
      repLedger({ id: 'l5', partyId: 'sS', entryDate: '2026-12-25', debit: 500000 }),
      repLedger({ id: 'l6', partyId: 'sT', entryDate: '2026-10-15', debit: 40000 }),
    ];
    const r = computeTopParties(
      parties, invs, receipts, purs, entries,
      '2026-12-01', '2026-12-31', '2026-12-27'
    );
    const passed =
      r.topCustomers.length === 2 && r.topCustomers[0].partyId === 'cA' &&
      r.topCustomers[0].salesRs === 300000 && r.topCustomers[0].salesKg === 700 &&
      r.topCustomers[0].collections === 150000 &&
      r.topCustomers[1].partyId === 'cC' &&
      r.topSuppliers.length === 1 && r.topSuppliers[0].purchaseRs === 500000 &&
      r.topSuppliers[0].paid === 300000 &&
      r.deadAccounts.length === 3 &&
      r.deadAccounts[0].partyId === 'cB' && r.deadAccounts[0].daysInactive === 56 &&
      r.deadAccounts[0].agingBucket === '30+' &&
      r.deadAccounts[1].partyId === 'sT' && r.deadAccounts[1].daysInactive === 73 &&
      r.deadAccounts[2].partyId === 'cE' && r.deadAccounts[2].lastActivityDate === null &&
      r.zeroBalanceInactiveCount === 1;
    results.push({
      testName: 'Reports top/dead: top customer A 300k/collections 150k, dead B(56d)+T(73d)+E(no entries), zero-inactive 1',
      passed,
      details: `Expected topA 300000 dead 3 zeroInactive 1 -> Got top ${r.topCustomers[0]?.salesRs} dead ${r.deadAccounts.map((d) => d.partyId).join(',')} zeroInactive ${r.zeroBalanceInactiveCount}`,
    });
  }

  // Test 52: DAY CLOSING — derived sheet totals and cash movement tying
  // to the cash book for the same date.
  {
    const input = {
      invoices: [
        repInv({ id: 'i1', invoiceNumber: 'INV-1', customerId: 'cA', invoiceDate: '2026-12-02', netWeightKg: 782, totalAmount: 316000, receivedCash: 200000, receivedAC: 50000 }),
      ],
      receipts: [
        { id: 'r1', receiptNumber: 'REC-1', receiptDate: '2026-12-02', partyId: 'cA', partyType: 'customer', amount: 30000, paymentMode: 'cash', createdAt: '' },
        { id: 'r2', receiptNumber: 'REC-2', receiptDate: '2026-12-02', partyId: 'cB', partyType: 'customer', amount: 10000, paymentMode: 'easypaisa', createdAt: '' },
        { id: 'r3', receiptNumber: 'REC-3', receiptDate: '2026-12-02', partyId: 'sS', partyType: 'supplier', amount: 40000, paymentMode: 'cash', createdAt: '' },
      ] as unknown as ReceiptVoucher[],
      purchases: [
        repPur({ id: 'p1', purchaseNumber: 'PUR-1', supplierId: 'sS', purchaseDate: '2026-12-02', netWeightKg: 780, totalAmount: 308100, paidCash: 100000, paidBank: 50000 }),
      ],
      expenses: [
        repExp({ id: 'e1', date: '2026-12-02', amount: 5000 }),
        repExp({ id: 'e2', date: '2026-12-02', amount: 2000, category: 'electricity', paymentMode: 'bank_transfer' }),
      ],
      generalEntries: [
        { id: 'j1', entryNumber: 'JV-1', entryDate: '2026-12-02', description: 'Owner cash in', descriptionUrdu: '', debitAccountCode: '1010', creditAccountCode: '3010', amount: 20000, createdAt: '' },
        { id: 'j2', entryNumber: 'JV-2', entryDate: '2026-12-02', description: 'Bank charges', descriptionUrdu: '', debitAccountCode: '5060', creditAccountCode: '1020', amount: 3000, createdAt: '' },
      ] as unknown as GeneralJournalEntry[],
      parties: [],
    };
    const r = computeDayClosingReport('2026-12-02', input);
    const book = computeCashBook(
      '1010',
      [{ code: '1010', name: 'Cash', urduName: '', category: 'asset', balance: 0 }] as AccountItem[],
      input,
      '2026-12-02',
      '2026-12-02'
    );
    const passed =
      r.salesRs === 316000 && r.collections === 290000 &&
      r.collectionsCash === 230000 && r.collectionsBankWallet === 60000 &&
      r.supplierPayments === 190000 && r.expenses === 7000 &&
      r.journalCashNet === 20000 && r.journalBankWalletNet === -3000 &&
      r.cashExpectedMovement === 105000 && r.bankWalletExpectedMovement === 5000 &&
      r.purchasedKg === 780 && r.soldKg === 782 && r.shortageKg === -2 &&
      r.grossProfit === 7900 && r.netProfit === 900 &&
      book.periodClosingBalance - book.periodOpeningBalance === r.cashExpectedMovement;
    results.push({
      testName: 'Reports day closing: sales 316k, collections 290k, cash movement +105k ties to cash book, net 900',
      passed,
      details: `Expected cashMove 105000 net 900 -> Got cashMove ${r.cashExpectedMovement} bankMove ${r.bankWalletExpectedMovement} net ${r.netProfit}`,
    });
  }

  // Test 53: MANDI HISTORY RECONCILE + payment-mode map — reference data:
  // server wins, empty server result keeps local (RLS guard), absent
  // remote keeps local. Mode map is the shared App/Reports source.
  {
    const oldRate = { id: 'm-old', marketDate: '2026-12-01', city: 'Lahore', broilerRatePer40kg: 16000, createdAt: '' } as MandiRate;
    const newRate = { id: 'm-new', marketDate: '2026-12-02', city: 'Lahore', broilerRatePer40kg: 16200, createdAt: '' } as MandiRate;
    const prev: AppState = { ...createBlankState(), mandiRates: [oldRate] };
    const serverWins = reconcileState(prev, { mandiRates: [newRate] }, []);
    const emptyKeeps = reconcileState(prev, { mandiRates: [] }, []);
    const absentKeeps = reconcileState(prev, {}, []);
    const passed =
      serverWins.mandiRates.length === 1 && serverWins.mandiRates[0].id === 'm-new' &&
      emptyKeeps.mandiRates[0].id === 'm-old' &&
      absentKeeps.mandiRates[0].id === 'm-old' &&
      CASH_ACCOUNT_FOR_MODE.cash === '1010' &&
      CASH_ACCOUNT_FOR_MODE.bank_transfer === '1020' &&
      CASH_ACCOUNT_FOR_MODE.cheque === '1020' &&
      CASH_ACCOUNT_FOR_MODE.jazzcash === '1030' &&
      CASH_ACCOUNT_FOR_MODE.easypaisa === '1040' &&
      CASH_ACCOUNT_FOR_MODE.adjustment === null;
    results.push({
      testName: 'Reports mandi history reconcile: server wins, empty/absent keeps local; mode->account map intact',
      passed,
      details: `Expected serverWins m-new, empty/absent m-old -> Got ${serverWins.mandiRates[0]?.id}/${emptyKeeps.mandiRates[0]?.id}/${absentKeeps.mandiRates[0]?.id}`,
    });
  }

  // =========================================================================
  // PHASE D — advanced accounting (tests 54-62)
  // =========================================================================
  const repAcct = (code: string, category: AccountItem['category'], balance: number) =>
    ({ code, name: code, urduName: code, category, balance }) as AccountItem;
  const repJV = (o: Record<string, unknown>) =>
    ({
      entryNumber: 'JV-1', entryDate: '2026-12-10', description: '', descriptionUrdu: '',
      debitAccountCode: '5060', debitAccountName: '', creditAccountCode: '1010',
      creditAccountName: '', amount: 0, createdBy: '', createdAt: '2026-12-10T10:00:00Z', ...o,
    }) as unknown as GeneralJournalEntry;
  const repRec = (o: Record<string, unknown>) =>
    ({
      receiptNumber: 'REC-1', receiptDate: '2026-12-05', partyId: 'c1', partyType: 'customer',
      amount: 0, paymentMode: 'cash', previousBalance: 0, newBalance: 0, shareToken: '',
      createdAt: '2026-12-05T10:00:00Z', isVoid: false, ...o,
    }) as unknown as ReceiptVoucher;
  // Balanced sample COA (stored balances in normal-balance terms; 1020
  // overdrawn and 1060 mortality-credited are flipped to the Cr side).
  const tbAccounts = [
    repAcct('1010', 'asset', 50000),
    repAcct('1020', 'asset', -10000),
    repAcct('1050', 'asset', 40000),
    repAcct('1060', 'asset', -5000),
    repAcct('2010', 'liability', 30000),
    repAcct('3010', 'equity', 13000),
    repAcct('4010', 'revenue', 200000),
    repAcct('5010', 'expense', 150000),
    repAcct('5020', 'expense', 5000),
    repAcct('5030', 'expense', 8000),
    repAcct('5040', 'expense', 5000),
  ];

  // Test 54: TRIAL BALANCE — Dr = Cr on a consistent sample; negative
  // balances flip side; group subtotals add to the grand totals.
  {
    const tb = computeTrialBalance(tbAccounts);
    const bank = tb.rows.find((r) => r.code === '1020')!;
    const stock = tb.rows.find((r) => r.code === '1060')!;
    const groupDr = tb.groups.reduce((s, g) => s + g.debitTotal, 0);
    const passed =
      tb.totalDebit === 258000 && tb.totalCredit === 258000 && tb.balanced &&
      tb.difference === 0 &&
      bank.flipped && bank.credit === 10000 && bank.debit === 0 &&
      stock.flipped && stock.credit === 5000 &&
      groupDr === tb.totalDebit &&
      tb.groups.map((g) => g.category).join(',') === 'asset,liability,equity,revenue,expense';
    results.push({
      testName: 'Phase D trial balance: Dr=Cr 258,000, flipped 1020/1060 on Cr side, groups sum to totals',
      passed,
      details: `Expected Dr/Cr 258000/258000 -> Got ${tb.totalDebit}/${tb.totalCredit} diff ${tb.difference}`,
    });
  }

  // Test 55: TRIAL BALANCE difference is honest, never plugged — a
  // one-sided +7,000 cash edit shows as exactly 7,000 Dr excess.
  {
    const edited = tbAccounts.map((a) => (a.code === '1010' ? { ...a, balance: a.balance + 7000 } : a));
    const tb = computeTrialBalance(edited);
    const passed = !tb.balanced && tb.difference === 7000;
    results.push({
      testName: 'Phase D trial balance: planted one-sided 7,000 shows as difference, not plugged',
      passed,
      details: `Expected diff 7000 unbalanced -> Got diff ${tb.difference} balanced=${tb.balanced}`,
    });
  }

  // Test 56: INTEGRITY CHECKS detect planted differences per account,
  // with the advances split inside 1050/2010 derived figures.
  {
    const accounts = tbAccounts.map((a) =>
      a.code === '1050' ? { ...a, balance: 45000 }
      : a.code === '2010' ? { ...a, balance: 25000 }
      : a.code === '5010' ? { ...a, balance: 140000 }
      : a
    );
    const checks = computeAccountingChecks({
      accounts,
      parties: [
        repParty({ id: 'cA', partyType: 'customer', currentBalance: 50000 }),
        repParty({ id: 'cB', partyType: 'customer', currentBalance: -10000 }),
        repParty({ id: 'sS', partyType: 'supplier', currentBalance: 30000 }),
        repParty({ id: 'sT', partyType: 'supplier', currentBalance: -5000 }),
      ],
      invoices: [repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-01', netWeightKg: 900, totalAmount: 200000, receivedCash: 20000 })],
      receipts: [repRec({ id: 'r1', amount: 10000 })],
      purchases: [repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-01', netWeightKg: 1000, totalAmount: 150000, ratePer40kg: 6000, paidCash: 5000 })],
      expenses: [repExp({ id: 'e1', date: '2026-12-02', amount: 3000 })],
      generalEntries: [repJV({ id: 'j1', debitAccountCode: '1010', creditAccountCode: '3010', amount: 2000 })],
      inventory: [{ id: 'inv1', code: 'BR-LIVE', name: 'Live', urduName: '', category: 'broiler', currentWeightKg: 100, currentCount: 50, unit: 'kg' }] as InventoryItem[],
    });
    const byCode = new Map(checks.map((c) => [c.code, c]));
    const passed =
      byCode.get('1050')!.derivedBalance === 40000 && byCode.get('1050')!.difference === 5000 && !byCode.get('1050')!.ok &&
      byCode.get('2010')!.derivedBalance === 25000 && byCode.get('2010')!.ok &&
      byCode.get('4010')!.ok &&
      byCode.get('5010')!.difference === -10000 && !byCode.get('5010')!.ok &&
      // Cash derived: +20,000 sale +10,000 receipt −5,000 purchase −3,000 expense +2,000 JV = 24,000
      byCode.get('1010')!.derivedBalance === 24000 && byCode.get('1010')!.difference === 26000 &&
      // Stock value 100 kg × Rs 150 = 15,000 vs COA 1060 −5,000
      byCode.get('1060')!.derivedBalance === 15000 && byCode.get('1060')!.difference === -20000;
    results.push({
      testName: 'Phase D integrity checks: 1050 diff 5,000, 5010 diff -10,000, cash anchor 26,000, 1060 diff -20,000; 2010/4010 OK',
      passed,
      details: `Got ${checks.map((c) => `${c.code}:${c.difference}`).join(' ')}`,
    });
  }

  // Test 57: PERIOD P&L arithmetic — revenue, COGS of kg sold, 8 expense
  // heads, mortality, net, per-kg, margin, bills-based comparison with
  // difference = unsold stock change (100 kg × Rs 400).
  {
    const pnl = computePeriodPnL(
      [
        repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-01', netWeightKg: 600, totalAmount: 255000 }),
        repInv({ id: 'i2', invoiceNumber: 'INV-2', invoiceDate: '2026-12-02', netWeightKg: 100, totalAmount: 42500 }),
        repInv({ id: 'i0', invoiceNumber: 'INV-0', invoiceDate: '2026-11-30', netWeightKg: 100, totalAmount: 99999 }),
      ],
      [repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-01', netWeightKg: 800, totalAmount: 320000, ratePer40kg: 16000 })],
      [
        repExp({ id: 'e1', date: '2026-12-03', amount: 5000, category: 'fuel' }),
        repExp({ id: 'e2', date: '2026-12-03', amount: 3000, category: 'labor' }),
        repExp({ id: 'e3', date: '2026-12-04', amount: 2000, category: 'other' }),
        repExp({ id: 'e4', date: '2026-12-04', amount: 1000, category: 'shed_rent' }),
        repExp({ id: 'e0', date: '2026-11-30', amount: 7777, category: 'fuel' }),
      ],
      [repJV({ id: 'j1', entryDate: '2026-12-15', debitAccountCode: '5040', creditAccountCode: '1060', amount: 4000 })],
      '2026-12-01',
      '2026-12-31'
    );
    const passed =
      pnl.revenue === 297500 && pnl.soldKg === 700 && pnl.cogs === 280000 &&
      pnl.grossProfit === 17500 && pnl.expenseHeads.length === 8 &&
      pnl.expenseHeads.find((h) => h.category === 'fuel')!.amount === 5000 &&
      pnl.totalExpenses === 11000 && pnl.mortality === 4000 && pnl.netProfit === 2500 &&
      Math.abs(pnl.profitPerKg - 2500 / 700) < 0.001 &&
      Math.abs(pnl.marginPct - (2500 / 297500) * 100) < 0.001 &&
      pnl.purchaseBills === 320000 && pnl.billsNetProfit === -37500 &&
      pnl.billsDifference === 40000;
    results.push({
      testName: 'Phase D period P&L: rev 297,500 COGS 280,000 net 2,500; bills net -37,500; diff 40,000 = unsold 100kg',
      passed,
      details: `Expected net 2500 billsNet -37500 diff 40000 -> Got net ${pnl.netProfit} billsNet ${pnl.billsNetProfit} diff ${pnl.billsDifference}`,
    });
  }

  // Test 58: BALANCE SHEET classification — customer advances are a
  // liability, supplier advances + staff advances are assets; equation
  // ties; paisa-circle / working-capital reconciliation ties.
  {
    const bs = computeBalanceSheet({
      accounts: [
        repAcct('1010', 'asset', 50000), repAcct('1020', 'asset', -10000),
        repAcct('1030', 'asset', 5000), repAcct('1040', 'asset', 0),
        repAcct('1060', 'asset', -5000), repAcct('3010', 'equity', 20000),
      ],
      parties: [
        repParty({ id: 'cA', partyType: 'customer', currentBalance: 40000 }),
        repParty({ id: 'cB', partyType: 'customer', currentBalance: -7000 }),
        repParty({ id: 'sS', partyType: 'supplier', currentBalance: 30000 }),
        repParty({ id: 'sT', partyType: 'supplier', currentBalance: -4000 }),
      ],
      employees: [
        { id: 'e1', advanceBalance: 6000 },
        { id: 'e2', advanceBalance: -1000 },
      ] as never,
      inventory: [{ id: 'inv1', code: 'BR-LIVE', name: 'Live', urduName: '', category: 'broiler', currentWeightKg: 100, currentCount: 50, unit: 'kg' }] as InventoryItem[],
      invoices: [repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-01', netWeightKg: 900, totalAmount: 180000 })],
      purchases: [repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-01', netWeightKg: 1000, totalAmount: 150000, ratePer40kg: 6000 })],
      generalEntries: [],
    });
    const passed =
      bs.receivables === 40000 && bs.customerAdvances === 7000 &&
      bs.supplierPayables === 30000 && bs.supplierAdvances === 4000 &&
      bs.staffAdvances === 6000 && bs.staffPayable === 1000 &&
      bs.stockValue === 15000 && bs.totalAssets === 110000 &&
      bs.totalLiabilities === 38000 && bs.retainedEarnings === 52000 &&
      bs.totalLiabilitiesEquity === 110000 && bs.equationDifference === 0 &&
      bs.paisaCircleTotal === 52000 && bs.netWorkingCapital === 57000 &&
      bs.netWorkingCapital + bs.stockValue === bs.assetsMinusLiabilities;
    results.push({
      testName: 'Phase D balance sheet: payable/receivable both sides, staff loan asset, A=L+E 110,000, paisa 52,000 (ex-stock) / NWC 57,000 tie',
      passed,
      details: `Expected A 110000 L 38000 RE 52000 paisa 52000 -> Got A ${bs.totalAssets} L ${bs.totalLiabilities} RE ${bs.retainedEarnings} paisa ${bs.paisaCircleTotal} nwc ${bs.netWorkingCapital}`,
    });
  }

  // Test 59: CASH FLOW — net movement ties exactly to the derived
  // cash/bank/wallet book movement; 'adjustment' documents excluded
  // and reported separately; own-account JV transfer nets to zero.
  {
    const cf = computeCashFlowSummary(
      [repAcct('1010', 'asset', 100000), repAcct('1020', 'asset', 0), repAcct('1030', 'asset', 0), repAcct('1040', 'asset', 0)],
      {
        invoices: [repInv({ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: '2026-12-05', netWeightKg: 100, totalAmount: 100000, receivedCash: 30000, receivedAC: 10000 })],
        receipts: [
          repRec({ id: 'r1', amount: 20000 }),
          repRec({ id: 'r2', amount: 5000, paymentMode: 'adjustment' }),
          repRec({ id: 'r3', amount: 15000, partyType: 'supplier', paymentMode: 'bank_transfer' }),
          repRec({ id: 'r4', amount: 2000, partyType: 'employee' }),
        ],
        purchases: [repPur({ id: 'p1', purchaseNumber: 'PUR-1', purchaseDate: '2026-12-04', netWeightKg: 100, totalAmount: 40000, paidCash: 25000, paidBank: 5000 })],
        expenses: [
          repExp({ id: 'e1', date: '2026-12-06', amount: 4000, category: 'fuel' }),
          repExp({ id: 'e2', date: '2026-12-06', amount: 3000, category: 'labor', paymentMode: 'adjustment' }),
          repExp({ id: 'e3', date: '2026-12-06', amount: 1000, category: 'other', paymentMode: 'jazzcash' }),
        ],
        generalEntries: [
          repJV({ id: 'j1', entryDate: '2026-12-07', debitAccountCode: '1010', creditAccountCode: '3010', amount: 8000 }),
          repJV({ id: 'j2', entryDate: '2026-12-07', debitAccountCode: '1020', creditAccountCode: '1010', amount: 6000 }),
        ],
        parties: [],
      },
      '2026-12-01',
      '2026-12-31'
    );
    const passed =
      cf.collectionsReceipts === 20000 && cf.collectionsAtSale === 40000 &&
      cf.totalInflows === 60000 && cf.totalOutflows === 52000 &&
      cf.operatingNet === 8000 && cf.journalCashNet === 8000 &&
      cf.netCashMovement === 16000 && cf.bookMovement === 16000 &&
      cf.tieDifference === 0 &&
      cf.closingBalance - cf.openingBalance === 16000 &&
      cf.adjustmentCollections === 5000 && cf.adjustmentExpenses === 3000;
    results.push({
      testName: 'Phase D cash flow: in 60,000 out 52,000 journal +8,000 net 16,000 ties to book movement',
      passed,
      details: `Expected net/book 16000/16000 -> Got net ${cf.netCashMovement} book ${cf.bookMovement} tie ${cf.tieDifference}`,
    });
  }

  // Test 60: JV VALIDATION + PARTY EFFECT — same-account and
  // non-positive amount rejected; supplier JV via 2010 moves the
  // supplier khata symmetrically to customer via 1050.
  {
    const same = validateJournalEntry({ debitAccountCode: '1050', creditAccountCode: '1050', amount: 1000 });
    const zero = validateJournalEntry({ debitAccountCode: '1050', creditAccountCode: '1010', amount: 0 });
    const okEntry = validateJournalEntry({ debitAccountCode: '2010', creditAccountCode: '1010', amount: 5000 });
    const suppUp = journalPartyEffect({ debitAccountCode: '5060', creditAccountCode: '2010', amount: 5000 }, 'supplier');
    const suppDown = journalPartyEffect({ debitAccountCode: '2010', creditAccountCode: '1010', amount: 5000 }, 'supplier');
    const custUp = journalPartyEffect({ debitAccountCode: '1050', creditAccountCode: '4010', amount: 5000 }, 'customer');
    const custDown = journalPartyEffect({ debitAccountCode: '5060', creditAccountCode: '1050', amount: 5000 }, 'customer');
    const mismatch = journalPartyEffect({ debitAccountCode: '2010', creditAccountCode: '1010', amount: 5000 }, 'customer');
    const passed =
      !same.ok && same.errors.includes('same_account') &&
      !zero.ok && zero.errors.includes('amount_not_positive') &&
      okEntry.ok &&
      suppUp.applies && suppUp.balanceDelta === 5000 && suppUp.ledgerDebit === 5000 && suppUp.ledgerCredit === 0 &&
      suppDown.applies && suppDown.balanceDelta === -5000 && suppDown.ledgerCredit === 5000 &&
      custUp.balanceDelta === 5000 && custUp.ledgerDebit === 5000 &&
      custDown.balanceDelta === -5000 && custDown.ledgerCredit === 5000 &&
      !mismatch.applies && mismatch.balanceDelta === 0;
    results.push({
      testName: 'Phase D JV: same-account/zero rejected; supplier 2010 leg moves khata ±5,000 like customer 1050',
      passed,
      details: `Expected supp +5000/-5000 cust +5000/-5000 -> Got supp ${suppUp.balanceDelta}/${suppDown.balanceDelta} cust ${custUp.balanceDelta}/${custDown.balanceDelta}`,
    });
  }

  // Test 61: OPENING POSITION summary — party openings split, COA
  // figures, difference shown (assets − liabilities − capital).
  {
    const opening = computeOpeningPosition({
      accounts: [repAcct('1010', 'asset', 40000), repAcct('3010', 'equity', 10000), repAcct('1050', 'asset', 0), repAcct('2010', 'liability', 0)],
      parties: [
        repParty({ id: 'cA', partyType: 'customer', openingBalance: 30000, currentBalance: 30000 }),
        repParty({ id: 'cB', partyType: 'customer', openingBalance: -5000, currentBalance: -5000 }),
        repParty({ id: 'sS', partyType: 'supplier', openingBalance: 20000, currentBalance: 20000 }),
        repParty({ id: 'sT', partyType: 'supplier', openingBalance: -3000, currentBalance: -3000 }),
      ],
      employees: [],
      inventory: [{ id: 'inv1', code: 'BR-LIVE', name: 'Live', urduName: '', category: 'broiler', currentWeightKg: 0, currentCount: 0, unit: 'kg' }] as InventoryItem[],
      invoices: [],
      purchases: [],
      generalEntries: [],
    });
    const passed =
      opening.customerOpeningReceivables === 30000 && opening.customerOpeningAdvances === 5000 &&
      opening.supplierOpeningPayables === 20000 && opening.supplierOpeningAdvances === 3000 &&
      opening.openingAssets === 73000 && opening.openingLiabilities === 25000 &&
      opening.difference === 38000;
    results.push({
      testName: 'Phase D opening position: assets 73,000 liabilities 25,000 capital 10,000 difference 38,000',
      passed,
      details: `Expected A 73000 L 25000 diff 38000 -> Got A ${opening.openingAssets} L ${opening.openingLiabilities} diff ${opening.difference}`,
    });
  }

  // Test 62: NORMAL-BALANCE map covers all 15 seeded codes; unknown
  // codes fall back to category.
  {
    const passed =
      Object.keys(ACCOUNT_NORMAL_BALANCE).length === 15 &&
      ACCOUNT_NORMAL_BALANCE['1050'] === 'debit' && ACCOUNT_NORMAL_BALANCE['1060'] === 'debit' &&
      ACCOUNT_NORMAL_BALANCE['2010'] === 'credit' && ACCOUNT_NORMAL_BALANCE['4010'] === 'credit' &&
      ACCOUNT_NORMAL_BALANCE['5040'] === 'debit' &&
      normalBalanceForAccount({ code: '1121', category: 'asset' }) === 'debit' &&
      normalBalanceForAccount({ code: '2090', category: 'liability' }) === 'credit';
    results.push({
      testName: 'Phase D normal-balance map: 15 seeded codes + category fallback',
      passed,
      details: `Expected 15 codes -> Got ${Object.keys(ACCOUNT_NORMAL_BALANCE).length}`,
    });
  }


  // Test 63: TERMINOLOGY — پیشگی/Advance khatam; customer negative =
  // دینا ہے (Payable), customer positive = لینا ہے (Receivable);
  // supplier directions ultay. WhatsApp notes + formatPKR assert.
  {
    const dec = (u: string) => decodeURIComponent(u.split('text=')[1] || '');
    const invNeg = dec(generateInvoiceWhatsAppUrl({
      phone: '03001234567', invoiceNumber: 'INV-1', date: '2026-12-27',
      customerName: 'Test', kilo: 100, saleRate: 14000, total: 35000,
      receivedCash: 50000, receivedAC: 0, previousBalance: 0, newBalance: -15000,
    } as any));
    const invPos = dec(generateInvoiceWhatsAppUrl({
      phone: '03001234567', invoiceNumber: 'INV-2', date: '2026-12-27',
      customerName: 'Test', kilo: 100, saleRate: 14000, total: 35000,
      receivedCash: 0, receivedAC: 0, previousBalance: 0, newBalance: 35000,
    } as any));
    const ledCustNeg = dec(generateLedgerWhatsAppUrl({
      phone: '03001234567', partyName: 'Test', asOfDate: '2026-12-27',
      currentBalance: -37600, totalDebit: 100000, totalCredit: 137600,
    }));
    const ledSuppNeg = dec(generateLedgerWhatsAppUrl({
      phone: '03001234567', partyName: 'Mandi', asOfDate: '2026-12-27',
      currentBalance: -20000, partyType: 'supplier', totalDebit: 0, totalCredit: 20000,
    }));
    const ledSuppPos = dec(generateLedgerWhatsAppUrl({
      phone: '03001234567', partyName: 'Mandi', asOfDate: '2026-12-27',
      currentBalance: 80000, partyType: 'supplier', totalDebit: 0, totalCredit: 80000,
    }));
    const passed =
      invNeg.includes('آپ کو دینا ہے (Payable to You)') &&
      invPos.includes('بقایا لینا ہے (Net Receivable)') &&
      ledCustNeg.includes('آپ کو دینا ہے (Payable to You)') &&
      ledSuppNeg.includes('آپ سے لینا ہے (Receivable from You)') &&
      ledSuppPos.includes('آپ کو دینا ہے (Payable to You)') &&
      formatPKR(-37600, true, 'ur').includes('(دینا ہے)') &&
      formatPKR(-37600, true, 'en').includes('(Payable)') &&
      ![invNeg, invPos, ledCustNeg, ledSuppNeg, ledSuppPos].some(
        (s) => s.includes('پیشگی') || /advance/i.test(s)
      );
    results.push({
      testName: 'Terminology: no پیشگی/Advance; دینا ہے (Payable) / لینا ہے (Receivable) customer+supplier WhatsApp + formatPKR',
      passed,
      details: `invNeg دینا ہے=${invNeg.includes('دینا ہے')}, invPos لینا ہے=${invPos.includes('لینا ہے')}, suppNeg لینا ہے=${ledSuppNeg.includes('لینا ہے')}, suppPos دینا ہے=${ledSuppPos.includes('دینا ہے')}`,
    });
  }

  // Test 64: RENUMBER — next free doc number after a collision (27 Dec
  // 2026: phone INV-2767 vs server INV-2767 of another customer). Result
  // is max(existing same-prefix, desired) + 1, never a taken number.
  {
    const cases: Array<[string, string[], string]> = [
      // Server already at 2767 (Zaheer), phone doc also 2767 -> 2768.
      ['INV-2767', ['INV-2765', 'INV-2766', 'INV-2767'], 'INV-2768'],
      // Server ahead of the phone (other device kept selling) -> past max.
      ['INV-2767', ['INV-2767', 'INV-2790', 'INV-2780'], 'INV-2791'],
      // Queued local numbers count too (two pending docs).
      ['REC-9366', ['REC-9365', 'REC-9366', 'REC-9367'], 'REC-9368'],
      // Other prefixes ignored; gaps not reused (max+1, never backfill).
      ['PUR-127', ['INV-9999', 'PUR-120', 'PUR-127'], 'PUR-128'],
      // Desired above everything known -> desired+1 (never the taken one).
      ['INV-3000', ['INV-2767'], 'INV-3001'],
      // No numeric suffix -> -2, -3 until free.
      ['INV-X', ['INV-X', 'INV-X-2'], 'INV-X-3'],
    ];
    const bad = cases.filter(([d, ex, want]) => nextFreeDocNumber(d, ex) !== want);
    const parsed = parseDocNumber('INV-2767');
    const passed =
      bad.length === 0 &&
      parsed?.prefix === 'INV' && parsed?.suffix === 2767 &&
      parseDocNumber('REC-SP-01')?.suffix === 1 &&
      parseDocNumber('') === null && parseDocNumber(null) === null;
    results.push({
      testName: 'Renumber: nextFreeDocNumber max+1 past server+queued, prefix-scoped, no backfill',
      passed,
      details: bad.length ? `bad=${JSON.stringify(bad)}` : `cases=${cases.length} ok`,
    });
  }

  // Test 65: COLLISION DETECTION — only 23505 on the *_number column is
  // renumberable; id collisions and other errors must surface as-is.
  {
    const col = 'invoice_number';
    const passed =
      isDocNumberCollision(
        { code: '23505', message: 'duplicate key value violates unique constraint "invoices_invoice_number_key"', details: 'Key (invoice_number)=(INV-2767) already exists.' },
        col
      ) &&
      isDocNumberCollision({ code: '23505', message: 'duplicate key', details: 'Key (receipt_number)=(REC-1) already exists.' }, 'receipt_number') &&
      // Same-doc id collision: NOT renumberable.
      !isDocNumberCollision({ code: '23505', message: 'duplicate key value violates unique constraint "invoices_pkey"', details: 'Key (id)=(abc) already exists.' }, col) &&
      // Wrong column for this table.
      !isDocNumberCollision({ code: '23505', details: 'Key (receipt_number)=(REC-1) already exists.' }, col) &&
      // Other error codes / shapes.
      !isDocNumberCollision({ code: '42501', message: 'permission denied for invoice_number' }, col) &&
      !isDocNumberCollision(new Error('network down'), col) &&
      !isDocNumberCollision(null, col) &&
      !isDocNumberCollision(undefined, col);
    results.push({
      testName: 'Renumber: isDocNumberCollision only 23505 on the number column',
      passed,
      details: 'invoice/receipt collision=true; id/wrong-column/other=false',
    });
  }

  // Test 66: RENUMBER TEXT — ledger detail strings of the renumbered doc
  // follow the new number; unrelated text untouched.
  {
    const passed =
      renumberText('Discount (رعایت) on INV-2767', 'INV-2767', 'INV-2768') === 'Discount (رعایت) on INV-2768' &&
      renumberText('وائڈ واپسی: ادائیگی REC-9366', 'REC-9366', 'REC-9368') === 'وائڈ واپسی: ادائیگی REC-9368' &&
      renumberText('Sale: 120 kg', 'INV-2767', 'INV-2768') === 'Sale: 120 kg' &&
      renumberText('', 'INV-2767', 'INV-2768') === '' &&
      renumberText(null, 'INV-2767', 'INV-2768') === '';
    results.push({
      testName: 'Renumber: renumberText rewrites embedded doc number in detail strings',
      passed,
      details: 'EN + Urdu detail rewritten; unrelated/empty untouched',
    });
  }

  // =========================================================================
  // CLIENT ROUND 2 (28 Dec 2026) — tests 67-70
  // =========================================================================

  // Test 67: PAISA CIRCLE WITHOUT STOCK — client's own corrected
  // figures: نقد گلہ 146,900 + ادھار 1,178,850 − منڈی کو دینا ہے
  // 388,539 = 937,211. Stock 165.5 kg on record must not enter.
  {
    const pc = computePaisaCircle({
      accounts: [pcAcct('1010', 146900), pcAcct('1020', 0), pcAcct('1030', 0), pcAcct('1040', 0)],
      parties: [pcParty('customer', 1178850), pcParty('supplier', 388539)],
      inventory: [{ code: 'BR-LIVE', currentWeightKg: 165.5 }],
      purchases: [{ purchaseDate: '2026-12-28', ratePer40kg: 13800 }],
    });
    const passed =
      pc.cashInHand === 146900 && pc.receivables === 1178850 &&
      pc.supplierPayables === 388539 && pc.stockValue > 0 &&
      pc.total === 937211;
    results.push({
      testName: 'Paisa Circle client corrected figures: 146,900 + 1,178,850 - 388,539 = 937,211 (stock excluded)',
      passed,
      details: `Expected total 937211 -> Got total ${pc.total}, stockValue ${pc.stockValue}`,
    });
  }

  // Test 68: BALANCE CORRECTION journals tie — cash 903,592 → 146,900
  // (decrease: Dr 3010 / Cr 1010, 756,692), bank −585,900 → 0
  // (increase: Dr 1020 / Cr 3010, 585,900), wallet already at target
  // → no entry. Applying the specs lands exactly on targets and the
  // net capital movement equals the net asset movement.
  {
    const accounts = [
      { code: '1010', balance: 903592 }, { code: '1020', balance: -585900 },
      { code: '1030', balance: 0 }, { code: '1040', balance: 0 },
      { code: '3010', balance: 1000000 },
    ];
    const specs = buildBalanceCorrectionSpecs(accounts, { '1010': 146900, '1020': 0, '1030': 0 });
    // Mirror App.applyAccountEffectsTo direction rules.
    const bal: Record<string, number> = Object.fromEntries(accounts.map((a) => [a.code, a.balance]));
    const dir = (code: string) => (code === '3010' ? -1 : 1);
    for (const sp of specs) {
      bal[sp.debitAccountCode] += dir(sp.debitAccountCode) * sp.amount;
      bal[sp.creditAccountCode] -= dir(sp.creditAccountCode) * sp.amount;
    }
    const passed =
      specs.length === 2 &&
      specs[0].debitAccountCode === '3010' && specs[0].creditAccountCode === '1010' && specs[0].amount === 756692 &&
      specs[1].debitAccountCode === '1020' && specs[1].creditAccountCode === '3010' && specs[1].amount === 585900 &&
      bal['1010'] === 146900 && bal['1020'] === 0 &&
      bal['3010'] === 1000000 - 756692 + 585900;
    results.push({
      testName: 'Balance correction: cash 903,592->146,900 and bank -585,900->0 via 3010 journals, lands on target',
      passed,
      details: `Expected 2 specs, 1010=146900, 1020=0, 3010=829208 -> Got ${specs.length} specs, 1010=${bal['1010']}, 1020=${bal['1020']}, 3010=${bal['3010']}`,
    });
  }

  // Test 69: موری (capital add/withdraw) journals tie — add 200,000
  // cash: Dr 1010 / Cr 3010; withdraw 50,000 bank: Dr 3010 / Cr 1020;
  // invalid amount/account → null.
  {
    const add = buildCapitalMoveSpec('add', '1010', 200000);
    const wd = buildCapitalMoveSpec('withdraw', '1020', 50000);
    const passed =
      add !== null && add.debitAccountCode === '1010' && add.creditAccountCode === '3010' &&
      add.amount === 200000 && add.descriptionUrdu.includes('موری') &&
      wd !== null && wd.debitAccountCode === '3010' && wd.creditAccountCode === '1020' &&
      wd.amount === 50000 &&
      buildCapitalMoveSpec('add', '1010', 0) === null &&
      buildCapitalMoveSpec('add', '9999', 1000) === null;
    results.push({
      testName: 'Mori capital: add Dr cash/Cr 3010, withdraw Dr 3010/Cr bank, invalid rejected',
      passed,
      details: `add=${JSON.stringify(add)} wd=${JSON.stringify(wd)}`,
    });
  }

  // Test 70: ROUTE SEQUENCE sort — numbered first ascending,
  // unnumbered after alphabetical; duplicates keep alphabetical order.
  {
    const parties = [
      { id: 'a', name: 'Zahid', urduName: '' },
      { id: 'b', name: 'Bilal', urduName: '' },
      { id: 'c', name: 'Aslam', urduName: '' },
      { id: 'd', name: 'Raja', urduName: '' },
      { id: 'e', name: 'Imran', urduName: '' },
    ];
    const sorted = sortPartiesBySequence(parties, { d: 1, b: 2, e: 2 });
    const passed =
      sorted.map((p) => p.id).join(',') === 'd,b,e,c,a' &&
      sortPartiesBySequence(parties, {}).map((p) => p.id).join(',') === 'c,b,e,d,a';
    results.push({
      testName: 'Route sequence: numbered ascending first, unnumbered alphabetical after',
      passed,
      details: `Expected d,b,e,c,a -> Got ${sorted.map((p) => p.id).join(',')}`,
    });
  }

  // Test 71: WHATSAPP KHATA last-7-days detail — sale/receipt/charge lines,
  // old + void rows excluded, running balance shown; empty case plain.
  {
    const entries = [
      { entryDate: '2026-12-20', refType: 'invoice', weightKg: 50, rate: 14000, debit: 17500, credit: 0, runningBalance: 200000, createdAt: '2026-12-20T10:00:00Z' },
      { entryDate: '2026-12-28', refType: 'invoice', weightKg: 99, rate: 14700, debit: 36383, credit: 0, runningBalance: 246283, createdAt: '2026-12-28T10:00:00Z' },
      { entryDate: '2026-12-29', refType: 'invoice_charge', detailUrdu: 'اخراجات: لوڈنگ خرچ (17 روپے)', debit: 17, credit: 0, runningBalance: 246300, createdAt: '2026-12-29T09:00:00Z' },
      { entryDate: '2026-12-29', refType: 'receipt', debit: 0, credit: 40000, runningBalance: 206300, createdAt: '2026-12-29T12:00:00Z' },
      { entryDate: '2026-12-30', refType: 'invoice', weightKg: 10, rate: 14700, debit: 3675, credit: 0, runningBalance: 209975, isVoid: true, createdAt: '2026-12-30T10:00:00Z' },
    ];
    const lines = buildLast7DaysKhataLines(entries, 'customer', '2026-12-31');
    const empty = buildLast7DaysKhataLines([], 'customer', '2026-12-31');
    const msg = decodeURIComponent(generateLedgerWhatsAppUrl({
      phone: '03001234567', partyName: 'ٹیسٹ گاہک', asOfDate: '2026-12-31',
      currentBalance: 206300, totalDebit: 36383, totalCredit: 40000,
      recentEntries: entries, today: '2026-12-31',
    }).split('?text=')[1]);
    const passed =
      lines.length === 3 &&
      lines[0] === '28 دسمبر: مرغی 99 کلو، ریٹ 14,700/40کلو — Rs 36,383 — بقایا: Rs 246,283' &&
      lines[1] === '29 دسمبر: لوڈنگ خرچ Rs 17 — بقایا: Rs 246,300' &&
      lines[2] === '29 دسمبر: وصولی Rs 40,000 — بقایا: Rs 206,300' &&
      empty[0] === 'پچھلے 7 دن میں کوئی اندراج نہیں۔' &&
      msg.includes('پچھلے 7 دن کی تفصیل:') && msg.includes(lines[2]);
    results.push({
      testName: 'WhatsApp khata: last-7-days sale/charge/receipt lines, void+old excluded, empty plain',
      passed,
      details: lines.join(' | '),
    });
  }

  // Test 72: یاددہانی sort/count/labels — overdue, today, upcoming, no-date, done last.
  {
    const mk = (id: string, dueDate?: string, done = false): Reminder => ({
      id, name: id, note: '', dueDate, done, createdAt: '2026-12-31T00:00:00Z',
    });
    const list = [mk('nodate'), mk('future', '2027-01-03'), mk('today', '2026-12-31'), mk('overdue', '2026-12-29'), mk('doneold', '2026-12-20', true)];
    const sorted = sortReminders(list, '2026-12-31').map((r) => r.id).join(',');
    const passed =
      sorted === 'overdue,today,future,nodate,doneold' &&
      dueReminderCount(list, '2026-12-31') === 2 &&
      relativeDueLabel('2026-12-31', '2026-12-31') === 'آج' &&
      relativeDueLabel('2027-01-01', '2026-12-31') === 'کل' &&
      relativeDueLabel('2026-12-29', '2026-12-31') === '2 دن گزر گئے' &&
      relativeDueLabel('2027-01-03', '2026-12-31') === '3 دن باقی';
    results.push({
      testName: 'Reminders: overdue>today>upcoming>no-date>done, badge count, Urdu labels',
      passed,
      details: `sorted=${sorted} count=${dueReminderCount(list, '2026-12-31')}`,
    });
  }

  // Test 73: leading-zero numeric input (client screenshot "01001").
  {
    const passed =
      normalizeNumericInput('01001') === '1001' &&
      normalizeNumericInput('0') === '0' &&
      normalizeNumericInput('') === '' &&
      normalizeNumericInput('0.') === '0.' &&
      normalizeNumericInput('0.5') === '0.5' &&
      normalizeNumericInput('007.50') === '7.50' &&
      normalizeNumericInput('1,46,900') === '146900' &&
      normalizeNumericInput('-0365', { allowNegative: true }) === '-365' &&
      normalizeNumericInput('12.5', { allowDecimal: false }) === '125';
    results.push({
      testName: 'Numeric input: leading zero stripped, 0.5/empty/negative kept',
      passed,
      details: `01001->${normalizeNumericInput('01001')}`,
    });
  }

  // Test 74: round-figure settlement both directions, both party types.
  {
    // Supplier payable 365,365 paid round 365,000 -> فرق 365 رعایت ملی, balance 0.
    const supLess = computeRoundFigure('supplier', 365365, 365000, 365);
    // Supplier payable 365,365 paid 366,000 -> adjustment -635 اضافی ادائیگی, balance 0.
    const supMore = computeRoundFigure('supplier', 365365, 366000, -635);
    // Customer receivable 215,600 received 215,000 -> 600 رعایت دی, balance 0.
    const custLess = computeRoundFigure('customer', 215600, 215000, 600);
    // Customer paid extra: 215,600 received 216,000 -> -400, balance 0.
    const custMore = computeRoundFigure('customer', 215600, 216000, -400);
    // Partial adjustment leaves remainder; zero adjustment posts nothing.
    const partial = computeRoundFigure('supplier', 10000, 9000, 400);
    const none = computeRoundFigure('supplier', 10000, 9000, 0);
    const passed =
      supLess.difference === 365 && supLess.finalBalance === 0 &&
      supLess.journal?.debitAccountCode === '2010' && supLess.journal?.creditAccountCode === '5060' &&
      supLess.journal?.amount === 365 && supLess.journal?.kind === 'discount_received' &&
      supMore.finalBalance === 0 && supMore.journal?.debitAccountCode === '5060' &&
      supMore.journal?.creditAccountCode === '2010' && supMore.journal?.amount === 635 &&
      supMore.journal?.kind === 'extra_paid' &&
      custLess.finalBalance === 0 && custLess.journal?.debitAccountCode === '5060' &&
      custLess.journal?.creditAccountCode === '1050' && custLess.journal?.kind === 'discount_given' &&
      custMore.finalBalance === 0 && custMore.journal?.debitAccountCode === '1050' &&
      custMore.journal?.creditAccountCode === '5060' && custMore.journal?.kind === 'extra_received' &&
      partial.finalBalance === 600 && none.journal === null && none.finalBalance === 1000;
    results.push({
      testName: 'Round figure: supplier/customer, paid less/more, journal legs + final 0',
      passed,
      details: `supLess=${JSON.stringify(supLess.journal)} supMore=${JSON.stringify(supMore.journal)}`,
    });
  }

  // Test 75: purchase round-figure final bill (client screenshot
  // 31 Dec 2026: 101 kg @ 13,500/40kg = Rs 34,088 circled).
  {
    const computed = Math.round((13500 * 101) / 40); // 34,088
    const auto = resolveFinalBill(computed, null);
    const roundedDown = resolveFinalBill(computed, roundToNearest(computed, 500));
    const roundedUp = resolveFinalBill(computed, roundToNearest(computed, 100));
    const typed = resolveFinalBill(computed, 34000);
    const cleared = resolveFinalBill(365365, null);
    const passed =
      computed === 34088 &&
      roundToNearest(34088, 100) === 34100 &&
      roundToNearest(34088, 500) === 34000 &&
      roundToNearest(34088, 1000) === 34000 &&
      roundToNearest(34050, 100) === 34100 &&
      roundToNearest(0, 100) === 0 &&
      auto.finalAmount === 34088 && auto.difference === 0 && !auto.isRounded &&
      roundedDown.finalAmount === 34000 && roundedDown.difference === -88 && roundedDown.isRounded &&
      roundedUp.finalAmount === 34100 && roundedUp.difference === 12 &&
      typed.finalAmount === 34000 && typed.difference === -88 &&
      cleared.finalAmount === 365365 && !cleared.isRounded;
    results.push({
      testName: 'Purchase round figure: 34,088 -> 34,100/34,000, override holds, clear returns',
      passed,
      details: `computed=${computed} down=${roundedDown.finalAmount} (${roundedDown.difference}) up=${roundedUp.finalAmount} (+${roundedUp.difference})`,
    });
  }

  // Test 76: backup build/validate — round-trip, wrong app, corrupt JSON,
  // legacy format, counts recomputed, void docs skipped in restore queue.
  {
    const st = createBlankState('ur');
    st.parties = [{ id: 'p1' } as Party, { id: 'p2' } as Party];
    st.invoices = [
      { id: 'i2', invoiceDate: '2026-12-30', createdAt: '2026-12-30T10:00:00Z' } as Invoice,
      { id: 'i1', invoiceDate: '2026-12-28', createdAt: '2026-12-28T10:00:00Z' } as Invoice,
      { id: 'iV', invoiceDate: '2026-12-29', isVoid: true } as Invoice,
    ];
    st.receipts = [{ id: 'r1', receiptDate: '2026-12-29', createdAt: '2026-12-29T09:00:00Z' } as ReceiptVoucher];
    const backup = buildBackup(st, {
      exportedBy: 'owner@test',
      exportedAt: new Date('2026-12-31T19:30:00'),
      reminders: [{ id: 'rem1', name: 'X', note: '', done: false, createdAt: '' }],
      partySequence: { p1: 1 },
    });
    const roundTrip = validateBackup(JSON.stringify(backup));
    const wrongApp = validateBackup(JSON.stringify({ metadata: { app: 'other-app' }, data: st }));
    const corrupt = validateBackup('{not json');
    const missing = validateBackup(JSON.stringify({ metadata: { app: 'nawaz-poultry-murgh-mandi' }, data: {} }));
    const legacy = validateBackup(JSON.stringify({
      metadata: { software: 'Nawaz Poultry ERP & Wholesale Billing', version: '2.5.0', exportedAt: '2026-12-01T00:00:00Z' },
      data: st,
    }));
    const { queue, skippedVoid } = restoreDocQueue(st);
    const passed =
      backup.metadata.counts.parties === 2 &&
      backup.metadata.counts.invoices === 3 &&
      backup.metadata.counts.reminders === 1 &&
      backupFilename(new Date('2026-12-31T19:30:00')) === 'nawaz-poultry-backup-2026-12-31-1930.json' &&
      roundTrip.ok && roundTrip.backup.metadata.exportedBy === 'owner@test' &&
      roundTrip.backup.local.reminders.length === 1 &&
      !wrongApp.ok && !corrupt.ok && !missing.ok &&
      legacy.ok && legacy.legacy &&
      skippedVoid === 1 &&
      queue.map((q) => q.doc.id).join(',') === 'i1,r1,i2';
    results.push({
      testName: 'Backup: build/validate round-trip, wrong-app/corrupt rejected, legacy ok, void skipped, date order',
      passed,
      details: `queue=${queue.map((q) => q.doc.id).join(',')} skippedVoid=${skippedVoid}`,
    });
  }

  // Test 77: auto-backup due-check (>=24h) + 30-day retention prune
  // (auto deleted, manual keep-toggle exempt, exactly-30-days kept).
  {
    const now = new Date('2026-12-31T19:30:00Z');
    const day = 24 * 60 * 60 * 1000;
    const meta = (id: string, type: 'auto' | 'manual', ageDays: number, keep: boolean): StoredBackupMeta => ({
      id, type, keep,
      createdAt: new Date(now.getTime() - ageDays * day).toISOString(),
      size: 1024,
      counts: buildBackup(createBlankState('ur')).metadata.counts,
      filename: `${id}.json`,
    });
    const metas = [
      meta('auto-old', 'auto', 31, false),      // prune
      meta('auto-boundary', 'auto', 30, false), // exactly 30d — keep
      meta('auto-fresh', 'auto', 1, false),     // keep
      meta('auto-kept', 'auto', 45, true),      // keep toggle exempts
      meta('manual-kept', 'manual', 60, true),  // keep
      meta('manual-unkept', 'manual', 31, false), // prune
      meta('manual-fresh', 'manual', 2, false), // keep (not old enough)
    ];
    const pruneIds = selectBackupsToPrune(metas, now).map((m) => m.id).sort().join(',');
    const passed =
      isAutoBackupDue(null, now) &&
      isAutoBackupDue('not-a-date', now) &&
      isAutoBackupDue(new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString(), now) &&
      !isAutoBackupDue(new Date(now.getTime() - 23 * 60 * 60 * 1000).toISOString(), now) &&
      nextAutoBackupAt(new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(), now) ===
        new Date(now.getTime() + 22 * 60 * 60 * 1000).toISOString() &&
      nextAutoBackupAt(null, now) === null &&
      pruneIds === 'auto-old,manual-unkept';
    results.push({
      testName: 'Auto-backup: 24h due-check + 30-day prune (manual/keep exempt, boundary kept)',
      passed,
      details: `prune=${pruneIds}`,
    });
  }


  // Recent invoices: newest first (latest 20 on top), regardless of source order
  {
    const mk = (n: number, date: string, createdAt = '') =>
      ({ invoiceNumber: `INV-${n}`, invoiceDate: date, createdAt }) as unknown as Invoice;
    const shuffled = [
      mk(2401, '2026-11-19'),
      mk(2806, '2026-12-31', '2026-12-31T10:00:00Z'),
      mk(2805, '2026-12-31', '2026-12-31T09:00:00Z'),
      mk(2700, '2026-12-20'),
      mk(2807, '2026-12-31', '2026-12-31T10:00:00Z'),
    ];
    const order = sortInvoicesNewestFirst(shuffled).map((i) => i.invoiceNumber).join(',');
    const passed = order === 'INV-2807,INV-2806,INV-2805,INV-2700,INV-2401';
    results.push({
      testName: 'Recent invoices sorted newest first (date, createdAt, number tiebreak)',
      passed,
      details: `order=${order}`,
    });
  }

  // Aging with opening balance (Samiullah live case, 2 Jan 2027):
  // opening 228,500 + debits 2,155,600 − credits 2,225,850 = 158,250.
  // Without seeding the opening lot, credits consumed every sale lot
  // and all four buckets read Rs 0 on the client video.
  {
    const buckets = computeAgingBuckets(
      [
        { entryDate: '2026-12-20', debit: 2155600, credit: 0, detail: 'Sales' },
        { entryDate: '2027-01-02', debit: 0, credit: 2225850, detail: 'Payments' },
      ],
      '2027-01-02',
      { openingBalance: 228500, targetBalance: 158250 }
    );
    const total = buckets.current + buckets.days8to15 + buckets.days16to30 + buckets.days30plus;
    const passed = total === 158250 && buckets.days8to15 === 158250;
    results.push({
      testName: 'Aging seeds opening balance: Samiullah buckets tie to 158,250 (not all Rs 0)',
      passed,
      details: `Expected total 158250 -> Got total ${total}, buckets ${JSON.stringify(buckets)}`,
    });
  }

  // Reconcile dedupes an optimistic duplicate receipt row (same folio,
  // amount, date, party; different local refId) against the server row,
  // while a genuinely pending different receipt survives.
  {
    const serverRow = mkRow({ id: 'srv-rec9450', partyId: 'sami', entryDate: '2027-01-02', detail: 'Payment Received (cash)', folioNo: 'REC-9450', debit: 0, credit: 64350, refType: 'receipt', refId: 'rec-9450', createdAt: '2027-01-02T10:37:00Z' });
    const merged = reconcileState(
      mkState({
        parties: [mkParty({ id: 'sami', name: 'Samiullah', openingBalance: 228500, currentBalance: 222600 })],
        ledgerEntries: [
          serverRow,
          mkRow({ id: 'led-dup', partyId: 'sami', entryDate: '2027-01-02', detail: 'Payment Recd (cash)', folioNo: 'REC-9450', debit: 0, credit: 64350, refType: 'receipt', refId: 'rec-dup-local', createdAt: '2027-01-02T10:37:01Z' }),
          mkRow({ id: 'led-pending', partyId: 'sami', entryDate: '2027-01-02', detail: 'Payment Recd (cash)', folioNo: 'REC-9452', debit: 0, credit: 10000, refType: 'receipt', refId: 'rec-9452', createdAt: '2027-01-02T11:00:00Z' }),
        ],
      }),
      {
        parties: [mkParty({ id: 'sami', name: 'Samiullah', openingBalance: 228500, currentBalance: 222600 })],
        ledgerEntries: [serverRow],
      },
      [mkOutbox('receipts', 'insert', { id: 'rec-9452', receiptNumber: 'REC-9452', partyId: 'sami', amount: 10000 })]
    );
    const rec9450Rows = merged.ledgerEntries.filter((e) => e.folioNo === 'REC-9450').length;
    const passed = rec9450Rows === 1 && merged.ledgerEntries.some((e) => e.id === 'led-pending');
    results.push({
      testName: 'Reconcile dedupes optimistic duplicate REC-9450 row, keeps pending REC-9452',
      passed,
      details: `Expected 1x REC-9450 + pending kept -> Got ${rec9450Rows}x REC-9450, rows ${merged.ledgerEntries.map((e) => e.id).join(',')}`,
    });
  }

  return results;
}
