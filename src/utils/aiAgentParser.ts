import type {
  AgentActionResponse,
  AgentProposedAction,
  StandardCategoryType,
  TravelDocument,
} from '../types.ts';

export interface AgentTripContextInput {
  destination?: string;
  country?: string;
  startDate?: string;
  endDate?: string;
  currency?: string;
  days?: Array<{ dayNumber: number; date?: string; title?: string }>;
}

export interface AgentAttachmentInput {
  fileName?: string;
  mimeType: string;
  base64?: string;
}

function normalizeForMatch(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

export function detectAgentActionIntent(message: string, hasAttachment: boolean = false): boolean {
  if (hasAttachment) return true;
  const norm = normalizeForMatch(message);
  if (!norm) return false;
  const actionVerbRegex =
    /\b(them|bo sung|tao|luu|chen|dat lich|len lich|ghi|xep vao|add|insert|create|schedule|save|book|put)\b/;
  const targetNounRegex =
    /\b(ngay|day|lich trinh|itinerary|ke hoach|ket ve|vault|ve|ticket|hoa don|chi tieu|expense|quan|nha hang|cafe|khach san|hotel|homestay)\b/;
  return actionVerbRegex.test(norm) && targetNounRegex.test(norm);
}

function inferCategoryFromText(text: string): StandardCategoryType {
  const norm = normalizeForMatch(text);
  if (/(lau|quan|bun|pho|com|ca phe|cafe|tra sua|an|nha hang|food|dinner|lunch|breakfast|coffee|restaurant|bbq|hai san)/.test(norm)) {
    return 'food';
  }
  if (/(khach san|hotel|resort|homestay|villa|check-in|checkin|luu tru|phong|airbnb)/.test(norm)) {
    return 'stay';
  }
  if (/(may bay|flight|ve xe|xe buyt|tau|ga|san bay|airport|grab|taxi|thue xe|di chuyen|transport)/.test(norm)) {
    return 'transport';
  }
  if (/(cho dem|mua sam|shopping|mall|vincom|dac san|qua)/.test(norm)) {
    return 'shopping';
  }
  if (/(ho|thac|chua|dinh|bao tang|check-in|ngam|tham quan|view|museum|temple|waterfall|beach|bien|doi|nui)/.test(norm)) {
    return 'sightseeing';
  }
  return 'activity';
}

function inferTimeFromText(text: string): string {
  const timeMatch = text.match(/\b(\d{1,2})[:h](\d{2})?\s*(am|pm)?\b/i);
  if (timeMatch) {
    let hours = Math.min(23, Math.max(0, parseInt(timeMatch[1], 10)));
    const mins = timeMatch[2] ? Math.min(59, Math.max(0, parseInt(timeMatch[2], 10))) : 0;
    const meridiem = timeMatch[3]?.toUpperCase();
    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
    const suffix = hours >= 12 ? 'PM' : 'AM';
    const displayH = hours % 12 === 0 ? 12 : hours % 12;
    return `${String(displayH).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${suffix}`;
  }
  const norm = normalizeForMatch(text);
  if (/\b(sang|morning|breakfast|an sang)\b/.test(norm)) return '08:30 AM';
  if (/\b(trua|noon|lunch|an trua)\b/.test(norm)) return '12:00 PM';
  if (/\b(chieu|afternoon)\b/.test(norm)) return '03:00 PM';
  if (/\b(toi|dem|night|evening|dinner|an toi)\b/.test(norm)) return '07:00 PM';
  return '10:00 AM';
}

function inferDayNumberFromText(text: string, maxDays: number): number {
  const dayMatch = text.match(/(?:ngày|ngay|day)\s*(\d+)/i);
  if (dayMatch) {
    const parsed = parseInt(dayMatch[1], 10);
    if (!isNaN(parsed) && parsed >= 1) {
      return Math.min(Math.max(1, maxDays || 14), parsed);
    }
  }
  return 1;
}

function extractActivityTitleFromCommand(message: string): string {
  let cleaned = message
    .replace(/^(?:hãy|vui lòng|giúp mình|giúp tôi|nhờ|cho|tôi muốn|mình muốn|please|can you)?\s*(?:thêm|bổ sung|tạo|đặt|lưu|chèn|xếp|add|schedule|create|put|save)\s+/i, '')
    .replace(/\b(?:vào|lúc|tại|cho|to|into|on|at)\s+(?:buổi\s+)?(?:sáng|trưa|chiều|tối|đêm|morning|noon|afternoon|evening|night)?\s*(?:ngày|day)\s*\d+.*$/i, '')
    .replace(/\b(?:vào|to|into)\s+(?:lịch trình|két vé|itinerary|vault).*$/i, '')
    .replace(/\b(?:lúc|tại|at)\s+\d{1,2}[:h]\d{0,2}\s*(?:am|pm)?\b/gi, '')
    .replace(/\b(?:ngày|day)\s*\d+\b/gi, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();

  if (!cleaned) {
    cleaned = message.trim().slice(0, 80);
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function inferDocumentTypeFromText(text: string): TravelDocument['docType'] {
  const norm = normalizeForMatch(text);
  if (/(flight|may bay|boarding|vj|vn|qh|airlines|bamboo|vietjet|bay)/.test(norm)) return 'Flight Ticket';
  if (/(hotel|voucher|booking|khach san|resort|agoda|homestay|phong)/.test(norm)) return 'Hotel Voucher';
  if (/(bus|xe khach|phuong trang|limousine|tau hoa|train|futa)/.test(norm)) return 'Bus Ticket';
  if (/(insurance|bao hiem)/.test(norm)) return 'Insurance';
  if (/(passport|visa|ho chieu|cccd)/.test(norm)) return 'Passport/Visa';
  return 'Other';
}

export function parseAgentActionsFallback(params: {
  message: string;
  tripContext?: AgentTripContextInput;
  attachment?: AgentAttachmentInput;
  language?: string;
}): AgentActionResponse {
  const { message, tripContext, attachment, language = 'vi' } = params;
  const isVi = language === 'vi';
  const daysCount = tripContext?.days?.length || 5;
  const destination = tripContext?.destination || (isVi ? 'chuyến đi' : 'your trip');
  const firstDayDate = tripContext?.days?.[0]?.date || tripContext?.startDate || '';
  const actions: AgentProposedAction[] = [];

  if (attachment) {
    const fileLabel = attachment.fileName || (attachment.mimeType === 'application/pdf' ? 'document.pdf' : 'ticket.jpg');
    const combinedHint = `${message} ${fileLabel}`;
    const docType = inferDocumentTypeFromText(combinedHint);
    const codeMatch = combinedHint.match(/\b([A-Z0-9]{5,8})\b/);
    const time = inferTimeFromText(combinedHint);
    const dayNumber = inferDayNumberFromText(combinedHint, daysCount);

    const docTitle =
      docType === 'Flight Ticket'
        ? isVi
          ? `Vé máy bay (${fileLabel})`
          : `Flight Ticket (${fileLabel})`
        : docType === 'Hotel Voucher'
        ? isVi
          ? `Phiếu đặt phòng (${fileLabel})`
          : `Hotel Voucher (${fileLabel})`
        : docType === 'Bus Ticket'
        ? isVi
          ? `Vé xe / tàu (${fileLabel})`
          : `Bus / Train Ticket (${fileLabel})`
        : isVi
        ? `Chứng từ du lịch (${fileLabel})`
        : `Travel Document (${fileLabel})`;

    actions.push({
      id: `act-doc-${Date.now()}`,
      type: 'add_document',
      label: isVi ? `Lưu vào Két vé: ${docTitle}` : `Save to Travel Vault: ${docTitle}`,
      document: {
        title: docTitle,
        docType,
        codeOrNumber: codeMatch?.[1] || '',
        date: firstDayDate,
        urlOrFilename: fileLabel,
        notes: message.trim() || (isVi ? 'Trích xuất từ tệp đính kèm qua Trợ lý AI' : 'Extracted from attachment via AI Agent'),
      },
    });

    const activityTitle =
      docType === 'Flight Ticket'
        ? isVi
          ? `Làm thủ tục & Bay đến ${destination}`
          : `Check-in & Flight to ${destination}`
        : docType === 'Hotel Voucher'
        ? isVi
          ? `Nhận phòng lưu trú tại ${destination}`
          : `Hotel Check-in in ${destination}`
        : isVi
        ? `Di chuyển theo vé (${fileLabel})`
        : `Travel per ticket (${fileLabel})`;

    actions.push({
      id: `act-itin-${Date.now() + 1}`,
      type: 'add_activity',
      label: isVi ? `Thêm vào Lịch trình Ngày ${dayNumber}: ${activityTitle}` : `Add to Day ${dayNumber}: ${activityTitle}`,
      activity: {
        dayNumber,
        time: docType === 'Hotel Voucher' ? '02:00 PM' : time === '10:00 AM' ? '08:00 AM' : time,
        title: activityTitle,
        locationName: destination,
        category: docType === 'Hotel Voucher' ? 'stay' : 'transport',
        estimatedCost: 0,
        notes: isVi ? `Liên kết từ tệp: ${fileLabel}` : `Linked from file: ${fileLabel}`,
      },
    });

    return {
      reply: isVi
        ? `Tôi đã phân tích tệp "${fileLabel}" và đề xuất lưu chứng từ vào Két vé kèm lịch trình tương ứng bên dưới. Bạn kiểm tra và bấm Xác nhận thêm nhé!`
        : `I analyzed "${fileLabel}" and prepared additions for your Travel Vault and Itinerary below. Please review and confirm!`,
      proposedActions: actions,
      usedFallback: true,
    };
  }

  if (detectAgentActionIntent(message, false)) {
    const dayNumber = inferDayNumberFromText(message, daysCount);
    const time = inferTimeFromText(message);
    const title = extractActivityTitleFromCommand(message);
    const category = inferCategoryFromText(title);

    actions.push({
      id: `act-cmd-${Date.now()}`,
      type: 'add_activity',
      label: isVi ? `Thêm vào Ngày ${dayNumber} (${time}): ${title}` : `Add to Day ${dayNumber} (${time}): ${title}`,
      activity: {
        dayNumber,
        time,
        title,
        locationName: `${title}, ${destination}`,
        category,
        estimatedCost: 0,
        notes: isVi ? 'Được thêm nhanh qua Trợ lý AI Agent' : 'Quick-added via AI Agent',
      },
    });

    return {
      reply: isVi
        ? `Tôi đã chuẩn bị mục "${title}" cho tối/khung giờ ${time} của Ngày ${dayNumber}. Bấm Xác nhận thêm để lưu trực tiếp vào Lịch trình nhé!`
        : `I've prepared "${title}" for Day ${dayNumber} at ${time}. Click Confirm to add it directly to your Itinerary!`,
      proposedActions: actions,
      usedFallback: true,
    };
  }

  return {
    reply: '',
    proposedActions: [],
    usedFallback: true,
  };
}
