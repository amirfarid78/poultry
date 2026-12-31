import React, { useState, useEffect, useCallback } from 'react';
import { AppState } from '../../services/store';
import { useAuth } from '../../context/AuthContext';
import { useBusiness } from '../../context/BusinessContext';
import { NAWAZ_LOGO_DATA_URL } from '../../assets/logo';
import {
  cleanAllDataAndResetLocal,
  remapStateIds,
  restoreBackupReplace,
} from '../../lib/dataManagement';
import {
  buildBackup,
  validateBackup,
  backupFilename,
  nextAutoBackupAt,
  LAST_BACKUP_KEY,
  type BackupFile,
  type StoredBackupMeta,
} from '../../utils/backup';
import {
  listStoredBackups,
  getStoredBackupJson,
  deleteStoredBackup,
  setStoredBackupKeep,
  saveStoredBackup,
  pruneOldBackups,
  autoBackupEnabled,
  setAutoBackupEnabled,
  lastAutoBackupAt,
  backupStorageWarning,
} from '../../lib/backupStore';
import { loadReminders } from '../../utils/reminders';
import { loadPartySequence } from '../../lib/partySequence';
import { supabase } from '../../lib/supabase';
import { 
  exportInvoicesToCSV, 
  exportCustomersToCSV, 
  exportExpensesToCSV, 
  exportInventoryToCSV,
  exportDailyUgrahiToCSV,
  exportRoznamchaToCSV,
} from '../../utils/exportImport';
import { 
  Settings, 
  Download, 
  Upload, 
  RotateCcw, 
  CheckCircle, 
  FileSpreadsheet, 
  Laptop, 
  Sparkles, 
  Store, 
  ArrowRight,
  ShieldCheck,
  Smartphone,
  HardDrive,
  AlertTriangle,
  Trash2,
  Building2,
  Pencil,
  ImagePlus,
  Phone,
  MapPin,
  Users
} from 'lucide-react';
import { UserManagement } from './UserManagement';

/** Resize an uploaded image to a max dimension and return a PNG data URL. */
function fileToResizedDataUrl(file: File, maxDim = 800): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas not supported'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

interface SettingsViewProps {
  appState: AppState;
  language: 'en' | 'ur';
  onResetSeedData: () => void;
  onImportState: (state: AppState) => void;
  onQuickSetup?: (config: {
    shopNameUrdu: string;
    shopNameEn: string;
    ownerName: string;
    city: string;
    openingCash: number;
    mandiRate: number;
    startingStockKg: number;
  }) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  appState,
  language,
  onResetSeedData,
  onImportState,
  onQuickSetup
}) => {
  const isUrdu = language === 'ur';
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeError, setNoticeError] = useState(false);
  const { role, profile, session } = useAuth();
  const currentUserId = profile?.id ?? null;
  const { settings: biz, save: saveBiz, saving: savingBiz } = useBusiness();
  const isOwner = role === 'owner';

  // Business profile editor state
  const [editingBiz, setEditingBiz] = useState(false);
  const [bizNameEn, setBizNameEn] = useState('');
  const [bizNameUr, setBizNameUr] = useState('');
  const [bizTagline, setBizTagline] = useState('');
  const [bizPhone, setBizPhone] = useState('');
  const [bizAddress, setBizAddress] = useState('');
  const [bizCity, setBizCity] = useState('');
  const [bizLogoUrl, setBizLogoUrl] = useState('');
  const [logoUploading, setLogoUploading] = useState(false);

  const startEditingBiz = () => {
    setBizNameEn(biz.nameEn);
    setBizNameUr(biz.nameUr);
    setBizTagline(biz.tagline);
    setBizPhone(biz.phone);
    setBizAddress(biz.address);
    setBizCity(biz.city);
    setBizLogoUrl(biz.logoUrl);
    setEditingBiz(true);
  };

  const handleLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showNotice(isUrdu ? 'صرف تصویری فائل منتخب کریں' : 'Please choose an image file', true);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showNotice(isUrdu ? 'لوگو 5MB سے چھوٹا ہونا چاہیے' : 'Logo must be under 5MB', true);
      return;
    }
    setLogoUploading(true);
    try {
      const dataUrl = await fileToResizedDataUrl(file, 800);
      setBizLogoUrl(dataUrl);
    } catch (err: any) {
      showNotice(isUrdu ? `لوگو اپلوڈ ناکام: ${err?.message}` : `Logo upload failed: ${err?.message}`, true);
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveBiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizNameEn.trim()) {
      showNotice(isUrdu ? 'کاروبار کا انگریزی نام ضروری ہے' : 'Business name (English) is required', true);
      return;
    }
    try {
      await saveBiz({
        nameEn: bizNameEn.trim(),
        nameUr: bizNameUr.trim(),
        tagline: bizTagline.trim(),
        phone: bizPhone.trim(),
        address: bizAddress.trim(),
        city: bizCity.trim(),
        logoUrl: bizLogoUrl || NAWAZ_LOGO_DATA_URL,
      });
      setEditingBiz(false);
      showNotice(isUrdu ? 'کاروباری معلومات محفوظ ہو گئیں!' : 'Business profile saved!');
    } catch (err: any) {
      showNotice(isUrdu ? `محفوظ کرنے میں ناکامی: ${err?.message}` : `Save failed: ${err?.message}`, true);
    }
  };

  // Danger zone state (owner only)
  const [deleteConfirm, setDeleteConfirm] = useState('');
  // Reset-to-demo-seed confirmation (same DELETE-typing pattern as Danger Zone)
  const [resetConfirm, setResetConfirm] = useState('');
  const [cleaning, setCleaning] = useState(false);

  // Backup / restore state
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => {
    try { return localStorage.getItem(LAST_BACKUP_KEY); } catch { return null; }
  });
  const [backupInfo, setBackupInfo] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<BackupFile | null>(null);
  const [restorePassword, setRestorePassword] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<string | null>(null);

  // Stored (auto + manual) backups on this device
  const [storedBackups, setStoredBackups] = useState<StoredBackupMeta[]>([]);
  const [autoBackupOn, setAutoBackupOn] = useState<boolean>(() => autoBackupEnabled());
  const [lastAutoAt, setLastAutoAt] = useState<string | null>(() => lastAutoBackupAt());
  const [storageWarning, setStorageWarning] = useState<string | null>(() => backupStorageWarning());

  const refreshStoredBackups = useCallback(async () => {
    await pruneOldBackups().catch(() => 0); // 30-day retention on Settings open
    setStoredBackups(await listStoredBackups());
    setLastAutoAt(lastAutoBackupAt());
    setStorageWarning(backupStorageWarning());
  }, []);

  useEffect(() => {
    if (isOwner) void refreshStoredBackups();
  }, [isOwner, refreshStoredBackups]);

  // Invoice live/voided breakdown (POS lists live only; this screen used to
  // show a single total, which looked like a different count).
  const liveInvoiceCount = appState.invoices.filter((i) => !i.isVoid).length;
  const voidedInvoiceCount = appState.invoices.length - liveInvoiceCount;
  const customerCount = appState.parties.filter((p) => p.partyType === 'customer').length;
  const supplierCount = appState.parties.filter((p) => p.partyType === 'supplier').length;

  // Quick Setup Wizard State — prefilled from the CURRENT business settings
  // when the modal opens (see openQuickSetupModal); cash/rate/stock start at 0.
  const [showQuickSetupModal, setShowQuickSetupModal] = useState(false);
  const [wizardShopNameUrdu, setWizardShopNameUrdu] = useState('');
  const [wizardShopNameEn, setWizardShopNameEn] = useState('');
  const [wizardCity, setWizardCity] = useState('Lahore');
  const [wizardCash, setWizardCash] = useState<number>(0);
  const [wizardRate, setWizardRate] = useState<number>(0);
  const [wizardStock, setWizardStock] = useState<number>(0);

  // Prefill the wizard from current settings (not hardcoded names/values).
  const openQuickSetupModal = () => {
    setWizardShopNameUrdu(biz.nameUr);
    setWizardShopNameEn(biz.nameEn);
    setWizardCity(biz.city || 'Lahore');
    setWizardCash(0);
    setWizardRate(0);
    setWizardStock(0);
    setShowQuickSetupModal(true);
  };

  const handleApplyQuickSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    // Save the shop details back to the business profile (the wizard used to
    // discard them — App only applied rate/cash/stock). BusinessSettings has
    // no ownerName field, so none is collected or saved.
    try {
      await saveBiz({
        nameUr: wizardShopNameUrdu.trim(),
        nameEn: wizardShopNameEn.trim(),
        city: wizardCity.trim(),
      });
    } catch (err: any) {
      showNotice(isUrdu ? `کاروباری نام محفوظ نہ ہو سکا: ${err?.message || err}` : `Could not save business name: ${err?.message || err}`, true);
      return;
    }
    if (onQuickSetup) {
      onQuickSetup({
        shopNameUrdu: wizardShopNameUrdu,
        shopNameEn: wizardShopNameEn,
        ownerName: '',
        city: wizardCity,
        openingCash: wizardCash,
        mandiRate: wizardRate,
        startingStockKg: wizardStock
      });
      setShowQuickSetupModal(false);
      setNotice(isUrdu ? 'دکان کی تفصیلات، کیش، ریٹ اور اسٹاک موجودہ ڈیٹا پر سیٹ ہو گئے!' : 'Shop details, cash, rate and stock applied to the current data!');
      setTimeout(() => setNotice(null), 5000);
    }
  };

  const showNotice = (msg: string, isErr = false, ms = 6000) => {
    setNotice(msg);
    setNoticeError(isErr);
    setTimeout(() => {
      setNotice(null);
      setNoticeError(false);
    }, ms);
  };

  const makeBackupFile = (): { file: File; backup: BackupFile } => {
    const backup = buildBackup(appState, {
      exportedBy: session?.user?.email ?? null,
      reminders: loadReminders(),
      partySequence: loadPartySequence(),
    });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    return { file: new File([blob], backupFilename(), { type: 'application/json' }), backup };
  };

  const downloadBackup = (file: File) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCreateBackup = async (share: boolean) => {
    const { file, backup } = makeBackupFile();
    const c = backup.metadata.counts;
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    if (share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: file.name });
      } catch {
        downloadBackup(file); // share cancelled/failed — still save the file
      }
    } else {
      downloadBackup(file);
    }
    try { localStorage.setItem(LAST_BACKUP_KEY, backup.metadata.exportedAt); } catch { /* ignore */ }
    setLastBackupAt(backup.metadata.exportedAt);
    // Also keep this manual backup in the on-device list (download above is
    // the copy that leaves the phone; the list copy enables 1-tap restore).
    const json = JSON.stringify(backup);
    const stored = await saveStoredBackup({
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: backup.metadata.exportedAt,
      type: 'manual',
      keep: true,
      size: new Blob([json]).size,
      counts: c,
      filename: file.name,
    }, json);
    if (!stored.ok && stored.warning) showNotice(stored.warning, true, 9000);
    void refreshStoredBackups();
    setBackupInfo(isUrdu
      ? `بیک اپ تیار: ${file.name} (${sizeKb} KB) — پارٹیاں ${c.parties}، بل ${c.invoices}، وصولیاں ${c.receipts}، خریداری ${c.purchases}، یاددہانیاں ${c.reminders}۔`
      : `Backup ready: ${file.name} (${sizeKb} KB) — parties ${c.parties}, invoices ${c.invoices}, receipts ${c.receipts}, purchases ${c.purchases}, reminders ${c.reminders}.`);
  };

  const storedBackupFile = async (meta: StoredBackupMeta): Promise<File | null> => {
    const json = await getStoredBackupJson(meta.id);
    if (!json) {
      showNotice(isUrdu ? 'یہ بیک اپ فون میں نہیں ملا — شاید حذف ہو چکا ہے۔' : 'Backup not found on this device.', true);
      void refreshStoredBackups();
      return null;
    }
    return new File([json], meta.filename, { type: 'application/json' });
  };

  const handleStoredDownload = async (meta: StoredBackupMeta) => {
    const file = await storedBackupFile(meta);
    if (file) downloadBackup(file);
  };

  const handleStoredShare = async (meta: StoredBackupMeta) => {
    const file = await storedBackupFile(meta);
    if (!file) return;
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: file.name }); return; } catch { /* fall through */ }
    }
    downloadBackup(file);
  };

  // Restore from the stored list goes through the SAME preview + password
  // gate as a file restore — no shortcut.
  const handleStoredRestore = async (meta: StoredBackupMeta) => {
    const json = await getStoredBackupJson(meta.id);
    if (!json) {
      showNotice(isUrdu ? 'یہ بیک اپ فون میں نہیں ملا — شاید حذف ہو چکا ہے۔' : 'Backup not found on this device.', true);
      void refreshStoredBackups();
      return;
    }
    const res = validateBackup(json);
    if (!res.ok) {
      showNotice(res.error, true);
      return;
    }
    setRestorePassword('');
    setPendingRestore(res.backup);
  };

  const handleStoredDelete = async (meta: StoredBackupMeta) => {
    if (!confirm(isUrdu
      ? `یہ بیک اپ حذف کر دیں؟ (${new Date(meta.createdAt).toLocaleString('ur-PK')})`
      : `Delete this backup? (${new Date(meta.createdAt).toLocaleString('en-GB')})`)) return;
    await deleteStoredBackup(meta.id);
    void refreshStoredBackups();
  };

  const handleToggleKeep = async (meta: StoredBackupMeta) => {
    await setStoredBackupKeep(meta.id, !meta.keep);
    void refreshStoredBackups();
  };

  const handleToggleAutoBackup = () => {
    const next = !autoBackupOn;
    setAutoBackupEnabled(next);
    setAutoBackupOn(next);
    showNotice(next
      ? (isUrdu ? 'خودکار بیک اپ آن ہو گیا — ایپ کھلنے پر ہر 24 گھنٹے بعد بیک اپ بنے گا۔' : 'Auto-backup on — a backup is made on app open every 24 hours.')
      : (isUrdu ? 'خودکار بیک اپ بند کر دیا گیا۔' : 'Auto-backup turned off.'));
  };

  const handleRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const res = validateBackup(event.target?.result as string);
      if (!res.ok) {
        showNotice(res.error, true);
        return;
      }
      setRestorePassword('');
      setPendingRestore(res.backup);
    };
    reader.readAsText(file);
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore || restoring) return;
    const email = session?.user?.email;
    if (!email) {
      showNotice(isUrdu ? 'لاگ ان سیشن نہیں ملا — دوبارہ لاگ ان کریں۔' : 'No login session found.', true);
      return;
    }
    if (!restorePassword) {
      showNotice(isUrdu ? 'بحالی کے لیے سافٹ ویئر کا پاس ورڈ لکھیں۔' : 'Enter the software password to restore.', true);
      return;
    }
    setRestoring(true);
    try {
      // Password gate: re-authenticate the current user; never stored.
      const { error: authError } = await supabase.auth.signInWithPassword({
        email,
        password: restorePassword,
      });
      if (authError) {
        showNotice(isUrdu ? 'پاس ورڈ غلط ہے — بحالی روک دی گئی، ڈیٹا ویسا کا ویسا ہے۔' : 'Wrong password — restore aborted, data unchanged.', true);
        return;
      }
      // Safety backup of CURRENT data before anything is replaced.
      const safety = makeBackupFile();
      downloadBackup(new File([safety.file], `safety-before-restore-${safety.file.name}`, { type: 'application/json' }));
      showNotice(isUrdu
        ? 'بحالی سے پہلے موجودہ ڈیٹا کا حفاظتی بیک اپ ڈاؤن لوڈ ہو گیا ہے۔'
        : 'Safety backup of current data downloaded before restore.', false, 8000);

      const backup = pendingRestore;
      const result = await restoreBackupReplace(backup, (queued, total) => {
        setRestoreProgress(isUrdu
          ? `بحالی جاری ہے… ${queued} / ${total} ریکارڈ سنک قطار میں`
          : `Restoring… ${queued} / ${total} records queued`);
      });
      // Instant local view = restored data; sync engine pushes to server.
      onImportState(remapStateIds(backup.data).state);
      setPendingRestore(null);
      setRestorePassword('');
      setRestoreProgress(null);
      showNotice(isUrdu
        ? `بحالی مکمل! ${result.queued} ریکارڈ سنک قطار میں ہیں — سنک مکمل ہونے تک ایپ بند نہ کریں۔ وائڈ دستاویزات ${result.skippedVoid} شامل نہیں (ان کا حساب صفر تھا)۔`
        : `Restore complete! ${result.queued} records queued for sync — keep the app open until sync finishes. ${result.skippedVoid} voided documents skipped (zero net effect).`, false, 12000);
    } catch (err: any) {
      setRestoreProgress(null);
      showNotice(isUrdu
        ? `بحالی ناکام: ${err?.message || err} — حفاظتی بیک اپ سے واپس بحال کر سکتے ہیں۔`
        : `Restore failed: ${err?.message || err} — you can restore back from the safety backup.`, true, 12000);
    } finally {
      setRestoring(false);
    }
  };

  const handleCleanAllData = async () => {
    if (deleteConfirm.trim().toUpperCase() !== 'DELETE') return;
    if (!confirm(isUrdu
      ? 'آخری تنبیہ: تمام کاروباری ڈیٹا مستقل طور پر حذف ہو جائے گا۔ جاری رکھیں؟'
      : 'FINAL WARNING: All business data will be permanently deleted. Continue?')) {
      return;
    }
    setCleaning(true);
    try {
      await cleanAllDataAndResetLocal();
      // reload happens inside cleanAllDataAndResetLocal
    } catch (err: any) {
      setCleaning(false);
      showNotice(
        isUrdu ? `ڈیٹا صاف کرنے میں ناکامی: ${err?.message || err}` : `Clean failed: ${err?.message || err}`,
        true
      );
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Top Banner */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900 flex items-center gap-2">
            <Settings className="w-6 h-6 text-emerald-600" />
            <span>{isUrdu ? 'ون کلک سیٹ اپ و مکمل ایکسپورٹ سنٹر' : 'One-Click Setup, Export & Migration Center'}</span>
          </h2>
          <p className="text-xs text-slate-500">
            {isUrdu 
              ? 'مکمل سافٹ ویئر کسی بھی کمپیوٹر، لیپ ٹاپ یا موبائل پر فوری سیٹ اپ، بیک اپ اور ایکسل برآمد کرنے کے لیے تیار ہے' 
              : 'Export-ready standalone architecture: 1-click new shop setup, full JSON backup, CSV exports, and offline deployment.'}
          </p>
        </div>

        <button
          onClick={openQuickSetupModal}
          className="flex items-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white px-4 py-2.5 rounded-xl text-xs font-black shadow-lg transition"
        >
          <Sparkles className="w-4 h-4" />
          <span>{isUrdu ? 'نیا کاروبار ون کلک سیٹ اپ کریں' : '1-Click New Shop Setup'}</span>
        </button>
      </div>

      {notice && (
        <div className={`p-3 text-white rounded-xl text-xs font-bold flex items-center gap-2 animate-in fade-in shadow-md ${noticeError ? 'bg-red-600' : 'bg-emerald-600'}`}>
          {noticeError ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
          <span>{notice}</span>
        </div>
      )}

      {/* BUSINESS PROFILE */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-amber-600" />
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                {isUrdu ? 'کاروباری پروفائل' : 'Business Profile'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isUrdu
                  ? 'یہ نام، لوگو اور رابطہ بل، رسید اور واٹس ایپ پیغامات پر نظر آئے گا'
                  : 'Name, logo & contact shown on invoices, receipts and WhatsApp shares'}
              </p>
            </div>
          </div>
          {isOwner && !editingBiz && (
            <button
              onClick={startEditingBiz}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 transition shadow-sm"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{isUrdu ? 'تبدیل کریں' : 'Edit'}</span>
            </button>
          )}
        </div>

        {!editingBiz ? (
          <div className="flex flex-col sm:flex-row items-start gap-5">
            <div className="w-28 h-28 rounded-2xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0 shadow-sm">
              <img src={biz.logoUrl} alt={biz.nameEn} className="w-full h-full object-contain p-1" />
            </div>
            <div className="space-y-1.5 text-sm">
              <h4 className="text-lg font-black text-slate-900">{biz.nameEn}</h4>
              {biz.nameUr && <p className="font-urdu text-base text-slate-700">{biz.nameUr}</p>}
              {biz.tagline && <p className="text-xs text-amber-700 font-semibold tracking-wide">{biz.tagline}</p>}
              <div className="pt-1 space-y-1 text-xs text-slate-600">
                {biz.phone && (
                  <p className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    <span className="font-mono font-bold" dir="ltr">{biz.phone}</span>
                  </p>
                )}
                {(biz.address || biz.city) && (
                  <p className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    <span>{[biz.address, biz.city].filter(Boolean).join(', ')}</span>
                  </p>
                )}
              </div>
              {!isOwner && (
                <p className="text-[10px] text-slate-400 pt-1">
                  {isUrdu ? 'صرف مالک (owner) یہ معلومات تبدیل کر سکتا ہے' : 'Only the owner can edit this'}
                </p>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveBiz} className="space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row gap-4">
              <div className="shrink-0">
                <label className="block font-bold text-slate-700 mb-1">
                  {isUrdu ? 'کاروباری لوگو:' : 'Business Logo:'}
                </label>
                <div className="w-28 h-28 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 flex items-center justify-center overflow-hidden">
                  {bizLogoUrl ? (
                    <img src={bizLogoUrl} alt="logo preview" className="w-full h-full object-contain p-1" />
                  ) : (
                    <ImagePlus className="w-8 h-8 text-slate-300" />
                  )}
                </div>
                <label className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer transition">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{logoUploading ? (isUrdu ? 'اپلوڈ…' : 'Uploading…') : (isUrdu ? 'لوگو منتخب کریں' : 'Choose Logo')}</span>
                  <input type="file" accept="image/*" onChange={handleLogoFile} className="hidden" disabled={logoUploading} />
                </label>
                {bizLogoUrl && bizLogoUrl !== NAWAZ_LOGO_DATA_URL && (
                  <button
                    type="button"
                    onClick={() => setBizLogoUrl(NAWAZ_LOGO_DATA_URL)}
                    className="ml-2 text-[11px] font-bold text-amber-700 hover:text-amber-800 underline"
                  >
                    {isUrdu ? 'ڈیفالٹ لوگو بحال کریں' : 'Reset to default logo'}
                  </button>
                )}
              </div>
              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'کاروبار کا نام (انگریزی):' : 'Business Name (English):'}
                  </label>
                  <input
                    type="text"
                    value={bizNameEn}
                    onChange={(e) => setBizNameEn(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900"
                    placeholder="Nawaz Poultry"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'کاروبار کا نام (اردو):' : 'Business Name (Urdu):'}
                  </label>
                  <input
                    type="text"
                    value={bizNameUr}
                    onChange={(e) => setBizNameUr(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-urdu font-bold text-slate-900"
                    placeholder="نواز پولٹری"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'ٹیگ لائن:' : 'Tagline:'}
                  </label>
                  <input
                    type="text"
                    value={bizTagline}
                    onChange={(e) => setBizTagline(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900"
                    placeholder="Since 1995"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'فون نمبر:' : 'Phone Number:'}
                  </label>
                  <input
                    type="text"
                    value={bizPhone}
                    onChange={(e) => setBizPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900"
                    placeholder="0300-1234567"
                    dir="ltr"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'پتہ:' : 'Address:'}
                  </label>
                  <input
                    type="text"
                    value={bizAddress}
                    onChange={(e) => setBizAddress(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900"
                    placeholder={isUrdu ? 'دکان نمبر، بازار، علاقہ' : 'Shop #, Market, Area'}
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'شہر:' : 'City:'}
                  </label>
                  <input
                    type="text"
                    value={bizCity}
                    onChange={(e) => setBizCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900"
                    placeholder="Lahore"
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setEditingBiz(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                {isUrdu ? 'منسوخ' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={savingBiz}
                className="px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-xl shadow-md transition"
              >
                {savingBiz ? (isUrdu ? 'محفوظ ہو رہا ہے…' : 'Saving…') : (isUrdu ? 'محفوظ کریں' : 'Save Changes')}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* SECTION 1: ONE-CLICK QUICK ACTIONS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Full JSON Backup */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 flex flex-col justify-between">
          <div>
            <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700 w-fit mb-3">
              <Download className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-bold text-slate-900">
              {isUrdu ? 'مکمل بیک اپ بنائیں' : 'Create Full Backup'}
            </h4>
            <p className="text-[11px] text-slate-500 mt-1">
              {isUrdu
                ? 'تمام گاہک، سپلائر، بل، وصولیاں، خریداری، کھاتہ، اسٹاک، یاددہانیاں اور ترتیب نمبر — ایک فائل میں، تاریخ کے نام کے ساتھ۔'
                : 'All parties, invoices, receipts, purchases, khata, stock, reminders and route sequence — one dated file.'}
            </p>
            <p className="text-[11px] font-bold text-slate-600 mt-2">
              {isUrdu ? 'آخری بیک اپ: ' : 'Last backup: '}
              {lastBackupAt
                ? new Date(lastBackupAt).toLocaleDateString(isUrdu ? 'ur-PK' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
                : (isUrdu ? 'ابھی تک کوئی نہیں' : 'none yet')}
            </p>
            {backupInfo && <p className="text-[11px] text-emerald-700 font-bold mt-1">{backupInfo}</p>}
          </div>
          <div className="space-y-2">
            <button
              onClick={() => void handleCreateBackup(false)}
              disabled={!isOwner}
              className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition shadow-sm"
            >
              <Download className="w-4 h-4" />
              <span>{isUrdu ? 'مکمل بیک اپ بنائیں اور ڈاؤن لوڈ کریں' : 'Create & Download Backup'}</span>
            </button>
            <button
              onClick={() => void handleCreateBackup(true)}
              disabled={!isOwner}
              className="w-full py-2.5 px-3 rounded-xl bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 font-bold text-xs flex items-center justify-center gap-1.5 transition"
            >
              <span>{isUrdu ? 'واٹس ایپ / ڈرائیو پر بھیجیں' : 'Share to WhatsApp / Drive'}</span>
            </button>
            {!isOwner && (
              <p className="text-[10px] text-slate-400">{isUrdu ? 'بیک اپ صرف مالک (Owner) بنا سکتا ہے۔' : 'Only the owner can create a backup.'}</p>
            )}
          </div>
        </div>

        {/* Restore Backup */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 flex flex-col justify-between">
          <div>
            <div className="p-2.5 rounded-xl bg-blue-50 text-blue-700 w-fit mb-3">
              <Upload className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-bold text-slate-900">
              {isUrdu ? 'بیک اپ سے بحالی (Restore)' : 'Restore from Backup'}
            </h4>
            <p className="text-[11px] text-slate-500 mt-1">
              {isUrdu
                ? 'پرانا بیک اپ منتخب کریں — پہلے اس کی تاریخ اور تفصیل نظر آئے گی، پھر پاس ورڈ سے تصدیق کے بعد موجودہ ڈیٹا اس بیک اپ سے بدل جائے گا۔'
                : 'Pick an old backup — preview its date and contents first, then confirm with your password. Current data will be replaced.'}
            </p>
          </div>
          <label className={`w-full py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition shadow-sm ${!isOwner || restoring ? 'opacity-40 pointer-events-none' : 'cursor-pointer'}`}>
            <Upload className="w-4 h-4" />
            <span>{restoring ? (isUrdu ? 'بحالی جاری ہے…' : 'Restoring…') : (isUrdu ? 'بیک اپ فائل منتخب کریں' : 'Choose Backup File')}</span>
            <input type="file" accept=".json" onChange={handleRestoreFile} className="hidden" disabled={!isOwner || restoring} />
          </label>
          <p className="text-[10px] text-slate-400 -mt-1">
            {!isOwner
              ? (isUrdu ? 'بحالی صرف مالک (Owner) کر سکتا ہے۔' : 'Only the owner can restore.')
              : (isUrdu
                ? 'بحالی سے پہلے موجودہ ڈیٹا کا حفاظتی بیک اپ خودکار ڈاؤن لوڈ ہوگا۔'
                : 'A safety backup of current data downloads automatically before restore.')}
          </p>
          {restoreProgress && <p className="text-[11px] font-bold text-blue-700">{restoreProgress}</p>}
        </div>

        {/* Reset Demo Seed */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 flex flex-col justify-between">
          <div>
            <div className="p-2.5 rounded-xl bg-amber-50 text-amber-700 w-fit mb-3">
              <RotateCcw className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-bold text-slate-900">
              {isUrdu ? 'ریفرنس ڈیمو ڈیٹا ری سیٹ' : 'Reset to Demo Seed'}
            </h4>
            <p className="text-[11px] text-slate-500 mt-1">
              {isUrdu 
                ? 'سمی خان، حاجی اسلم، ملک برادرز اور منڈی کا اصل ریفرنس ڈیمو ڈیٹا دوبارہ لوڈ کریں۔' 
                : 'Reload verified demo records from reference images 1, 2 and 3.'}
            </p>
          </div>
          <label className="block text-[11px] font-bold text-slate-700 mb-1">
            {isUrdu ? 'تصدیق کے لیے DELETE لکھیں:' : 'Type DELETE to confirm:'}
          </label>
          <input
            type="text"
            value={resetConfirm}
            onChange={(e) => setResetConfirm(e.target.value)}
            placeholder="DELETE"
            className="w-full px-3 py-2 rounded-xl border border-amber-300 font-mono font-bold text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          <button
            onClick={() => {
              if (resetConfirm.trim().toUpperCase() !== 'DELETE') return;
              if (confirm(isUrdu ? 'کیا آپ تمام ڈیٹا کو ابتدائی تصدیق شدہ ڈیمو پر ری سیٹ کرنا چاہتے ہیں؟' : 'Reset all data to initial demo seed?')) {
                onResetSeedData();
                setResetConfirm('');
                setNotice(isUrdu ? 'ابتدائی ڈیمو ڈیٹا بحال ہو گیا!' : 'Initial demo seed data restored!');
                setTimeout(() => setNotice(null), 4000);
              }
            }}
            disabled={resetConfirm.trim().toUpperCase() !== 'DELETE'}
            className="w-full py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center justify-center gap-1.5 transition shadow-sm"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{isUrdu ? 'ڈیمو ری سیٹ کریں' : 'Reset to Demo'}</span>
          </button>
        </div>
      </div>

      {/* AUTO-BACKUP + STORED BACKUPS LIST (owner only) */}
      {isOwner && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
            <div className="flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  {isUrdu ? 'خودکار بیک اپ (ہر 24 گھنٹے)' : 'Auto-Backup (every 24 hours)'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {isUrdu
                    ? 'ایپ کھلنے پر خودکار بیک اپ بنتا ہے (بند ایپ میں پس منظر میں نہیں چلتا)۔ 30 دن سے پرانے خودکار بیک اپ خود حذف ہو جاتے ہیں تاکہ فون کی جگہ نہ بھرے۔'
                    : 'Made automatically when the app opens (nothing runs while the app is closed). Auto-backups older than 30 days are deleted automatically.'}
                </p>
              </div>
            </div>
            <button
              onClick={handleToggleAutoBackup}
              className={`px-4 py-2 rounded-xl text-xs font-black text-white transition shadow-sm ${autoBackupOn ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-400 hover:bg-slate-500'}`}
            >
              {autoBackupOn ? (isUrdu ? 'خودکار بیک اپ: آن' : 'Auto-backup: ON') : (isUrdu ? 'خودکار بیک اپ: بند' : 'Auto-backup: OFF')}
            </button>
          </div>

          <div className="text-[11px] text-slate-600 space-y-1">
            <p>
              <b>{isUrdu ? 'آخری خودکار بیک اپ: ' : 'Last auto-backup: '}</b>
              {lastAutoAt
                ? new Date(lastAutoAt).toLocaleString(isUrdu ? 'ur-PK' : 'en-GB')
                : (isUrdu ? 'ابھی تک کوئی نہیں — اگلی بار ایپ کھلنے پر بن جائے گا' : 'none yet — will be made next time the app opens')}
            </p>
            {autoBackupOn && lastAutoAt && (
              <p>
                <b>{isUrdu ? 'اگلا خودکار بیک اپ: ' : 'Next auto-backup: '}</b>
                {(() => {
                  const next = nextAutoBackupAt(lastAutoAt);
                  return next
                    ? new Date(next).toLocaleString(isUrdu ? 'ur-PK' : 'en-GB')
                    : (isUrdu ? 'ایپ کھلتے ہی بن جائے گا' : 'due — will be made when the app opens');
                })()}
              </p>
            )}
            <p>
              <b>{isUrdu ? 'محفوظ بیک اپ: ' : 'Stored backups: '}</b>
              {storedBackups.length}
              {' · '}
              {isUrdu ? 'کل جگہ: ' : 'Total size: '}
              {(storedBackups.reduce((s, b) => s + b.size, 0) / (1024 * 1024)).toFixed(2)} MB
            </p>
            {storageWarning && (
              <p className="font-bold text-red-700 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {storageWarning}
              </p>
            )}
          </div>

          {storedBackups.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              {isUrdu
                ? 'ابھی اس فون میں کوئی محفوظ بیک اپ نہیں۔ خودکار بیک اپ آن ہے تو ایپ کھلنے پر بن جائے گا، یا اوپر سے مکمل بیک اپ بنا لیں۔'
                : 'No stored backups on this device yet.'}
            </p>
          ) : (
            <div className="space-y-2">
              {storedBackups.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="flex-1 min-w-[180px]">
                    <p className="text-xs font-black text-slate-900">
                      {new Date(b.createdAt).toLocaleString(isUrdu ? 'ur-PK' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      <span className={`mx-2 px-2 py-0.5 rounded-full text-[10px] font-black ${b.type === 'auto' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'}`}>
                        {b.type === 'auto' ? (isUrdu ? 'خودکار' : 'Auto') : (isUrdu ? 'دستی' : 'Manual')}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {Math.max(1, Math.round(b.size / 1024))} KB
                      {' · '}{isUrdu ? `پارٹیاں ${b.counts.parties}، بل ${b.counts.invoices}، وصولیاں ${b.counts.receipts}، خریداری ${b.counts.purchases}` : `parties ${b.counts.parties}, invoices ${b.counts.invoices}, receipts ${b.counts.receipts}, purchases ${b.counts.purchases}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button onClick={() => void handleStoredDownload(b)} className="px-3 py-1.5 rounded-lg bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-50 font-bold text-[11px] transition">
                      {isUrdu ? 'ڈاؤن لوڈ' : 'Download'}
                    </button>
                    <button onClick={() => void handleStoredShare(b)} className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold text-[11px] transition">
                      {isUrdu ? 'بھیجیں' : 'Share'}
                    </button>
                    <button onClick={() => void handleStoredRestore(b)} disabled={restoring} className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-bold text-[11px] transition">
                      {isUrdu ? 'بحالی' : 'Restore'}
                    </button>
                    <button onClick={() => void handleToggleKeep(b)} className={`px-3 py-1.5 rounded-lg border font-bold text-[11px] transition ${b.keep ? 'bg-amber-100 border-amber-400 text-amber-900' : 'bg-white border-slate-300 text-slate-500 hover:bg-slate-100'}`}>
                      {b.keep ? (isUrdu ? 'محفوظ رکھیں ✓' : 'Keep ✓') : (isUrdu ? 'محفوظ رکھیں' : 'Keep')}
                    </button>
                    <button onClick={() => void handleStoredDelete(b)} className="px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-700 hover:bg-red-50 font-bold text-[11px] transition">
                      {isUrdu ? 'حذف' : 'Delete'}
                    </button>
                  </div>
                </div>
              ))}
              <p className="text-[10px] text-slate-400">
                {isUrdu
                  ? '"محفوظ رکھیں" والے بیک اپ 30 دن بعد بھی حذف نہیں ہوں گے۔ بحالی پر پاس ورڈ لازمی ہے، بالکل فائل والی بحالی کی طرح۔'
                  : 'Backups marked Keep are exempt from 30-day deletion. Restore always requires your password.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* RESTORE PREVIEW + PASSWORD GATE */}
      {pendingRestore && (
        <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-5 space-y-3">
          <h4 className="text-sm font-black text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5" />
            {isUrdu ? 'بحالی کی تصدیق کریں' : 'Confirm Restore'}
          </h4>
          <div className="text-xs text-slate-700 space-y-1">
            <p>
              <b>{isUrdu ? 'بیک اپ کی تاریخ: ' : 'Backup date: '}</b>
              {pendingRestore.metadata.exportedAt
                ? new Date(pendingRestore.metadata.exportedAt).toLocaleString(isUrdu ? 'ur-PK' : 'en-GB')
                : (isUrdu ? 'پرانی فائل — تاریخ درج نہیں' : 'legacy file — no date recorded')}
              {pendingRestore.metadata.exportedBy && (
                <span> · {pendingRestore.metadata.exportedBy}</span>
              )}
            </p>
            <p>
              {isUrdu
                ? `اس بیک اپ میں: پارٹیاں ${pendingRestore.metadata.counts.parties}، بل ${pendingRestore.metadata.counts.invoices}، وصولیاں ${pendingRestore.metadata.counts.receipts}، خریداری ${pendingRestore.metadata.counts.purchases}، اخراجات ${pendingRestore.metadata.counts.expenses}، جرنل ${pendingRestore.metadata.counts.generalEntries}، یاددہانیاں ${pendingRestore.metadata.counts.reminders}۔`
                : `Contents: parties ${pendingRestore.metadata.counts.parties}, invoices ${pendingRestore.metadata.counts.invoices}, receipts ${pendingRestore.metadata.counts.receipts}, purchases ${pendingRestore.metadata.counts.purchases}, expenses ${pendingRestore.metadata.counts.expenses}, journal ${pendingRestore.metadata.counts.generalEntries}, reminders ${pendingRestore.metadata.counts.reminders}.`}
            </p>
            <p className="font-bold text-red-700">
              {isUrdu
                ? 'انتباہ: موجودہ تمام ڈیٹا اس بیک اپ سے بدل جائے گا۔ بحالی سے پہلے موجودہ ڈیٹا کا حفاظتی بیک اپ خودکار ڈاؤن لوڈ ہوگا۔'
                : 'Warning: all current data will be replaced by this backup. A safety backup of current data downloads first.'}
            </p>
          </div>
          <label className="block text-xs font-bold text-slate-700">
            {isUrdu ? 'سافٹ ویئر کا پاس ورڈ لکھیں:' : 'Enter your software password:'}
          </label>
          <input
            type="password"
            value={restorePassword}
            onChange={(e) => setRestorePassword(e.target.value)}
            autoComplete="current-password"
            className="w-full max-w-sm px-3 py-2.5 rounded-xl border border-amber-300 font-bold text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
            placeholder="••••••••"
          />
          {restoreProgress && <p className="text-xs font-bold text-blue-700">{restoreProgress}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void handleConfirmRestore()}
              disabled={restoring || !restorePassword}
              className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white font-black text-xs shadow transition"
            >
              {restoring
                ? (isUrdu ? 'بحالی جاری ہے…' : 'Restoring…')
                : (isUrdu ? 'ہاں، اس بیک اپ سے بحال کریں' : 'Yes, restore this backup')}
            </button>
            <button
              onClick={() => { setPendingRestore(null); setRestorePassword(''); }}
              disabled={restoring}
              className="px-5 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-xs transition"
            >
              {isUrdu ? 'منسوخ کریں' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {/* SECTION 2: ONE-CLICK EXCEL / CSV EXPORTS */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center gap-2 border-b pb-3">
          <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              {isUrdu ? 'ایکسل و سی ایس وی برآمد کریں (Excel & CSV Exports)' : 'One-Click Excel / CSV Exports'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {isUrdu 
                ? 'مائیکروسافٹ ایکسل یا گوگل شیٹس میں کھاتہ، بلز اور اخراجات ایک کلک پر کھولیں' 
                : 'Export formatted spreadsheets compatible with Microsoft Excel & Google Sheets'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <button
            onClick={() => exportInvoicesToCSV(appState)}
            className="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 transition text-left flex flex-col justify-between h-24"
          >
            <span className="font-bold text-slate-800">{isUrdu ? 'فروخت بل انوائسز' : 'Sales Invoices'}</span>
            <span className="text-[10px] text-slate-500">{liveInvoiceCount} {isUrdu ? 'زندہ' : 'live'} · {voidedInvoiceCount} {isUrdu ? 'وائڈ' : 'voided'} ({appState.invoices.length} {isUrdu ? 'کل' : 'total'})</span>
            <span className="text-emerald-700 font-bold flex items-center gap-1 text-[11px]">
              <Download className="w-3 h-3" />
              <span>{isUrdu ? 'ڈاؤنلوڈ CSV' : 'Export CSV'}</span>
            </span>
          </button>

          <button
            onClick={() => exportCustomersToCSV(appState)}
            className="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 transition text-left flex flex-col justify-between h-24"
          >
            <span className="font-bold text-slate-800">{isUrdu ? 'پارٹیاں (گاہک + سپلائر)' : 'Parties (customers + suppliers)'}</span>
            <span className="text-[10px] text-slate-500">{customerCount} {isUrdu ? 'گاہک' : 'customers'} · {supplierCount} {isUrdu ? 'سپلائر' : 'suppliers'} ({appState.parties.length} {isUrdu ? 'کل' : 'total'})</span>
            <span className="text-emerald-700 font-bold flex items-center gap-1 text-[11px]">
              <Download className="w-3 h-3" />
              <span>{isUrdu ? 'ڈاؤنلوڈ CSV' : 'Export CSV'}</span>
            </span>
          </button>

          <button
            onClick={() => exportExpensesToCSV(appState)}
            className="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 transition text-left flex flex-col justify-between h-24"
          >
            <span className="font-bold text-slate-800">{isUrdu ? 'اخراجات رجسٹر' : 'Expenses Sheet'}</span>
            <span className="text-[10px] text-slate-500">{appState.expenses.length} {isUrdu ? 'اخراجات' : 'records'}</span>
            <span className="text-emerald-700 font-bold flex items-center gap-1 text-[11px]">
              <Download className="w-3 h-3" />
              <span>{isUrdu ? 'ڈاؤنلوڈ CSV' : 'Export CSV'}</span>
            </span>
          </button>

          <button
            onClick={() => exportInventoryToCSV(appState)}
            className="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 transition text-left flex flex-col justify-between h-24"
          >
            <span className="font-bold text-slate-800">{isUrdu ? 'مرغ اسٹاک انوینٹری' : 'Live Birds Stock'}</span>
            <span className="text-[10px] text-slate-500">{appState.inventory.length} {isUrdu ? 'آئٹمز' : 'items'}</span>
            <span className="text-emerald-700 font-bold flex items-center gap-1 text-[11px]">
              <Download className="w-3 h-3" />
              <span>{isUrdu ? 'ڈاؤنلوڈ CSV' : 'Export CSV'}</span>
            </span>
          </button>

          <button
            onClick={() => exportDailyUgrahiToCSV(appState)}
            className="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 transition text-left flex flex-col justify-between h-24"
          >
            <span className="font-bold text-slate-800">{isUrdu ? 'ڈیلی شیٹ و اگرائی' : 'Daily Ugrahi Sheet'}</span>
            <span className="text-[10px] text-slate-500">{appState.receipts.length} {isUrdu ? 'وصولیاں' : 'receipts'}</span>
            <span className="text-emerald-700 font-bold flex items-center gap-1 text-[11px]">
              <Download className="w-3 h-3" />
              <span>{isUrdu ? 'ڈاؤنلوڈ CSV' : 'Export CSV'}</span>
            </span>
          </button>

          <button
            onClick={() => exportRoznamchaToCSV(appState)}
            className="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 transition text-left flex flex-col justify-between h-24"
          >
            <span className="font-bold text-slate-800">{isUrdu ? 'روزنامچہ عمومی جنرل' : 'Roznamcha Daybook'}</span>
            <span className="text-[10px] text-slate-500">{appState.ledgerEntries.length} {isUrdu ? 'اندراجات' : 'entries'}</span>
            <span className="text-emerald-700 font-bold flex items-center gap-1 text-[11px]">
              <Download className="w-3 h-3" />
              <span>{isUrdu ? 'ڈاؤنلوڈ CSV' : 'Export CSV'}</span>
            </span>
          </button>
        </div>
      </div>

      {/* SECTION: USER MANAGEMENT (owner only) */}
      {role === 'owner' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-600" />
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                {isUrdu ? 'صارفین و رولز کا انتظام' : 'User & Role Management'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isUrdu
                  ? 'نئے اسٹاف کو دعوت دیں، رول تفویض کریں، یا اکاؤنٹ فعال/غیر فعال کریں۔'
                  : 'Invite staff, assign roles, or enable/disable accounts.'}
              </p>
            </div>
          </div>
          <UserManagement language={language} currentUserId={currentUserId} />
        </div>
      )}

      {/* SECTION: DANGER ZONE (owner only) */}
      {role === 'owner' && (
        <div className="bg-white p-6 rounded-2xl border-2 border-red-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-red-100 pb-3">
            <AlertTriangle className="w-5 h-5 text-red-600" />
            <div>
              <h3 className="text-sm font-extrabold text-red-700">
                {isUrdu ? 'خطرناک زون: تمام ڈیٹا حذف کریں' : 'Danger Zone: Delete All Data'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isUrdu
                  ? 'یہ تمام کاروباری ریکارڈ (گاہک، بل، بہی کھاتہ، اسٹاک، اخراجات) مستقل طور پر حذف کر دے گا۔ صارف اکاؤنٹس محفوظ رہیں گے۔'
                  : 'Permanently deletes ALL business records (parties, invoices, ledgers, stock, expenses). User accounts are kept.'}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {isUrdu
                  ? 'تصدیق کے لیے DELETE لکھیں:'
                  : 'Type DELETE to confirm:'}
              </label>
              <input
                type="text"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder="DELETE"
                className="w-full sm:max-w-xs px-3 py-2 rounded-xl border border-red-300 font-mono font-bold text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <button
              onClick={handleCleanAllData}
              disabled={deleteConfirm.trim().toUpperCase() !== 'DELETE' || cleaning}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-black text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-md"
            >
              <Trash2 className="w-4 h-4" />
              <span>{cleaning ? (isUrdu ? 'حذف ہو رہا ہے…' : 'Deleting…') : (isUrdu ? 'تمام ڈیٹا حذف کریں' : 'Delete All Business Data')}</span>
            </button>
          </div>
          <p className="text-[10px] text-slate-400">
            {isUrdu
              ? 'حذف کرنے کے بعد مقامی کیش بھی صاف ہو جائے گا اور ایپ دوبارہ لوڈ ہو گی۔'
              : 'Local caches are cleared and the app reloads after deletion.'}
          </p>
        </div>
      )}

      {/* SECTION 3: ANYWHERE SETUP & OFFLINE DEPLOYMENT GUIDE */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center gap-2 border-b pb-3">
          <Laptop className="w-5 h-5 text-indigo-600" />
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              {isUrdu ? 'کسی بھی لیپ ٹاپ یا موبائل پر سافٹ ویئر چلانے کا طریقہ' : 'Anywhere Standalone Setup & Offline Operation'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {isUrdu 
                ? 'کسی بھی ڈیوائس پر آف لائن چلتا ہے؛ آن لائن ہونے پر کلاؤڈ سے سنک ہوتا ہے' 
                : 'Works offline on any device; syncs to the cloud when online.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px]">1</span>
              <Smartphone className="w-4 h-4 text-emerald-700" />
              <span>{isUrdu ? 'موبائل پر شارٹ کٹ بنائیں' : 'Install on Mobile Phone'}</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              {isUrdu 
                ? 'گوگل کروم یا سفاری میں کھولیں، مینو میں جا کر "Add to Home Screen" یا "Install App" دبائیں۔ یہ موبائل ایپ کی طرح بن جائے گی۔' 
                : 'Open in Chrome or Safari, tap browser menu and select "Add to Home Screen" or "Install App".'}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px]">2</span>
              <Laptop className="w-4 h-4 text-blue-700" />
              <span>{isUrdu ? 'دکان کے کمپیوٹر پر استعمال' : 'Setup on Shop PC / Laptop'}</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              {isUrdu 
                ? 'تھرمل پرنٹر (80mm) یا لیزر پرنٹر (A4) کے ساتھ جوڑیں، کنٹرول+پی سے رسید پرنٹ کریں۔ آف لائن کام جاری رہتا ہے؛ آن لائن ہونے پر ڈیٹا کلاؤڈ سے سنک ہوتا ہے۔' 
                : 'Connects to any 80mm thermal receipt printer or standard A4 printer. Works offline; syncs to the cloud when online.'}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px]">3</span>
              <HardDrive className="w-4 h-4 text-purple-700" />
              <span>{isUrdu ? 'دوسری ڈیوائس پر منتقلی' : 'Transfer to New Machine'}</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              {isUrdu 
                ? 'پرانے کمپیوٹر سے "بیک اپ ڈاؤنلوڈ کریں" دبائیں، اور نئے کمپیوٹر پر "بیک اپ فائل منتخب کریں" دبائیں۔ 5 سیکنڈ میں پورا کام ٹرانسفر!' 
                : 'Click "Download Full Backup" on old machine, and click "Choose Backup File" on the new device.'}
            </p>
          </div>
        </div>
      </div>

      {/* QUICK SETUP MODAL */}
      {showQuickSetupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 text-slate-800 shadow-2xl border border-slate-200 animate-in fade-in">
            <div className="flex items-center justify-between border-b pb-3 mb-4">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-emerald-100 text-emerald-800 rounded-xl">
                  <Store className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {isUrdu ? 'دکان سیٹ اپ (موجودہ ڈیٹا پر)' : 'Shop Setup (on current data)'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isUrdu ? 'اپنی دکان یا شیڈ کی معلومات درج کریں اور فوری شروع کریں' : 'Configure your shop name, galla cash & starting stock'}
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleApplyQuickSetup} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'دکان / کاروبار کا اردو نام:' : 'Business Name (Urdu):'}
                  </label>
                  <input
                    type="text"
                    value={wizardShopNameUrdu}
                    onChange={(e) => setWizardShopNameUrdu(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-urdu font-bold text-sm text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'انگلش نام:' : 'Business Name (English):'}
                  </label>
                  <input
                    type="text"
                    value={wizardShopNameEn}
                    onChange={(e) => setWizardShopNameEn(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'منڈی شہر:' : 'Mandi Hub City:'}
                  </label>
                  <select
                    value={wizardCity}
                    onChange={(e) => setWizardCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white"
                  >
                    <option value="Lahore">Lahore Mandi (لاہور)</option>
                    <option value="Rawalpindi">Rawalpindi / Islamabad (راولپنڈی)</option>
                    <option value="Faisalabad">Faisalabad (فیصل آباد)</option>
                    <option value="Gujranwala">Gujranwala (گوجرانوالہ)</option>
                    <option value="Multan">Multan (ملتان)</option>
                    <option value="Karachi">Karachi (کراچی)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'گلہ کا کیش (Rs):' : 'Starting Cash (Rs):'}
                  </label>
                  <input
                    type="number"
                    value={wizardCash}
                    onChange={(e) => setWizardCash(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'آج کا منڈی ریٹ:' : 'Today Mandi Rate:'}
                  </label>
                  <input
                    type="number"
                    value={wizardRate}
                    onChange={(e) => setWizardRate(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isUrdu ? 'موجود اسٹاک (کلو):' : 'Starting Stock (Kg):'}
                  </label>
                  <input
                    type="number"
                    value={wizardStock}
                    onChange={(e) => setWizardStock(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900"
                    required
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  {isUrdu 
                    ? 'یہ دکان کی تفصیلات، کیش، ریٹ اور اسٹاک موجودہ ڈیٹا پر سیٹ کر دے گا — پرانا ڈیٹا / کھاتے برقرار رہیں گے۔ نئے سرے سے شروع کرنے کے لیے Danger Zone سے تمام ڈیٹا حذف کریں۔' 
                    : 'This sets shop details, cash, rate and stock on the CURRENT data — existing records and ledgers stay as they are. To start fresh, wipe all data from the Danger Zone.'}
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setShowQuickSetupModal(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  {isUrdu ? 'منسوخ' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-md transition flex items-center gap-1.5"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{isUrdu ? 'سیٹ اپ مکمل کریں' : 'Complete Setup'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
