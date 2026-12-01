import React, { useState, useRef, useEffect } from 'react';
import {
  Bot,
  Send,
  X,
  Loader2,
  Paperclip,
  FileText,
  Image as ImageIcon,
  CalendarPlus,
  ShieldCheck,
  Check,
  CheckCircle2,
  CreditCard,
  AlertCircle,
  ArrowUpRight,
} from 'lucide-react';
import {
  ActivityItem,
  AgentProposedAction,
  Expense,
  TravelDocument,
  Trip,
} from '../types';
import { useLanguage } from '../context/LanguageContext';
import {
  generateSmartFallbackChatReply,
  normalizeChatCacheKey,
} from '../utils/chatFallbackUtils';
import {
  detectAgentActionIntent,
  parseAgentActionsFallback,
} from '../utils/aiAgentParser';
import { validateAgentDocumentUploadFile } from '../utils/fileValidationUtils';
import { compressImage } from '../utils/imageUtils';
import { getLocalDateString } from '../utils/dateUtils';
import { formatMoney } from '../utils/formatCurrency';

interface AIAssistantChatProps {
  isOpen: boolean;
  onClose: () => void;
  trip: Trip;
  onAddActivity?: (dayNumber: number, newAct: Omit<ActivityItem, 'id'>) => void;
  onAddDocument?: (newDoc: Omit<TravelDocument, 'id'>) => void;
  onAddExpense?: (newExp: Omit<Expense, 'id'>) => void;
  onNavigateToTab?: (tab: 'itinerary' | 'vault' | 'expenses') => void;
}

interface PendingAttachment {
  fileName: string;
  mimeType: string;
  base64: string;
  previewUrl?: string;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  time: string;
  attachmentMeta?: { fileName: string; mimeType: string };
  proposedActions?: AgentProposedAction[];
  selectedActionIds?: string[];
  actionDayOverrides?: Record<string, number>;
  actionStatus?: 'pending' | 'confirmed' | 'dismissed';
}

const CHAT_CACHE_TTL_MS = 5 * 60 * 1000;
const CHAT_CACHE_STORAGE_KEY = 'tripmate_ai_chat_cache_v1';
const moduleChatCache = new Map<string, { reply: string; expiresAt: number }>();

function buildCandidateCacheKeys(queryText: string, destination: string, lang: string): string[] {
  const clean = queryText.trim();
  const stripped = clean.replace(/[?!.,;:]+$/g, '').trim();
  const exactKey = normalizeChatCacheKey(clean, destination, lang);
  const strippedKey = normalizeChatCacheKey(stripped || clean, destination, lang);
  return exactKey === strippedKey ? [exactKey] : [exactKey, strippedKey];
}

function readPersistentChatCache(keys: string[]): string | null {
  const now = Date.now();
  for (const k of keys) {
    const modHit = moduleChatCache.get(k);
    if (modHit && modHit.expiresAt > now) {
      return modHit.reply;
    }
  }
  try {
    const raw = localStorage.getItem(CHAT_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, { reply: string; expiresAt: number }>;
    if (!parsed || typeof parsed !== 'object') return null;
    for (const k of keys) {
      const entry = parsed[k];
      if (entry && typeof entry.reply === 'string' && entry.expiresAt > now) {
        moduleChatCache.set(k, entry);
        return entry.reply;
      }
    }
  } catch {
    // Ignore storage parse failures
  }
  return null;
}

function writePersistentChatCache(keys: string[], reply: string, expiresAt: number): void {
  const entry = { reply, expiresAt };
  for (const k of keys) {
    moduleChatCache.set(k, entry);
  }
  try {
    const now = Date.now();
    const raw = localStorage.getItem(CHAT_CACHE_STORAGE_KEY);
    const parsed: Record<string, { reply: string; expiresAt: number }> =
      raw ? JSON.parse(raw) || {} : {};
    const nextStore: Record<string, { reply: string; expiresAt: number }> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.expiresAt === 'number' && v.expiresAt > now) {
        nextStore[k] = v;
      }
    }
    for (const k of keys) {
      nextStore[k] = entry;
    }
    localStorage.setItem(CHAT_CACHE_STORAGE_KEY, JSON.stringify(nextStore));
  } catch {
    // Ignore storage quota issues
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export const AIAssistantChat: React.FC<AIAssistantChatProps> = ({
  isOpen,
  onClose,
  trip,
  onAddActivity,
  onAddDocument,
  onAddExpense,
  onNavigateToTab,
}) => {
  const { lang, t } = useLanguage();
  const isVi = lang === 'vi';
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  // Initialize initial greeting when lang or trip changes
  useEffect(() => {
    const greetingText = lang === 'vi'
      ? `Xin chào! Tôi là trợ lý AI Agent cho ${trip.destination}. Bạn có thể hỏi thông tin, nhắn "Thêm quán Lẩu gà lá é vào tối Ngày 1" hoặc gửi ảnh/PDF vé máy bay, khách sạn để tự thêm vào Két vé & Lịch trình.`
      : `Hello! I'm your TripMate AI Agent for ${trip.destination}. Ask travel tips, type "Add dinner at Day 1 7PM", or attach a ticket image/PDF to create Travel Vault & Itinerary entries.`;

    setMessages([
      {
        id: 'm-1',
        sender: 'ai',
        text: greetingText,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  }, [trip.destination, lang]);

  const [inputMsg, setInputMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const clientChatCacheRef = useRef<Map<string, { reply: string; expiresAt: number }>>(new Map());

  useEffect(() => {
    let isCancelled = false;
    const checkConnectivity = async () => {
      const controller = new AbortController();
      const tId = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch('/api/health', { cache: 'no-store', signal: controller.signal });
        if (!isCancelled) setIsOnline(res.ok || navigator.onLine);
      } catch {
        if (!isCancelled) setIsOnline(navigator.onLine);
      } finally {
        clearTimeout(tId);
      }
    };
    checkConnectivity();
    const handleOnline = () => {
      checkConnectivity();
    };
    const handleOffline = () => {
      checkConnectivity();
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      isCancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isOpen]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (!isOpen) return null;

  const quickPrompts = lang === 'vi' ? [
    '🍜 Quán ngon',
    '🛵 Di chuyển',
    '🛡️ Lưu ý an toàn',
    '✨ Gợi ý điểm đi',
  ] : [
    '🍜 Local food',
    '🛵 Getting around',
    '🛡️ Safety tips',
    '✨ Top spots',
  ];

  const generateFallbackChatReply = (queryText: string): string => {
    return generateSmartFallbackChatReply(
      queryText,
      {
        destination: trip.destination,
        country: trip.country,
        startDate: trip.startDate,
        endDate: trip.endDate,
      },
      lang
    );
  };

  const handleAttachmentPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAttachmentError(null);
    const validation = validateAgentDocumentUploadFile(file);
    if (!validation.valid) {
      setAttachmentError(isVi ? validation.errorVi! : validation.errorEn!);
      return;
    }

    try {
      const isPdf = file.type.toLowerCase() === 'application/pdf';
      let dataUrl: string;
      let finalMime = file.type || 'image/jpeg';

      if (!isPdf && file.size > 900 * 1024) {
        dataUrl = await compressImage(file, 1400, 0.78);
        finalMime = 'image/jpeg';
      } else {
        dataUrl = await readFileAsDataUrl(file);
      }

      setPendingAttachment({
        fileName: file.name,
        mimeType: finalMime,
        base64: dataUrl,
        previewUrl: isPdf ? undefined : dataUrl,
      });
    } catch {
      setAttachmentError(
        isVi
          ? 'ERR-FILE-02: Không thể đọc tệp đính kèm. Vui lòng thử tệp khác.'
          : 'ERR-FILE-02: Could not read attachment file. Please try another.'
      );
    }
  };

  const handleToggleProposedAction = (messageId: string, actionId: string) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || m.actionStatus !== 'pending') return m;
        const current = m.selectedActionIds || [];
        const exists = current.includes(actionId);
        return {
          ...m,
          selectedActionIds: exists ? current.filter((id) => id !== actionId) : [...current, actionId],
        };
      })
    );
  };

  const handleOverrideActivityDay = (messageId: string, actionId: string, dayNumber: number) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || m.actionStatus !== 'pending') return m;
        return {
          ...m,
          actionDayOverrides: {
            ...(m.actionDayOverrides || {}),
            [actionId]: dayNumber,
          },
        };
      })
    );
  };

  const handleConfirmProposedActions = (messageId: string) => {
    const targetMsg = messages.find((m) => m.id === messageId);
    if (!targetMsg || !targetMsg.proposedActions || targetMsg.actionStatus !== 'pending') return;

    const selectedIds = new Set(targetMsg.selectedActionIds || []);
    const chosenActions = targetMsg.proposedActions.filter((a) => selectedIds.has(a.id));
    if (chosenActions.length === 0) return;

    chosenActions.forEach((action) => {
      if (action.type === 'add_document' && onAddDocument) {
        onAddDocument({
          title: action.document.title,
          docType: action.document.docType,
          codeOrNumber: action.document.codeOrNumber || '',
          date: action.document.date || trip.startDate || getLocalDateString(),
          cost: action.document.cost || 0,
          urlOrFilename: action.document.urlOrFilename || '',
          notes: action.document.notes || '',
        });
      } else if (action.type === 'add_activity' && onAddActivity) {
        const chosenDay =
          targetMsg.actionDayOverrides?.[action.id] ?? action.activity.dayNumber ?? 1;
        const clampedDay = Math.min(Math.max(1, trip.days.length || 1), Math.max(1, chosenDay));
        onAddActivity(clampedDay, {
          time: action.activity.time || '10:00 AM',
          title: action.activity.title,
          locationName: action.activity.locationName || trip.destination,
          category: action.activity.category || 'activity',
          estimatedCost: action.activity.estimatedCost || 0,
          notes: action.activity.notes || '',
          isCompleted: false,
        });
      } else if (action.type === 'add_expense' && onAddExpense) {
        onAddExpense({
          title: action.expense.title,
          amount: action.expense.amount,
          currency: trip.currency || action.expense.currency || 'VND',
          category: action.expense.category || 'other',
          paidBy: trip.fundHolderId || trip.members[0]?.id || 'fund',
          splitWith: trip.members.map((m) => m.id),
          date: action.expense.date || getLocalDateString(),
          receiptNote: action.expense.notes || '',
        });
      }
    });

    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, actionStatus: 'confirmed' } : m))
    );
  };

  const handleDismissProposedActions = (messageId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, actionStatus: 'dismissed' } : m))
    );
  };

  const handleSendMessage = async (textToSend?: string) => {
    const query = textToSend ?? inputMsg;
    const activeAttachment = textToSend ? null : pendingAttachment;
    if ((!query.trim() && !activeAttachment) || loading) return;

    setAttachmentError(null);
    const cleanQuery = query.trim();
    const isActionQuery = detectAgentActionIntent(cleanQuery, Boolean(activeAttachment));

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text:
        cleanQuery ||
        (isVi
          ? `Phân tích tệp đính kèm: ${activeAttachment?.fileName}`
          : `Analyze attachment: ${activeAttachment?.fileName}`),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      attachmentMeta: activeAttachment
        ? { fileName: activeAttachment.fileName, mimeType: activeAttachment.mimeType }
        : undefined,
    };

    const candidateKeys = buildCandidateCacheKeys(cleanQuery, trip.destination, lang);
    if (!isActionQuery && !activeAttachment) {
      let cachedReplyText: string | null = null;
      for (const key of candidateKeys) {
        const hit = clientChatCacheRef.current.get(key);
        if (hit && hit.expiresAt > Date.now()) {
          cachedReplyText = hit.reply;
          break;
        }
      }
      if (!cachedReplyText) {
        cachedReplyText = readPersistentChatCache(candidateKeys);
      }

      if (cachedReplyText) {
        const expiresAt = Date.now() + CHAT_CACHE_TTL_MS;
        for (const key of candidateKeys) {
          clientChatCacheRef.current.set(key, { reply: cachedReplyText, expiresAt });
        }
        setInputMsg('');
        setMessages((prev) => [
          ...prev,
          userMsg,
          {
            id: `ai-cache-${Date.now()}`,
            sender: 'ai',
            text: cachedReplyText!,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        return;
      }
    }

    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) {
      setInputMsg('');
      setPendingAttachment(null);
    }
    setLoading(true);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), activeAttachment ? 20000 : 10000);

    try {
      const tripContextPayload = {
        destination: trip.destination,
        country: trip.country,
        startDate: trip.startDate,
        endDate: trip.endDate,
        currency: trip.currency,
        days: trip.days.map((d) => ({ dayNumber: d.dayNumber, date: d.date, title: d.title })),
      };

      const endpoint = isActionQuery ? '/api/gemini/agent' : '/api/gemini/chat';
      const bodyPayload = isActionQuery
        ? {
            message: cleanQuery,
            tripContext: tripContextPayload,
            attachment: activeAttachment
              ? {
                  base64: activeAttachment.base64,
                  mimeType: activeAttachment.mimeType,
                  fileName: activeAttachment.fileName,
                }
              : undefined,
            language: lang,
          }
        : {
            message: cleanQuery,
            tripContext: tripContextPayload,
            language: lang,
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(bodyPayload),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        if (errJson?.error) {
          throw new Error(errJson.error);
        }
        throw new Error('Failed to fetch AI reply.');
      }

      const data = await res.json();
      const proposedActions: AgentProposedAction[] = Array.isArray(data.proposedActions)
        ? data.proposedActions
        : [];
      const finalReply = data.reply || generateFallbackChatReply(cleanQuery);

      if (!isActionQuery && proposedActions.length === 0) {
        const expiresAt = Date.now() + CHAT_CACHE_TTL_MS;
        for (const key of candidateKeys) {
          clientChatCacheRef.current.set(key, { reply: finalReply, expiresAt });
        }
        writePersistentChatCache(candidateKeys, finalReply, expiresAt);
      }

      const aiReply: ChatMessage = {
        id: `ai-${Date.now()}`,
        sender: 'ai',
        text: finalReply,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        ...(proposedActions.length > 0
          ? {
              proposedActions,
              selectedActionIds: proposedActions.map((a) => a.id),
              actionStatus: 'pending' as const,
            }
          : {}),
      };

      setMessages((prev) => [...prev, aiReply]);
    } catch (err) {
      console.warn('AI Chat timeout/fallback activated:', err);
      if (isActionQuery) {
        const fb = parseAgentActionsFallback({
          message: cleanQuery,
          tripContext: {
            destination: trip.destination,
            country: trip.country,
            startDate: trip.startDate,
            endDate: trip.endDate,
            currency: trip.currency,
            days: trip.days.map((d) => ({ dayNumber: d.dayNumber, date: d.date, title: d.title })),
          },
          attachment: activeAttachment
            ? {
                fileName: activeAttachment.fileName,
                mimeType: activeAttachment.mimeType,
              }
            : undefined,
          language: lang,
        });
        const actions = fb.proposedActions || [];
        setMessages((prev) => [
          ...prev,
          {
            id: `ai-fb-${Date.now()}`,
            sender: 'ai',
            text: fb.reply || generateFallbackChatReply(cleanQuery),
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            ...(actions.length > 0
              ? {
                  proposedActions: actions,
                  selectedActionIds: actions.map((a) => a.id),
                  actionStatus: 'pending' as const,
                }
              : {}),
          },
        ]);
      } else {
        const fallbackText = generateFallbackChatReply(cleanQuery);
        const expiresAt = Date.now() + CHAT_CACHE_TTL_MS;
        for (const key of candidateKeys) {
          clientChatCacheRef.current.set(key, { reply: fallbackText, expiresAt });
        }
        writePersistentChatCache(candidateKeys, fallbackText, expiresAt);
        setMessages((prev) => [
          ...prev,
          {
            id: `ai-fb-${Date.now()}`,
            sender: 'ai',
            text: fallbackText,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
      }
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  return (
    <div className="fixed bottom-20 left-3 right-3 sm:left-auto sm:bottom-4 sm:right-4 z-50 sm:w-[400px] h-[min(560px,78dvh)] sm:h-[min(580px,82dvh)] bg-white rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200">
      {/* Header */}
      <div className="px-4 py-3 bg-teal-600 text-white flex items-center justify-between border-b border-teal-700/20">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-white/15 text-white border border-white/20 flex items-center justify-center">
            <Bot className="w-4 h-4 text-white" />
          </div>
          <div>
            <h4 className="font-display font-bold text-xs text-white">{t('aiChat.title')}</h4>
            <p className="text-[10px] text-teal-50/90">
              {isVi ? 'AI Agent • Thêm lịch trình & đọc vé' : 'AI Agent • Itinerary & Ticket Reader'}
            </p>
          </div>
        </div>

        <button onClick={onClose} className="p-1 rounded-lg hover:bg-white/15 text-white/85 hover:text-white transition-colors cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>

      {!isOnline && (
        <div className="px-3.5 py-2 bg-amber-50 border-b border-amber-200 text-amber-800 text-[11px] font-medium flex items-center justify-between">
          <span>
            {lang === 'vi'
              ? 'Đang ngoại tuyến — sử dụng gợi ý và phân tích lệnh cục bộ.'
              : 'Offline mode — using cached guidance and local command parsing.'}
          </span>
        </div>
      )}

      {/* Messages Stream */}
      <div className="flex-1 p-3.5 overflow-y-auto space-y-3 bg-slate-50/50">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[90%] p-3 rounded-2xl text-xs leading-relaxed ${
                msg.sender === 'user'
                  ? 'bg-teal-600 text-white rounded-br-none shadow-2xs'
                  : 'bg-white text-slate-800 border border-slate-200/80 rounded-bl-none shadow-2xs'
              }`}
            >
              {msg.attachmentMeta && (
                <div className="mb-1.5 px-2 py-1 rounded-lg bg-white/15 border border-white/20 flex items-center gap-1.5 text-[11px]">
                  {msg.attachmentMeta.mimeType === 'application/pdf' ? (
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">{msg.attachmentMeta.fileName}</span>
                </div>
              )}
              <p className="whitespace-pre-line">{msg.text}</p>

              {/* AI Agent Action Confirmation Card */}
              {msg.proposedActions && msg.proposedActions.length > 0 && (
                <div className="mt-2.5 pt-2.5 border-t border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                    <span>
                      {msg.actionStatus === 'confirmed'
                        ? isVi
                          ? 'Đã thực hiện thao tác:'
                          : 'Actions applied:'
                        : msg.actionStatus === 'dismissed'
                        ? isVi
                          ? 'Đã bỏ qua đề xuất'
                          : 'Proposal dismissed'
                        : isVi
                        ? 'Xác nhận thao tác đề xuất:'
                        : 'Confirm proposed actions:'}
                    </span>
                  </div>

                  {msg.actionStatus !== 'dismissed' && (
                    <div className="space-y-1.5">
                      {msg.proposedActions.map((act) => {
                        const isChecked = (msg.selectedActionIds || []).includes(act.id);
                        const dayOverride =
                          act.type === 'add_activity'
                            ? msg.actionDayOverrides?.[act.id] ?? act.activity.dayNumber
                            : undefined;

                        return (
                          <div
                            key={act.id}
                            className={`p-2 rounded-xl border text-[11px] transition-colors ${
                              msg.actionStatus === 'confirmed'
                                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                                : isChecked
                                ? 'bg-teal-50/60 border-teal-200 text-slate-800'
                                : 'bg-slate-50 border-slate-200 text-slate-500'
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {msg.actionStatus === 'pending' ? (
                                <button
                                  type="button"
                                  onClick={() => handleToggleProposedAction(msg.id, act.id)}
                                  className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                                    isChecked
                                      ? 'bg-teal-600 border-teal-600 text-white'
                                      : 'bg-white border-slate-300'
                                  }`}
                                >
                                  {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                                </button>
                              ) : (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                              )}

                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                                  {act.type === 'add_document' && (
                                    <ShieldCheck className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                                  )}
                                  {act.type === 'add_activity' && (
                                    <CalendarPlus className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                                  )}
                                  {act.type === 'add_expense' && (
                                    <CreditCard className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                                  )}
                                  <span className="truncate">
                                    {act.type === 'add_document'
                                      ? act.document.title
                                      : act.type === 'add_activity'
                                      ? act.activity.title
                                      : act.expense.title}
                                  </span>
                                </div>

                                {act.type === 'add_document' && (
                                  <div className="text-[10px] text-slate-600 space-y-0.5">
                                    <div>
                                      {act.document.docType}
                                      {act.document.codeOrNumber ? ` • ${act.document.codeOrNumber}` : ''}
                                      {act.document.date ? ` • ${act.document.date}` : ''}
                                    </div>
                                  </div>
                                )}

                                {act.type === 'add_activity' && (
                                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600">
                                    {msg.actionStatus === 'pending' && trip.days.length > 0 ? (
                                      <select
                                        value={dayOverride}
                                        onChange={(e) =>
                                          handleOverrideActivityDay(msg.id, act.id, Number(e.target.value))
                                        }
                                        className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-semibold text-teal-700 cursor-pointer"
                                      >
                                        {trip.days.map((d) => (
                                          <option key={d.dayNumber} value={d.dayNumber}>
                                            {isVi ? `Ngày ${d.dayNumber}` : `Day ${d.dayNumber}`}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <span className="font-semibold text-teal-700">
                                        {isVi ? `Ngày ${dayOverride}` : `Day ${dayOverride}`}
                                      </span>
                                    )}
                                    <span>• {act.activity.time}</span>
                                    {act.activity.locationName && (
                                      <span className="truncate">• {act.activity.locationName}</span>
                                    )}
                                  </div>
                                )}

                                {act.type === 'add_expense' && (
                                  <div className="text-[10px] font-semibold text-slate-700">
                                    {formatMoney(act.expense.amount, trip.currency || act.expense.currency, lang)}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {msg.actionStatus === 'pending' && (
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => handleDismissProposedActions(msg.id)}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
                      >
                        {isVi ? 'Bỏ qua' : 'Dismiss'}
                      </button>
                      <button
                        type="button"
                        disabled={(msg.selectedActionIds || []).length === 0}
                        onClick={() => handleConfirmProposedActions(msg.id)}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white shadow-2xs cursor-pointer transition-colors flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        <span>{isVi ? 'Xác nhận thêm' : 'Confirm Add'}</span>
                      </button>
                    </div>
                  )}

                  {msg.actionStatus === 'confirmed' && onNavigateToTab && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {msg.proposedActions.some((a) => a.type === 'add_document') && (
                        <button
                          type="button"
                          onClick={() => onNavigateToTab('vault')}
                          className="px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <span>{isVi ? 'Mở Két vé' : 'Open Vault'}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                      {msg.proposedActions.some((a) => a.type === 'add_activity') && (
                        <button
                          type="button"
                          onClick={() => onNavigateToTab('itinerary')}
                          className="px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <span>{isVi ? 'Xem Lịch trình' : 'View Itinerary'}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            <span className="text-[9px] text-slate-400 mt-1 px-1">{msg.time}</span>
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-slate-400 bg-white p-2.5 rounded-2xl border border-slate-100 max-w-[75%]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600" />
            <span>{t('aiChat.thinking')}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompts (2x2 compact grid) + Action Hint Chips */}
      <div className="px-3 py-2 bg-white border-t border-slate-100 space-y-1.5">
        <div className="grid grid-cols-2 gap-1.5">
          {quickPrompts.map((p, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => handleSendMessage(p)}
              className="px-2.5 py-1.5 text-[11px] font-medium bg-slate-100 hover:bg-teal-50 hover:text-teal-800 text-slate-700 rounded-lg transition-colors border border-slate-200/60 cursor-pointer text-left truncate"
            >
              {p}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setInputMsg(
                isVi ? 'Thêm quán Lẩu gà lá é vào tối Ngày 1' : 'Add local dinner spot to Day 1 evening'
              )
            }
            className="flex-1 px-2 py-1 text-[10px] font-semibold bg-teal-50 hover:bg-teal-100 text-teal-800 rounded-lg border border-teal-200/70 transition-colors cursor-pointer truncate text-left"
          >
            {isVi ? '⚡ Thử: Thêm vào Ngày 1' : '⚡ Try: Add to Day 1'}
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-2 py-1 text-[10px] font-semibold bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-800 rounded-lg border border-slate-200/70 transition-colors cursor-pointer shrink-0 flex items-center gap-1"
          >
            <Paperclip className="w-3 h-3 text-teal-600" />
            <span>{isVi ? 'Gửi ảnh/PDF vé' : 'Attach Ticket/PDF'}</span>
          </button>
        </div>
      </div>

      {/* Attachment Preview or Error */}
      {(pendingAttachment || attachmentError) && (
        <div className="px-3 pt-2 bg-white border-t border-slate-100 space-y-1">
          {attachmentError && (
            <div className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{attachmentError}</span>
              </span>
              <button
                type="button"
                onClick={() => setAttachmentError(null)}
                className="text-rose-500 hover:text-rose-700 cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {pendingAttachment && (
            <div className="px-2.5 py-1.5 rounded-xl bg-teal-50/70 border border-teal-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {pendingAttachment.previewUrl ? (
                  <img
                    src={pendingAttachment.previewUrl}
                    alt={pendingAttachment.fileName}
                    className="w-7 h-7 rounded-md object-cover border border-teal-200 shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-md bg-white border border-teal-200 flex items-center justify-center shrink-0">
                    <FileText className="w-3.5 h-3.5 text-teal-700" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-800 truncate">
                    {pendingAttachment.fileName}
                  </div>
                  <div className="text-[10px] text-teal-700">
                    {isVi ? 'Sẵn sàng trích xuất vào Két vé & Lịch trình' : 'Ready for Vault & Itinerary extraction'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingAttachment(null)}
                className="p-1 text-slate-400 hover:text-rose-600 rounded-md cursor-pointer shrink-0"
                title={isVi ? 'Gỡ tệp' : 'Remove'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={handleAttachmentPick}
      />

      {/* Input Box */}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          handleSendMessage();
        }}
        className="p-3 bg-white border-t border-slate-100 flex items-center gap-1.5"
      >
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={loading}
          className="p-2.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-xl border border-slate-200 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
          title={isVi ? 'Đính kèm ảnh hoặc PDF vé/khách sạn' : 'Attach ticket image or PDF'}
        >
          <Paperclip className="w-4 h-4" />
        </button>
        <input
          type="text"
          placeholder={t('aiChat.inputPlaceholder')}
          aria-label={t('aiChat.title')}
          value={inputMsg}
          onChange={(e) => setInputMsg(e.target.value)}
          className="flex-1 text-sm sm:text-xs p-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-teal-500 focus:outline-hidden min-w-0"
        />
        <button
          type="submit"
          disabled={(!inputMsg.trim() && !pendingAttachment) || loading}
          className="p-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl transition-all disabled:opacity-40 shrink-0 shadow-xs cursor-pointer"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
