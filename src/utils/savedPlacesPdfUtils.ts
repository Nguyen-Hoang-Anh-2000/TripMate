import type { SavedPlace } from '../types.ts';

export type PdfDensityMode = 'compact' | 'ultra-compact';

export interface SavedPlacesPdfFilterInfo {
  searchQuery: string;
  selectedCity: string;
  selectedCategory: string;
  selectedRating: number | 'all';
}

export interface SavedPlacesPdfPaginationOptions {
  density: PdfDensityMode;
  showNotes: boolean;
  showLinks: boolean;
}

export interface CategoryPastelToken {
  bgClass: string;
  textClass: string;
  borderClass: string;
  labelVi: string;
  labelEn: string;
  emoji: string;
}

export const CATEGORY_PASTEL_MAP: Record<string, CategoryPastelToken> = {
  food: {
    bgClass: 'bg-[#FFF3EE]',
    textClass: 'text-[#A84A35]',
    borderClass: 'border-[#F7D9D0]',
    labelVi: 'Ăn uống',
    labelEn: 'Food',
    emoji: '🍜',
  },
  sightseeing: {
    bgClass: 'bg-[#EDF5FE]',
    textClass: 'text-[#255A99]',
    borderClass: 'border-[#D2E3FA]',
    labelVi: 'Tham quan',
    labelEn: 'Sightseeing',
    emoji: '📸',
  },
  stay: {
    bgClass: 'bg-[#F4F0FD]',
    textClass: 'text-[#5B3E96]',
    borderClass: 'border-[#E3D9FA]',
    labelVi: 'Lưu trú',
    labelEn: 'Stay',
    emoji: '🏨',
  },
  activity: {
    bgClass: 'bg-[#EAF7F2]',
    textClass: 'text-[#236B52]',
    borderClass: 'border-[#CBE9DD]',
    labelVi: 'Hoạt động',
    labelEn: 'Activity',
    emoji: '🎡',
  },
  shopping: {
    bgClass: 'bg-[#FEF7E6]',
    textClass: 'text-[#9A5B13]',
    borderClass: 'border-[#F5E1B5]',
    labelVi: 'Mua sắm',
    labelEn: 'Shopping',
    emoji: '🛍️',
  },
  transport: {
    bgClass: 'bg-[#F1F5F9]',
    textClass: 'text-[#475569]',
    borderClass: 'border-[#CBD5E1]',
    labelVi: 'Di chuyển',
    labelEn: 'Transport',
    emoji: '🚗',
  },
};

export function getCategoryPastelStyle(category?: string): CategoryPastelToken {
  const key = String(category || '').toLowerCase().trim();
  return (
    CATEGORY_PASTEL_MAP[key] || {
      bgClass: 'bg-[#F1F5FA]',
      textClass: 'text-[#334155]',
      borderClass: 'border-[#DCE5F2]',
      labelVi: category || 'Khác',
      labelEn: category || 'Other',
      emoji: '📍',
    }
  );
}

export function isAiGeneratedPlace(place: Pick<SavedPlace, 'id' | 'ownerName'>): boolean {
  return place.ownerName === 'AI' || /^(place-gen|p-auto|p-saved)-/i.test(String(place.id || ''));
}

export function buildSavedPlacesFilterSummary(
  filter: SavedPlacesPdfFilterInfo,
  totalMatched: number,
  totalAll: number,
  isVi: boolean
): string {
  const parts: string[] = [];
  const q = (filter.searchQuery || '').trim();
  if (q) {
    parts.push(isVi ? `Tìm: "${q}"` : `Search: "${q}"`);
  }
  if (filter.selectedCity && filter.selectedCity !== 'all') {
    parts.push(isVi ? `Thành phố: ${filter.selectedCity}` : `City: ${filter.selectedCity}`);
  }
  if (filter.selectedCategory && filter.selectedCategory !== 'all') {
    const cat = getCategoryPastelStyle(filter.selectedCategory);
    parts.push(isVi ? `Danh mục: ${cat.labelVi}` : `Category: ${cat.labelEn}`);
  }
  if (filter.selectedRating !== 'all' && filter.selectedRating !== undefined) {
    parts.push(isVi ? `Đánh giá: ${filter.selectedRating} sao` : `Rating: ${filter.selectedRating} stars`);
  }

  if (parts.length === 0) {
    return isVi
      ? `Tất cả địa điểm (${totalMatched})`
      : `All saved places (${totalMatched})`;
  }

  return isVi
    ? `${parts.join(' · ')} (${totalMatched}/${totalAll} địa điểm)`
    : `${parts.join(' · ')} (${totalMatched}/${totalAll} places)`;
}

export function estimatePlaceRowUnits(
  place: SavedPlace,
  options: SavedPlacesPdfPaginationOptions
): number {
  if (options.density === 'ultra-compact') {
    // Ultra-compact caps address, notes, and source cleanly to single slim lines (~38-42px per row)
    let units = 1.0;
    const hasNotes = options.showNotes && String(place.notes || '').trim().length > 0;
    const hasLink = options.showLinks && String(place.source || '').trim().length > 0;
    if (hasNotes && hasLink) units += 0.14;
    return units;
  }

  // Fallback compact sizing if ever called explicitly
  let units = 1.0;
  const addrLen = String(place.address || '').trim().length;
  const notesLen = options.showNotes ? String(place.notes || '').trim().length : 0;
  const hasUrl = Boolean(options.showLinks && place.source && /^https?:\/\//i.test(place.source.trim()));

  if (addrLen > 52) units += 0.15;
  if (notesLen > 0) {
    units += notesLen > 85 ? 0.35 : 0.15;
  }
  if (hasUrl) units += 0.1;

  return units;
}

export function paginateSavedPlacesForPdf(
  places: SavedPlace[],
  options: SavedPlacesPdfPaginationOptions
): SavedPlace[][] {
  if (!Array.isArray(places) || places.length === 0) return [];

  const firstPageBudget = options.density === 'ultra-compact' ? 21.5 : 15.5;
  const nextPageBudget = options.density === 'ultra-compact' ? 23.5 : 17.5;

  const pages: SavedPlace[][] = [];
  let currentPage: SavedPlace[] = [];
  let currentUnits = 0;

  for (const place of places) {
    const budget = pages.length === 0 ? firstPageBudget : nextPageBudget;
    const rowUnits = estimatePlaceRowUnits(place, options);

    if (currentPage.length > 0 && currentUnits + rowUnits > budget) {
      pages.push(currentPage);
      currentPage = [place];
      currentUnits = rowUnits;
    } else {
      currentPage.push(place);
      currentUnits += rowUnits;
    }
  }

  if (currentPage.length > 0) {
    pages.push(currentPage);
  }

  return pages;
}

export function buildSavedPlacesPdfFilename(
  tripTitle: string,
  filter: SavedPlacesPdfFilterInfo
): string {
  const cleanPart = (val: string) =>
    val
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

  const segments: string[] = ['Nhat_Ky_Dia_Diem'];
  if (filter.selectedCity && filter.selectedCity !== 'all') {
    const c = cleanPart(filter.selectedCity);
    if (c) segments.push(c);
  } else {
    const t = cleanPart(tripTitle || '');
    if (t) segments.push(t.slice(0, 32));
  }

  if (filter.selectedCategory && filter.selectedCategory !== 'all') {
    const cat = cleanPart(filter.selectedCategory);
    if (cat) segments.push(cat);
  }

  return `${segments.join('_')}.pdf`;
}

export function formatShortUrlLabel(url: string): string {
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    const combined = `${host}${path}`;
    return combined.length > 36 ? `${combined.slice(0, 34)}…` : combined;
  } catch {
    const trimmed = url.trim();
    return trimmed.length > 36 ? `${trimmed.slice(0, 34)}…` : trimmed;
  }
}
