import { useState, useEffect } from 'react';
import { 
  Party, 
  Invoice, 
  ReceiptVoucher, 
  LedgerEntry, 
  Purchase, 
  OrderItem, 
  Vehicle, 
  Trip, 
  InventoryItem, 
  AccountItem, 
  Employee, 
  DayClosing, 
  UserRole,
  ExpenseItem,
  GeneralJournalEntry,
  MandiRate
} from '../types';
import { calculateInvoice } from '../utils/calculations';

const STORAGE_KEY = 'murgh_mandi_erp_data_v1';

// Initial Mock Seed Data matching the prompt and 3 reference images
const INITIAL_PARTIES: Party[] = [
  {
    id: 'cust-1',
    partyType: 'customer',
    name: 'Sami Khan Chicken Shop',
    urduName: 'سمی خان چکن شاپ',
    phone: '03001234567',
    whatsapp: '03001234567',
    address: 'Shop #14, Main Gol Market, Shadman',
    city: 'Lahore',
    openingBalance: 0,
    currentBalance: 4400, // Result after row 1 (24400 - 20000 = 4400)
    creditLimit: 300000,
    defaultKilo: 80,
    cnic: '35201-1234567-1',
    createdAt: '2024-01-01'
  },
  {
    id: 'cust-2',
    partyType: 'customer',
    name: 'Haji Aslam Meat Mart',
    urduName: 'حاجی اسلم میٹ مارٹ',
    phone: '03219876543',
    whatsapp: '03219876543',
    address: 'Bhatti Gate Chowk',
    city: 'Lahore',
    openingBalance: 4000,
    currentBalance: 6800, // Handwritten sheet result: 4000 + 19800 - 9000 - 8000 = 6800
    creditLimit: 250000,
    defaultKilo: 60,
    cnic: '35202-9876543-3',
    createdAt: '2024-01-02'
  },
  {
    id: 'cust-3',
    partyType: 'customer',
    name: 'Malik Brothers Poultry',
    urduName: 'ملک برادرز پولٹری',
    phone: '03335551234',
    whatsapp: '03335551234',
    address: 'Dharampura Bazar',
    city: 'Lahore',
    openingBalance: 8400,
    currentBalance: -11600, // Reference image 1 row 3: Advance (-11600)
    creditLimit: 200000,
    defaultKilo: 80,
    cnic: '35201-5551234-5',
    createdAt: '2024-01-03'
  },
  {
    id: 'cust-4',
    partyType: 'customer',
    name: 'Bismillah Tikka Corner',
    urduName: 'بسم اللہ تکہ کارنر',
    phone: '03451122334',
    whatsapp: '03451122334',
    address: 'Food Street, Old Anarkali',
    city: 'Lahore',
    openingBalance: 15000,
    currentBalance: 32000,
    creditLimit: 150000,
    defaultKilo: 100,
    createdAt: '2024-01-04'
  },
  {
    id: 'supp-1',
    partyType: 'supplier',
    name: 'Big Bird Breeders & Hatchery',
    urduName: 'بگ برڈ بریڈرز اینڈ ہیچری',
    phone: '04235750000',
    whatsapp: '03008456789',
    address: 'Raiwind Road Farm Area',
    city: 'Lahore',
    openingBalance: 200000,
    currentBalance: 310000,
    creditLimit: 1500000,
    defaultKilo: 2000,
    createdAt: '2024-01-01'
  },
  {
    id: 'supp-2',
    partyType: 'supplier',
    name: 'National Poultry Feeds',
    urduName: 'نیشنل پولٹری فیڈز',
    phone: '04235900000',
    whatsapp: '03224455667',
    address: 'Multan Road Industrial Area',
    city: 'Lahore',
    openingBalance: 100000,
    currentBalance: 180000,
    creditLimit: 800000,
    defaultKilo: 500,
    createdAt: '2024-01-01'
  }
];

const INITIAL_INVOICES: Invoice[] = [
  {
    id: 'inv-1001',
    invoiceNumber: 'INV-2401',
    invoiceDate: '2024-10-06',
    customerId: 'cust-1',
    customerName: 'Sami Khan Chicken Shop',
    customerUrduName: 'سمی خان چکن شاپ',
    mandiRatePer40kg: 12000,
    saleRatePer40kg: 12200,
    grossWeightKg: 80,
    shrinkageKg: 0,
    netWeightKg: 80,
    birdCount: 40,
    mannDivisor: 40,
    totalAmount: 24400,
    charges: [],
    chargesTotal: 0,
    receivedCash: 20000,
    receivedAC: 0,
    acPaymentMode: 'cash',
    previousBalance: 0,
    newBalance: 4400,
    shareToken: 'tok-sami-2401',
    createdBy: 'Zahid Hussain',
    createdAt: '2024-10-06T09:00:00Z'
  },
  {
    id: 'inv-1002',
    invoiceNumber: 'INV-2402',
    invoiceDate: '2024-10-07',
    customerId: 'cust-2',
    customerName: 'Haji Aslam Meat Mart',
    customerUrduName: 'حاجی اسلم میٹ مارٹ',
    mandiRatePer40kg: 13000,
    saleRatePer40kg: 13200,
    grossWeightKg: 60,
    shrinkageKg: 0,
    netWeightKg: 60,
    birdCount: 30,
    mannDivisor: 40,
    totalAmount: 19800,
    charges: [],
    chargesTotal: 0,
    receivedCash: 9000,
    receivedAC: 8000,
    acPaymentMode: 'bank_transfer',
    acRefNo: 'MEEZAN-99812',
    previousBalance: 4000,
    newBalance: 6800,
    shareToken: 'tok-aslam-2402',
    createdBy: 'Zahid Hussain',
    createdAt: '2024-10-07T08:30:00Z'
  }
];

const INITIAL_LEDGER_ENTRIES: LedgerEntry[] = [
  {
    id: 'led-1',
    partyId: 'cust-1',
    partyType: 'customer',
    entryDate: '2024-10-05',
    detail: 'Carried Forward Opening Balance',
    detailUrdu: 'سابقہ بقایا رقم',
    folioNo: 'PG-01',
    debit: 0,
    credit: 0,
    runningBalance: 0,
    refType: 'opening',
    createdAt: '2024-10-05T00:00:00Z'
  },
  {
    id: 'led-2',
    partyId: 'cust-1',
    partyType: 'customer',
    entryDate: '2024-10-06',
    detail: 'Sale: 80.0 kg @ Rs 12,200/40kg',
    detailUrdu: 'مرغ فروخت: 80.0 کلو، ریٹ 12,200',
    folioNo: 'INV-2401',
    debit: 24400,
    credit: 0,
    runningBalance: 24400,
    refType: 'invoice',
    refId: 'inv-1001',
    mandiRate: 12200,
    rate: 12200,
    weightKg: 80,
    createdAt: '2024-10-06T09:00:00Z'
  },
  {
    id: 'led-3',
    partyId: 'cust-1',
    partyType: 'customer',
    entryDate: '2024-10-06',
    detail: 'Cash Wasool (Received)',
    detailUrdu: 'نقد وصولی',
    folioNo: 'INV-2401',
    debit: 0,
    credit: 20000,
    runningBalance: 4400,
    refType: 'invoice_payment',
    refId: 'inv-1001',
    createdAt: '2024-10-06T09:01:00Z'
  },
  // Haji Aslam entries matching handwritten sheet:
  {
    id: 'led-4',
    partyId: 'cust-2',
    partyType: 'customer',
    entryDate: '2024-10-06',
    detail: 'Previous Balance (A=4000)',
    detailUrdu: 'سابقہ بقایا',
    folioNo: 'PG-02',
    debit: 4000,
    credit: 0,
    runningBalance: 4000,
    refType: 'opening',
    createdAt: '2024-10-06T00:00:00Z'
  },
  {
    id: 'led-5',
    partyId: 'cust-2',
    partyType: 'customer',
    entryDate: '2024-10-07',
    detail: 'Sale: 60.0 kg @ Rs 13,200/40kg (Total 19,800)',
    detailUrdu: 'مرغ فروخت: 60.0 کلو، ریٹ 13,200',
    folioNo: 'INV-2402',
    debit: 19800,
    credit: 0,
    runningBalance: 23800,
    refType: 'invoice',
    refId: 'inv-1002',
    mandiRate: 13000,
    rate: 13200,
    weightKg: 60,
    createdAt: '2024-10-07T08:30:00Z'
  },
  {
    id: 'led-6',
    partyId: 'cust-2',
    partyType: 'customer',
    entryDate: '2024-10-07',
    detail: 'Wasool Cash (C=9000) + AC Bank (B=8000)',
    detailUrdu: 'نقد وصولی: 9,000 + بینک وصولی: 8,000',
    folioNo: 'INV-2402',
    debit: 0,
    credit: 17000,
    runningBalance: 6800,
    refType: 'invoice_payment',
    refId: 'inv-1002',
    createdAt: '2024-10-07T08:31:00Z'
  },
  // Malik Brothers Advance Entry:
  {
    id: 'led-7',
    partyId: 'cust-3',
    partyType: 'customer',
    entryDate: '2024-10-05',
    detail: 'Balance after prior sales',
    detailUrdu: 'سابقہ بقایا',
    folioNo: 'PG-03',
    debit: 8400,
    credit: 0,
    runningBalance: 8400,
    refType: 'opening',
    createdAt: '2024-10-05T00:00:00Z'
  },
  {
    id: 'led-8',
    partyId: 'cust-3',
    partyType: 'customer',
    entryDate: '2024-10-06',
    detail: 'Payment Voucher - Advance payment received',
    detailUrdu: 'نقد وصولی - پیشگی رقم',
    folioNo: 'REC-104',
    debit: 0,
    credit: 20000,
    runningBalance: -11600,
    refType: 'receipt',
    createdAt: '2024-10-06T11:00:00Z'
  },
  // Big Bird Supplier Entries
  {
    id: 'led-supp-1',
    partyId: 'supp-1',
    partyType: 'supplier',
    entryDate: '2024-10-05',
    detail: 'Carried forward opening payable',
    detailUrdu: 'سابقہ واجب الادا رقم',
    folioNo: 'SUP-01',
    debit: 0,
    credit: 200000,
    runningBalance: 200000,
    refType: 'opening',
    createdAt: '2024-10-05T00:00:00Z'
  },
  {
    id: 'led-supp-2',
    partyId: 'supp-1',
    partyType: 'supplier',
    entryDate: '2024-10-06',
    detail: 'Farm Purchase: 1800 kg @ Rs 11,800/40kg',
    detailUrdu: 'فارم مال خریداری: 1800 کلو، ریٹ 11,800',
    folioNo: 'PUR-901',
    debit: 531000,
    credit: 0,
    runningBalance: 731000,
    refType: 'purchase',
    mandiRate: 11800,
    rate: 11800,
    weightKg: 1800,
    createdAt: '2024-10-06T07:00:00Z'
  },
  {
    id: 'led-supp-3',
    partyId: 'supp-1',
    partyType: 'supplier',
    entryDate: '2024-10-06',
    detail: 'Payment to Farm Supplier via Bank & Cash',
    detailUrdu: 'فارم سپلائر کو ادائیگی بذریعہ بینک و نقد',
    folioNo: 'REC-SP-01',
    debit: 0,
    credit: 421000,
    runningBalance: 310000,
    refType: 'receipt',
    createdAt: '2024-10-06T15:00:00Z'
  }
];

const INITIAL_VEHICLES: Vehicle[] = [
  {
    id: 'veh-1',
    plateNumber: 'LES-4412',
    model: 'Toyota Hilux 4x4 Poultry Dala',
    capacityKg: 2200,
    driverId: 'emp-1',
    driverName: 'Muhammad Tariq',
    isActive: true
  },
  {
    id: 'veh-2',
    plateNumber: 'RIA-9102',
    model: 'FAW Carrier Shehzore Cage Truck',
    capacityKg: 3800,
    driverId: 'emp-4',
    driverName: 'Naveed Akhtar',
    isActive: true
  }
];

const INITIAL_TRIPS: Trip[] = [
  {
    id: 'trip-101',
    tripNumber: 'TRIP-901',
    vehicleId: 'veh-1',
    plateNumber: 'LES-4412',
    driverId: 'emp-1',
    driverName: 'Muhammad Tariq',
    status: 'ongoing',
    startTime: '2024-10-08T05:30:00Z',
    fuelExpense: 4500,
    totalLoadKg: 1850,
    deliveredKg: 780,
    currentLat: 31.5204, // Lahore Center
    currentLng: 74.3587,
    stops: [
      {
        customerId: 'cust-1',
        customerName: 'Sami Khan Chicken Shop',
        kg: 148,
        isDelivered: true,
        deliveredAt: '2024-10-08T06:45:00Z'
      },
      {
        customerId: 'cust-2',
        customerName: 'Haji Aslam Meat Mart',
        kg: 160,
        isDelivered: true,
        deliveredAt: '2024-10-08T07:30:00Z'
      },
      {
        customerId: 'cust-3',
        customerName: 'Malik Brothers Poultry',
        kg: 120,
        isDelivered: false
      },
      {
        customerId: 'cust-4',
        customerName: 'Bismillah Tikka Corner',
        kg: 150,
        isDelivered: false
      }
    ],
    path: [
      [31.4820, 74.3030],
      [31.4980, 74.3210],
      [31.5120, 74.3410],
      [31.5204, 74.3587]
    ]
  }
];

const INITIAL_ORDERS: OrderItem[] = [
  {
    id: 'ord-1',
    orderNumber: 'ORD-701',
    orderDate: '2024-10-08',
    customerId: 'cust-1',
    customerName: 'Sami Khan Chicken Shop',
    customerUrduName: 'سمی خان چکن شاپ',
    bookerId: 'emp-2',
    bookerName: 'Shahid Mehmood',
    assignedVehicleId: 'veh-1',
    expectedKg: 148,
    quotedRatePer40kg: 12200,
    deliverySlot: 'Morning (06:00 - 08:00)',
    deliveryRoute: 'Shadman & Gol Market Route',
    status: 'delivered',
    specialNotes: 'Require medium bird size ~2.1kg',
    createdAt: '2024-10-07T18:00:00Z'
  },
  {
    id: 'ord-2',
    orderNumber: 'ORD-702',
    orderDate: '2024-10-08',
    customerId: 'cust-4',
    customerName: 'Bismillah Tikka Corner',
    customerUrduName: 'بسم اللہ تکہ کارنر',
    bookerId: 'emp-2',
    bookerName: 'Shahid Mehmood',
    assignedVehicleId: 'veh-1',
    expectedKg: 150,
    quotedRatePer40kg: 12250,
    deliverySlot: 'Afternoon (12:00 - 14:00)',
    deliveryRoute: 'Anarkali Food Street',
    status: 'out_for_delivery',
    createdAt: '2024-10-07T19:30:00Z'
  },
  {
    id: 'ord-3',
    orderNumber: 'ORD-703',
    orderDate: '2024-10-08',
    customerId: 'cust-2',
    customerName: 'Haji Aslam Meat Mart',
    customerUrduName: 'حاجی اسلم میٹ مارٹ',
    bookerId: 'emp-2',
    bookerName: 'Shahid Mehmood',
    assignedVehicleId: 'veh-2',
    expectedKg: 200,
    quotedRatePer40kg: 12200,
    deliverySlot: 'Evening (17:00 - 19:00)',
    deliveryRoute: 'Bhatti Gate & Walled City',
    status: 'confirmed',
    createdAt: '2024-10-08T07:15:00Z'
  }
];

const INITIAL_INVENTORY: InventoryItem[] = [
  {
    id: 'inv-item-1',
    code: 'BR-LIVE',
    name: 'Broiler Live (Shed Farm 1)',
    urduName: 'زندہ برائلر مرغی (شیڈ 1)',
    category: 'broiler',
    currentWeightKg: 6450,
    currentCount: 3100,
    unit: 'kg'
  },
  {
    id: 'inv-item-2',
    code: 'BR-LIVE-2',
    name: 'Broiler Live (Shed Farm 2)',
    urduName: 'زندہ برائلر مرغی (شیڈ 2)',
    category: 'broiler',
    currentWeightKg: 4200,
    currentCount: 1950,
    unit: 'kg'
  },
  {
    id: 'inv-item-3',
    code: 'BR-DRESSED',
    name: 'Dressed Clean Chicken',
    urduName: 'صاف شدہ چکن گوشت',
    category: 'dressed',
    currentWeightKg: 380,
    currentCount: 220,
    unit: 'kg'
  },
  {
    id: 'inv-item-4',
    code: 'FEED-BAG',
    name: 'Broiler Starter Feed (50kg Bag)',
    urduName: 'برائلر اسٹارٹر فیڈ بیگ',
    category: 'feed',
    currentWeightKg: 4500,
    currentCount: 90,
    unit: 'bags'
  }
];

const INITIAL_ACCOUNTS: AccountItem[] = [
  { code: '1010', name: 'Cash in Hand (Galla)', urduName: 'نقد کیش گلہ', category: 'asset', balance: 840000 },
  { code: '1020', name: 'Meezan Bank Current A/C', urduName: 'میزان بینک اکاؤنٹ', category: 'asset', balance: 1450000 },
  { code: '1030', name: 'JazzCash Merchant Wallet', urduName: 'جاز کیش مرچنٹ', category: 'asset', balance: 120000 },
  { code: '1040', name: 'Easypaisa Business Wallet', urduName: 'ایزی پیسہ بزنس', category: 'asset', balance: 85000 },
  { code: '1050', name: 'Customer Receivables (Udhaar)', urduName: 'گاہکوں سے بقایا جات', category: 'asset', balance: 650000 },
  { code: '1060', name: 'Live Birds Farm Inventory', urduName: 'زندہ مرغ اسٹاک', category: 'asset', balance: 920000 },
  { code: '2010', name: 'Supplier Payables', urduName: 'سپلائرز کے واجبات', category: 'liability', balance: 490000 },
  { code: '3010', name: 'Owner Capital', urduName: 'مالک کا سرمایہ', category: 'equity', balance: 2500000 },
  { code: '4010', name: 'Chicken Sales Revenue', urduName: 'مرغ فروخت آمدن', category: 'revenue', balance: 1450000 },
  { code: '5010', name: 'Cost of Birds Purchased (COGS)', urduName: 'خریداری لاگت', category: 'expense', balance: 1120000 },
  { code: '5020', name: 'Vehicle Diesel & Maintenance', urduName: 'گاڑی ڈیزل و مرمت', category: 'expense', balance: 65000 },
  { code: '5030', name: 'Staff Salaries & Expenses', urduName: 'تنخواہیں و اسٹاف خرچ', category: 'expense', balance: 95000 }
];

const INITIAL_EMPLOYEES: Employee[] = [
  {
    id: 'emp-1',
    code: 'EMP-101',
    name: 'Muhammad Tariq',
    urduName: 'محمد طارق (ڈرائیور)',
    role: 'driver',
    phone: '03017778899',
    cnic: '35201-4433221-1',
    monthlySalary: 42000,
    advanceBalance: 5000,
    joiningDate: '2023-04-01'
  },
  {
    id: 'emp-2',
    code: 'EMP-102',
    name: 'Shahid Mehmood',
    urduName: 'شاہد محمود (آرڈر بکر)',
    role: 'order_booker',
    phone: '03214433221',
    cnic: '35202-8877665-3',
    monthlySalary: 38000,
    advanceBalance: 0,
    joiningDate: '2023-06-15'
  },
  {
    id: 'emp-3',
    code: 'EMP-103',
    name: 'Zahid Hussain',
    urduName: 'زاہد حسین (منشی / کیشئر)',
    role: 'cashier',
    phone: '03332211445',
    cnic: '35201-1122334-9',
    monthlySalary: 48000,
    advanceBalance: 2000,
    joiningDate: '2022-10-01'
  }
];

const INITIAL_DAY_CLOSING: DayClosing = {
  id: 'close-1',
  date: '2024-10-07',
  physicalCash: 840000,
  systemCash: 840000,
  variance: 0,
  totalSalesKg: 2840,
  totalSalesAmount: 865000,
  totalCollections: 720000,
  isLocked: false,
  lockedBy: 'Owner'
};

const INITIAL_EXPENSES: ExpenseItem[] = [
  {
    id: 'exp-1',
    expenseNumber: 'EXP-101',
    date: '2024-10-07',
    category: 'fuel',
    categoryName: 'Vehicle Diesel / Fuel',
    categoryUrduName: 'گاڑی پیٹرول و ڈیزل خرچ',
    amount: 4500,
    paymentMode: 'cash',
    vehicleId: 'veh-1',
    description: 'Diesel for Toyota Dala LES-4412 morning trip',
    descriptionUrdu: 'ٹویوٹا ڈالا LES-4412 مارننگ سپلائی ڈیزل',
    paidTo: 'PSO Pump Shadman',
    createdBy: 'Muhammad Tariq',
    createdAt: '2024-10-07T06:30:00Z'
  },
  {
    id: 'exp-2',
    expenseNumber: 'EXP-102',
    date: '2024-10-07',
    category: 'labor',
    categoryName: 'Unloading & Crate Labor',
    categoryUrduName: 'کریٹ ان لوڈنگ و ڈیلیوری مزدوری',
    amount: 6000,
    paymentMode: 'cash',
    description: 'Daily market loading labor wages for 2 workers',
    descriptionUrdu: 'دو لیبر ورکرز کی روزانہ اجرت برائے لوڈنگ',
    paidTo: 'Babu Lal & Team',
    createdBy: 'Zahid Hussain',
    createdAt: '2024-10-07T12:00:00Z'
  },
  {
    id: 'exp-3',
    expenseNumber: 'EXP-103',
    date: '2024-10-07',
    category: 'food_chai',
    categoryName: 'Staff Tea & Refreshment',
    categoryUrduName: 'اسٹاف چائے، روٹی و ریفریشمنٹ',
    amount: 1500,
    paymentMode: 'cash',
    description: 'Daily staff chai & hotel lunch',
    descriptionUrdu: 'روزانہ اسٹاف چائے و دوپہر کھانا',
    paidTo: 'Bismillah Hotel',
    createdBy: 'Zahid Hussain',
    createdAt: '2024-10-07T14:00:00Z'
  },
  {
    id: 'exp-4',
    expenseNumber: 'EXP-104',
    date: '2024-10-06',
    category: 'repairs',
    categoryName: 'Crate Repair & Welding',
    categoryUrduName: 'مرغی کے پنجرے و کریٹ ویلڈنگ',
    amount: 2200,
    paymentMode: 'cash',
    description: 'Welding iron cage door latch',
    descriptionUrdu: 'لوہے کے ڈالا پنجرے کی مرمت و ویلڈنگ',
    paidTo: 'Akram Welder',
    createdBy: 'Zahid Hussain',
    createdAt: '2024-10-06T16:00:00Z'
  }
];

const INITIAL_RECEIPTS: ReceiptVoucher[] = [
  {
    id: 'rec-101',
    receiptNumber: 'REC-2401',
    receiptDate: '2024-10-06',
    partyId: 'cust-1',
    partyType: 'customer',
    amount: 15000,
    paymentMode: 'cash',
    collectedBy: 'منشی راشد (Munshi)',
    previousBalance: 19400,
    newBalance: 4400,
    notes: 'دوکان پر نقد وصولی / اگرائی',
    shareToken: 'tok-rec-1',
    createdAt: '2024-10-06T10:00:00Z'
  },
  {
    id: 'rec-102',
    receiptNumber: 'REC-2402',
    receiptDate: '2024-10-07',
    partyId: 'cust-2',
    partyType: 'customer',
    amount: 9000,
    paymentMode: 'cash',
    collectedBy: 'محمد طارق (Driver)',
    previousBalance: 15800,
    newBalance: 6800,
    notes: 'مارکیٹ سپلائی موقع پر اگرائی',
    shareToken: 'tok-rec-2',
    createdAt: '2024-10-07T08:35:00Z'
  },
  {
    id: 'rec-103',
    receiptNumber: 'REC-2403',
    receiptDate: '2024-10-07',
    partyId: 'cust-4',
    partyType: 'customer',
    amount: 12000,
    paymentMode: 'bank_transfer',
    bankName: 'Meezan Bank',
    refNo: 'TXN-984421',
    collectedBy: 'آن لائن ٹرانسفر',
    previousBalance: 44000,
    newBalance: 32000,
    notes: 'میزان بینک اکاؤنٹ ٹرانسفر',
    shareToken: 'tok-rec-3',
    createdAt: '2024-10-07T11:20:00Z'
  }
];

const INITIAL_GENERAL_ENTRIES: GeneralJournalEntry[] = [
  {
    id: 'gen-1',
    entryNumber: 'JV-201',
    entryDate: '2024-10-07',
    description: 'Special prompt payment discount given to Sami Khan',
    descriptionUrdu: 'سمی خان کو بروقت ادائیگی پر خصوصی رعایت / چھوٹ',
    debitAccountCode: '5030',
    debitAccountName: 'Discount Allowed (رعایت کھاتہ)',
    creditAccountCode: '1020',
    creditAccountName: 'Accounts Receivable (کسٹمر وصولیاں)',
    amount: 600,
    partyId: 'cust-1',
    partyName: 'Sami Khan Chicken Shop',
    refNo: 'DISC-01',
    createdBy: 'منشی / کیشئر',
    createdAt: '2024-10-07T09:00:00Z'
  },
  {
    id: 'gen-2',
    entryNumber: 'JV-202',
    entryDate: '2024-10-07',
    description: 'Cash deposit from shop safe to Meezan Bank Current Account',
    descriptionUrdu: 'دکان گلہ سے نقد رقم میزان بینک کرنٹ اکاؤنٹ میں جمع کروائی',
    debitAccountCode: '1011',
    debitAccountName: 'Bank Current Account (بینک اکاؤنٹ)',
    creditAccountCode: '1010',
    creditAccountName: 'Cash in Hand (نقد روکڑ گلہ)',
    amount: 50000,
    refNo: 'DEP-8831',
    createdBy: 'مالک / ایڈمن',
    createdAt: '2024-10-07T12:00:00Z'
  },
  {
    id: 'gen-3',
    entryNumber: 'JV-203',
    entryDate: '2024-10-07',
    description: 'Transit bird mortality loss recorded for farm lot',
    descriptionUrdu: 'گاڑی راستے میں 6 مرغ اموات (مورٹیلٹی) نقصان ریکارڈ',
    debitAccountCode: '5020',
    debitAccountName: 'Mortality & Weight Loss (مرغ اموات نقصان)',
    creditAccountCode: '1030',
    creditAccountName: 'Live Bird Inventory (مرغ اسٹاک)',
    amount: 4200,
    refNo: 'MORT-12',
    createdBy: 'اسٹاک انچارج',
    createdAt: '2024-10-07T14:30:00Z'
  }
];

export interface AppState {
  currentRole: UserRole;
  language: 'en' | 'ur';
  todayMandiRate: number;
  /** Market date (YYYY-MM-DD) of the mandi rate in todayMandiRate, so the
   *  app can tell a fresh rate from a stale one. Set by fetchAll. */
  mandiRateDate?: string;
  /** Mandi rate history (latest ~90 rows from mandi_rates) for the Reports
   *  rate-history tab. Reference data: server wins on reconcile. */
  mandiRates: MandiRate[];
  parties: Party[];
  invoices: Invoice[];
  receipts: ReceiptVoucher[];
  ledgerEntries: LedgerEntry[];
  purchases: Purchase[];
  expenses: ExpenseItem[];
  generalEntries: GeneralJournalEntry[];
  orders: OrderItem[];
  vehicles: Vehicle[];
  trips: Trip[];
  inventory: InventoryItem[];
  accounts: AccountItem[];
  employees: Employee[];
  dayClosing: DayClosing;
  isOffline: boolean;
}

/** A truly empty state used after a Danger-zone wipe. All collections empty,
 *  all money KPIs zero — no seed/demo values. */
export function createBlankState(language: 'en' | 'ur' = 'ur'): AppState {
  return {
    currentRole: 'owner',
    language,
    todayMandiRate: 0,
    mandiRates: [],
    parties: [],
    invoices: [],
    receipts: [],
    ledgerEntries: [],
    purchases: [],
    expenses: [],
    generalEntries: [],
    orders: [],
    vehicles: [],
    trips: [],
    inventory: [],
    accounts: [],
    employees: [],
    dayClosing: {
      id: `close-${new Date().toISOString().split('T')[0]}`,
      date: new Date().toISOString().split('T')[0],
      physicalCash: 0,
      systemCash: 0,
      variance: 0,
      totalSalesKg: 0,
      totalSalesAmount: 0,
      totalCollections: 0,
      isLocked: false,
      lockedBy: '',
    },
    isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  };
}

/**
 * Seed/demo ids (non-UUID): the only ids a first-run or legacy demo state can
 * hold. Real records are UUIDs (see withUuid in lib/remote); the one
 * intentional exception is local-only opening ledger rows (`led-open-…`),
 * which this must never touch.
 */
export function isSeedId(id: string): boolean {
  if (typeof id !== 'string' || id.length === 0) return false;
  if (id.startsWith('led-open-')) return false;
  return /^(cust|supp|inv-item|inv|led-supp|led|rec|exp|gen|ord|veh|trip|emp)-\d+$/.test(id);
}

function scrubSeedRows<T extends { id: string }>(rows: unknown): T[] {
  if (!Array.isArray(rows)) return [];
  return (rows as T[]).filter(
    (r) =>
      r &&
      (typeof r.id !== 'string' ||
        !isSeedId(r.id) ||
        // The LIVE broiler stock row (code BR-LIVE) is real business data,
        // not seed data — but its seed id 'inv-item-1' matches isSeedId,
        // which used to drop it on every load and zero the stock.
        (r as { code?: unknown }).code === 'BR-LIVE')
  );
}

/** Seed chart-of-accounts rows, keyed by code — scrubbed only on an exact code+name+balance match. */
const SEED_ACCOUNTS_BY_CODE = new Map(INITIAL_ACCOUNTS.map((a) => [a.code, a]));

function scrubSeedAccounts(rows: unknown): AccountItem[] {
  if (!Array.isArray(rows)) return [];
  return (rows as AccountItem[]).filter((a) => {
    if (!a) return false;
    if (typeof a.code !== 'string') return true;
    const seed = SEED_ACCOUNTS_BY_CODE.get(a.code);
    return !(seed && seed.name === a.name && seed.balance === a.balance);
  });
}

/**
 * Explicit demo seed — used ONLY by Settings "Reset to Demo Seed".
 * First-run / empty storage must never load this (see loadSavedState).
 */
export function loadSeedState(): AppState {
  return {
    currentRole: 'owner',
    language: 'ur',
    todayMandiRate: 12000,
    mandiRates: [],
    parties: INITIAL_PARTIES,
    invoices: INITIAL_INVOICES,
    receipts: INITIAL_RECEIPTS,
    ledgerEntries: INITIAL_LEDGER_ENTRIES,
    purchases: [],
    expenses: INITIAL_EXPENSES,
    generalEntries: INITIAL_GENERAL_ENTRIES,
    orders: INITIAL_ORDERS,
    vehicles: INITIAL_VEHICLES,
    trips: INITIAL_TRIPS,
    inventory: INITIAL_INVENTORY,
    accounts: INITIAL_ACCOUNTS,
    employees: INITIAL_EMPLOYEES,
    dayClosing: INITIAL_DAY_CLOSING,
    isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  };
}

export function loadSavedState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Trust what was saved — even empty arrays. Only fall back to seed
      // values for keys that are entirely missing (old saves).
      // Normalize invoices saved before extra charges existed.
      const savedInvoices = (parsed.invoices ?? []) as Invoice[];
      const invoices = scrubSeedRows<Invoice>(
        savedInvoices.map((inv) => ({
          ...inv,
          charges: Array.isArray(inv.charges) ? inv.charges : [],
          chargesTotal:
            typeof inv.chargesTotal === 'number'
              ? inv.chargesTotal
              : (Array.isArray(inv.charges) ? inv.charges : []).reduce(
                  (s: number, c: { amount?: number }) => s + (c.amount || 0),
                  0
                ),
        }))
      );
      // Demo seed rows that got saved as local state (first run on a fresh
      // browser, or a pre-fix wipe) are scrubbed out: the server re-supplies
      // the real data on login, and seed rows never sync so nothing real is
      // lost. Opening ledger rows (led-open-…) are local-only by design and
      // are kept.
      const countRows = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
      const parties = scrubSeedRows<Party>(parsed.parties ?? []);
      const receipts = scrubSeedRows<ReceiptVoucher>(parsed.receipts ?? []);
      const ledgerEntries = scrubSeedRows<LedgerEntry>(parsed.ledgerEntries ?? []);
      const purchases = scrubSeedRows<Purchase>(parsed.purchases ?? []);
      const expenses = scrubSeedRows<ExpenseItem>(parsed.expenses ?? []);
      const generalEntries = scrubSeedRows<GeneralJournalEntry>(parsed.generalEntries ?? []);
      const orders = scrubSeedRows<OrderItem>(parsed.orders ?? []);
      const vehicles = scrubSeedRows<Vehicle>(parsed.vehicles ?? []);
      const trips = scrubSeedRows<Trip>(parsed.trips ?? []);
      const inventory = scrubSeedRows<InventoryItem>(parsed.inventory ?? []);
      const employees = scrubSeedRows<Employee>(parsed.employees ?? []);
      const beforeCount =
        countRows(parsed.parties) +
        countRows(savedInvoices) +
        countRows(parsed.receipts) +
        countRows(parsed.ledgerEntries) +
        countRows(parsed.purchases) +
        countRows(parsed.expenses) +
        countRows(parsed.generalEntries) +
        countRows(parsed.orders) +
        countRows(parsed.vehicles) +
        countRows(parsed.trips) +
        countRows(parsed.inventory) +
        countRows(parsed.employees);
      const afterCount =
        parties.length +
        invoices.length +
        receipts.length +
        ledgerEntries.length +
        purchases.length +
        expenses.length +
        generalEntries.length +
        orders.length +
        vehicles.length +
        trips.length +
        inventory.length +
        employees.length;
      // Only scrub chart-of-accounts rows when the saved state is proven
      // seed-contaminated: account codes are shared with real accounts, so
      // the triple (code+name+balance) match is applied on top of that.
      const accounts =
        afterCount < beforeCount
          ? scrubSeedAccounts(parsed.accounts ?? [])
          : ((parsed.accounts ?? []) as AccountItem[]);
      // The seed's demo mandi rate (12000) is not a row, so the scrub above
      // never touches it: reset it too when contamination is proven, or the
      // dashboard keeps showing the demo rate until a refresh lands.
      const todayMandiRate =
        afterCount < beforeCount && parsed.todayMandiRate === 12000
          ? 0
          : (parsed.todayMandiRate ?? 0);
      // The seed day-closing (id 'close-1', 2024-10-07, Rs 840,000 cash) is
      // not a real closing: drop it so the dashboard never shows demo money.
      const dayClosing =
        parsed.dayClosing && parsed.dayClosing.id !== 'close-1'
          ? (parsed.dayClosing as DayClosing)
          : createBlankState().dayClosing;
      return {
        currentRole: parsed.currentRole ?? 'owner',
        language: parsed.language ?? 'ur',
        todayMandiRate,
        mandiRateDate: typeof parsed.mandiRateDate === 'string' ? parsed.mandiRateDate : undefined,
        mandiRates: Array.isArray(parsed.mandiRates) ? (parsed.mandiRates as MandiRate[]) : [],
        parties,
        invoices,
        receipts,
        ledgerEntries,
        purchases,
        expenses,
        generalEntries,
        orders,
        vehicles,
        trips,
        inventory,
        accounts,
        employees,
        dayClosing,
        isOffline: !navigator.onLine
      };
    }
  } catch (err) {
    console.error('Error loading stored ERP data:', err);
  }

  // No saved state (or corrupt): start BLANK. Demo data must never appear
  // uninvited — the old code returned the full seed dataset here, which is
  // how a fresh mobile browser ended up showing demo parties, invoices and
  // Rs 840,000 cash alongside real data.
  return createBlankState();
}

export function saveStateToStorage(state: AppState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.error('Storage quota exceeded or error saving:', e);
  }
}

