import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  Plus, Users, CreditCard, Trash2, CheckCircle, CheckCircle2, Circle,
  Receipt, ShieldCheck, PiggyBank, Edit2, Edit3, Check, X, 
  AlertCircle, UserPlus, RefreshCw, Calendar, Tag, FileText, ChevronDown, ChevronUp,
  Search, RotateCcw, Download, Sparkles, Copy, SlidersHorizontal, Camera, FileSpreadsheet, Printer,
  Mail, UserCheck, Clock, Send, Loader2, QrCode, Percent, ArrowLeftRight
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { collection, doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Trip, Expense, CategoryType, TripMember, UserProfile } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { ThemeWalletMascot, ThemeEmptyScene } from './ThemeIllustrations';
import { formatMoney } from '../utils/formatCurrency';
import { getLocalDateString } from '../utils/dateUtils';
import { compressAvatarImage } from '../utils/imageUtils';
import { validateImageUploadFile } from '../utils/fileValidationUtils';
import { buildDefaultAvatar, isMemberMatchingUser, resolveMemberAvatar } from '../utils/avatarSyncUtils';
import { computeExpenseFundSettlements } from '../utils/tripSettlementUtils';
import { isIdentityMatchingMember } from '../utils/tripAccessUtils';
import {
  SUPPORTED_CURRENCIES,
  FALLBACK_USD_RATES,
  getReferenceRate,
  convertCurrencyWithRate,
  formatExchangeRateText,
  fetchLatestExchangeRates,
  normalizeCurrencyCode,
} from '../utils/currencyExchangeUtils';
import { calculateEvenSplits } from './ItineraryView';
import { ReceiptScannerModal, ScannedReceiptData } from './ReceiptScannerModal';

interface ExpenseSplitterViewProps {
  trip: Trip;
  onAddExpense: (expense: Omit<Expense, 'id'>) => void;
  onDeleteExpense: (expenseId: string, activityId?: string) => void;
  onUpdateExpense?: (item: {
    id: string;
    sourceType: 'completed_activity' | 'manual_expense';
    activityId?: string;
    expenseId?: string;
    title: string;
    amount: number;
    currency?: string;
    originalAmount?: number;
    originalCurrency?: string;
    exchangeRate?: number;
    category: CategoryType;
    paidBy: string;
    splitWith: string[];
    memberSplits?: { memberId: string; amount: number }[];
    date?: string;
    dayNumber?: number;
    note?: string;
    receiptImageUrl?: string;
  }) => void;
  onAddMember?: (member: Omit<TripMember, 'id'> & { contributedAmount?: number }) => void;
  onUpdateMember?: (memberId: string, data: Partial<TripMember>) => void;
  onDeleteMember?: (memberId: string) => void;
  onSetFundHolder?: (memberId: string) => void;
  onUpdateTrip?: (tripId: string, updatedFields: Partial<Trip>) => void;
  externalQuickAction?: { type: 'add-expense' | 'scan-receipt'; seq: number } | null;
  onConsumeQuickAction?: () => void;
}

export interface UnifiedExpenseItem {
  id: string;
  sourceType: 'completed_activity' | 'manual_expense';
  title: string;
  amount: number;
  currency: string;
  originalAmount?: number;
  originalCurrency?: string;
  exchangeRate?: number;
  category: CategoryType;
  paidBy: string;
  splitWith: string[];
  memberSplits?: { memberId: string; amount: number }[];
  date?: string;
  dayNumber?: number;
  activityId?: string;
  expenseId?: string;
  note?: string;
  receiptImageUrl?: string;
  receiptItems?: { name: string; price: number; quantity?: number }[];
}

export const ExpenseSplitterView: React.FC<ExpenseSplitterViewProps> = ({
  trip,
  onAddExpense,
  onDeleteExpense,
  onUpdateExpense,
  onAddMember,
  onUpdateMember,
  onDeleteMember,
  onSetFundHolder,
  externalQuickAction,
  onConsumeQuickAction,
}) => {
  const { t, lang } = useLanguage();
  const isVi = lang === 'vi';
  const { themeId } = useTheme();
  const isClassic = themeId === 'classic';

  // Segmented Sub-tab ('expenses' = Khoản chi | 'pool' = Quỹ & Chia tiền)
  const [expenseSubTab, setExpenseSubTab] = useState<'expenses' | 'pool'>('expenses');

  // Forms & Modal state
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [showAddMemberModal, setShowAddMemberModal] = useState(false);
  const [memberToDelete, setMemberToDelete] = useState<TripMember | null>(null);

  // Selected Expense for Detail & Edit Modal
  const [selectedExpense, setSelectedExpense] = useState<UnifiedExpenseItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editCategory, setEditCategory] = useState<CategoryType>('other');
  const [editPaidBy, setEditPaidBy] = useState('');
  const [editSplitWith, setEditSplitWith] = useState<string[]>([]);
  const [editMemberSplits, setEditMemberSplits] = useState<{ [memberId: string]: string }>({});
  const [isEditPaidByDropdownOpen, setIsEditPaidByDropdownOpen] = useState(false);
  const [editPaidBySearch, setEditPaidBySearch] = useState('');
  const [isEditParticipantsExpanded, setIsEditParticipantsExpanded] = useState(true);
  const [editSplitWithSearch, setEditSplitWithSearch] = useState('');
  const [editParticipantsFilter, setEditParticipantsFilter] = useState<'all' | 'selected'>('all');
  const editPaidByRef = useRef<HTMLDivElement>(null);
  const [editDate, setEditDate] = useState('');
  const [editNote, setEditNote] = useState('');
  const [expenseToDelete, setExpenseToDelete] = useState<UnifiedExpenseItem | null>(null);

  // Export dropdown & PDF report modal states
  const [isExportDropdownOpen, setIsExportDropdownOpen] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const exportDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (editPaidByRef.current && !editPaidByRef.current.contains(e.target as Node)) {
        setIsEditPaidByDropdownOpen(false);
      }
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
        setIsExportDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Quick edit member contribution + double-submit lock
  const [editingContribMemberId, setEditingContribMemberId] = useState<string | null>(null);
  const [editingContribValue, setEditingContribValue] = useState<string>('');
  const inlineSaveLockRef = useRef<boolean>(false);

  // Auth & Add Member form state with registered user lookup
  const { userProfile, searchRegisteredUser, updateUserAvatar } = useAuth();
  const [newMemberContact, setNewMemberContact] = useState('');
  const [matchedUser, setMatchedUser] = useState<UserProfile | null>(null);
  const [isSearchingUser, setIsSearchingUser] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberAvatar, setNewMemberAvatar] = useState('');
  const [isCompressingNewMemberAvatar, setIsCompressingNewMemberAvatar] = useState(false);
  const [uploadingMemberId, setUploadingMemberId] = useState<string | null>(null);
  const [newMemberContributed, setNewMemberContributed] = useState('0');
  const [addMemberError, setAddMemberError] = useState<string | null>(null);
  const [memberActionToast, setMemberActionToast] = useState<string | null>(null);

  // Debounced search for registered users by email or phone
  useEffect(() => {
    const trimmed = newMemberContact.trim();
    if (!trimmed || trimmed.length < 3) {
      setMatchedUser(null);
      setIsSearchingUser(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearchingUser(true);
      try {
        const found = await searchRegisteredUser(trimmed);
        setMatchedUser(found);
        if (found) {
          setNewMemberContributed('0');
          if (!newMemberName.trim()) {
            setNewMemberName(found.displayName);
          }
        }
      } catch (err) {
        console.warn('User search error:', err);
      } finally {
        setIsSearchingUser(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [newMemberContact]);

  // Helper to distribute 100% evenly across member IDs
  const calculateEvenPercents = (memberIds: string[]): { [id: string]: string } => {
    const res: { [id: string]: string } = {};
    if (memberIds.length === 0) return res;
    const base = Math.floor((10000 / memberIds.length)) / 100;
    let allocated = 0;
    memberIds.forEach((id, idx) => {
      if (idx === memberIds.length - 1) {
        res[id] = String(Math.round((100 - allocated) * 100) / 100);
      } else {
        res[id] = String(base);
        allocated += base;
      }
    });
    return res;
  };

  // Add Expense form state
  const tripCurrency = normalizeCurrencyCode(trip.currency || 'VND');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [addInputAmount, setAddInputAmount] = useState('');
  const [addInputCurrency, setAddInputCurrency] = useState<string>(tripCurrency);
  const [addExchangeRate, setAddExchangeRate] = useState<string>('1');
  const [category, setCategory] = useState<CategoryType>('food');
  const [paidBy, setPaidBy] = useState(trip.members[0]?.id || 'm1');
  const [splitWith, setSplitWith] = useState<string[]>(trip.members.map((m) => m.id));
  const [addMemberSplits, setAddMemberSplits] = useState<{ [memberId: string]: string }>(() =>
    calculateEvenSplits(0, trip.members.map((m) => m.id))
  );
  const [addSplitMode, setAddSplitMode] = useState<'amount' | 'percent'>('amount');
  const [addMemberPercents, setAddMemberPercents] = useState<{ [memberId: string]: string }>(() =>
    calculateEvenPercents(trip.members.map((m) => m.id))
  );
  const [isAddParticipantsExpanded, setIsAddParticipantsExpanded] = useState(true);
  const [addSplitWithSearch, setAddSplitWithSearch] = useState('');
  const [addParticipantsFilter, setAddParticipantsFilter] = useState<'all' | 'selected'>('all');

  const [editSplitMode, setEditSplitMode] = useState<'amount' | 'percent'>('amount');
  const [editMemberPercents, setEditMemberPercents] = useState<{ [memberId: string]: string }>({});
  const [editInputAmount, setEditInputAmount] = useState('');
  const [editInputCurrency, setEditInputCurrency] = useState<string>(tripCurrency);
  const [editExchangeRate, setEditExchangeRate] = useState<string>('1');

  // Live Exchange Rates + Quick Currency Converter + Share Link modal
  const [fxRates, setFxRates] = useState<Record<string, number>>(() => ({ ...FALLBACK_USD_RATES }));
  const [fxSource, setFxSource] = useState<string>('reference');
  const [isRefreshingFx, setIsRefreshingFx] = useState(false);
  const [showQuickFxConverter, setShowQuickFxConverter] = useState(false);
  const [convAmount, setConvAmount] = useState<string>('100');
  const [convFromCurrency, setConvFromCurrency] = useState<string>(() =>
    tripCurrency === 'USD' ? 'JPY' : 'USD'
  );
  const [convToCurrency, setConvToCurrency] = useState<string>(tripCurrency);

  useEffect(() => {
    let isCancelled = false;
    fetchLatestExchangeRates().then((res) => {
      if (!isCancelled) {
        setFxRates(res.rates);
        setFxSource(res.source);
      }
    });
    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    setConvToCurrency(tripCurrency);
    if (convFromCurrency === tripCurrency) {
      setConvFromCurrency(tripCurrency === 'USD' ? 'VND' : 'USD');
    }
  }, [tripCurrency]);

  const handleRefreshExchangeRates = async () => {
    setIsRefreshingFx(true);
    try {
      const res = await fetchLatestExchangeRates(true);
      setFxRates(res.rates);
      setFxSource(res.source);
    } finally {
      setIsRefreshingFx(false);
    }
  };

  const syncAddConvertedAmount = (rawInput: string, inputCur: string, rateStr: string) => {
    const cleanCur = normalizeCurrencyCode(inputCur);
    const inputNum = parseFloat(rawInput) || 0;
    const rateNum = cleanCur === tripCurrency ? 1 : parseFloat(rateStr) || 0;
    const convertedNum =
      cleanCur === tripCurrency
        ? inputNum
        : convertCurrencyWithRate(inputNum, rateNum, tripCurrency);
    setAmount(convertedNum > 0 ? String(convertedNum) : '');
    if (addSplitMode === 'percent') {
      const nextSplits: { [id: string]: string } = {};
      splitWith.forEach((id) => {
        const pct = parseFloat(addMemberPercents[id] || '0') || 0;
        nextSplits[id] = String(Math.round(((convertedNum * pct) / 100) * 100) / 100);
      });
      setAddMemberSplits(nextSplits);
    } else {
      setAddMemberSplits(calculateEvenSplits(convertedNum, splitWith));
    }
  };

  const syncEditConvertedAmount = (rawInput: string, inputCur: string, rateStr: string) => {
    const cleanCur = normalizeCurrencyCode(inputCur);
    const inputNum = parseFloat(rawInput) || 0;
    const rateNum = cleanCur === tripCurrency ? 1 : parseFloat(rateStr) || 0;
    const convertedNum =
      cleanCur === tripCurrency
        ? inputNum
        : convertCurrencyWithRate(inputNum, rateNum, tripCurrency);
    setEditAmount(convertedNum > 0 ? String(convertedNum) : '');
    if (editSplitMode === 'percent') {
      const nextSplits: { [id: string]: string } = {};
      editSplitWith.forEach((id) => {
        const pct = parseFloat(editMemberPercents[id] || '0') || 0;
        nextSplits[id] = String(Math.round(((convertedNum * pct) / 100) * 100) / 100);
      });
      setEditMemberSplits(nextSplits);
    } else {
      setEditMemberSplits(calculateEvenSplits(convertedNum, editSplitWith));
    }
  };

  // AI OCR Receipt Scanner states
  const [isReceiptScannerOpen, setIsReceiptScannerOpen] = useState(false);
  const [attachedReceiptUrl, setAttachedReceiptUrl] = useState<string | null>(null);

  // Simplified Debts & Settlement states
  const [isSimplifiedDebts, setIsSimplifiedDebts] = useState<boolean>(true);
  const [copiedSettlement, setCopiedSettlement] = useState<boolean>(false);

  // VietQR instant transfer modal states
  const VIETQR_BANKS = [
    { bin: '970436', short: 'VCB', name: 'Vietcombank' },
    { bin: '970407', short: 'TCB', name: 'Techcombank' },
    { bin: '970422', short: 'MB', name: 'MB Bank' },
    { bin: '970416', short: 'ACB', name: 'ACB' },
    { bin: '970418', short: 'BIDV', name: 'BIDV' },
    { bin: '970423', short: 'TPB', name: 'TPBank' },
    { bin: '970432', short: 'VPB', name: 'VPBank' },
    { bin: '970415', short: 'CTG', name: 'VietinBank' },
  ];
  const [vietQrTarget, setVietQrTarget] = useState<{ from: string; to: string; amount: number } | null>(null);
  const [vietQrBankBin, setVietQrBankBin] = useState<string>('970422');
  const [vietQrAccount, setVietQrAccount] = useState<string>('');
  const [vietQrCopied, setVietQrCopied] = useState<string | null>(null);

  // Validation & Error states
  const [addFormError, setAddFormError] = useState<string | null>(null);
  const [editFormError, setEditFormError] = useState<string | null>(null);

  // Receipt image preview modal
  const [viewingReceiptImage, setViewingReceiptImage] = useState<string | null>(null);

  // Consume external FAB quick actions
  useEffect(() => {
    if (!externalQuickAction) return;
    setExpenseSubTab('expenses');
    if (externalQuickAction.type === 'scan-receipt') {
      setIsReceiptScannerOpen(true);
    } else if (externalQuickAction.type === 'add-expense') {
      const resetIds = trip.members.map((m) => m.id);
      setTitle('');
      setAmount('');
      setAddInputAmount('');
      setAddInputCurrency(tripCurrency);
      setAddExchangeRate('1');
      setAttachedReceiptUrl(null);
      setPaidBy('fund');
      setSplitWith(resetIds);
      setAddSplitMode('amount');
      setAddMemberSplits(calculateEvenSplits(0, resetIds));
      setAddMemberPercents(calculateEvenPercents(resetIds));
      setAddSplitWithSearch('');
      setAddParticipantsFilter('all');
      setIsAddParticipantsExpanded(true);
      setAddFormError(null);
      setShowExpenseForm(true);
    }
    onConsumeQuickAction?.();
  }, [externalQuickAction?.seq]);

  const handleOpenVietQRModal = (s: { from: string; to: string; amount: number }) => {
    try {
      const savedRaw = localStorage.getItem(`tripmate_vietqr_${s.to}`);
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw);
        if (parsed.bin) setVietQrBankBin(parsed.bin);
        setVietQrAccount(parsed.account || '');
      } else {
        setVietQrAccount('');
      }
    } catch {
      setVietQrAccount('');
    }
    setVietQrCopied(null);
    setVietQrTarget(s);
  };

  const handleApplyReceipt = (data: ScannedReceiptData) => {
    const scannedCurrency = normalizeCurrencyCode(data.currency || tripCurrency);
    const rate = scannedCurrency === tripCurrency ? 1 : getReferenceRate(scannedCurrency, tripCurrency, fxRates);
    const convertedTotal =
      scannedCurrency === tripCurrency
        ? Number(data.totalAmount) || 0
        : convertCurrencyWithRate(Number(data.totalAmount) || 0, rate, tripCurrency);

    setTitle(data.storeName);
    setAddInputCurrency(scannedCurrency);
    setAddInputAmount(String(data.totalAmount));
    setAddExchangeRate(String(rate));
    setAmount(String(convertedTotal));
    setCategory(data.category);
    setAttachedReceiptUrl(data.receiptImageBase64 || null);
    setAddFormError(null);

    const resetIds = trip.members.map((m) => m.id);
    setSplitWith(resetIds);
    setAddSplitMode('amount');
    setAddMemberSplits(calculateEvenSplits(convertedTotal, resetIds));
    setAddMemberPercents(calculateEvenPercents(resetIds));
    setShowExpenseForm(true);
  };

  // Current designated fund holder (defaults to trip.fundHolderId or first member)
  const fundHolderId = trip.fundHolderId || trip.members[0]?.id || '';
  const fundHolder = trip.members.find((m) => m.id === fundHolderId) || trip.members[0];

  const handleOpenExpenseDetails = (item: UnifiedExpenseItem) => {
    setSelectedExpense(item);
    setEditTitle(item.title);
    setEditAmount(String(item.amount));
    if (item.originalCurrency && item.originalCurrency !== tripCurrency && item.originalAmount) {
      setEditInputCurrency(normalizeCurrencyCode(item.originalCurrency));
      setEditInputAmount(String(item.originalAmount));
      setEditExchangeRate(
        String(item.exchangeRate || getReferenceRate(item.originalCurrency, tripCurrency, fxRates))
      );
    } else {
      setEditInputCurrency(tripCurrency);
      setEditInputAmount(String(item.amount));
      setEditExchangeRate('1');
    }
    setEditCategory(item.category || 'other');
    setEditPaidBy(item.paidBy || 'fund');
    const finalSplitWith = item.splitWith && item.splitWith.length > 0 ? item.splitWith : trip.members.map((m) => m.id);
    setEditSplitWith(finalSplitWith);

    let initialSplits: { [mId: string]: string } = {};
    const existingSplits = item.memberSplits;
    if (existingSplits && existingSplits.length > 0) {
      existingSplits.forEach((s) => {
        initialSplits[s.memberId] = String(s.amount);
      });
      finalSplitWith.forEach((id) => {
        if (initialSplits[id] === undefined) initialSplits[id] = '0';
      });
    } else {
      initialSplits = calculateEvenSplits(item.amount, finalSplitWith);
    }
    setEditMemberSplits(initialSplits);
    setEditSplitMode('amount');
    if (item.amount > 0) {
      const pcts: { [mId: string]: string } = {};
      finalSplitWith.forEach((id) => {
        const v = parseFloat(initialSplits[id] || '0') || 0;
        pcts[id] = String(Math.round((v / item.amount) * 10000) / 100);
      });
      setEditMemberPercents(pcts);
    } else {
      setEditMemberPercents(calculateEvenPercents(finalSplitWith));
    }

    setEditDate(item.date || '');
    setEditNote(item.note || '');
    setEditFormError(null);
    setIsEditPaidByDropdownOpen(false);
    setEditPaidBySearch('');
    setEditSplitWithSearch('');
    setEditParticipantsFilter('all');
    setIsEditParticipantsExpanded(true);
  };

  const handleToggleEditSplitWith = (memberId: string) => {
    const current = editSplitWith;
    const isSelected = current.includes(memberId);
    const next = isSelected ? current.filter((id) => id !== memberId) : [...current, memberId];
    const finalSplit = next.length > 0 ? next : [memberId];
    const num = parseFloat(editAmount) || 0;
    setEditSplitWith(finalSplit);
    setEditMemberSplits(calculateEvenSplits(num, finalSplit));
    setEditMemberPercents(calculateEvenPercents(finalSplit));
    setEditFormError(null);
  };

  const handleSelectAllEditSplitWith = () => {
    const allIds = trip.members.map((m) => m.id);
    const isAll = editSplitWith.length === allIds.length;
    const fallbackPayer = editPaidBy && editPaidBy !== 'fund' ? editPaidBy : allIds[0];
    const nextSplitWith = isAll ? [fallbackPayer] : allIds;
    const num = parseFloat(editAmount) || 0;
    setEditSplitWith(nextSplitWith);
    setEditMemberSplits(calculateEvenSplits(num, nextSplitWith));
    setEditMemberPercents(calculateEvenPercents(nextSplitWith));
    setEditFormError(null);
  };

  const handleSaveExpenseDetails = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExpense) return;
    setEditFormError(null);
    const parsedAmount = parseFloat(editAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setEditFormError(isVi ? 'Số tiền không hợp lệ. Vui lòng nhập số lớn hơn 0.' : 'Invalid amount. Must be greater than 0.');
      return;
    }
    if (!editTitle.trim()) {
      setEditFormError(isVi ? 'Vui lòng nhập tên khoản chi.' : 'Please enter title.');
      return;
    }

    if (editSplitMode === 'percent') {
      const pctSum = editSplitWith.reduce((sum, mId) => sum + (parseFloat(editMemberPercents[mId] || '0') || 0), 0);
      if (Math.abs(pctSum - 100) > 0.1) {
        setEditFormError(
          isVi
            ? `Tổng tỷ lệ chia theo % hiện là ${pctSum.toFixed(1)}% (phải bằng 100%).`
            : `Total percentage split is ${pctSum.toFixed(1)}% (must equal 100%).`
        );
        return;
      }
    }

    const formattedMemberSplits: { memberId: string; amount: number }[] = editSplitWith.map((mId) => ({
      memberId: mId,
      amount: parseFloat(editMemberSplits[mId] || '0') || 0,
    }));

    const totalEditSplitsSum = formattedMemberSplits.reduce((sum, s) => sum + s.amount, 0);
    const diff = Math.round(Math.abs(totalEditSplitsSum - parsedAmount) * 100) / 100;
    if (diff > 0.05) {
      setEditFormError(
        isVi
          ? `Tổng tiền các phần chia (${formatMoney(totalEditSplitsSum, trip.currency)}) không khớp với tổng chi phí (${formatMoney(parsedAmount, trip.currency)}). Chênh lệch: ${formatMoney(diff, trip.currency)}. Vui lòng kiểm tra lại.`
          : `Sum of member splits (${formatMoney(totalEditSplitsSum, trip.currency)}) does not match total amount (${formatMoney(parsedAmount, trip.currency)}). Difference: ${formatMoney(diff, trip.currency)}.`
      );
      return;
    }

    if (onUpdateExpense) {
      const isForeignEdit = editInputCurrency !== tripCurrency;
      const parsedOriginalAmt = parseFloat(editInputAmount) || 0;
      const parsedEditRate = parseFloat(editExchangeRate) || 1;
      onUpdateExpense({
        id: selectedExpense.id,
        sourceType: selectedExpense.sourceType,
        activityId: selectedExpense.activityId,
        expenseId: selectedExpense.expenseId,
        title: editTitle.trim(),
        amount: parsedAmount,
        currency: trip.currency || 'VND',
        ...(isForeignEdit && parsedOriginalAmt > 0 && parsedEditRate > 0
          ? {
              originalAmount: parsedOriginalAmt,
              originalCurrency: editInputCurrency,
              exchangeRate: parsedEditRate,
            }
          : {
              originalAmount: undefined,
              originalCurrency: undefined,
              exchangeRate: undefined,
            }),
        category: editCategory,
        paidBy: editPaidBy,
        splitWith: editSplitWith.length > 0 ? editSplitWith : trip.members.map((m) => m.id),
        memberSplits: formattedMemberSplits,
        date: editDate,
        dayNumber: selectedExpense.dayNumber,
        note: editNote.trim(),
      });
    }

    setSelectedExpense(null);
  };

  const handleConfirmDeleteExpense = () => {
    if (!expenseToDelete) return;
    onDeleteExpense(expenseToDelete.expenseId || expenseToDelete.id, expenseToDelete.activityId);
    setExpenseToDelete(null);
    if (selectedExpense && selectedExpense.id === expenseToDelete.id) {
      setSelectedExpense(null);
    }
  };

  // =========================================================================
  // 1. UNIFIED EXPENSE LIST:
  // "Tổng tiền đã chi là tổng tiền đã chi >> là tổng chi phí đã hoàn thành hoạt động + chi tiêu được thêm mới"
  // "Lịch sử chi tiêu ghi nhận các hoạt động hoàn thành và chi tiêu đã thêm"
  // =========================================================================
  const unifiedExpenses = useMemo<UnifiedExpenseItem[]>(() => {
    const records: UnifiedExpenseItem[] = [];
    const processedActivityIds = new Set<string>();

    // Helper kiểm tra xem expense có gắn với hoạt động nào trong lịch trình không
    const findLinkedActivity = (exp: Expense) => {
      for (const day of trip.days) {
        for (const act of day.activities) {
          if (exp.activityId && act.id === exp.activityId) {
            return { act, dayNumber: day.dayNumber, date: day.date };
          }
          if (act.expenseId && act.expenseId === exp.id) {
            return { act, dayNumber: day.dayNumber, date: day.date };
          }
          const expTitle = exp.title.trim().toLowerCase();
          const actTitle = act.title.trim().toLowerCase();
          if (expTitle === actTitle) {
            return { act, dayNumber: day.dayNumber, date: day.date };
          }
          if (exp.receiptNote && exp.receiptNote.toLowerCase().includes(actTitle)) {
            return { act, dayNumber: day.dayNumber, date: day.date };
          }
          if (expTitle.includes(actTitle) || actTitle.includes(expTitle)) {
            return { act, dayNumber: day.dayNumber, date: day.date };
          }
        }
      }
      return null;
    };

    // A. Thêm các khoản từ trip.expenses
    trip.expenses.forEach((exp) => {
      let dayNum: number | undefined;
      let actId = exp.activityId;
      let foundDate: string | undefined = exp.date;

      const linked = findLinkedActivity(exp);
      if (linked) {
        actId = linked.act.id;
        processedActivityIds.add(linked.act.id);
        dayNum = linked.dayNumber;
        if (!foundDate) foundDate = linked.date;
      }

      records.push({
        id: exp.id,
        sourceType: actId ? 'completed_activity' : 'manual_expense',
        title: exp.title,
        amount: Number(exp.amount) || 0,
        currency: exp.currency || trip.currency || 'VND',
        originalAmount: exp.originalAmount,
        originalCurrency: exp.originalCurrency,
        exchangeRate: exp.exchangeRate,
        category: exp.category || 'other',
        paidBy: exp.paidBy || trip.fundHolderId || trip.members[0]?.id || 'm1',
        splitWith: exp.splitWith && exp.splitWith.length > 0 ? exp.splitWith : trip.members.map((m) => m.id),
        memberSplits: exp.memberSplits,
        date: foundDate,
        dayNumber: dayNum,
        activityId: actId,
        expenseId: exp.id,
        note: exp.receiptNote,
        receiptImageUrl: exp.receiptImageUrl,
        receiptItems: exp.receiptItems,
      });
    });

    // B. Thêm các hoạt động đã hoàn thành trong lịch trình mà chưa có trong trip.expenses
    trip.days.forEach((day) => {
      day.activities.forEach((act) => {
        if (act.isCompleted && !processedActivityIds.has(act.id)) {
          processedActivityIds.add(act.id);
          const cost = act.actualCost !== undefined ? Number(act.actualCost) : Number(act.estimatedCost || 0);
          records.push({
            id: act.expenseId || `act-completed-${act.id}`,
            sourceType: 'completed_activity',
            title: act.title,
            amount: cost,
            currency: act.currency || trip.currency || 'VND',
            category: act.category || 'activity',
            paidBy: act.paidBy || trip.fundHolderId || trip.members[0]?.id || 'm1',
            splitWith: act.splitWith && act.splitWith.length > 0 ? act.splitWith : trip.members.map((m) => m.id),
            memberSplits: act.memberSplits,
            date: day.date,
            dayNumber: day.dayNumber,
            activityId: act.id,
            expenseId: act.expenseId,
            note: act.notes,
          });
        }
      });
    });

    return records;
  }, [trip.expenses, trip.days, trip.currency, trip.fundHolderId, trip.members]);

  // =========================================================================
  // 2 & 3 & 4. QUỸ NHÓM, SỐ DƯ THÀNH VIÊN & QUYẾT TOÁN (Chuẩn BUG-01, BUG-02, BUG-08)
  // =========================================================================
  const settlementComputation = useMemo(() => computeExpenseFundSettlements(trip, lang), [trip, lang]);
  const {
    totalContributed,
    totalSpent,
    fundRemaining,
    contributorsCount,
    memberStats,
    detailedSettlements,
    simplifiedSettlements,
  } = settlementComputation;
  const settlements = useMemo(
    () => detailedSettlements.map((s) => ({ from: s.fromId, to: s.toId, amount: s.amount })),
    [detailedSettlements]
  );
  const simplifiedTransferList = useMemo(
    () => simplifiedSettlements.map((s) => ({ from: s.fromId, to: s.toId, amount: s.amount })),
    [simplifiedSettlements]
  );

  // Active settlements based on user toggle
  const activeSettlements = isSimplifiedDebts ? simplifiedTransferList : settlements;

  // Normalized title for file exports
  const safeTitle = trip.title.replace(/[^a-zA-Z0-9\u00C0-\u024F\u1EA0-\u1EF9]/g, '_').trim() || 'ChuyenDi';

  // Helper to prevent Excel & CSV formula injection (cells starting with =, +, -, @)
  const sanitizeCellFormula = (val: any): any => {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^[=+\-@\t\r]/.test(trimmed)) {
        return `'` + val;
      }
    }
    return val;
  };

  // Export genuine Excel (.xlsx) workbook
  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    // 1. Sheet 1: Tổng quan & Quyết toán công nợ
    const rawOverviewData: (string | number)[][] = [
      ['BÁO CÁO QUẢN LÝ TÀI CHÍNH & HÓA ĐƠN CHI TIÊU DU LỊCH'],
      ['Tên chuyến đi:', trip.title],
      ['Điểm đến:', `${trip.destination}, ${trip.country}`],
      ['Thời gian:', `${trip.startDate} đến ${trip.endDate}`],
      ['Tổng chi phí thực tế:', totalSpent],
      ['Tổng tiền đã đóng quỹ:', totalContributed],
      ['Số dư quỹ nhóm hiện tại:', fundRemaining],
      ['Đơn vị tiền tệ:', trip.currency || 'VND'],
      ['Người giữ quỹ nhóm:', fundHolder.name],
      ['Thời gian xuất hóa đơn:', new Date().toLocaleString('vi-VN')],
      [],
      [`BẢNG QUYẾT TOÁN CÔNG NỢ ${isSimplifiedDebts ? '(ĐÃ TỐI ƯU HÓA RÚT GỌN GIAO DỊCH)' : '(TIÊU CHUẨN)'}`],
      ['STT', 'Người chuyển', 'Người nhận', `Số tiền (${trip.currency || 'VND'})`, 'Nội dung chuyển khoản'],
    ];

    if (activeSettlements.length === 0) {
      rawOverviewData.push([1, 'Tất cả thành viên', 'Không ai nợ ai', 0, 'Đã cân bằng toàn bộ tài chính']);
    } else {
      activeSettlements.forEach((s, idx) => {
        const fromName = getMemberName(s.from);
        const toName = getMemberName(s.to);
        rawOverviewData.push([
          idx + 1,
          fromName,
          toName,
          s.amount,
          `Chuyển tiền quyết toán chuyến đi ${trip.title}`,
        ]);
      });
    }

    rawOverviewData.push([]);
    rawOverviewData.push(['BẢNG TỔNG KẾT TÀI CHÍNH TỪNG THÀNH VIÊN']);
    rawOverviewData.push(['STT', 'Tên thành viên', 'Tiền đã đóng quỹ', 'Tiền tự chi riêng', 'Tổng tiền đã bỏ ra', 'Phần chi phí phải chịu', 'Số dư ròng (Chênh lệch)']);
    memberStats.forEach((s, idx) => {
      const totalOut = s.contributed + s.paidExtra;
      rawOverviewData.push([
        idx + 1,
        s.member.name,
        s.contributed,
        s.paidExtra,
        totalOut,
        s.used,
        s.remainingBalance,
      ]);
    });

    const overviewData = rawOverviewData.map((row) => row.map(sanitizeCellFormula));
    const wsOverview = XLSX.utils.aoa_to_sheet(overviewData);
    wsOverview['!cols'] = [
      { wch: 6 },
      { wch: 25 },
      { wch: 25 },
      { wch: 20 },
      { wch: 38 },
      { wch: 22 },
      { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(wb, wsOverview, 'Tong_Quan_Quyet_Toan');

    // 2. Sheet 2: Chi tiết hóa đơn và từng khoản chi
    const rawExpenseData: (string | number)[][] = [
      ['STT', 'Ngày', 'Danh mục', 'Tên khoản chi / Hoạt động', `Số tiền (${trip.currency || 'VND'})`, 'Người thanh toán', 'Thành viên cùng chia', 'Nguồn phát sinh', 'Ghi chú / Món ăn'],
    ];

    unifiedExpenses.forEach((exp, idx) => {
      const payerName = exp.paidBy === 'fund'
        ? `Quỹ chung (${fundHolder.name} giữ)`
        : (trip.members.find((m) => m.id === exp.paidBy)?.name || exp.paidBy);
      const splitNames = exp.splitWith.map((id) => trip.members.find((m) => m.id === id)?.name || id).join(', ');
      const source = exp.sourceType === 'completed_activity' ? 'Hoạt động lịch trình' : 'Chi tiêu thủ công/Hóa đơn';
      rawExpenseData.push([
        idx + 1,
        exp.date || '',
        exp.category,
        exp.title,
        exp.amount,
        payerName,
        splitNames,
        source,
        exp.note || '',
      ]);
    });

    const expenseData = rawExpenseData.map((row) => row.map(sanitizeCellFormula));
    const wsExpenses = XLSX.utils.aoa_to_sheet(expenseData);
    wsExpenses['!cols'] = [
      { wch: 6 },
      { wch: 14 },
      { wch: 16 },
      { wch: 32 },
      { wch: 18 },
      { wch: 22 },
      { wch: 35 },
      { wch: 24 },
      { wch: 35 },
    ];
    XLSX.utils.book_append_sheet(wb, wsExpenses, 'Chi_Tiet_Hoa_Don');

    const fileName = `Hoa_Don_Chi_Tieu_${safeTitle}_${new Date().toISOString().split('T')[0]}.xlsx`;
    XLSX.writeFile(wb, fileName, { bookType: 'xlsx' });
  };

  // Export genuine CSV format with UTF-8 BOM for 100% Vietnamese font compatibility
  const handleExportCSV = () => {
    const lines: string[] = [];
    const escapeCsv = (val: any) => {
      if (val === undefined || val === null) return '""';
      let str = String(val);
      if (/^[=+\-@\t\r]/.test(str.trim())) {
        str = `'` + str;
      }
      str = str.replace(/"/g, '""');
      return `"${str}"`;
    };

    // 1. Header info
    lines.push([escapeCsv('BÁO CÁO QUẢN LÝ TÀI CHÍNH & HÓA ĐƠN CHI TIÊU DU LỊCH')].join(','));
    lines.push([escapeCsv('Tên chuyến đi:'), escapeCsv(trip.title)].join(','));
    lines.push([escapeCsv('Điểm đến:'), escapeCsv(`${trip.destination}, ${trip.country}`)].join(','));
    lines.push([escapeCsv('Thời gian:'), escapeCsv(`${trip.startDate} đến ${trip.endDate}`)].join(','));
    lines.push([escapeCsv('Tổng chi phí thực tế:'), escapeCsv(totalSpent)].join(','));
    lines.push([escapeCsv('Tổng tiền đã đóng quỹ:'), escapeCsv(totalContributed)].join(','));
    lines.push([escapeCsv('Số dư quỹ nhóm hiện tại:'), escapeCsv(fundRemaining)].join(','));
    lines.push([escapeCsv('Đơn vị tiền tệ:'), escapeCsv(trip.currency || 'VND')].join(','));
    lines.push([escapeCsv('Người giữ quỹ nhóm:'), escapeCsv(fundHolder.name)].join(','));
    lines.push([escapeCsv('Thời gian xuất file:'), escapeCsv(new Date().toLocaleString('vi-VN'))].join(','));
    lines.push('');

    // 2. Settlement section
    lines.push([escapeCsv(`BẢNG QUYẾT TOÁN CÔNG NỢ ${isSimplifiedDebts ? '(ĐÃ TỐI ƯU HÓA RÚT GỌN GIAO DỊCH)' : '(TIÊU CHUẨN)'}`)].join(','));
    lines.push([escapeCsv('STT'), escapeCsv('Người chuyển'), escapeCsv('Người nhận'), escapeCsv(`Số tiền (${trip.currency || 'VND'})`), escapeCsv('Nội dung chuyển khoản')].join(','));

    if (activeSettlements.length === 0) {
      lines.push([escapeCsv(1), escapeCsv('Tất cả thành viên'), escapeCsv('Không ai nợ ai'), escapeCsv(0), escapeCsv('Đã cân bằng toàn bộ tài chính')].join(','));
    } else {
      activeSettlements.forEach((s, idx) => {
        const fromName = getMemberName(s.from);
        const toName = getMemberName(s.to);
        lines.push([
          escapeCsv(idx + 1),
          escapeCsv(fromName),
          escapeCsv(toName),
          escapeCsv(s.amount),
          escapeCsv(`Chuyển tiền quyết toán chuyến đi ${trip.title}`),
        ].join(','));
      });
    }

    lines.push('');

    // 3. Member balances
    lines.push([escapeCsv('BẢNG TỔNG KẾT TÀI CHÍNH TỪNG THÀNH VIÊN')].join(','));
    lines.push([
      escapeCsv('STT'),
      escapeCsv('Tên thành viên'),
      escapeCsv('Tiền đã đóng quỹ'),
      escapeCsv('Tiền tự chi riêng'),
      escapeCsv('Tổng tiền đã bỏ ra'),
      escapeCsv('Phần chi phí phải chịu'),
      escapeCsv('Số dư ròng (Chênh lệch)'),
    ].join(','));

    memberStats.forEach((s, idx) => {
      const totalOut = s.contributed + s.paidExtra;
      lines.push([
        escapeCsv(idx + 1),
        escapeCsv(s.member.name),
        escapeCsv(s.contributed),
        escapeCsv(s.paidExtra),
        escapeCsv(totalOut),
        escapeCsv(s.used),
        escapeCsv(s.remainingBalance),
      ].join(','));
    });

    lines.push('');

    // 4. Invoices / Expenses itemized list
    lines.push([escapeCsv('DANH SÁCH CHI TIẾT TỪNG KHOẢN CHI & HÓA ĐƠN')].join(','));
    lines.push([
      escapeCsv('STT'),
      escapeCsv('Ngày'),
      escapeCsv('Danh mục'),
      escapeCsv('Tên khoản chi / Hoạt động'),
      escapeCsv(`Số tiền (${trip.currency || 'VND'})`),
      escapeCsv('Người thanh toán'),
      escapeCsv('Thành viên cùng chia'),
      escapeCsv('Nguồn phát sinh'),
      escapeCsv('Ghi chú'),
    ].join(','));

    unifiedExpenses.forEach((exp, idx) => {
      const payerName = exp.paidBy === 'fund'
        ? `Quỹ chung (${fundHolder.name} giữ)`
        : (trip.members.find((m) => m.id === exp.paidBy)?.name || exp.paidBy);
      const splitNames = exp.splitWith.map((id) => trip.members.find((m) => m.id === id)?.name || id).join(', ');
      const source = exp.sourceType === 'completed_activity' ? 'Hoạt động lịch trình' : 'Chi tiêu thủ công/Hóa đơn';
      lines.push([
        escapeCsv(idx + 1),
        escapeCsv(exp.date || ''),
        escapeCsv(exp.category),
        escapeCsv(exp.title),
        escapeCsv(exp.amount),
        escapeCsv(payerName),
        escapeCsv(splitNames),
        escapeCsv(source),
        escapeCsv(exp.note || ''),
      ].join(','));
    });

    const csvContent = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Hoa_Don_Chi_Tieu_${safeTitle}_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Generate self-contained standalone printable A4 HTML invoice
  const generatePrintableInvoiceHtml = () => {
    const printableElement = document.querySelector('.expense-invoice-printable');
    const content = printableElement ? printableElement.innerHTML : '';
    const safeTripTitle = String(trip.title || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    return `<!DOCTYPE html>
<html lang="${isVi ? 'vi' : 'en'}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTripTitle} - ${isVi ? 'Hóa đơn & Quyết toán chi tiêu' : 'Expense & Settlement Report'}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400&display=swap" rel="stylesheet">
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    * { box-sizing: border-box; font-family: 'Be Vietnam Pro', -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; color: #0f172a; background: #fff; font-size: 13px; line-height: 1.5; }
    @page { size: A4 portrait; margin: 1.2cm; }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
      .break-inside-avoid { break-inside: avoid; page-break-inside: avoid; }
    }
    .no-print-bar { background: #f0fdf4; border: 1px solid #bbf7d0; padding: 12px 16px; border-radius: 10px; margin-bottom: 24px; display: flex; align-items: center; justify-content: space-between; gap: 12px; font-weight: 500; font-size: 13px; color: #166534; }
    .print-btn { background: #0d9488; color: white; border: none; padding: 9px 18px; border-radius: 8px; font-weight: 600; font-size: 13px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
    .print-btn:hover { background: #0f766e; }
  </style>
  <script>
    window.onload = function() {
      setTimeout(function() {
        try { window.print(); } catch (e) {}
      }, 300);
    };
  </script>
</head>
<body>
  <div class="no-print no-print-bar">
    <span>💡 <strong>${isVi ? 'Mẹo lưu file PDF:' : 'Tip:'}</strong> ${isVi ? 'Tại hộp thoại in, chọn mục Đích (Destination) là "Lưu dưới dạng PDF" (Save as PDF).' : 'In print dialog, choose "Save as PDF" to save file.'}</span>
    <button class="print-btn" onclick="window.print()">🖨️ ${isVi ? 'In / Lưu PDF ngay' : 'Print / Save PDF'}</button>
  </div>
  ${content}
</body>
</html>`;
  };

  const handleDownloadPrintableHtml = () => {
    const html = generatePrintableInvoiceHtml();
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Hoa_Don_Quyet_Toan_${safeTitle}_${new Date().toISOString().split('T')[0]}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    try {
      window.print();
    } catch (e) {
      console.warn('Direct print blocked by sandbox, downloading:', e);
      handleDownloadPrintableHtml();
    }
  };

  // Copy settlement summary for chat apps (bilingual VI / EN)
  const handleCopySettlement = () => {
    const lines: string[] = [];
    if (isVi) {
      lines.push(`📊 TỔNG KẾT CHI TIÊU & QUYẾT TOÁN - ${trip.title.toUpperCase()}`);
      lines.push(`📍 Điểm đến: ${trip.destination}${trip.country && trip.country.toLowerCase() !== trip.destination.toLowerCase() ? `, ${trip.country}` : ''}`);
      lines.push(`💰 Tổng chi tiêu: ${formatMoney(totalSpent, trip.currency, lang)}`);
      lines.push(`👥 Thành viên: ${trip.members.length} người`);
      lines.push('');

      if (activeSettlements.length === 0) {
        lines.push('✅ Tất cả thành viên đều có số dư hợp lệ, không ai nợ ai!');
        if (fundRemaining > 0) {
          lines.push(`💵 Quỹ chung còn dư: ${formatMoney(fundRemaining, trip.currency, lang)}.`);
        }
      } else {
        lines.push(`📌 Phương án chuyển tiền ${isSimplifiedDebts ? '(Đã tối ưu hóa số lần chuyển)' : ''}:`);
        activeSettlements.forEach((s, idx) => {
          lines.push(`${idx + 1}. ${getMemberName(s.from)} 👉 chuyển cho ${getMemberName(s.to)}: ${formatMoney(s.amount, trip.currency, lang)}`);
        });
      }

      lines.push('');
      lines.push('🎉 Chúc cả nhóm có chuyến đi trọn vẹn và an toàn!');
    } else {
      lines.push(`📊 EXPENSE & SETTLEMENT SUMMARY - ${trip.title.toUpperCase()}`);
      lines.push(`📍 Destination: ${trip.destination}${trip.country && trip.country.toLowerCase() !== trip.destination.toLowerCase() ? `, ${trip.country}` : ''}`);
      lines.push(`💰 Total spent: ${formatMoney(totalSpent, trip.currency, lang)}`);
      lines.push(`👥 Members: ${trip.members.length}`);
      lines.push('');

      if (activeSettlements.length === 0) {
        lines.push('✅ All member balances are settled — no pending debts!');
        if (fundRemaining > 0) {
          lines.push(`💵 Remaining group fund: ${formatMoney(fundRemaining, trip.currency, lang)}.`);
        }
      } else {
        lines.push(`📌 Transfer plan ${isSimplifiedDebts ? '(Splitwise Simplified)' : ''}:`);
        activeSettlements.forEach((s, idx) => {
          lines.push(`${idx + 1}. ${getMemberName(s.from)} 👉 pays ${getMemberName(s.to)}: ${formatMoney(s.amount, trip.currency, lang)}`);
        });
      }

      lines.push('');
      lines.push('🎉 Wishing everyone a safe and memorable trip!');
    }

    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedSettlement(true);
    setTimeout(() => setCopiedSettlement(false), 2500);
  };

  // =========================================================================
  // Handlers
  // =========================================================================
  const handleToggleMemberSplit = (memberId: string) => {
    const current = splitWith;
    const isSelected = current.includes(memberId);
    const next = isSelected ? current.filter((id) => id !== memberId) : [...current, memberId];
    const finalSplit = next.length > 0 ? next : [memberId];
    const num = parseFloat(amount) || 0;
    setSplitWith(finalSplit);
    setAddMemberSplits(calculateEvenSplits(num, finalSplit));
    setAddMemberPercents(calculateEvenPercents(finalSplit));
    setAddFormError(null);
  };

  const handleSelectAllAddSplitWith = () => {
    const allIds = trip.members.map((m) => m.id);
    const isAll = splitWith.length === allIds.length;
    const fallbackPayer = paidBy && paidBy !== 'fund' ? paidBy : allIds[0];
    const nextSplitWith = isAll ? [fallbackPayer] : allIds;
    const num = parseFloat(amount) || 0;
    setSplitWith(nextSplitWith);
    setAddMemberSplits(calculateEvenSplits(num, nextSplitWith));
    setAddMemberPercents(calculateEvenPercents(nextSplitWith));
    setAddFormError(null);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAddFormError(null);

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setAddFormError(isVi ? 'Vui lòng nhập tên khoản chi tiêu.' : 'Please enter an expense title.');
      return;
    }

    const parsedAmount = parseFloat(amount);
    if (!amount || isNaN(parsedAmount) || parsedAmount <= 0) {
      setAddFormError(isVi ? 'Vui lòng nhập số tiền hợp lệ lớn hơn 0.' : 'Please enter a valid amount greater than 0.');
      return;
    }
    if (parsedAmount > 1000000000000) {
      setAddFormError(isVi ? 'Số tiền vượt quá giới hạn tối đa (1.000 tỷ).' : 'Amount exceeds maximum limit.');
      return;
    }

    const finalSplitWith = splitWith.length > 0 ? splitWith : trip.members.map((m) => m.id);
    if (finalSplitWith.length === 0) {
      setAddFormError(isVi ? 'Vui lòng chọn ít nhất 1 thành viên chịu chi phí.' : 'Please select at least 1 participant.');
      return;
    }

    if (addSplitMode === 'percent') {
      const pctSum = finalSplitWith.reduce((sum, mId) => sum + (parseFloat(addMemberPercents[mId] || '0') || 0), 0);
      if (Math.abs(pctSum - 100) > 0.1) {
        setAddFormError(
          isVi
            ? `Tổng tỷ lệ chia theo % hiện là ${pctSum.toFixed(1)}% (phải bằng 100%).`
            : `Total percentage split is ${pctSum.toFixed(1)}% (must equal 100%).`
        );
        return;
      }
    }

    const formattedMemberSplits: { memberId: string; amount: number }[] = finalSplitWith.map((mId) => ({
      memberId: mId,
      amount: parseFloat(addMemberSplits[mId] || '0') || 0,
    }));

    const totalMemberSplitSum = formattedMemberSplits.reduce((sum, s) => sum + s.amount, 0);
    const splitDiff = Math.round(Math.abs(totalMemberSplitSum - parsedAmount) * 100) / 100;
    if (splitDiff > 0.05) {
      setAddFormError(
        isVi
          ? `Tổng tiền các phần chia (${formatMoney(totalMemberSplitSum, trip.currency)}) không khớp với tổng chi phí (${formatMoney(parsedAmount, trip.currency)}). Chênh lệch: ${formatMoney(splitDiff, trip.currency)}.`
          : `Sum of member splits (${formatMoney(totalMemberSplitSum, trip.currency)}) does not match total amount (${formatMoney(parsedAmount, trip.currency)}). Difference: ${formatMoney(splitDiff, trip.currency)}.`
      );
      return;
    }

    const isForeignAdd = addInputCurrency !== tripCurrency;
    const parsedOriginalAdd = parseFloat(addInputAmount) || 0;
    const parsedRateAdd = parseFloat(addExchangeRate) || 1;
    if (isForeignAdd && (isNaN(parsedRateAdd) || parsedRateAdd <= 0)) {
      setAddFormError(isVi ? 'Tỷ giá quy đổi phải lớn hơn 0.' : 'Exchange rate must be greater than 0.');
      return;
    }

    onAddExpense({
      title: cleanTitle,
      amount: parsedAmount,
      currency: trip.currency || 'VND',
      ...(isForeignAdd && parsedOriginalAdd > 0
        ? {
            originalAmount: parsedOriginalAdd,
            originalCurrency: addInputCurrency,
            exchangeRate: parsedRateAdd,
          }
        : {}),
      category,
      paidBy,
      splitWith: finalSplitWith,
      memberSplits: formattedMemberSplits,
      date: getLocalDateString(),
      receiptImageUrl: attachedReceiptUrl || undefined,
    });

    const resetIds = trip.members.map((m) => m.id);
    setTitle('');
    setAmount('');
    setAddInputAmount('');
    setAddInputCurrency(tripCurrency);
    setAddExchangeRate('1');
    setAttachedReceiptUrl(null);
    setSplitWith(resetIds);
    setAddSplitMode('amount');
    setAddMemberSplits(calculateEvenSplits(0, resetIds));
    setAddMemberPercents(calculateEvenPercents(resetIds));
    setAddSplitWithSearch('');
    setAddParticipantsFilter('all');
    setIsAddParticipantsExpanded(true);
    setAddFormError(null);
    setShowExpenseForm(false);
  };

  const handleSaveAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddMemberError(null);
    const finalName = newMemberName.trim() || matchedUser?.displayName || '';
    if (!finalName) {
      setAddMemberError(isVi ? 'Vui lòng nhập tên thành viên hiển thị.' : 'Please enter member display name.');
      return;
    }

    const contributed = parseFloat(newMemberContributed) || 0;
    const defaultAvatar = newMemberAvatar || matchedUser?.avatar || buildDefaultAvatar(finalName);
    const contactVal = newMemberContact.trim();
    const isEmail = contactVal.includes('@');

    if (matchedUser) {
      const alreadyInTrip = (trip.members || []).some((m) =>
        isIdentityMatchingMember(m, matchedUser)
      );
      if (alreadyInTrip) {
        setAddMemberError(
          isVi
            ? `"${matchedUser.displayName}" đã là thành viên trong chuyến đi này.`
            : `"${matchedUser.displayName}" is already a member of this trip.`
        );
        return;
      }

      // 1. User is already registered on TripMate -> Send In-App Invitation ONLY
      // Do NOT add to trip.members / Expenses tab until they accept the invitation.
      try {
        const invRef = doc(collection(db, 'invitations'));
        await setDoc(invRef, {
          tripId: trip.id,
          tripTitle: trip.title,
          tripDestination: trip.destination,
          tripDates: `${trip.startDate} - ${trip.endDate}`,
          inviterId: userProfile?.id || trip.creatorId || 'creator',
          inviterName: userProfile?.displayName || trip.creatorName || (isVi ? 'Trưởng đoàn' : 'Trip Leader'),
          inviteeName: matchedUser.displayName,
          inviteeEmail: matchedUser.email,
          inviteePhone: matchedUser.phone || '',
          inviteeUid: matchedUser.id,
          status: 'pending',
          createdAt: new Date().toISOString(),
        });

        setMemberActionToast(
          isVi
            ? `✉️ Đã gửi lời mời qua app tới "${matchedUser.displayName}". Họ sẽ được thêm vào tab Chi tiêu khi bấm "Đồng ý"!`
            : `✉️ Sent in-app invitation to "${matchedUser.displayName}". They will be added to Expenses once they accept!`
        );
      } catch (err) {
        console.error('Error sending invitation:', err);
        setAddMemberError(
          isVi
            ? 'Không thể gửi lời mời lúc này. Vui lòng thử lại.'
            : 'Unable to send invitation right now. Please try again.'
        );
        return;
      }
    } else {
      // 2. User is NOT registered -> Add directly as normal offline member
      if (onAddMember) {
        onAddMember({
          name: finalName,
          avatar: defaultAvatar,
          email: isEmail ? contactVal : undefined,
          phone: !isEmail && contactVal ? contactVal : undefined,
          isRegistered: false,
          invitationStatus: 'offline',
          contributedAmount: contributed,
        });
      }

      setMemberActionToast(
        isVi
          ? `✓ Đã thêm "${finalName}" vào danh sách thành viên ngoại tuyến.`
          : `✓ Added "${finalName}" as an offline member.`
      );
    }

    setTimeout(() => setMemberActionToast(null), 4500);

    setNewMemberName('');
    setNewMemberContact('');
    setMatchedUser(null);
    setNewMemberAvatar('');
    setNewMemberContributed('0');
    setShowAddMemberModal(false);
  };

  const handleMemberAvatarUpload = async (member: TripMember, file: File) => {
    const validation = validateImageUploadFile(file);
    if (!validation.valid) {
      setMemberActionToast(isVi ? validation.errorVi! : validation.errorEn!);
      setTimeout(() => setMemberActionToast(null), 4000);
      return;
    }
    setUploadingMemberId(member.id);
    try {
      const compressed = await compressAvatarImage(file);
      if (onUpdateMember) {
        onUpdateMember(member.id, { avatar: compressed });
      }
      if (isMemberMatchingUser(member, userProfile, trip.creatorId)) {
        await updateUserAvatar(compressed);
      }
      setMemberActionToast(
        isVi
          ? `✓ Đã cập nhật ảnh đại diện của "${member.name}" và đồng bộ với Banner.`
          : `✓ Updated avatar for "${member.name}" and synced with Banner.`
      );
      setTimeout(() => setMemberActionToast(null), 4000);
    } catch (err) {
      console.warn('Error updating member avatar:', err);
    } finally {
      setUploadingMemberId(null);
    }
  };

  const handleSaveInlineContribution = (memberId: string) => {
    if (inlineSaveLockRef.current) return;
    inlineSaveLockRef.current = true;
    const rawNum = parseFloat(editingContribValue);
    const safeNum = !isNaN(rawNum) && rawNum >= 0 ? rawNum : 0;
    if (onUpdateMember) {
      onUpdateMember(memberId, { contributedAmount: safeNum });
    }
    setEditingContribMemberId(null);
    setTimeout(() => {
      inlineSaveLockRef.current = false;
    }, 250);
  };

  const getMemberDeletionBlockInfo = (member: TripMember) => {
    const paidExpenseCount = trip.expenses.filter((e) => e.paidBy === member.id).length;
    const paidActivityCount = trip.days.reduce(
      (sum, d) =>
        sum +
        d.activities.filter(
          (a) =>
            a.isCompleted &&
            a.paidBy === member.id &&
            !trip.expenses.some((e) => e.activityId === a.id)
        ).length,
      0
    );
    const paidCount = paidExpenseCount + paidActivityCount;
    const contributedAmount = member.contributedAmount || 0;
    const hasContrib = contributedAmount > 0;
    const isBlockedByLedger = paidCount > 0 || hasContrib;
    return { paidCount, contributedAmount, hasContrib, isBlockedByLedger };
  };

  const handleConfirmDeleteMember = () => {
    if (!memberToDelete || !onDeleteMember) return;
    const { isBlockedByLedger } = getMemberDeletionBlockInfo(memberToDelete);
    if (isBlockedByLedger) {
      return;
    }
    onDeleteMember(memberToDelete.id);
    setMemberToDelete(null);
  };

  const getMemberName = (id: string) => {
    if (id === 'fund') return isVi ? 'Quỹ' : 'Group Fund';
    return trip.members.find((m) => m.id === id)?.name || (isVi ? 'Thành viên' : 'Member');
  };

  const getMemberAvatar = (id: string) => {
    const member = trip.members.find((m) => m.id === id);
    if (!member) return buildDefaultAvatar(id);
    return resolveMemberAvatar(member, userProfile, trip.creatorId);
  };

  const formatDisplayDate = (dStr?: string) => {
    if (!dStr) return '';
    const cleaned = dStr.replace(/^(?:ngày|day)\s*\d+\s*[-–—:·]*\s*/i, '').trim();
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(cleaned)) return cleaned;
    const match = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      const [, y, m, d] = match;
      return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
    }
    return cleaned;
  };

  const totalPendingSettlementAmount = activeSettlements.reduce((sum, s) => sum + s.amount, 0);

  return (
    <div className="space-y-4">
      {/* Sub-tab Segmented Control + Consolidated Export Menu */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex p-1 tm-segmented rounded-2xl">
          <button
            type="button"
            onClick={() => setExpenseSubTab('expenses')}
            className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              expenseSubTab === 'expenses'
                ? 'bg-white tm-text-ink shadow-xs'
                : 'tm-text-muted hover:tm-text-ink'
            }`}
          >
            <Receipt className="w-3.5 h-3.5 tm-text-primary" />
            <span>{isVi ? 'Khoản chi' : 'Expenses'}</span>
            <span className="text-[11px] font-semibold tm-text-muted">({unifiedExpenses.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setExpenseSubTab('pool')}
            className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              expenseSubTab === 'pool'
                ? 'bg-white tm-text-ink shadow-xs'
                : 'tm-text-muted hover:tm-text-ink'
            }`}
          >
            <PiggyBank className="w-3.5 h-3.5 tm-text-primary" />
            <span>{isVi ? 'Quỹ & Chia tiền' : 'Pool & Split'}</span>
            {activeSettlements.length > 0 && (
              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-700">
                {activeSettlements.length}
              </span>
            )}
          </button>
        </div>

        {/* Consolidated Neutral Export Dropdown */}
        <div ref={exportDropdownRef} className="relative">
          <button
            type="button"
            onClick={() => setIsExportDropdownOpen(!isExportDropdownOpen)}
            className="px-3 py-2 tm-btn-soft font-semibold text-xs sm:text-sm rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
            title={isVi ? 'Xuất Excel, PDF hoặc CSV' : 'Export Excel, PDF or CSV'}
          >
            <Download className="w-3.5 h-3.5 tm-text-muted" />
            <span>{isVi ? 'Xuất' : 'Export'}</span>
            <ChevronDown className={`w-3.5 h-3.5 tm-text-muted transition-transform ${isExportDropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          {isExportDropdownOpen && (
            <div className="absolute top-full right-0 mt-1.5 w-36 tm-card rounded-xl shadow-xl z-30 p-1 space-y-0.5 animate-in fade-in-50 zoom-in-95 duration-100">
              <button
                type="button"
                onClick={() => {
                  setIsExportDropdownOpen(false);
                  handleExportExcel();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="text-xs font-bold">Excel</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsExportDropdownOpen(false);
                  setIsPdfModalOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-rose-50 text-slate-700 hover:text-rose-800 transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span className="text-xs font-bold">PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsExportDropdownOpen(false);
                  handleExportCSV();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-blue-50 text-slate-700 hover:text-blue-800 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span className="text-xs font-bold">CSV</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Budget Warning Banner (concise) */}
      {trip.budgetTotal > 0 && totalSpent > trip.budgetTotal && (
        <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="truncate">
              {isVi
                ? `Đã vượt ngân sách ${formatMoney(totalSpent - trip.budgetTotal, trip.currency, lang)}.`
                : `Over budget by ${formatMoney(totalSpent - trip.budgetTotal, trip.currency, lang)}.`}
            </span>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 bg-amber-200/70 text-amber-900 rounded-md shrink-0">
            {Math.round((totalSpent / trip.budgetTotal) * 100)}%
          </span>
        </div>
      )}

      {/* SUB-TAB 1: KHOẢN CHI (Total Spent + Budget Gauge + Actions + Expense History) */}
      {expenseSubTab === 'expenses' && (
        <div className="space-y-4">
          {/* Block 1: Illustrated Budget Wallet Card + Single-Row 3 Actions (Thêm • Quét • Tỷ giá) */}
          <div className={`${isClassic ? 'tm-card' : 'tm-wallet-hero'} p-4 sm:p-5 rounded-3xl flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <ThemeWalletMascot themeId={themeId} className="w-12 h-12 mt-0.5" />
              <div className="min-w-0 flex-1">
                <span className="text-[11px] font-bold tm-text-muted uppercase tracking-wider block">
                  {isVi ? 'Tổng tiền đã chi' : 'Total Spent'}
                </span>
                <div className="flex items-baseline gap-2.5 mt-0.5 flex-wrap">
                  <span className="font-display text-2xl sm:text-[28px] font-extrabold tm-text-ink tabular-nums leading-none">
                    {formatMoney(totalSpent, trip.currency, lang)}
                  </span>
                  <span className="text-xs tm-text-muted font-medium">
                    {isVi
                      ? `${unifiedExpenses.length} khoản chi`
                      : `${unifiedExpenses.length} ${unifiedExpenses.length === 1 ? 'expense' : 'expenses'}`}
                  </span>
                </div>
                {!isClassic && trip.budgetTotal > 0 && (() => {
                  const pct = Math.min(100, Math.round((totalSpent / trip.budgetTotal) * 100));
                  const isOver = totalSpent > trip.budgetTotal;
                  return (
                    <div className="mt-2.5 max-w-sm space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold tm-text-muted">
                        <span>{isVi ? 'Ngân sách:' : 'Budget:'} {formatMoney(trip.budgetTotal, trip.currency, lang)}</span>
                        <span className={isOver ? 'text-rose-600 font-bold' : 'tm-text-primary font-bold'}>{pct}%</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-white/80 border tm-border-theme overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${isOver ? 'bg-rose-500' : 'bg-[var(--tm-primary)]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="grid grid-cols-3 sm:flex sm:items-center gap-2 w-full sm:w-auto shrink-0">
              <button
                type="button"
                onClick={() => {
                  const resetIds = trip.members.map((m) => m.id);
                  setTitle('');
                  setAmount('');
                  setAddInputAmount('');
                  setAddInputCurrency(tripCurrency);
                  setAddExchangeRate('1');
                  setAttachedReceiptUrl(null);
                  setPaidBy('fund');
                  setSplitWith(resetIds);
                  setAddMemberSplits(calculateEvenSplits(0, resetIds));
                  setAddSplitWithSearch('');
                  setAddParticipantsFilter('all');
                  setIsAddParticipantsExpanded(true);
                  setAddFormError(null);
                  setShowExpenseForm(true);
                }}
                className="px-3 sm:px-4 py-2.5 tm-btn-primary font-bold text-xs sm:text-sm rounded-2xl transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
                title={isVi ? 'Thêm chi tiêu' : 'Add Expense'}
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{isVi ? 'Thêm' : 'Add'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsReceiptScannerOpen(true)}
                className="px-3 sm:px-3.5 py-2.5 tm-btn-soft font-bold text-xs sm:text-sm rounded-2xl transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap min-h-[44px]"
                title={isVi ? 'Quét hóa đơn AI' : 'Scan Receipt'}
              >
                <Camera className="w-4 h-4 tm-text-primary shrink-0" />
                <span>{isVi ? 'Quét' : 'Scan'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowQuickFxConverter((prev) => !prev)}
                className={`px-3 py-2.5 font-bold text-xs sm:text-sm rounded-2xl transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap min-h-[44px] ${
                  showQuickFxConverter
                    ? 'tm-btn-primary-soft'
                    : 'tm-btn-soft'
                }`}
                title={isVi ? 'Công cụ quy đổi tỷ giá nhanh' : 'Quick Currency Converter'}
              >
                <ArrowLeftRight className="w-4 h-4 tm-text-primary shrink-0" />
                <span>{isVi ? 'Tỷ giá' : 'FX'}</span>
              </button>
            </div>
          </div>

          {/* Inline Quick Multi-Currency Converter Drawer */}
          {showQuickFxConverter && (() => {
            const cAmt = parseFloat(convAmount) || 0;
            const cRate = getReferenceRate(convFromCurrency, convToCurrency, fxRates);
            const cOut = convertCurrencyWithRate(cAmt, cRate, convToCurrency);
            return (
              <div className="tm-card p-4 rounded-3xl border-[var(--tm-border-strong)] space-y-3 animate-in fade-in duration-150">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold tm-text-ink">
                    <ArrowLeftRight className="w-4 h-4 tm-text-primary" />
                    <span>{isVi ? 'Quy đổi ngoại tệ tự động' : 'Auto Multi-Currency Converter'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] tm-text-muted font-medium">
                      {formatExchangeRateText(convFromCurrency, convToCurrency, cRate, lang)}
                    </span>
                    <button
                      type="button"
                      onClick={handleRefreshExchangeRates}
                      disabled={isRefreshingFx}
                      className="p-1 tm-text-primary hover:bg-[var(--tm-primary-soft)] rounded-lg cursor-pointer transition-colors"
                      title={isVi ? 'Cập nhật tỷ giá' : 'Refresh rates'}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingFx ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={convAmount}
                      onChange={(e) => setConvAmount(e.target.value)}
                      className="tm-input flex-1 text-xs p-2 rounded-xl font-bold"
                    />
                    <select
                      value={convFromCurrency}
                      onChange={(e) => setConvFromCurrency(e.target.value)}
                      className="tm-input text-xs p-2 rounded-xl font-bold bg-[var(--tm-surface-soft)] cursor-pointer"
                    >
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const prevFrom = convFromCurrency;
                      setConvFromCurrency(convToCurrency);
                      setConvToCurrency(prevFrom);
                    }}
                    className="tm-btn-soft p-2 mx-auto rounded-xl cursor-pointer transition-colors"
                    title={isVi ? 'Đảo chiều tiền tệ' : 'Swap currencies'}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 tm-text-primary" />
                  </button>
                  <div className="flex items-center justify-between gap-2 p-2 rounded-xl tm-badge-primary">
                    <span className="text-sm font-extrabold tm-text-primary truncate tabular-nums">
                      {formatMoney(cOut, convToCurrency, lang)}
                    </span>
                    <select
                      value={convToCurrency}
                      onChange={(e) => setConvToCurrency(e.target.value)}
                      className="tm-input text-xs p-1 rounded-lg font-bold cursor-pointer"
                    >
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] tm-text-muted">
                  <span>
                    {isVi ? 'Nguồn tỷ giá: ' : 'Rate source: '}
                    <strong className="tm-text-ink">{fxSource}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const rate = getReferenceRate(convFromCurrency, tripCurrency, fxRates);
                      const converted =
                        convFromCurrency === tripCurrency
                          ? cAmt
                          : convertCurrencyWithRate(cAmt, rate, tripCurrency);
                      const resetIds = trip.members.map((m) => m.id);
                      setTitle('');
                      setAddInputCurrency(convFromCurrency);
                      setAddInputAmount(String(cAmt || ''));
                      setAddExchangeRate(String(rate));
                      setAmount(converted > 0 ? String(converted) : '');
                      setSplitWith(resetIds);
                      setAddMemberSplits(calculateEvenSplits(converted, resetIds));
                      setAddMemberPercents(calculateEvenPercents(resetIds));
                      setAddFormError(null);
                      setShowExpenseForm(true);
                    }}
                    className="tm-text-primary hover:underline font-bold cursor-pointer"
                  >
                    {isVi ? '+ Tạo khoản chi từ số tiền này' : '+ Create expense from amount'}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Block 2: Expenses History */}
          <div className="tm-card p-4 sm:p-5 rounded-3xl">
            <div className="pb-3 border-b tm-divider flex items-center justify-between gap-2">
              <h3 className="font-display font-bold tm-text-ink text-base">{t('expenses.historyTitle')}</h3>
              <span className="text-xs tm-text-muted font-medium">
                {isVi
                  ? `${unifiedExpenses.length} khoản chi`
                  : `${unifiedExpenses.length} ${unifiedExpenses.length === 1 ? 'expense' : 'expenses'}`}
              </span>
            </div>

            <div className="mt-3.5 space-y-2.5">
              {unifiedExpenses.length === 0 ? (
                <div className="text-center py-6 space-y-2">
                  <ThemeEmptyScene themeId={themeId} variant="expenses" className="w-32 h-22" />
                  <p className="text-xs tm-text-muted italic">
                    {isVi ? 'Chưa có khoản chi tiêu nào.' : 'No expenses recorded.'}
                  </p>
                </div>
              ) : (
                unifiedExpenses.map((item) => {
                  const linkedDay = item.dayNumber ? trip.days.find((d) => d.dayNumber === item.dayNumber) : null;
                  const rawDate = linkedDay?.date || item.date;
                  const dateStr = formatDisplayDate(rawDate);
                  const dateLabel = item.dayNumber
                    ? `${isVi ? `Ngày ${item.dayNumber}` : `Day ${item.dayNumber}`}${dateStr ? ` · ${dateStr}` : ''}`
                    : (dateStr || (isVi ? 'Chi tiêu thêm' : 'Manual'));

                  return (
                    <div
                      key={item.id}
                      onClick={() => handleOpenExpenseDetails(item)}
                      className="p-3 sm:p-3.5 rounded-2xl tm-card-soft hover:bg-[var(--tm-surface)] hover:border-[var(--tm-border-strong)] hover:shadow-xs transition-all flex flex-col gap-2 cursor-pointer group"
                      title={isVi ? 'Xem chi tiết chi tiêu' : 'View expense details'}
                    >
                      {/* Row 1: Icon + Full-width Title */}
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 w-full">
                        <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                          item.activityId
                            ? 'bg-emerald-100/90 text-emerald-700 group-hover:bg-emerald-200/90'
                            : 'tm-badge-primary'
                        }`}>
                          {item.activityId ? <RefreshCw className="w-4 h-4" /> : <Receipt className="w-4 h-4" />}
                        </div>
                        <h4 className="min-w-0 flex-1 text-xs sm:text-sm font-semibold tm-text-ink group-hover:tm-text-primary transition-colors truncate pr-0.5">
                          {item.title}
                        </h4>
                      </div>

                      {/* Row 2: Payer, participants, tags, date on left; amount & actions on right */}
                      <div className="flex items-center justify-between gap-2 pl-[42px] sm:pl-12">
                        <div className="text-[11px] tm-text-muted flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                          {item.paidBy === 'fund' ? (
                            <span className="font-bold text-amber-800 bg-amber-100/90 px-1.5 py-0.5 rounded-md inline-flex items-center gap-1 shrink-0">
                              <PiggyBank className="w-3 h-3 text-amber-700" />
                              <span>{isVi ? 'Quỹ' : 'Group Fund'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold tm-text-ink min-w-0 max-w-[140px]">
                              <img
                                src={getMemberAvatar(item.paidBy)}
                                alt={getMemberName(item.paidBy)}
                                className="w-4 h-4 rounded-full object-cover border tm-border-theme shrink-0"
                              />
                              <span className="truncate">{getMemberName(item.paidBy)}</span>
                            </span>
                          )}
                          <span className="shrink-0 tm-text-muted">
                            ({item.splitWith.length}{' '}
                            {isVi
                              ? 'người tham gia'
                              : item.splitWith.length === 1
                              ? 'participant'
                              : 'participants'})
                          </span>
                          <span className="text-[10px] sm:text-[11px] font-bold text-emerald-700 bg-emerald-100/90 px-1.5 py-0.5 rounded-md shrink-0 inline-flex items-center gap-1">
                            <Calendar className="w-2.5 h-2.5 text-emerald-600" />
                            <span>{dateLabel}</span>
                          </span>
                          {item.activityId && (
                            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded-md shrink-0">
                              {isVi ? 'Hoạt động' : 'Activity'}
                            </span>
                          )}
                          {item.receiptImageUrl && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setViewingReceiptImage(item.receiptImageUrl!);
                              }}
                              className="text-[10px] font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200/80 px-1.5 py-0.2 rounded-md shrink-0 flex items-center gap-1 cursor-pointer transition-colors"
                              title={isVi ? 'Xem ảnh hóa đơn' : 'View receipt image'}
                            >
                              <Camera className="w-3 h-3 text-violet-600" />
                              <span>{isVi ? 'Hóa đơn' : 'Receipt'}</span>
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                          <div className="flex flex-col items-end text-right mr-0.5">
                            <span className="text-xs sm:text-sm font-extrabold tm-text-ink group-hover:tm-text-primary transition-colors tabular-nums">
                              {formatMoney(item.amount, item.currency || trip.currency, lang)}
                            </span>
                            {item.originalCurrency &&
                              item.originalCurrency !== (item.currency || trip.currency) &&
                              item.originalAmount && (
                                <span className="text-[10px] font-medium tm-badge-primary px-1.5 py-0.5 rounded mt-0.5 tabular-nums">
                                  {formatMoney(item.originalAmount, item.originalCurrency, lang)}
                                </span>
                              )}
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenExpenseDetails(item);
                            }}
                            className="p-1.5 tm-text-muted hover:tm-text-primary hover:bg-[var(--tm-primary-soft)] rounded-lg transition-colors cursor-pointer"
                            title={isVi ? 'Chi tiết chi tiêu' : 'Expense details'}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpenseToDelete(item);
                            }}
                            className="p-1.5 tm-text-muted hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                            title={isVi ? 'Xóa chi tiêu' : 'Delete expense'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: QUỸ & CHIA TIỀN (2 Core Stats + Members & Settlements) */}
      {expenseSubTab === 'pool' && (
        <div className="space-y-4">
          {/* Top 2 Core Stats: Quỹ còn + Công nợ */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Stat 1: Số dư quỹ nhóm & Thủ quỹ */}
            <div className={`tm-card p-4 rounded-3xl flex flex-col justify-between gap-2 ${
              fundRemaining >= 0
                ? 'border-emerald-200/80'
                : 'border-rose-200/80'
            }`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tm-text-muted uppercase tracking-wider">
                  {isVi ? 'Số dư quỹ nhóm' : 'Fund Balance'}
                </span>
                <span className="text-[11px] font-medium tm-text-muted">
                  {isVi ? 'Đã góp: ' : 'Pool: '}
                  <strong className="tm-text-ink tabular-nums">{formatMoney(totalContributed, trip.currency, lang)}</strong>
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`font-display text-xl sm:text-2xl font-extrabold leading-tight tabular-nums ${
                  fundRemaining >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}>
                  {formatMoney(fundRemaining, trip.currency, lang)}
                </span>
                {onSetFundHolder && trip.members.length > 0 && (
                  <div className="flex items-center gap-1.5 max-w-full">
                    <span className="text-[11px] font-semibold tm-text-muted shrink-0">
                      {isVi ? 'Giữ quỹ:' : 'Treasurer:'}
                    </span>
                    <select
                      value={fundHolderId}
                      onChange={(e) => onSetFundHolder(e.target.value)}
                      className="tm-input max-w-full text-[11px] font-bold rounded-lg px-2 py-1 cursor-pointer"
                      title={isVi ? `Người giữ quỹ: ${fundHolder?.name || ''}` : `Treasurer: ${fundHolder?.name || ''}`}
                    >
                      {trip.members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Stat 2: Công nợ / Cần chuyển */}
            <div className="tm-card p-4 rounded-3xl flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tm-text-muted uppercase tracking-wider">
                  {isVi ? 'Công nợ' : 'Pending Settlements'}
                </span>
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                  activeSettlements.length === 0
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-rose-100 text-rose-700'
                }`}>
                  {activeSettlements.length === 0
                    ? (isVi ? 'Đã cân bằng' : 'Settled')
                    : (isVi ? `${activeSettlements.length} khoản chuyển` : `${activeSettlements.length} transfers`)}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className={`font-display text-xl sm:text-2xl font-extrabold leading-tight tabular-nums ${
                  totalPendingSettlementAmount > 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}>
                  {formatMoney(totalPendingSettlementAmount, trip.currency, lang)}
                </span>
                <span className="text-[11px] tm-text-muted">
                  {contributorsCount} {isVi ? 'thành viên đóng quỹ' : 'contributors'}
                </span>
              </div>
            </div>
          </div>

          {/* Block 1: Member Fund & Contribution Management Section */}
          <div className="tm-card p-4 sm:p-5 rounded-3xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b tm-divider">
              <h3 className="font-display font-bold tm-text-ink text-base flex items-center gap-2">
                <Users className="w-4 h-4 tm-text-primary" />
                <span>{isVi ? 'Thành viên & Quỹ đóng góp' : 'Members & Contribution Funds'}</span>
              </h3>

              <div className="flex flex-wrap items-center gap-2">
                {onAddMember && (
                  <button
                    type="button"
                    onClick={() => setShowAddMemberModal(true)}
                    className="py-1.5 px-3 tm-btn-soft font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5 tm-text-primary" />
                    <span>{isVi ? 'Thêm thành viên' : 'Add Member'}</span>
                  </button>
                )}
              </div>
            </div>

            {memberStats.length === 0 ? (
              <div className="p-6 text-center tm-card-soft rounded-2xl border-dashed space-y-2">
                <Users className="w-6 h-6 tm-text-muted mx-auto" />
                <p className="text-xs font-bold tm-text-ink">
                  {isVi ? 'Chưa có người tham gia' : 'No participants yet'}
                </p>
                <p className="text-[11px] tm-text-muted max-w-xs mx-auto">
                  {isVi
                    ? 'Thêm thành viên để bắt đầu chia chi phí.'
                    : 'Add members to start splitting expenses.'}
                </p>
                {onAddMember && (
                  <button
                    type="button"
                    onClick={() => setShowAddMemberModal(true)}
                    className="mt-1 py-1.5 px-3.5 tm-btn-primary font-bold text-xs rounded-xl transition-all inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{isVi ? 'Thêm thành viên' : 'Add Member'}</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {memberStats.map(({ member, contributed, paidExtra, used, remainingBalance }) => {
                  const isTreasurer = member.id === fundHolderId;
                  const isEditing = editingContribMemberId === member.id;

                  return (
                    <div
                      key={member.id}
                      className={`p-4 rounded-2xl border transition-all ${
                        isTreasurer
                          ? 'bg-[var(--tm-primary-soft)]/50 border-[var(--tm-border-strong)] ring-1 ring-[var(--tm-primary)]/20'
                          : 'tm-card-soft hover:bg-[var(--tm-surface)]'
                      }`}
                    >
                      {/* Member Header */}
                      <div className="flex items-center justify-between gap-2 pb-2.5 border-b tm-divider">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {onUpdateMember ? (
                            <label
                              className="relative group/avatar cursor-pointer shrink-0"
                              title={isVi ? 'Đổi ảnh đại diện thành viên' : 'Change member avatar'}
                            >
                              <img
                                src={resolveMemberAvatar(member, userProfile, trip.creatorId)}
                                alt={member.name}
                                className="w-9 h-9 rounded-full object-cover border-2 border-white shadow-2xs shrink-0 group-hover/avatar:opacity-80 transition-opacity"
                              />
                              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[var(--tm-primary)] text-[var(--tm-btn-text,#ffffff)] border border-white flex items-center justify-center shadow-2xs">
                                {uploadingMemberId === member.id ? (
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                ) : (
                                  <Camera className="w-2.5 h-2.5" />
                                )}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (file) {
                                    handleMemberAvatarUpload(member, file);
                                  }
                                }}
                              />
                            </label>
                          ) : (
                            <img
                              src={resolveMemberAvatar(member, userProfile, trip.creatorId)}
                              alt={member.name}
                              className="w-9 h-9 rounded-full object-cover border-2 border-white shadow-2xs shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-xs sm:text-sm tm-text-ink break-words">{member.name}</span>
                              {isTreasurer && (
                                <span className="text-[10px] font-bold tm-badge-primary px-1.5 py-0.2 rounded-full shrink-0 flex items-center gap-0.5">
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>{isVi ? 'Giữ quỹ' : 'Treasurer'}</span>
                                </span>
                              )}
                              {member.invitationStatus === 'pending' && (
                                <span className="text-[10px] font-bold text-amber-700 bg-amber-100/90 border border-amber-200 px-1.5 py-0.2 rounded-full shrink-0 flex items-center gap-1">
                                  <Clock className="w-2.5 h-2.5 text-amber-600" />
                                  <span>{isVi ? 'Chờ đồng ý' : 'Pending'}</span>
                                </span>
                              )}
                        {(member.invitationStatus === 'accepted' || (member.isRegistered && member.invitationStatus !== 'pending')) && (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100/90 border border-emerald-200 px-1.5 py-0.2 rounded-full shrink-0 flex items-center gap-0.5" title={isVi ? 'Đã tham gia chuyến đi' : 'Joined member'}>
                            <UserCheck className="w-2.5 h-2.5 text-emerald-600" />
                            <span>{isVi ? 'Đã tham gia' : 'Joined'}</span>
                          </span>
                        )}
                        {member.invitationStatus === 'offline' && (
                          <span className="text-[10px] font-medium tm-text-muted tm-card-soft px-1.5 py-0.2 rounded-full shrink-0">
                            {isVi ? 'Ngoại tuyến' : 'Offline'}
                          </span>
                        )}
                      </div>
                      {(member.email || member.phone) && (
                        <p className="text-[11px] tm-text-muted truncate flex items-center gap-1 mt-0.5">
                          {member.email && <span>{member.email}</span>}
                          {member.email && member.phone && <span>•</span>}
                          {member.phone && <span>{member.phone}</span>}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Actions for member */}
                  <div className="flex items-center gap-1 shrink-0">
                    {/* Set as Treasurer button */}
                    {!isTreasurer && onSetFundHolder && (
                      <button
                        type="button"
                        onClick={() => onSetFundHolder(member.id)}
                        className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                        title={isVi ? 'Đặt làm người giữ quỹ' : 'Set as treasurer'}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Delete Member button */}
                    {onDeleteMember && trip.members.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setMemberToDelete(member)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                        title={isVi ? 'Xóa thành viên' : 'Delete member'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Member Breakdown: Tiền đã góp, Đã trả thêm, Tiền đã dùng, Số dư còn lại */}
                <div className="mt-3 space-y-2 text-xs">
                  {/* Tiền đã góp */}
                  <div className="flex items-center justify-between">
                    <span className="tm-text-muted font-medium flex items-center gap-1">
                      <PiggyBank className="w-3.5 h-3.5 tm-text-primary" />
                      <span>{isVi ? 'Tiền đã góp:' : 'Contributed:'}</span>
                    </span>

                    {isEditing ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          placeholder="0"
                          value={editingContribValue}
                          onChange={(e) => setEditingContribValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.stopPropagation();
                              handleSaveInlineContribution(member.id);
                            }
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditingContribMemberId(null);
                            }
                          }}
                          className="tm-input w-24 text-right text-xs font-bold px-2 py-0.5 rounded-md"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleSaveInlineContribution(member.id);
                          }}
                          className="p-1 tm-text-primary hover:bg-[var(--tm-primary-soft)] rounded cursor-pointer"
                          title={isVi ? 'Lưu' : 'Save'}
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingContribMemberId(null)}
                          className="p-1 text-slate-400 hover:bg-slate-200 rounded cursor-pointer"
                          title={isVi ? 'Hủy' : 'Cancel'}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-slate-800">
                          {formatMoney(contributed, trip.currency, lang)}
                        </span>
                        {onUpdateMember && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingContribMemberId(member.id);
                              setEditingContribValue(String(contributed));
                            }}
                            className="p-1 tm-text-muted hover:text-[var(--tm-primary)] hover:bg-[var(--tm-primary-soft)] rounded transition-colors cursor-pointer"
                            title={isVi ? 'Sửa số tiền đã góp' : 'Edit contribution'}
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Đã trả thêm: giá trị chi phí người đã chi tiền khi hoàn thành hoạt động / chi tiêu */}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium flex items-center gap-1" title={isVi ? 'Giá trị chi phí người này đã trực tiếp chi tiền' : 'Amount paid for group expenses'}>
                      <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                      <span>{isVi ? 'Đã trả thêm:' : 'Paid extra:'}</span>
                    </span>
                    <span className="font-bold text-slate-800">
                      {formatMoney(paidExtra, trip.currency, lang)}
                    </span>
                  </div>

                  {/* Tiền đã dùng: chi phí được chia ra trong thành viên tham gia khi hoàn thành hoạt động / chi tiêu */}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-medium flex items-center gap-1" title={isVi ? 'Chi phí được chia ra cho thành viên này tham gia' : 'Share consumed by this member'}>
                      <Receipt className="w-3.5 h-3.5 text-indigo-600" />
                      <span>{isVi ? 'Tiền đã dùng:' : 'Used / Consumed:'}</span>
                    </span>
                    <span className="font-bold text-slate-800">
                      {formatMoney(used, trip.currency, lang)}
                    </span>
                  </div>

                  {/* Số dư còn lại: Công thức A góp + A đã trả thêm - A đã dùng (ĐÃ BỎ CHỮ Góp + Trả thêm - Dùng) */}
                  <div className={`mt-2 pt-2.5 border-t border-slate-200 flex items-center justify-between ${
                    remainingBalance > 0 
                      ? 'text-emerald-700' 
                      : remainingBalance < 0 
                      ? 'text-rose-600' 
                      : 'text-slate-600'
                  }`}>
                    <div>
                      <span className="font-bold text-xs block">
                        {isVi ? 'Số dư còn lại:' : 'Remaining Balance:'}
                      </span>
                    </div>

                    <div className="text-right">
                      <span className={`text-xs sm:text-sm font-extrabold ${
                        remainingBalance > 0 
                          ? 'text-emerald-700' 
                          : remainingBalance < 0 
                          ? 'text-rose-600' 
                          : 'text-slate-700'
                      }`}>
                        {remainingBalance > 0 ? '+' : ''}{formatMoney(remainingBalance, trip.currency, lang)}
                      </span>
                      <span className={`text-[10px] font-bold block ${
                        remainingBalance > 0 
                          ? 'text-emerald-600' 
                          : remainingBalance < 0 
                          ? 'text-rose-500' 
                          : 'text-slate-400'
                      }`}>
                        {remainingBalance > 0 
                          ? (isVi ? '(Được nhận lại)' : '(To receive)') 
                          : remainingBalance < 0 
                          ? (isVi ? '(Cần đóng thêm)' : '(To pay in)') 
                          : (isVi ? '(Đã cân bằng)' : '(Settled)')}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
        )}
      </div>

          {/* Block 2: Settlements Calculation ("Ai nợ ai" / "Quyết toán") */}
          <div className="tm-card p-4 sm:p-5 rounded-3xl">
            <div className="flex items-center justify-between pb-3 border-b tm-divider">
              <h3 className="font-display font-semibold tm-text-ink text-base">{t('expenses.settlementSummary')}</h3>

              <button
                type="button"
                onClick={handleCopySettlement}
                className={`px-2.5 py-1.5 rounded-xl border text-xs flex items-center gap-1.5 transition-all cursor-pointer ${
                  copiedSettlement
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'tm-btn-soft'
                }`}
                title={isVi ? 'Sao chép bảng quyết toán' : 'Copy settlement to clipboard'}
              >
                {copiedSettlement ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-[11px] font-semibold">{isVi ? 'Đã sao chép!' : 'Copied!'}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span className="text-[11px] font-medium">{isVi ? 'Sao chép' : 'Copy'}</span>
                  </>
                )}
              </button>
            </div>

            {/* Toggle Tối ưu hóa nợ (Splitwise-style) */}
            <div className="mt-3 p-2.5 tm-card-soft rounded-xl flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 tm-text-primary" />
                <span className="text-xs font-semibold tm-text-ink">
                  {isVi ? 'Tối ưu hóa số lần chuyển' : 'Simplify Debts'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsSimplifiedDebts(!isSimplifiedDebts)}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                  isSimplifiedDebts ? 'bg-[var(--tm-primary)]' : 'bg-slate-300'
                }`}
                title={isVi ? 'Bật/Tắt chế độ tối ưu hóa nợ nhóm' : 'Toggle simplified debts'}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                    isSimplifiedDebts ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="mt-3.5 space-y-2.5">
              {activeSettlements.length === 0 ? (
                <div className="p-4 text-center bg-emerald-50/60 rounded-xl border border-emerald-100">
                  <CheckCircle className="w-6 h-6 text-emerald-600 mx-auto mb-1" />
                  <p className="text-xs font-semibold text-emerald-900">{t('expenses.allSettled')}</p>
                  <p className="text-[11px] text-emerald-700 mt-0.5">
                    {trip.members.length === 0
                      ? (isVi ? 'Chưa có người tham gia.' : 'No participants to settle.')
                      : fundRemaining >= 0
                      ? (isVi ? 'Tất cả thành viên đều đã cân bằng.' : 'All members are settled.')
                      : (isVi ? 'Không có công nợ cá nhân.' : t('expenses.noPendingDebts'))}
                  </p>
                </div>
              ) : (
                activeSettlements.map((s, idx) => (
                  <div key={idx} className="p-3 tm-card-soft hover:bg-[var(--tm-surface)] rounded-2xl flex items-center justify-between gap-2 transition-colors">
                    <div className="flex items-center gap-1.5 min-w-0 pr-1">
                      {s.from === 'fund' ? (
                        <span className="w-5 h-5 rounded-full bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0">
                          <PiggyBank className="w-3 h-3 text-amber-700" />
                        </span>
                      ) : (
                        <img
                          src={getMemberAvatar(s.from)}
                          alt={getMemberName(s.from)}
                          className="w-5 h-5 rounded-full object-cover border border-white shadow-2xs shrink-0"
                        />
                      )}
                      <p className="text-xs font-medium tm-text-ink truncate">
                        <span className="tm-text-ink font-semibold">{getMemberName(s.from)}</span>{' '}
                        <span className="text-rose-600 text-[11px] font-normal">{t('expenses.owes')}</span>{' '}
                        <span className="tm-text-primary font-semibold">{getMemberName(s.to)}</span>
                      </p>
                      {s.to === 'fund' ? (
                        <span className="w-5 h-5 rounded-full bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0">
                          <PiggyBank className="w-3 h-3 text-amber-700" />
                        </span>
                      ) : (
                        <img
                          src={getMemberAvatar(s.to)}
                          alt={getMemberName(s.to)}
                          className="w-5 h-5 rounded-full object-cover border border-white shadow-2xs shrink-0"
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-xs font-semibold text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-100 shrink-0 tabular-nums">
                        {formatMoney(s.amount, trip.currency, lang)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenVietQRModal(s)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg tm-btn-primary-soft text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                        title={isVi ? 'Tạo mã VietQR' : 'Generate VietQR code'}
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>QR</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Thêm chi tiêu (Popup) */}
      {showExpenseForm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="relative w-full max-w-lg tm-card rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[88vh] my-auto overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 tm-modal-header shrink-0">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <span>🧾</span>
                <span>{isVi ? 'Thêm chi tiêu' : 'Add Expense'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowExpenseForm(false)}
                className="p-1.5 text-white/85 hover:text-white rounded-xl hover:bg-white/15 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <form noValidate onSubmit={handleFormSubmit} className="flex flex-col flex-1 overflow-hidden min-h-0">
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 overscroll-contain">
                {/* Form Error Alert */}
                {addFormError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{addFormError}</span>
                  </div>
                )}

                {/* AI Receipt Scanning Trigger Banner */}
                <div className="p-3 tm-card-soft border-[var(--tm-border-strong)] rounded-2xl flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-xl bg-[var(--tm-primary-soft)] tm-text-primary flex items-center justify-center shrink-0">
                      <Sparkles className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold tm-text-ink leading-tight">
                        {isVi ? 'Bạn có hóa đơn hoặc biên lai giấy?' : 'Have a paper receipt or bill photo?'}
                      </p>
                      <p className="text-[10px] tm-text-primary font-normal mt-0.5">
                        {isVi ? 'Quét để AI tự động điền tên quán, số tiền & ngày' : 'Let AI auto-fill merchant, total & date'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExpenseForm(false);
                      setIsReceiptScannerOpen(true);
                    }}
                    className="tm-btn-primary px-2.5 py-1.5 text-xs font-semibold rounded-xl transition-colors cursor-pointer shrink-0 flex items-center gap-1"
                  >
                    <Camera className="w-3 h-3" />
                    <span>{isVi ? 'Quét ngay' : 'Scan'}</span>
                  </button>
                </div>

                {/* Attached Receipt Image Thumbnail Preview if present */}
                {attachedReceiptUrl && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={attachedReceiptUrl}
                        alt="Attached Receipt"
                        onClick={() => setViewingReceiptImage(attachedReceiptUrl)}
                        className="w-10 h-10 object-cover rounded-lg border border-slate-200 cursor-pointer hover:opacity-80 transition-opacity"
                        title={isVi ? 'Bấm để xem ảnh phóng to' : 'Click to view full image'}
                      />
                      <div>
                        <span className="text-xs font-medium text-slate-800 block">
                          {isVi ? 'Ảnh biên lai đã đính kèm' : 'Attached receipt image'}
                        </span>
                        <span className="text-[10px] text-teal-700 font-medium">
                          {isVi ? '✓ Đã nhận diện bởi AI' : '✓ Extracted with AI'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedReceiptUrl(null)}
                      className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                      title={isVi ? 'Gỡ ảnh' : 'Remove image'}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isVi ? 'Tên chi tiêu *' : 'Description *'}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={isVi ? 'VD: Ăn tối lẩu gà lá é' : 'e.g. Group dinner'}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isVi ? 'Số tiền & Loại tiền' : 'Amount & Currency'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        required
                        placeholder="0"
                        value={addInputAmount}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAddInputAmount(val);
                          syncAddConvertedAmount(val, addInputCurrency, addExchangeRate);
                          setAddFormError(null);
                        }}
                        className="flex-1 text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden font-bold text-slate-900 min-w-0"
                      />
                      <select
                        aria-label={isVi ? 'Loại tiền tệ khoản chi' : 'Expense currency'}
                        value={addInputCurrency}
                        onChange={(e) => {
                          const nextCur = normalizeCurrencyCode(e.target.value);
                          const nextRate =
                            nextCur === tripCurrency
                              ? '1'
                              : String(getReferenceRate(nextCur, tripCurrency, fxRates));
                          setAddInputCurrency(nextCur);
                          setAddExchangeRate(nextRate);
                          syncAddConvertedAmount(addInputAmount, nextCur, nextRate);
                          setAddFormError(null);
                        }}
                        className="w-24 text-xs p-2.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-800 cursor-pointer focus:ring-2 focus:ring-teal-500 focus:outline-hidden shrink-0"
                      >
                        {SUPPORTED_CURRENCIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.code}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t('itinerary.fieldCategory')}
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as CategoryType)}
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden cursor-pointer"
                    >
                      <option value="food">{t('cat.food')}</option>
                      <option value="stay">{t('cat.stay')}</option>
                      <option value="transport">{t('cat.transport')}</option>
                      <option value="sightseeing">{t('cat.sightseeing')}</option>
                      <option value="shopping">{t('cat.shopping')}</option>
                      <option value="activity">{isVi ? 'Hoạt động trải nghiệm' : 'Activity'}</option>
                      <option value="other">{t('cat.other')}</option>
                    </select>
                  </div>
                </div>

                {/* Multi-Currency Exchange Rate Conversion Bar */}
                {addInputCurrency !== tripCurrency && (
                  <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2 animate-in fade-in duration-150">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-teal-900 flex items-center gap-1.5">
                        <ArrowLeftRight className="w-3.5 h-3.5 text-teal-600" />
                        <span>
                          {isVi ? 'Quy đổi sang quỹ nhóm' : 'Converted to trip currency'} ({tripCurrency})
                        </span>
                      </span>
                      <span className="font-extrabold text-teal-800">
                        = {formatMoney(parseFloat(amount) || 0, tripCurrency, lang)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-slate-600 font-medium">1 {addInputCurrency} =</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="1"
                        value={addExchangeRate}
                        onChange={(e) => {
                          const nextRate = e.target.value;
                          setAddExchangeRate(nextRate);
                          syncAddConvertedAmount(addInputAmount, addInputCurrency, nextRate);
                          setAddFormError(null);
                        }}
                        className="w-28 text-xs font-bold px-2 py-1 rounded-lg border border-teal-300 bg-white text-slate-900 focus:ring-1 focus:ring-teal-500 focus:outline-hidden"
                      />
                      <span className="text-slate-600 font-semibold">{tripCurrency}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const refRate = String(getReferenceRate(addInputCurrency, tripCurrency, fxRates));
                          setAddExchangeRate(refRate);
                          syncAddConvertedAmount(addInputAmount, addInputCurrency, refRate);
                        }}
                        className="ml-auto text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                      >
                        {isVi ? 'Dùng tỷ giá tham khảo' : 'Reset rate'}
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {t('expenses.fieldPaidBy')}
                  </label>
                  <select
                    value={paidBy}
                    onChange={(e) => setPaidBy(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden font-medium cursor-pointer"
                  >
                    <option value="fund">💰 {isVi ? 'Quỹ' : 'Group Fund'}</option>
                    {trip.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} {m.id === fundHolderId ? (isVi ? '(Thủ quỹ nhóm)' : '(Treasurer)') : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Người tham gia */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <label
                      onClick={() => setIsAddParticipantsExpanded(!isAddParticipantsExpanded)}
                      className="text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer select-none min-w-0"
                    >
                      <Users className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span className="truncate">{isVi ? 'Người tham gia' : 'Participants'}</span>
                      <span className="text-[11px] font-semibold text-teal-700 bg-teal-100/70 px-1.5 py-0.5 rounded-full shrink-0">
                        {splitWith.length}/{trip.members.length}{' '}
                        {isVi ? 'người' : trip.members.length === 1 ? 'member' : 'members'}
                      </span>
                    </label>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isAddParticipantsExpanded && (
                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-bold">
                          <button
                            type="button"
                            onClick={() => {
                              setAddSplitMode('amount');
                              setAddFormError(null);
                            }}
                            className={`px-1.5 py-0.5 rounded-md cursor-pointer transition-colors ${
                              addSplitMode === 'amount' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-500'
                            }`}
                          >
                            {trip.currency || 'VND'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const totalNum = parseFloat(amount) || 0;
                              if (totalNum > 0) {
                                const pcts: { [id: string]: string } = {};
                                splitWith.forEach((id) => {
                                  const v = parseFloat(addMemberSplits[id] || '0') || 0;
                                  pcts[id] = String(Math.round((v / totalNum) * 10000) / 100);
                                });
                                setAddMemberPercents(pcts);
                              } else {
                                setAddMemberPercents(calculateEvenPercents(splitWith));
                              }
                              setAddSplitMode('percent');
                              setAddFormError(null);
                            }}
                            className={`px-1.5 py-0.5 rounded-md cursor-pointer transition-colors flex items-center gap-0.5 ${
                              addSplitMode === 'percent' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-500'
                            }`}
                          >
                            <Percent className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      )}

                      {isAddParticipantsExpanded && (
                        <button
                          type="button"
                          onClick={handleSelectAllAddSplitWith}
                          className="text-[11px] text-teal-700 hover:text-teal-900 font-semibold px-2 py-0.5 rounded-md hover:bg-teal-100/60 cursor-pointer transition-colors"
                        >
                          {splitWith.length === trip.members.length
                            ? (isVi ? 'Bỏ chọn' : 'Deselect all')
                            : (isVi ? 'Chọn tất cả' : 'Select all')}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setIsAddParticipantsExpanded(!isAddParticipantsExpanded)}
                        className="p-1 rounded-lg text-teal-800 hover:bg-teal-100/80 cursor-pointer transition-colors border border-teal-300/80 bg-white shadow-2xs flex items-center justify-center"
                        title={isAddParticipantsExpanded ? (isVi ? 'Thu gọn' : 'Collapse') : (isVi ? 'Mở rộng' : 'Expand')}
                        aria-label={isAddParticipantsExpanded ? 'Collapse' : 'Expand'}
                      >
                        {isAddParticipantsExpanded ? (
                          <ChevronUp className="w-4 h-4 text-teal-700" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-teal-700" />
                        )}
                      </button>
                    </div>
                  </div>

                  {!isAddParticipantsExpanded ? (
                    <div
                      onClick={() => setIsAddParticipantsExpanded(true)}
                      className="p-2.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between cursor-pointer hover:bg-slate-100/70 transition-colors shadow-2xs group"
                    >
                      <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0">
                        <div className="flex -space-x-1.5 overflow-hidden shrink-0">
                          {splitWith.slice(0, 6).map((id) => {
                            const m = trip.members.find((mb) => mb.id === id);
                            if (!m) return null;
                            return (
                              <img
                                key={id}
                                src={resolveMemberAvatar(m, userProfile, trip.creatorId)}
                                alt={m.name}
                                title={m.name}
                                className="w-5 h-5 rounded-full object-cover border-2 border-white ring-1 ring-teal-300"
                              />
                            );
                          })}
                        </div>
                        <span className="text-xs text-slate-700 font-medium truncate">
                          {splitWith.length === trip.members.length
                            ? (isVi ? 'Tất cả thành viên đang tham gia' : 'All members participating')
                            : `${splitWith.length} ${isVi ? 'thành viên tham gia' : splitWith.length === 1 ? 'member participating' : 'members participating'}`}
                        </span>
                      </div>
                      <ChevronDown className="w-4 h-4 text-teal-700 shrink-0 ml-2 group-hover:translate-y-0.5 transition-transform" />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {trip.members.length > 3 && (
                        <div className="flex items-center gap-2">
                          <div className="relative flex-1">
                            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                            <input
                              type="text"
                              placeholder={isVi ? 'Tìm người tham gia...' : 'Search participants...'}
                              aria-label={isVi ? 'Tìm người tham gia' : 'Search participants'}
                              value={addSplitWithSearch}
                              onChange={(e) => setAddSplitWithSearch(e.target.value)}
                              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                            />
                          </div>
                          <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 shrink-0 text-[10px] font-semibold">
                            <button
                              type="button"
                              onClick={() => setAddParticipantsFilter('all')}
                              className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                                addParticipantsFilter === 'all'
                                  ? 'bg-teal-600 text-white font-bold'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {isVi ? 'Tất cả' : 'All'} ({trip.members.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => setAddParticipantsFilter('selected')}
                              className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                                addParticipantsFilter === 'selected'
                                  ? 'bg-teal-600 text-white font-bold'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {isVi ? 'Đã chọn' : 'Selected'} ({splitWith.length})
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="max-h-48 overflow-y-auto space-y-1.5 p-2 bg-slate-50/60 rounded-xl border border-slate-200 overscroll-contain">
                        {trip.members
                          .filter((m) => {
                            const matchSearch = m.name.toLowerCase().includes(addSplitWithSearch.toLowerCase());
                            if (!matchSearch) return false;
                            if (addParticipantsFilter === 'selected') {
                              return splitWith.includes(m.id);
                            }
                            return true;
                          })
                          .sort((a, b) => {
                            const aSelected = splitWith.includes(a.id) ? 1 : 0;
                            const bSelected = splitWith.includes(b.id) ? 1 : 0;
                            return bSelected - aSelected;
                          })
                          .map((member) => {
                            const isSelected = splitWith.includes(member.id);
                            return (
                              <div
                                key={member.id}
                                onClick={() => handleToggleMemberSplit(member.id)}
                                className={`w-full flex items-center justify-between p-2 rounded-lg transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-teal-50 text-teal-950 font-semibold border border-teal-300'
                                    : 'hover:bg-slate-100 bg-white text-slate-700 border border-slate-200/60'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <div
                                    className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors ${
                                      isSelected ? 'bg-teal-600 border-teal-600 text-white' : 'border-slate-300 bg-white'
                                    }`}
                                  >
                                    {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                  </div>
                                  <img
                                    src={resolveMemberAvatar(member, userProfile, trip.creatorId)}
                                    alt={member.name}
                                    className="w-5 h-5 rounded-full object-cover border border-slate-200"
                                  />
                                  <span className="text-xs truncate">{member.name}</span>
                                </div>

                                {isSelected && (
                                  <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                    {addSplitMode === 'percent' ? (
                                      <div className="flex items-center gap-1">
                                        <span className="text-[10px] text-slate-500 font-normal">
                                          {formatMoney(parseFloat(addMemberSplits[member.id] || '0') || 0, trip.currency, lang)}
                                        </span>
                                        <div className="relative flex items-center">
                                          <input
                                            type="number"
                                            min="0"
                                            max="100"
                                            step="any"
                                            placeholder="0"
                                            value={addMemberPercents[member.id] ?? ''}
                                            onChange={(e) => {
                                              e.stopPropagation();
                                              const pctStr = e.target.value;
                                              const pctNum = parseFloat(pctStr) || 0;
                                              const totalCost = parseFloat(amount) || 0;
                                              setAddMemberPercents((prev) => ({ ...prev, [member.id]: pctStr }));
                                              setAddMemberSplits((prev) => ({
                                                ...prev,
                                                [member.id]: String(Math.round(((totalCost * pctNum) / 100) * 100) / 100),
                                              }));
                                              setAddFormError(null);
                                            }}
                                            className="w-16 text-right text-xs font-bold pl-1.5 pr-4 py-1 bg-white border border-teal-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-teal-500 text-slate-800"
                                          />
                                          <span className="absolute right-1.5 text-[10px] font-bold text-slate-400 pointer-events-none">%</span>
                                        </div>
                                      </div>
                                    ) : (
                                      <input
                                        type="number"
                                        min="0"
                                        step="any"
                                        placeholder="0"
                                        value={addMemberSplits[member.id] ?? ''}
                                        onChange={(e) => {
                                          e.stopPropagation();
                                          const val = e.target.value;
                                          setAddMemberSplits((prev) => {
                                            const next = { ...prev, [member.id]: val };
                                            const totalCostNum = parseFloat(amount) || 0;
                                            const nextSum = splitWith.reduce((acc, mId) => acc + (parseFloat(next[mId] || '0') || 0), 0);
                                            if (Math.abs(nextSum - totalCostNum) < 0.05) {
                                              setAddFormError(null);
                                            }
                                            return next;
                                          });
                                        }}
                                        className="w-24 text-right text-xs font-bold px-2 py-1 bg-white border border-teal-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-teal-500 text-slate-800"
                                      />
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        {trip.members.filter((m) => m.name.toLowerCase().includes(addSplitWithSearch.toLowerCase())).length === 0 && (
                          <p className="text-xs text-center text-slate-400 py-2">
                            {isVi ? 'Không tìm thấy người này' : 'No participant found'}
                          </p>
                        )}
                      </div>

                      {/* Thanh đối chiếu */}
                      {(() => {
                        const memberSplitsTotal = splitWith.reduce((acc, mId) => {
                          const val = parseFloat(addMemberSplits[mId] || '0');
                          return acc + (isNaN(val) ? 0 : val);
                        }, 0);
                        const pctTotal = splitWith.reduce((acc, mId) => acc + (parseFloat(addMemberPercents[mId] || '0') || 0), 0);
                        const totalCostNum = parseFloat(amount) || 0;
                        const diff = Math.round((memberSplitsTotal - totalCostNum) * 100) / 100;
                        const isBalanced = addSplitMode === 'percent'
                          ? Math.abs(pctTotal - 100) < 0.1
                          : Math.abs(diff) < 0.01;

                        return (
                          <div className={`p-3 rounded-xl border transition-colors text-xs ${
                            isBalanced
                              ? 'bg-teal-50/80 border-teal-200 text-teal-900'
                              : 'bg-amber-50/80 border-amber-200 text-amber-900'
                          }`}>
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-1.5 font-bold">
                                {isBalanced ? (
                                  <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />
                                ) : (
                                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                                )}
                                <span className="text-slate-600 font-semibold">{isVi ? 'Tổng:' : 'Total:'}</span>
                                <span className="font-extrabold text-slate-900">
                                  {addSplitMode === 'percent'
                                    ? `${Math.round(pctTotal * 100) / 100}% (${formatMoney(memberSplitsTotal, trip.currency, lang)})`
                                    : formatMoney(memberSplitsTotal, trip.currency, lang)}
                                </span>
                              </div>
                            </div>

                            {!isBalanced && (
                              <div className="mt-1 pl-4 text-xs font-semibold text-amber-700">
                                {addSplitMode === 'percent'
                                  ? (isVi ? `Cần tổng bằng 100% (hiện chênh ${(pctTotal - 100).toFixed(1)}%)` : `Must equal 100% (diff ${(pctTotal - 100).toFixed(1)}%)`)
                                  : diff > 0
                                  ? (isVi ? `Dư: +${formatMoney(diff, trip.currency, lang)}` : `Over: +${formatMoney(diff, trip.currency, lang)}`)
                                  : (isVi ? `Thiếu: -${formatMoney(Math.abs(diff), trip.currency, lang)}` : `Short: -${formatMoney(Math.abs(diff), trip.currency, lang)}`)}
                              </div>
                            )}

                            {!isBalanced && (
                              <div className="grid grid-cols-2 gap-2 mt-2.5 pt-2.5 border-t border-amber-200/70">
                                {addSplitMode === 'amount' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAmount(String(memberSplitsTotal));
                                      setAddFormError(null);
                                    }}
                                    className="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white rounded-lg font-bold text-xs transition-all cursor-pointer shadow-2xs text-center"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                                    <span className="truncate">{isVi ? 'Cập nhật' : 'Update'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAddMemberSplits(calculateEvenSplits(totalCostNum, splitWith));
                                    setAddMemberPercents(calculateEvenPercents(splitWith));
                                    setAddFormError(null);
                                  }}
                                  className={`flex items-center justify-center gap-1.5 py-1.5 px-2 bg-white hover:bg-slate-100 active:scale-[0.98] text-slate-700 border border-slate-300 rounded-lg font-bold text-xs transition-all cursor-pointer shadow-2xs text-center ${
                                    addSplitMode === 'percent' ? 'col-span-2' : ''
                                  }`}
                                >
                                  <RotateCcw className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                                  <span className="truncate">{isVi ? 'Chia đều lại' : 'Split equally'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-2 px-4 sm:px-6 py-3 border-t border-slate-100 shrink-0 bg-slate-50/80">
                <button
                  type="button"
                  onClick={() => setShowExpenseForm(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
                >
                  {isVi ? 'Hủy' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="tm-btn-primary px-5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  {isVi ? 'Lưu' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4. Modal: Thêm thành viên mới bằng Email hoặc SĐT */}
      {showAddMemberModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="tm-card w-full max-w-md rounded-3xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 tm-modal-header text-white">
              <div>
                <h3 className="font-display font-bold text-white text-base flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-white" />
                  <span>{isVi ? 'Thêm thành viên vào chuyến đi' : 'Add Trip Member'}</span>
                </h3>
                <p className="text-[11px] text-white/85 mt-0.5">
                  {isVi 
                    ? 'Nhập Email hoặc SĐT để kết nối tài khoản hoặc thêm ngoại tuyến.' 
                    : 'Enter Email or Phone to invite registered user or add offline.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddMemberModal(false);
                  setNewMemberContact('');
                  setMatchedUser(null);
                  setNewMemberName('');
                  setNewMemberAvatar('');
                  setNewMemberContributed('0');
                  setAddMemberError(null);
                }}
                className="text-white/85 hover:text-white p-1.5 rounded-xl hover:bg-white/15 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form noValidate onSubmit={handleSaveAddMember} className="p-5 space-y-4">
              {addMemberError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{addMemberError}</span>
                </div>
              )}
              {/* Input: Email hoặc Số điện thoại */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-teal-600" />
                    <span>{isVi ? 'Email hoặc Số điện thoại' : 'Email or Phone Number'}</span>
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {isVi ? 'Tra cứu tài khoản tự động' : 'Auto account lookup'}
                  </span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder={isVi ? 'Nhập email hoặc SĐT bạn đồng hành...' : 'Enter member email or phone...'}
                    value={newMemberContact}
                    onChange={(e) => setNewMemberContact(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 focus:outline-hidden"
                    autoFocus
                  />
                  {isSearchingUser && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1 text-[11px] text-teal-600 font-medium">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>{isVi ? 'Đang tìm...' : 'Searching...'}</span>
                    </div>
                  )}
                </div>

                {/* Account Match Status Card */}
                {matchedUser && (
                  <div className="mt-2.5 p-3 bg-emerald-50/80 rounded-xl border border-emerald-200 text-xs animate-in fade-in duration-150 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        <span>{isVi ? 'Đã có tài khoản TripMate' : 'Registered TripMate Account'}</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 pt-0.5">
                      <img
                        src={matchedUser.avatar}
                        alt={matchedUser.displayName}
                        className="w-8 h-8 rounded-full object-cover border border-emerald-300 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-900 truncate">{matchedUser.displayName}</div>
                        <div className="text-[11px] text-slate-500 truncate">{matchedUser.email} {matchedUser.phone ? `• ${matchedUser.phone}` : ''}</div>
                      </div>
                    </div>
                    <div className="p-2 bg-white rounded-lg border border-emerald-100 text-[11px] text-emerald-900 leading-relaxed">
                      💡 {isVi 
                        ? 'Hệ thống sẽ gửi thông báo Lời mời tham gia chuyến đi trong ứng dụng tới người này. Sau khi họ nhấn Đồng ý, họ sẽ chính thức tham gia và xem được tất cả lịch trình, chi tiêu và bản đồ.'
                        : 'An in-app invitation notification will be sent. Once accepted, they will officially join and access all trip details.'}
                    </div>
                  </div>
                )}

                {!matchedUser && !isSearchingUser && newMemberContact.trim().length >= 3 && (
                  <div className="mt-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-[11px] text-slate-600 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold text-slate-800">
                        {isVi ? 'Chưa tìm thấy tài khoản đã đăng ký: ' : 'Unregistered contact: '}
                      </span>
                      <span>
                        {isVi 
                          ? 'Thành viên sẽ được thêm vào danh sách ngoại tuyến bình thường để cùng tính toán quỹ và phân chia chi phí.'
                          : 'This member will be added as an offline participant to split expenses normally.'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Avatar thành viên (tùy chọn) */}
              <div className="flex items-center gap-3 p-2.5 bg-slate-50 rounded-xl border border-slate-200/80">
                <label className="relative cursor-pointer group shrink-0" title={isVi ? 'Chọn ảnh đại diện thành viên' : 'Choose member avatar'}>
                  <img
                    src={
                      newMemberAvatar ||
                      matchedUser?.avatar ||
                      buildDefaultAvatar(newMemberName.trim() || matchedUser?.displayName || 'TripMate')
                    }
                    alt={newMemberName || 'Member avatar'}
                    className="w-11 h-11 rounded-full object-cover border-2 border-white shadow-xs bg-white group-hover:opacity-80 transition-opacity"
                  />
                  <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[var(--tm-primary)] text-white border border-white flex items-center justify-center shadow-xs">
                    {isCompressingNewMemberAvatar ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Camera className="w-3 h-3" />
                    )}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const validation = validateImageUploadFile(file);
                      if (!validation.valid) {
                        setAddMemberError(isVi ? validation.errorVi! : validation.errorEn!);
                        return;
                      }
                      setAddMemberError(null);
                      setIsCompressingNewMemberAvatar(true);
                      try {
                        const compressed = await compressAvatarImage(file);
                        setNewMemberAvatar(compressed);
                      } catch (err) {
                        console.warn('Error compressing member avatar:', err);
                        setAddMemberError(isVi ? 'Không thể xử lý ảnh đại diện.' : 'Unable to process avatar image.');
                      } finally {
                        setIsCompressingNewMemberAvatar(false);
                      }
                    }}
                  />
                </label>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-800">
                    {isVi ? 'Ảnh đại diện' : 'Member Avatar'}{' '}
                    <span className="text-[10px] font-normal text-slate-400">({isVi ? 'Tùy chọn' : 'Optional'})</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    {isVi
                      ? 'Nhấn vào ảnh để tải lên hoặc giữ ảnh đồng bộ từ tài khoản.'
                      : 'Click the photo to upload or keep synced account avatar.'}
                  </p>
                  {newMemberAvatar && (
                    <button
                      type="button"
                      onClick={() => setNewMemberAvatar('')}
                      className="mt-1 text-[10px] font-semibold text-rose-600 hover:underline cursor-pointer"
                    >
                      {isVi ? 'Gỡ ảnh tùy chọn' : 'Reset photo'}
                    </button>
                  )}
                </div>
              </div>

              {/* Input: Tên thành viên */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isVi ? 'Tên thành viên hiển thị' : 'Member Display Name'} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder={isVi ? 'VD: Minh Anh' : 'e.g. Sam'}
                  value={newMemberName}
                  onChange={(e) => setNewMemberName(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 focus:outline-hidden"
                />
              </div>

              {/* Input: Đóng góp quỹ */}
              {!matchedUser ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isVi ? `Số tiền đã góp vào quỹ (${trip.currency || 'VND'})` : `Initial Contribution (${trip.currency || 'VND'})`}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={newMemberContributed}
                    onChange={(e) => setNewMemberContributed(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 focus:outline-hidden font-bold text-slate-800"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    {isVi ? 'Số tiền người này đã chuyển/góp vào quỹ chung của nhóm.' : 'Amount this member already contributed to the group pool.'}
                  </p>
                </div>
              ) : (
                <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-[11px] text-slate-600">
                  {isVi
                    ? 'Tiền đã góp ban đầu khi tham gia sẽ mặc định là 0đ. Bạn có thể cập nhật sau khi thành viên đồng ý tham gia.'
                    : 'Initial contribution defaults to 0 when joining. You can update it after they accept the invitation.'}
                </div>
              )}

              {/* Footer Buttons */}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddMemberModal(false);
                    setNewMemberContact('');
                    setMatchedUser(null);
                    setNewMemberName('');
                    setNewMemberAvatar('');
                    setNewMemberContributed('0');
                    setAddMemberError(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer transition-colors"
                >
                  {isVi ? 'Hủy' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="tm-btn-primary px-4 py-2 text-xs font-bold rounded-xl cursor-pointer transition-colors flex items-center gap-1.5"
                >
                  {matchedUser ? (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>{isVi ? 'Gửi lời mời tham gia qua App' : 'Send In-App Invitation'}</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{isVi ? 'Thêm thành viên ngoại tuyến' : 'Add Offline Member'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 5. Modal: Xác nhận xóa thành viên */}
      {memberToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="relative bg-white w-full max-w-sm rounded-2xl border border-slate-200 shadow-2xl p-5 space-y-4">
            <button
              type="button"
              onClick={() => setMemberToDelete(null)}
              aria-label={isVi ? 'Đóng' : 'Close'}
              className="absolute top-3.5 right-3.5 p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-3 pr-7">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-slate-900 text-sm sm:text-base">
                  {isVi ? 'Xóa thành viên?' : 'Delete Member?'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isVi 
                    ? `Bạn có chắc muốn xóa "${memberToDelete.name}" khỏi chuyến đi?` 
                    : `Are you sure you want to remove "${memberToDelete.name}" from this trip?`}
                </p>
              </div>
            </div>

            {(() => {
              const { paidCount, contributedAmount, hasContrib, isBlockedByLedger } =
                getMemberDeletionBlockInfo(memberToDelete);
              const isSplitting = trip.expenses.filter((e) => e.splitWith.includes(memberToDelete.id)).length;

              return (
                <>
                  {isBlockedByLedger ? (
                    <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 space-y-1.5">
                      <div className="font-bold flex items-center gap-1.5 text-rose-700">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{isVi ? 'Không thể xóa thành viên (VAL-BIZ-03)' : 'Cannot Delete Member (VAL-BIZ-03)'}</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-rose-700">
                        {isVi
                          ? `Thành viên này ${
                              paidCount > 0 ? `đã trực tiếp thanh toán ${paidCount} khoản chi` : ''
                            }${paidCount > 0 && hasContrib ? ' và ' : ''}${
                              hasContrib ? `đã đóng góp quỹ ${formatMoney(contributedAmount, trip.currency)}` : ''
                            }. Để bảo toàn tính toàn vẹn sổ cái tài chính, hệ thống chặn xóa thành viên đã phát sinh giao dịch hoặc góp quỹ.`
                          : `This member ${
                              paidCount > 0 ? `has paid ${paidCount} expense(s)` : ''
                            }${paidCount > 0 && hasContrib ? ' and ' : ''}${
                              hasContrib ? `contributed ${formatMoney(contributedAmount, trip.currency)} to the group fund` : ''
                            }. Deletion is blocked to preserve financial ledger integrity.`}
                      </p>
                    </div>
                  ) : (
                    <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-800">
                      {isVi
                        ? `Thành viên này đang tham gia vào ${isSplitting} khoản chia chi phí. Khi xóa, các phần chia sẽ được tự động phân bổ lại cho các thành viên còn lại.`
                        : `This member is part of ${isSplitting} expense splits. Deleting them will redistribute the shares evenly among remaining members.`}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setMemberToDelete(null)}
                      className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                    >
                      {isVi ? 'Hủy' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={isBlockedByLedger}
                      onClick={handleConfirmDeleteMember}
                      className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl shadow-xs cursor-pointer transition-colors"
                    >
                      {isVi ? 'Xác nhận' : 'Confirm'}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* 6. Modal: Chi tiết chi tiêu */}
      {selectedExpense && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="tm-card w-full max-w-lg rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col animate-in zoom-in-95 duration-150">
            
            {/* Modal Header */}
            <div className="px-5 py-3.5 tm-modal-header text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-white" />
                <h3 className="font-display font-bold text-sm sm:text-base">
                  {isVi ? 'Chi tiết chi tiêu' : 'Expense Details'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedExpense(null)}
                className="p-1.5 rounded-xl hover:bg-white/15 text-white/85 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <form noValidate onSubmit={handleSaveExpenseDetails} className="p-4 sm:p-6 space-y-4 overflow-y-auto">
              
              {/* Day / Source info badge */}
              {selectedExpense.activityId ? (() => {
                const linkedDay = trip.days.find((d) => 
                  (selectedExpense.dayNumber && d.dayNumber === selectedExpense.dayNumber) || 
                  d.activities.some((a) => a.id === selectedExpense.activityId)
                );
                const dayNum = selectedExpense.dayNumber || linkedDay?.dayNumber;
                const rawDate = linkedDay?.date || selectedExpense.date;
                const dateStr = formatDisplayDate(rawDate);

                return (
                  <div className="p-2.5 sm:p-3 bg-emerald-50 rounded-xl border border-emerald-200 flex items-center gap-2 text-xs text-emerald-950 font-bold">
                    <Calendar className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      {dayNum ? (isVi ? `Ngày ${dayNum}` : `Day ${dayNum}`) : ''}
                      {dateStr ? ` (${dateStr})` : ''}
                    </span>
                  </div>
                );
              })() : (
                <div className="p-2.5 sm:p-3 bg-slate-100 rounded-xl border border-slate-200 flex items-center gap-2 text-xs text-slate-700 font-bold">
                  <Tag className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>{isVi ? 'Khoản chi tiêu thêm' : 'Manual Expense'}</span>
                  {selectedExpense.date && (
                    <span className="font-normal text-slate-500">({formatDisplayDate(selectedExpense.date)})</span>
                  )}
                </div>
              )}

              {/* Title & Amount Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isVi ? 'Tên chi tiêu / Hoạt động' : 'Expense / Activity Title'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={isVi ? 'Tên chi tiêu...' : 'Expense description...'}
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden font-medium"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isVi ? 'Số tiền & Loại tiền' : 'Amount & Currency'} <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      required
                      placeholder="0"
                      value={editInputAmount}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditInputAmount(val);
                        syncEditConvertedAmount(val, editInputCurrency, editExchangeRate);
                        setEditFormError(null);
                      }}
                      className="flex-1 text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden font-bold text-slate-900"
                    />
                    <select
                      aria-label={isVi ? 'Loại tiền tệ sửa chi tiêu' : 'Edit expense currency'}
                      value={editInputCurrency}
                      onChange={(e) => {
                        const nextCur = normalizeCurrencyCode(e.target.value);
                        const nextRate =
                          nextCur === tripCurrency
                            ? '1'
                            : String(getReferenceRate(nextCur, tripCurrency, fxRates));
                        setEditInputCurrency(nextCur);
                        setEditExchangeRate(nextRate);
                        syncEditConvertedAmount(editInputAmount, nextCur, nextRate);
                        setEditFormError(null);
                      }}
                      className="w-24 text-xs p-2.5 rounded-xl border border-slate-200 bg-slate-50 font-bold text-slate-800 cursor-pointer focus:ring-2 focus:ring-teal-500 focus:outline-hidden shrink-0"
                    >
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                  </div>

                  {editInputCurrency !== tripCurrency && (
                    <div className="mt-2 p-2.5 rounded-xl bg-teal-50/70 border border-teal-200 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-teal-900">
                          {isVi ? `Quy đổi (${tripCurrency}):` : `Converted (${tripCurrency}):`}
                        </span>
                        <span className="font-extrabold text-teal-800">
                          {formatMoney(parseFloat(editAmount) || 0, tripCurrency, lang)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="text-slate-600">1 {editInputCurrency} =</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          placeholder="1"
                          value={editExchangeRate}
                          onChange={(e) => {
                            const nextRate = e.target.value;
                            setEditExchangeRate(nextRate);
                            syncEditConvertedAmount(editInputAmount, editInputCurrency, nextRate);
                            setEditFormError(null);
                          }}
                          className="w-24 text-xs font-bold px-2 py-1 rounded-lg border border-teal-300 bg-white text-slate-900"
                        />
                        <span className="text-slate-600 font-semibold">{tripCurrency}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Category & Date Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('itinerary.fieldCategory')}
                  </label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as CategoryType)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden"
                  >
                    <option value="food">{t('cat.food')}</option>
                    <option value="stay">{t('cat.stay')}</option>
                    <option value="transport">{t('cat.transport')}</option>
                    <option value="sightseeing">{t('cat.sightseeing')}</option>
                    <option value="shopping">{t('cat.shopping')}</option>
                    <option value="activity">{isVi ? 'Hoạt động trải nghiệm' : 'Activity'}</option>
                    <option value="other">{t('cat.other')}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isVi ? 'Ngày chi tiêu' : 'Expense Date'}
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden"
                  />
                </div>
              </div>

              {/* Paid By - Searchable Droplist with Checkbox & Quỹ */}
              <div ref={editPaidByRef} className="relative">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isVi ? 'Người chi tiền' : 'Payer'}
                </label>
                <button
                  type="button"
                  onClick={() => setIsEditPaidByDropdownOpen(!isEditPaidByDropdownOpen)}
                  className="w-full flex items-center justify-between p-2.5 bg-white rounded-xl border border-slate-200 hover:border-slate-300 text-left text-xs transition-colors cursor-pointer shadow-2xs font-medium"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {editPaidBy === 'fund' ? (
                      <>
                        <div className="w-6 h-6 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 border border-amber-300 shrink-0 font-bold">
                          <PiggyBank className="w-3.5 h-3.5" />
                        </div>
                        <span className="font-bold text-amber-800 truncate">{isVi ? 'Quỹ' : 'Group Fund'}</span>
                      </>
                    ) : (() => {
                      const selectedMember = trip.members.find((m) => m.id === editPaidBy) || trip.members[0];
                      if (!selectedMember) return <span className="text-slate-400">{isVi ? 'Chọn người chi...' : 'Select member...'}</span>;
                      return (
                        <>
                          <img
                            src={resolveMemberAvatar(selectedMember, userProfile, trip.creatorId)}
                            alt={selectedMember.name}
                            className="w-6 h-6 rounded-full object-cover border border-slate-200 shrink-0"
                          />
                          <span className="font-semibold text-slate-800 truncate">{selectedMember.name}</span>
                        </>
                      );
                    })()}
                  </div>
                  <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isEditPaidByDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isEditPaidByDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white rounded-xl border border-slate-200 shadow-xl p-2 z-50 animate-in fade-in zoom-in-95 duration-100">
                    <div className="relative mb-2">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                      <input
                        type="text"
                        placeholder={isVi ? 'Tìm thành viên...' : 'Search member...'}
                        aria-label={isVi ? 'Tìm người chi' : 'Search payer'}
                        value={editPaidBySearch}
                        onChange={(e) => setEditPaidBySearch(e.target.value)}
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 rounded-lg border border-slate-200 focus:outline-hidden focus:ring-1 focus:ring-teal-500"
                        autoFocus
                      />
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {/* Tùy chọn Quỹ */}
                      {('quỹ'.includes(editPaidBySearch.toLowerCase()) || 'quy'.includes(editPaidBySearch.toLowerCase()) || 'fund'.includes(editPaidBySearch.toLowerCase()) || !editPaidBySearch) && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditPaidBy('fund');
                            setIsEditPaidByDropdownOpen(false);
                            setEditPaidBySearch('');
                          }}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-left transition-colors cursor-pointer ${
                            editPaidBy === 'fund' ? 'bg-amber-50 text-amber-950 font-bold border border-amber-200' : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-6 h-6 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 border border-amber-300 shrink-0">
                              <PiggyBank className="w-3.5 h-3.5" />
                            </div>
                            <span className="text-xs truncate font-semibold">{isVi ? 'Quỹ' : 'Group Fund'}</span>
                          </div>
                          <div className="shrink-0 ml-2">
                            {editPaidBy === 'fund' && <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />}
                          </div>
                        </button>
                      )}

                      {trip.members
                        .filter((m) => m.name.toLowerCase().includes(editPaidBySearch.toLowerCase()))
                        .map((member) => (
                          <button
                            key={member.id}
                            type="button"
                            onClick={() => {
                              setEditPaidBy(member.id);
                              setIsEditPaidByDropdownOpen(false);
                              setEditPaidBySearch('');
                            }}
                            className={`w-full flex items-center justify-between p-2 rounded-lg text-left transition-colors cursor-pointer ${
                              editPaidBy === member.id ? 'bg-teal-50 text-teal-900 font-bold' : 'hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <img
                                src={resolveMemberAvatar(member, userProfile, trip.creatorId)}
                                alt={member.name}
                                className="w-6 h-6 rounded-full object-cover border border-slate-200 shrink-0"
                              />
                              <span className="text-xs truncate">{member.name}</span>
                            </div>
                            {editPaidBy === member.id && <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />}
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Người tham gia - Khung người tham gia có icon ẩn / hiện mũi nhọn lên / xuống & sắp xếp tích lên đầu & thanh đối chiếu */}
              <div className="space-y-2">
                <div className="flex items-center justify-between mb-1.5">
                    <label 
                      onClick={() => setIsEditParticipantsExpanded(!isEditParticipantsExpanded)}
                      className="text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer select-none min-w-0"
                    >
                      <Users className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span className="truncate">{isVi ? 'Người tham gia' : 'Participants'}</span>
                      <span className="text-[11px] font-semibold text-teal-700 bg-teal-100/70 px-1.5 py-0.5 rounded-full shrink-0">
                        {editSplitWith.length}/{trip.members.length}{' '}
                        {isVi ? 'người' : trip.members.length === 1 ? 'member' : 'members'}
                      </span>
                    </label>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isEditParticipantsExpanded && (
                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-bold">
                          <button
                            type="button"
                            onClick={() => {
                              setEditSplitMode('amount');
                              setEditFormError(null);
                            }}
                            className={`px-1.5 py-0.5 rounded-md cursor-pointer transition-colors ${
                              editSplitMode === 'amount' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-500'
                            }`}
                          >
                            {trip.currency || 'VND'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const totalNum = parseFloat(editAmount) || 0;
                              if (totalNum > 0) {
                                const pcts: { [id: string]: string } = {};
                                editSplitWith.forEach((id) => {
                                  const v = parseFloat(editMemberSplits[id] || '0') || 0;
                                  pcts[id] = String(Math.round((v / totalNum) * 10000) / 100);
                                });
                                setEditMemberPercents(pcts);
                              } else {
                                setEditMemberPercents(calculateEvenPercents(editSplitWith));
                              }
                              setEditSplitMode('percent');
                              setEditFormError(null);
                            }}
                            className={`px-1.5 py-0.5 rounded-md cursor-pointer transition-colors flex items-center gap-0.5 ${
                              editSplitMode === 'percent' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-500'
                            }`}
                          >
                            <Percent className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      )}

                      {/* Nút Chọn tất cả / Bỏ chọn */}
                      {isEditParticipantsExpanded && (
                        <button
                          type="button"
                          onClick={handleSelectAllEditSplitWith}
                          className="text-[11px] text-teal-700 hover:text-teal-900 font-semibold px-2 py-0.5 rounded-md hover:bg-teal-100/60 cursor-pointer transition-colors"
                        >
                          {editSplitWith.length === trip.members.length
                            ? (isVi ? 'Bỏ chọn' : 'Deselect all')
                            : (isVi ? 'Chọn tất cả' : 'Select all')}
                        </button>
                      )}

                      {/* Ẩn / hiện chỉ bằng icon mũi nhọn xuống / mũi nhọn lên */}
                      <button
                        type="button"
                        onClick={() => setIsEditParticipantsExpanded(!isEditParticipantsExpanded)}
                        className="p-1 rounded-lg text-teal-800 hover:bg-teal-100/80 cursor-pointer transition-colors border border-teal-300/80 bg-white shadow-2xs flex items-center justify-center"
                        title={isEditParticipantsExpanded ? (isVi ? 'Thu gọn' : 'Collapse') : (isEditParticipantsExpanded ? 'Collapse' : (isVi ? 'Mở rộng' : 'Expand'))}
                        aria-label={isEditParticipantsExpanded ? 'Collapse' : 'Expand'}
                      >
                        {isEditParticipantsExpanded ? (
                          <ChevronUp className="w-4 h-4 text-teal-700" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-teal-700" />
                        )}
                      </button>
                    </div>
                  </div>

                  {!isEditParticipantsExpanded ? (
                    /* Khi Thu gọn: Hiển thị avatar stack các thành viên tham gia */
                    <div
                      onClick={() => setIsEditParticipantsExpanded(true)}
                      className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between cursor-pointer hover:bg-slate-100/70 transition-colors shadow-2xs group"
                    >
                      <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0">
                        <div className="flex -space-x-1.5 overflow-hidden shrink-0">
                          {editSplitWith.slice(0, 6).map((id) => {
                            const m = trip.members.find((mb) => mb.id === id);
                            if (!m) return null;
                            return (
                              <img
                                key={id}
                                src={resolveMemberAvatar(m, userProfile, trip.creatorId)}
                                alt={m.name}
                                title={m.name}
                                className="w-5 h-5 rounded-full object-cover border-2 border-white ring-1 ring-teal-300"
                              />
                            );
                          })}
                        </div>
                        <span className="text-xs text-slate-700 font-medium truncate">
                          {editSplitWith.length === trip.members.length
                            ? (isVi ? 'Tất cả thành viên đang tham gia' : 'All members participating')
                            : `${editSplitWith.length} ${isVi ? 'thành viên tham gia' : editSplitWith.length === 1 ? 'member participating' : 'members participating'}`}
                        </span>
                    </div>
                    <ChevronDown className="w-4 h-4 text-teal-700 shrink-0 ml-2 group-hover:translate-y-0.5 transition-transform" />
                  </div>
                ) : (
                  /* Khi Mở rộng */
                  <div className="space-y-2">
                    {/* Search & Filter if members > 3 */}
                    {trip.members.length > 3 && (
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                          <input
                            type="text"
                            placeholder={isVi ? 'Tìm người tham gia...' : 'Search participants...'}
                            aria-label={isVi ? 'Tìm người tham gia' : 'Search participants'}
                            value={editSplitWithSearch}
                            onChange={(e) => setEditSplitWithSearch(e.target.value)}
                            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                          />
                        </div>
                        <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 shrink-0 text-[10px] font-semibold">
                          <button
                            type="button"
                            onClick={() => setEditParticipantsFilter('all')}
                            className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                              editParticipantsFilter === 'all'
                                ? 'bg-teal-600 text-white font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {isVi ? 'Tất cả' : 'All'} ({trip.members.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditParticipantsFilter('selected')}
                            className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                              editParticipantsFilter === 'selected'
                                ? 'bg-teal-600 text-white font-bold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {isVi ? 'Đã chọn' : 'Selected'} ({editSplitWith.length})
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Danh sách thành viên - Sắp xếp người có tích tham gia lên đầu & cho phép nhập số tiền */}
                    <div className="max-h-48 overflow-y-auto space-y-1.5 p-2 bg-slate-50/80 rounded-xl border border-slate-200 overscroll-contain">
                      {trip.members
                        .filter((m) => {
                          const matchSearch = m.name.toLowerCase().includes(editSplitWithSearch.toLowerCase());
                          if (!matchSearch) return false;
                          if (editParticipantsFilter === 'selected') {
                            return editSplitWith.includes(m.id);
                          }
                          return true;
                        })
                        .sort((a, b) => {
                          const aSelected = editSplitWith.includes(a.id) ? 1 : 0;
                          const bSelected = editSplitWith.includes(b.id) ? 1 : 0;
                          return bSelected - aSelected;
                        })
                        .map((member) => {
                          const isSelected = editSplitWith.includes(member.id);
                          return (
                            <div
                              key={member.id}
                              onClick={() => handleToggleEditSplitWith(member.id)}
                              className={`w-full flex items-center justify-between p-2 rounded-lg transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-teal-50/90 text-teal-950 font-semibold border border-teal-300'
                                  : 'hover:bg-slate-100 text-slate-700 border border-transparent'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <div className="shrink-0">
                                  {isSelected ? (
                                    <CheckCircle2 className="w-4 h-4 text-teal-600" />
                                  ) : (
                                    <Circle className="w-4 h-4 text-slate-300" />
                                  )}
                                </div>
                                <img
                                  src={resolveMemberAvatar(member, userProfile, trip.creatorId)}
                                  alt={member.name}
                                  className="w-6 h-6 rounded-full object-cover border border-slate-200 shrink-0"
                                />
                                <span className="text-xs truncate">{member.name}</span>
                              </div>

                              {/* Nhập số tiền hoặc % của từng thành viên tham gia */}
                              {isSelected && (
                                <div 
                                  className="shrink-0 ml-2"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {editSplitMode === 'percent' ? (
                                    <div className="flex items-center gap-1">
                                      <span className="text-[10px] text-slate-500 font-normal">
                                        {formatMoney(parseFloat(editMemberSplits[member.id] || '0') || 0, trip.currency, lang)}
                                      </span>
                                      <div className="relative flex items-center">
                                        <input
                                          type="number"
                                          min="0"
                                          max="100"
                                          step="any"
                                          placeholder="0"
                                          value={editMemberPercents[member.id] ?? ''}
                                          onChange={(e) => {
                                            e.stopPropagation();
                                            const pctStr = e.target.value;
                                            const pctNum = parseFloat(pctStr) || 0;
                                            const totalCost = parseFloat(editAmount) || 0;
                                            setEditMemberPercents((prev) => ({ ...prev, [member.id]: pctStr }));
                                            setEditMemberSplits((prev) => ({
                                              ...prev,
                                              [member.id]: String(Math.round(((totalCost * pctNum) / 100) * 100) / 100),
                                            }));
                                            setEditFormError(null);
                                          }}
                                          className="w-16 text-right text-xs font-bold pl-1.5 pr-4 py-1 bg-white border border-teal-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-teal-500 text-slate-800"
                                        />
                                        <span className="absolute right-1.5 text-[10px] font-bold text-slate-400 pointer-events-none">%</span>
                                      </div>
                                    </div>
                                  ) : (
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      placeholder="0"
                                      value={editMemberSplits[member.id] ?? ''}
                                      onChange={(e) => {
                                        e.stopPropagation();
                                        const val = e.target.value;
                                        setEditMemberSplits((prev) => {
                                          const next = { ...prev, [member.id]: val };
                                          const totalCostNum = parseFloat(editAmount) || 0;
                                          const nextSum = editSplitWith.reduce((acc, mId) => acc + (parseFloat(next[mId] || '0') || 0), 0);
                                          if (Math.abs(nextSum - totalCostNum) < 0.05) {
                                            setEditFormError(null);
                                          }
                                          return next;
                                        });
                                      }}
                                      className="w-24 text-right text-xs font-bold px-2 py-1 bg-white border border-teal-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-teal-500 text-slate-800"
                                    />
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      {trip.members.filter((m) => m.name.toLowerCase().includes(editSplitWithSearch.toLowerCase())).length === 0 && (
                        <p className="text-xs text-center text-slate-400 py-2">
                          {isVi ? 'Không tìm thấy người này' : 'No participant found'}
                        </p>
                      )}
                    </div>

                    {/* Thanh đối chiếu: Tổng chi phí từng thành viên bằng chi phí */}
                    {(() => {
                      const memberSplitsTotal = editSplitWith.reduce((acc, mId) => {
                        const val = parseFloat(editMemberSplits[mId] || '0');
                        return acc + (isNaN(val) ? 0 : val);
                      }, 0);
                      const pctTotal = editSplitWith.reduce((acc, mId) => acc + (parseFloat(editMemberPercents[mId] || '0') || 0), 0);
                      const totalCostNum = parseFloat(editAmount) || 0;
                      const diff = Math.round((memberSplitsTotal - totalCostNum) * 100) / 100;
                      const isBalanced = editSplitMode === 'percent'
                        ? Math.abs(pctTotal - 100) < 0.1
                        : Math.abs(diff) < 0.01;

                      return (
                        <div className={`p-3 rounded-xl border transition-colors text-xs ${
                          isBalanced
                            ? 'bg-teal-50/80 border-teal-200 text-teal-900'
                            : 'bg-amber-50/80 border-amber-200 text-amber-900'
                        }`}>
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5 font-bold">
                              {isBalanced ? (
                                <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />
                              ) : (
                                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                              )}
                              <span className="text-slate-600 font-semibold">{isVi ? 'Tổng:' : 'Total:'}</span>
                              <span className="font-extrabold text-slate-900">
                                {editSplitMode === 'percent'
                                  ? `${Math.round(pctTotal * 100) / 100}% (${formatMoney(memberSplitsTotal, trip.currency, lang)})`
                                  : formatMoney(memberSplitsTotal, trip.currency, lang)}
                              </span>
                            </div>
                          </div>

                          {/* Dư / thiếu số tiền xuống hàng dưới tổng */}
                          {!isBalanced && (
                            <div className="mt-1 pl-4 text-xs font-semibold text-amber-700">
                              {editSplitMode === 'percent'
                                ? (isVi ? `Cần tổng bằng 100% (hiện chênh ${(pctTotal - 100).toFixed(1)}%)` : `Must equal 100% (diff ${(pctTotal - 100).toFixed(1)}%)`)
                                : diff > 0 
                                ? (isVi ? `Dư: +${formatMoney(diff, trip.currency, lang)}` : `Over: +${formatMoney(diff, trip.currency, lang)}`) 
                                : (isVi ? `Thiếu: -${formatMoney(Math.abs(diff), trip.currency, lang)}` : `Short: -${formatMoney(Math.abs(diff), trip.currency, lang)}`)}
                            </div>
                          )}

                          {!isBalanced && (
                            <div className="grid grid-cols-2 gap-2 mt-2.5 pt-2.5 border-t border-amber-200/70">
                              {editSplitMode === 'amount' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditAmount(String(memberSplitsTotal));
                                    setEditFormError(null);
                                  }}
                                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white rounded-lg font-bold text-xs transition-all cursor-pointer shadow-2xs text-center"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                                  <span className="truncate">{isVi ? 'Cập nhật' : 'Update'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditMemberSplits(calculateEvenSplits(totalCostNum, editSplitWith));
                                  setEditMemberPercents(calculateEvenPercents(editSplitWith));
                                  setEditFormError(null);
                                }}
                                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 bg-white hover:bg-slate-100 active:scale-[0.98] text-slate-700 border border-slate-300 rounded-lg font-bold text-xs transition-all cursor-pointer shadow-2xs text-center ${
                                  editSplitMode === 'percent' ? 'col-span-2' : ''
                                }`}
                              >
                                <RotateCcw className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                                <span className="truncate">{isVi ? 'Chia đều lại' : 'Split equally'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {isVi ? 'Ghi chú' : 'Notes'}
                </label>
                <textarea
                  rows={2}
                  placeholder={isVi ? 'Ghi chú chi tiết khoản chi...' : 'Expense details or notes...'}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 bg-white focus:outline-hidden resize-none"
                />
              </div>

              {editFormError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span>{editFormError}</span>
                </div>
              )}

              {/* Modal Footer */}
              <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setExpenseToDelete(selectedExpense);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-xl cursor-pointer transition-colors flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isVi ? 'Xóa' : 'Delete'}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedExpense(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer transition-colors"
                  >
                    {isVi ? 'Đóng' : 'Close'}
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-bold tm-btn-primary rounded-xl cursor-pointer transition-colors"
                  >
                    {isVi ? 'Lưu' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 7. Modal: Xác nhận xóa chi tiêu */}
      {expenseToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="relative bg-white w-full max-w-sm rounded-2xl border border-slate-200 shadow-2xl p-5 space-y-4">
            <button
              type="button"
              onClick={() => setExpenseToDelete(null)}
              aria-label={isVi ? 'Đóng' : 'Close'}
              className="absolute top-3.5 right-3.5 p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-3 pr-7">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-slate-900 text-sm sm:text-base">
                  {isVi ? 'Xóa chi tiêu?' : 'Delete Expense?'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isVi 
                    ? `Bạn có chắc muốn xóa khoản chi tiêu "${expenseToDelete.title}"?` 
                    : `Are you sure you want to delete "${expenseToDelete.title}"?`}
                </p>
              </div>
            </div>

            {expenseToDelete.activityId && (
              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-800">
                {isVi 
                  ? 'Khoản chi tiêu này thuộc hoạt động lịch trình. Khi xóa, chi phí thực tế sẽ được đặt lại về 0 và đồng bộ sang tab Lịch trình.' 
                  : 'This expense is linked to an itinerary activity. Deleting will reset the actual cost to 0 and sync with the Itinerary tab.'}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setExpenseToDelete(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                {isVi ? 'Hủy' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteExpense}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs cursor-pointer transition-colors"
              >
                {isVi ? 'Xác nhận' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Scanner Modal */}
      <ReceiptScannerModal
        isOpen={isReceiptScannerOpen}
        onClose={() => setIsReceiptScannerOpen(false)}
        currency={trip.currency || 'VND'}
        onApplyReceipt={handleApplyReceipt}
      />

      {/* Fullscreen Receipt Image Viewer Modal */}
      {viewingReceiptImage && (
        <div 
          onClick={() => setViewingReceiptImage(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl max-h-[90vh] bg-slate-900 rounded-2xl overflow-hidden shadow-2xl flex flex-col border border-slate-700"
          >
            <div className="flex items-center justify-between px-4 py-2.5 tm-modal-header shrink-0">
              <span className="text-xs font-semibold flex items-center gap-2">
                <Receipt className="w-4 h-4" />
                <span>{isVi ? 'Ảnh hóa đơn / biên lai chi tiêu' : 'Receipt Image Viewer'}</span>
              </span>
              <button
                type="button"
                onClick={() => setViewingReceiptImage(null)}
                className="p-1.5 opacity-85 hover:opacity-100 rounded-xl hover:bg-white/15 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-2 overflow-auto flex items-center justify-center bg-black/50">
              <img
                src={viewingReceiptImage}
                alt="Receipt Full View"
                className="max-h-[78vh] w-auto object-contain rounded-lg shadow-md"
              />
            </div>
          </div>
        </div>
      )}

      {/* PDF Invoice & Settlement Printable Preview Modal */}
      {isPdfModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white w-full max-w-4xl max-h-[95vh] rounded-2xl sm:rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150 my-auto">
            
            {/* Modal Header Controls (Hidden during print) */}
            <div className="px-5 py-3.5 tm-modal-header flex items-start sm:items-center justify-between gap-2.5 shrink-0 print:hidden">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-5 h-5 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="font-display font-bold text-sm sm:text-base leading-tight truncate">
                      {isVi ? 'Hóa Đơn & Quyết Toán Chi Tiêu (Bản In A4)' : 'Expense & Settlement Invoice (A4 Print)'}
                    </h3>
                    <p className="text-[11px] opacity-85 truncate">
                      {isVi ? 'Xem trước và in ấn hoặc lưu PDF chất lượng cao' : 'Preview and print or save high-resolution PDF'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={handlePrintPdf}
                    className="px-3.5 py-1.5 tm-btn-soft active:scale-[0.98] font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                    title={isVi ? 'Mở hộp thoại in của trình duyệt để lưu PDF' : 'Open print dialog to save as PDF'}
                  >
                    <Printer className="w-4 h-4" />
                    <span>{isVi ? 'In / Lưu PDF ngay' : 'Print / Save PDF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadPrintableHtml}
                    className="px-3 py-1.5 bg-white/15 hover:bg-white/25 active:scale-[0.98] border border-current/25 font-semibold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                    title={isVi ? 'Tải tệp HTML độc lập có lệnh in sẵn' : 'Download standalone A4 printable HTML'}
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{isVi ? 'Tải file in (.html)' : 'Download HTML'}</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsPdfModalOpen(false)}
                aria-label={isVi ? 'Đóng' : 'Close'}
                className="p-1.5 rounded-xl hover:bg-white/15 opacity-85 hover:opacity-100 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Document Container */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-100/60 print:bg-white print:p-0">
              <div className="expense-invoice-printable bg-white p-6 sm:p-10 rounded-2xl shadow-sm border border-slate-200/80 max-w-3xl mx-auto space-y-6 text-slate-800 print:shadow-none print:border-none print:p-0">
                
                {/* 1. Official Header */}
                <div className="border-b-2 border-slate-900 pb-5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="text-[10px] font-extrabold uppercase tracking-widest text-teal-700">
                        TripMate • Travel Finance Report
                      </div>
                      <h1 className="text-xl sm:text-2xl font-black text-slate-900 mt-1 uppercase">
                        {isVi ? 'Báo Cáo Quản Lý Tài Chính & Quyết Toán' : 'Travel Expense & Settlement Report'}
                      </h1>
                      <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span><strong>{isVi ? 'Chuyến đi:' : 'Trip:'}</strong> {trip.title}</span>
                        <span>•</span>
                        <span><strong>{isVi ? 'Điểm đến:' : 'Destination:'}</strong> {trip.destination}, {trip.country}</span>
                        <span>•</span>
                        <span><strong>{isVi ? 'Thời gian:' : 'Dates:'}</strong> {trip.startDate} - {trip.endDate}</span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="inline-block px-2.5 py-1 bg-slate-900 text-white rounded-lg font-mono font-bold text-xs">
                        #{safeTitle.slice(0, 8).toUpperCase()}-{new Date().getFullYear()}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1.5">
                        {isVi ? 'Ngày lập:' : 'Date:'} {new Date().toLocaleDateString('vi-VN')}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {isVi ? 'Người giữ quỹ:' : 'Fund Holder:'} <strong>{fundHolder.name}</strong>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. Key Metrics Summary Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl">
                    <div className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider">
                      {isVi ? 'Tổng chi phí thực tế' : 'Total Spent'}
                    </div>
                    <div className="text-sm sm:text-base font-black text-emerald-900 mt-1">
                      {formatMoney(totalSpent, trip.currency, lang)}
                    </div>
                  </div>

                  <div className="p-3 bg-teal-50/80 border border-teal-200 rounded-xl">
                    <div className="text-[10px] font-bold text-teal-800 uppercase tracking-wider">
                      {isVi ? 'Tổng tiền đã đóng quỹ' : 'Fund Collected'}
                    </div>
                    <div className="text-sm sm:text-base font-black text-teal-900 mt-1">
                      {formatMoney(totalContributed, trip.currency, lang)}
                    </div>
                  </div>

                  <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-xl">
                    <div className="text-[10px] font-bold text-amber-800 uppercase tracking-wider">
                      {isVi ? 'Số dư quỹ nhóm' : 'Fund Balance'}
                    </div>
                    <div className="text-sm sm:text-base font-black text-amber-900 mt-1">
                      {formatMoney(fundRemaining, trip.currency, lang)}
                    </div>
                  </div>

                  <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-xl">
                    <div className="text-[10px] font-bold text-blue-800 uppercase tracking-wider">
                      {isVi ? 'Thành viên tham gia' : 'Members'}
                    </div>
                    <div className="text-sm sm:text-base font-black text-blue-900 mt-1">
                      {trip.members.length} {isVi ? 'người' : 'pax'}
                    </div>
                  </div>
                </div>

                {/* 3. Section: BẢNG QUYẾT TOÁN CÔNG NỢ */}
                <div className="break-inside-avoid">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200">
                    <h2 className="text-xs sm:text-sm font-black text-slate-900 uppercase flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-teal-600 inline-block" />
                      <span>{isVi ? '1. Phương Án Quyết Toán Công Nợ Giữa Các Thành Viên' : '1. Debt Settlement Plan'}</span>
                      <span className="text-[10px] font-normal text-slate-500 normal-case">
                        {isSimplifiedDebts ? (isVi ? '(Đã tối ưu hóa rút gọn giao dịch)' : '(Optimized)') : (isVi ? '(Tiêu chuẩn)' : '(Standard)')}
                      </span>
                    </h2>
                  </div>

                  {activeSettlements.length === 0 ? (
                    <div className="p-3 bg-emerald-50 text-emerald-800 rounded-xl border border-emerald-200 text-xs font-semibold text-center">
                      ✓ {isVi ? 'Tất cả thành viên đều có số dư cân bằng, không ai nợ ai!' : 'All member balances are balanced. No debts remaining!'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-100 text-slate-700 text-[11px] font-bold border-y border-slate-200">
                            <th className="py-2 px-2.5 w-10 text-center">STT</th>
                            <th className="py-2 px-3">{isVi ? 'Người chuyển' : 'From'}</th>
                            <th className="py-2 px-3 text-center w-8">👉</th>
                            <th className="py-2 px-3">{isVi ? 'Người nhận' : 'To'}</th>
                            <th className="py-2 px-3 text-right">{isVi ? 'Số tiền' : 'Amount'}</th>
                            <th className="py-2 px-3">{isVi ? 'Nội dung chuyển khoản' : 'Note'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeSettlements.map((s, idx) => (
                            <tr key={idx} className="hover:bg-slate-50/60">
                              <td className="py-2 px-2.5 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                              <td className="py-2 px-3 font-semibold text-slate-800">{getMemberName(s.from)}</td>
                              <td className="py-2 px-3 text-center text-teal-600 font-bold">→</td>
                              <td className="py-2 px-3 font-semibold text-slate-800">{getMemberName(s.to)}</td>
                              <td className="py-2 px-3 text-right font-black text-rose-600">
                                {formatMoney(s.amount, trip.currency, lang)}
                              </td>
                              <td className="py-2 px-3 text-slate-600 text-[11px]">
                                {isVi ? `Quyết toán chuyến đi ${trip.title}` : `Settlement for ${trip.title}`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* 4. Section: BẢNG TỔNG KẾT TÀI CHÍNH TỪNG THÀNH VIÊN */}
                <div className="break-inside-avoid">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200">
                    <h2 className="text-xs sm:text-sm font-black text-slate-900 uppercase flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-blue-600 inline-block" />
                      <span>{isVi ? '2. Tổng Kết Tài Chính Từng Thành Viên' : '2. Member Financial Breakdown'}</span>
                    </h2>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 text-[11px] font-bold border-y border-slate-200">
                          <th className="py-2 px-2.5 w-10 text-center">STT</th>
                          <th className="py-2 px-3">{isVi ? 'Thành viên' : 'Member'}</th>
                          <th className="py-2 px-3 text-right">{isVi ? 'Đóng quỹ' : 'Fund Paid'}</th>
                          <th className="py-2 px-3 text-right">{isVi ? 'Tự chi riêng' : 'Direct Paid'}</th>
                          <th className="py-2 px-3 text-right font-bold">{isVi ? 'Tổng đã bỏ' : 'Total Paid'}</th>
                          <th className="py-2 px-3 text-right">{isVi ? 'Phần chịu' : 'Consumed'}</th>
                          <th className="py-2 px-3 text-right font-bold">{isVi ? 'Số dư ròng' : 'Net Balance'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {memberStats.map((s, idx) => {
                          const totalOut = s.contributed + s.paidExtra;
                          const isSurplus = s.remainingBalance > 0.01;
                          const isDeficit = s.remainingBalance < -0.01;
                          return (
                            <tr key={s.member.id} className="hover:bg-slate-50/60">
                              <td className="py-2 px-2.5 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                              <td className="py-2 px-3 font-semibold text-slate-800">
                                {s.member.name}
                                {s.member.id === fundHolder.id && (
                                  <span className="ml-1 text-[10px] text-amber-700 bg-amber-100 px-1 rounded font-normal">
                                    {isVi ? 'Thủ quỹ' : 'Treasurer'}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 font-mono">{formatMoney(s.contributed, trip.currency, lang)}</td>
                              <td className="py-2 px-3 text-right text-slate-600 font-mono">{formatMoney(s.paidExtra, trip.currency, lang)}</td>
                              <td className="py-2 px-3 text-right font-bold text-slate-900 font-mono">{formatMoney(totalOut, trip.currency, lang)}</td>
                              <td className="py-2 px-3 text-right text-slate-600 font-mono">{formatMoney(s.used, trip.currency, lang)}</td>
                              <td className={`py-2 px-3 text-right font-black font-mono ${
                                isSurplus ? 'text-emerald-700' : isDeficit ? 'text-rose-600' : 'text-slate-500'
                              }`}>
                                {isSurplus ? `+${formatMoney(s.remainingBalance, trip.currency, lang)}` : formatMoney(s.remainingBalance, trip.currency, lang)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 5. Section: CHI TIẾT TỪNG KHOẢN CHI TIÊU & HÓA ĐƠN */}
                <div className="break-inside-avoid">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200">
                    <h2 className="text-xs sm:text-sm font-black text-slate-900 uppercase flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-indigo-600 inline-block" />
                      <span>{isVi ? '3. Chi Tiết Danh Sách Hóa Đơn & Khoản Chi' : '3. Itemized Expenses & Invoices'}</span>
                      <span className="text-[10px] font-normal text-slate-500">({unifiedExpenses.length} {isVi ? 'mục' : 'items'})</span>
                    </h2>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 text-[11px] font-bold border-y border-slate-200">
                          <th className="py-2 px-2.5 w-10 text-center">STT</th>
                          <th className="py-2 px-2.5 w-20">{isVi ? 'Ngày' : 'Date'}</th>
                          <th className="py-2 px-2.5">{isVi ? 'Khoản chi / Dịch vụ' : 'Expense / Title'}</th>
                          <th className="py-2 px-2.5">{isVi ? 'Người thanh toán' : 'Paid By'}</th>
                          <th className="py-2 px-2.5 text-right font-bold">{isVi ? 'Số tiền' : 'Amount'}</th>
                          <th className="py-2 px-2.5">{isVi ? 'Người cùng chia' : 'Split With'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {unifiedExpenses.map((exp, idx) => {
                          const payerName = exp.paidBy === 'fund'
                            ? (isVi ? `Quỹ chung (${fundHolder.name})` : `Fund (${fundHolder.name})`)
                            : (trip.members.find((m) => m.id === exp.paidBy)?.name || exp.paidBy);
                          const splitNames = exp.splitWith.map((id) => trip.members.find((m) => m.id === id)?.name || id).join(', ');
                          return (
                            <tr key={exp.id} className="hover:bg-slate-50/60">
                              <td className="py-2 px-2.5 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                              <td className="py-2 px-2.5 text-slate-500 font-mono text-[11px] whitespace-nowrap">{exp.date || '-'}</td>
                              <td className="py-2 px-2.5">
                                <div className="font-semibold text-slate-900">{exp.title}</div>
                                {exp.note && <div className="text-[10px] text-slate-400 truncate max-w-xs">{exp.note}</div>}
                              </td>
                              <td className="py-2 px-2.5 text-slate-700 text-[11px] font-medium">{payerName}</td>
                              <td className="py-2 px-2.5 text-right font-black text-slate-900 font-mono">
                                {formatMoney(exp.amount, trip.currency, lang)}
                              </td>
                              <td className="py-2 px-2.5 text-slate-500 text-[11px] truncate max-w-[180px]" title={splitNames}>
                                {splitNames}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-300 text-xs">
                          <td colSpan={4} className="py-2.5 px-3 uppercase text-slate-800">
                            {isVi ? 'TỔNG CỘNG TẤT CẢ KHOẢN CHI:' : 'TOTAL EXPENSES:'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-black text-emerald-800 font-mono text-sm">
                            {formatMoney(totalSpent, trip.currency, lang)}
                          </td>
                          <td className="py-2.5 px-2.5" />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>

                {/* 6. Footer & Signatures */}
                <div className="pt-6 border-t border-slate-200 text-xs text-slate-500 break-inside-avoid">
                  <div className="grid grid-cols-2 gap-8 text-center pt-2 pb-6">
                    <div>
                      <div className="font-bold text-slate-800 mb-12">{isVi ? 'ĐẠI DIỆN ĐOÀN DU LỊCH' : 'TRIP REPRESENTATIVE'}</div>
                      <div className="border-t border-slate-300 w-36 mx-auto pt-1 text-[11px] text-slate-400">
                        {isVi ? '(Ký & ghi rõ họ tên)' : '(Sign & full name)'}
                      </div>
                    </div>

                    <div>
                      <div className="font-bold text-slate-800 mb-12">
                        {isVi ? 'THỦ QUỸ CHUYẾN ĐI' : 'TREASURER'}
                      </div>
                      <div className="border-t border-slate-300 w-36 mx-auto pt-1 font-semibold text-slate-800 text-xs">
                        {fundHolder.name}
                      </div>
                    </div>
                  </div>

                  <div className="text-center text-[11px] text-slate-400 pt-3 border-t border-slate-100">
                    {isVi
                      ? 'Báo cáo được tạo tự động bởi TripMate AI Travel Companion • Chúc bạn có những chuyến đi tuyệt vời!'
                      : 'Generated by TripMate AI Travel Companion • Wishing you wonderful journeys!'}
                  </div>
                </div>

              </div>
            </div>

          </div>
        </div>
      )}

      {/* Member Action Toast */}
      {memberActionToast && (
        <div className="fixed bottom-24 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-md w-full px-4 animate-in fade-in slide-in-from-bottom-3 duration-200 pointer-events-none">
          <div className="tm-card px-4 py-3 rounded-2xl shadow-xl flex items-center gap-3 pointer-events-auto">
            <div className="w-8 h-8 rounded-full bg-[var(--tm-primary-soft)] tm-text-primary flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <p className="text-xs font-semibold tm-text-ink leading-relaxed flex-1">
              {memberActionToast}
            </p>
            <button
              onClick={() => setMemberActionToast(null)}
              className="tm-text-muted hover:tm-text-ink p-1 rounded-lg"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* VietQR Quick Settlement Modal */}
      {vietQrTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setVietQrTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-sm rounded-3xl border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-5 py-3.5 tm-modal-header flex items-center justify-between">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4" />
                <h3 className="font-display font-bold text-sm">
                  {isVi ? 'Chuyển khoản nhanh VietQR' : 'VietQR Instant Transfer'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setVietQrTarget(null)}
                className="p-1.5 rounded-xl hover:bg-white/15 opacity-85 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/80 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500">
                    {getMemberName(vietQrTarget.from)} → <strong className="text-slate-900">{getMemberName(vietQrTarget.to)}</strong>
                  </div>
                  <div className="text-base font-extrabold text-rose-600 mt-0.5">
                    {formatMoney(vietQrTarget.amount, trip.currency, lang)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(String(Math.round(vietQrTarget.amount)));
                    setVietQrCopied('amount');
                    setTimeout(() => setVietQrCopied(null), 1500);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer shrink-0"
                >
                  {vietQrCopied === 'amount' ? '✓' : (isVi ? 'Chép tiền' : 'Copy')}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isVi ? 'Ngân hàng nhận' : 'Recipient Bank'}
                  </label>
                  <select
                    value={vietQrBankBin}
                    onChange={(e) => {
                      const nextBin = e.target.value;
                      setVietQrBankBin(nextBin);
                      try {
                        localStorage.setItem(
                          `tripmate_vietqr_${vietQrTarget.to}`,
                          JSON.stringify({ bin: nextBin, account: vietQrAccount })
                        );
                      } catch {}
                    }}
                    className="w-full text-xs p-2 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden font-semibold"
                  >
                    {VIETQR_BANKS.map((b) => (
                      <option key={b.bin} value={b.bin}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isVi ? 'Số tài khoản' : 'Account No.'}
                  </label>
                  <input
                    type="text"
                    placeholder={isVi ? 'Nhập số tài khoản ngân hàng...' : 'Enter bank account number...'}
                    value={vietQrAccount}
                    onChange={(e) => {
                      const nextAcc = e.target.value.replace(/\s+/g, '');
                      setVietQrAccount(nextAcc);
                      try {
                        localStorage.setItem(
                          `tripmate_vietqr_${vietQrTarget.to}`,
                          JSON.stringify({ bin: vietQrBankBin, account: nextAcc })
                        );
                      } catch {}
                    }}
                    className="w-full text-xs p-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 focus:outline-hidden font-mono font-bold"
                  />
                </div>
              </div>

              {(() => {
                const transferMemo = `Quyet toan ${trip.title}`.slice(0, 50);
                const toName = vietQrTarget.to === 'fund' && fundHolder ? fundHolder.name : getMemberName(vietQrTarget.to);
                const roundedAmt = Math.round(vietQrTarget.amount);
                const cleanAcc = vietQrAccount.trim();
                const qrUrl = cleanAcc
                  ? `https://img.vietqr.io/image/${vietQrBankBin}-${encodeURIComponent(cleanAcc)}-compact2.png?amount=${roundedAmt}&addInfo=${encodeURIComponent(transferMemo)}&accountName=${encodeURIComponent(toName)}`
                  : null;

                return qrUrl ? (
                  <div className="flex flex-col items-center p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                    <img
                      src={qrUrl}
                      alt={`VietQR ${toName}`}
                      className="w-48 h-48 object-contain rounded-xl bg-white p-1 border border-slate-200"
                    />
                    <div className="w-full flex items-center justify-between gap-2 text-[11px] text-slate-600 bg-white px-2.5 py-1.5 rounded-xl border border-slate-200/80">
                      <span className="truncate">
                        {isVi ? 'Nội dung:' : 'Memo:'} <strong className="text-slate-900">{transferMemo}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(transferMemo);
                          setVietQrCopied('memo');
                          setTimeout(() => setVietQrCopied(null), 1500);
                        }}
                        className="text-blue-600 font-bold shrink-0 cursor-pointer hover:underline"
                      >
                        {vietQrCopied === 'memo' ? '✓' : (isVi ? 'Chép' : 'Copy')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 bg-blue-50/70 rounded-2xl border border-blue-200/80 text-center space-y-1.5">
                    <QrCode className="w-8 h-8 text-blue-500 mx-auto" />
                    <p className="text-xs font-semibold text-blue-900">
                      {isVi
                        ? `Nhập số tài khoản của ${toName} để tạo mã VietQR tự động điền tiền & nội dung.`
                        : `Enter ${toName}'s bank account number to generate an instant VietQR code.`}
                    </p>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
