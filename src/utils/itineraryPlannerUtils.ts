import type { SavedPlace } from '../types.ts';
import { isDuplicateSystemPlace, type SystemPlaceLike } from './savedPlacesPersistence.ts';

export type DayTimePeriod = 'morning' | 'midday' | 'afternoon' | 'evening';

export interface RankedPlaceCandidate {
  id?: string;
  name: string;
  locationName: string;
  category: 'sightseeing' | 'food' | 'stay' | 'transport' | 'activity' | 'shopping';
  estimatedCost: number;
  currency: string;
  rating: number;
  notes: string;
  praiseScore: number;
  isFromSavedPlaces: boolean;
  openTime?: string;
  closeTime?: string;
  lat?: number;
  lng?: number;
  preferredPeriod?: DayTimePeriod;
}

const USD_EXCHANGE_RATES: Record<string, number> = {
  USD: 1,
  VND: 25000,
  EUR: 0.92,
  GBP: 0.79,
  JPY: 150,
  AUD: 1.53,
};

export function normalizeText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

export function normalizePlaceKey(name: string): string {
  return normalizeText(name)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function areSimilarPlaceNames(a: string, b: string): boolean {
  const ka = normalizePlaceKey(a);
  const kb = normalizePlaceKey(b);
  if (!ka || !kb) return false;
  if (ka === kb || ka.includes(kb) || kb.includes(ka)) return true;
  const wordsA = new Set(ka.split(' ').filter((w) => w.length > 2));
  const wordsB = new Set(kb.split(' ').filter((w) => w.length > 2));
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  let overlap = 0;
  wordsA.forEach((w) => {
    if (wordsB.has(w)) overlap += 1;
  });
  const ratio = overlap / Math.min(wordsA.size, wordsB.size);
  return overlap >= 3 && ratio >= 0.75;
}

export function convertCurrencyApprox(
  amount: number,
  fromCurrency: string = 'USD',
  toCurrency: string = 'USD'
): number {
  const cleanAmount = Number(amount) || 0;
  if (cleanAmount <= 0) return 0;
  const from = (fromCurrency || 'USD').toUpperCase();
  const to = (toCurrency || 'USD').toUpperCase();
  if (from === to) return cleanAmount;

  const fromRate = USD_EXCHANGE_RATES[from] || 1;
  const toRate = USD_EXCHANGE_RATES[to] || 1;
  const inUSD = cleanAmount / fromRate;
  const converted = inUSD * toRate;

  if (to === 'VND') {
    return Math.max(1000, Math.round(converted / 5000) * 5000);
  }
  if (to === 'JPY') {
    return Math.max(100, Math.round(converted / 100) * 100);
  }
  return Math.round(converted * 10) / 10;
}

export function doesPlaceMatchDestination(placeCityName: string, tripDestination: string): boolean {
  const p = normalizeText(placeCityName);
  const d = normalizeText(tripDestination);
  if (!p || !d) return false;
  if (p === d || d.includes(p) || p.includes(d)) return true;

  // Handle common city/region aliases
  const aliases: string[][] = [
    ['ho chi minh', 'sai gon', 'saigon', 'tphcm', 'tp hcm', 'hcm'],
    ['ha noi', 'hanoi'],
    ['da nang', 'danang', 'hoi an', 'hoian'],
    ['da lat', 'dalat'],
    ['vung tau', 'vungtau'],
    ['phu quoc', 'phuquoc'],
    ['nha trang', 'nhatrang'],
    ['tokyo', 'japan', 'nhat ban'],
  ];
  return aliases.some((group) => group.some((a) => p.includes(a)) && group.some((a) => d.includes(a)));
}

export function extractTargetCategories(interests: string[] = []): string[] {
  const cats = new Set<string>();
  interests.forEach((raw) => {
    const val = normalizeText(raw);
    if (val === 'food' || val.includes('am thuc') || val.includes('food') || val.includes('an uong') || val.includes('quan ngon')) {
      cats.add('food');
    }
    if (
      val === 'temple' ||
      val === 'photo' ||
      val === 'art' ||
      val === 'culture' ||
      val.includes('di tich') ||
      val.includes('chua') ||
      val.includes('chup anh') ||
      val.includes('check-in') ||
      val.includes('bao tang') ||
      val.includes('nghe thuat') ||
      val.includes('van hoa') ||
      val.includes('sightseeing')
    ) {
      cats.add('sightseeing');
    }
    if (
      val === 'nature' ||
      val === 'nightlife' ||
      val === 'photo' ||
      val.includes('thien nhien') ||
      val.includes('leo nui') ||
      val.includes('ve dem') ||
      val.includes('bar') ||
      val.includes('activity') ||
      val.includes('trai nghiem')
    ) {
      cats.add('activity');
    }
    if (val === 'shopping' || val.includes('mua sam') || val.includes('cho dem') || val.includes('shopping')) {
      cats.add('shopping');
    }
  });
  return Array.from(cats);
}

const POSITIVE_PRAISE_PATTERNS = [
  'tuyet voi',
  'nuc no',
  'me hon',
  'huyen thoai',
  'noi tieng',
  'tru danh',
  'dac san',
  'cuc ngon',
  'sieu',
  'dep nhat',
  'top',
  'hang dau',
  'khong the bo qua',
  'phai thu',
  'rat ngon',
  'ngoan muc',
  'famous',
  'iconic',
  'legendary',
  'best',
  'must-visit',
  'must-try',
  'highly rated',
  'world-renowned',
  'breathtaking',
  'stunning',
  'signature',
  'authentic',
];

export function computePraiseScore(notes?: string, source?: string, rating?: number): number {
  const combined = normalizeText(`${notes || ''} ${source || ''}`);
  let score = (Number(rating) || 4.5) * 10;
  for (const kw of POSITIVE_PRAISE_PATTERNS) {
    if (combined.includes(kw)) {
      score += 3;
    }
  }
  if ((notes || '').trim().length > 40) {
    score += 2;
  }
  if (source && normalizeText(source).length > 2) {
    score += 1;
  }
  return Math.round(score * 10) / 10;
}

export function normalizeCategory(
  rawCat?: string
): 'sightseeing' | 'food' | 'stay' | 'transport' | 'activity' | 'shopping' {
  const c = normalizeText(rawCat || '');
  if (c === 'food' || c.includes('an') || c.includes('cafe') || c.includes('restaurant')) return 'food';
  if (c === 'shopping' || c.includes('mua') || c.includes('cho')) return 'shopping';
  if (c === 'stay' || c.includes('hotel') || c.includes('khach san')) return 'stay';
  if (c === 'transport' || c.includes('di chuyen') || c.includes('xe')) return 'transport';
  if (c === 'activity' || c.includes('trai nghiem') || c.includes('vui choi')) return 'activity';
  return 'sightseeing';
}

export function parseTimeMinutes(timeStr?: string): number {
  const raw = String(timeStr || '').trim();
  const match = raw.match(/(\d{1,2})[:hH](\d{2})?\s*(AM|PM)?/i);
  if (!match) return 12 * 60;
  let hours = parseInt(match[1], 10);
  const mins = parseInt(match[2] || '0', 10);
  const meridiem = (match[3] || '').toUpperCase();
  if (meridiem === 'PM' && hours < 12) hours += 12;
  if (meridiem === 'AM' && hours === 12) hours = 0;
  if (!Number.isFinite(hours) || hours < 0 || hours > 23) return 12 * 60;
  const cleanMins = Number.isFinite(mins) && mins >= 0 && mins <= 59 ? mins : 0;
  return hours * 60 + cleanMins;
}

export function classifyDayPeriod(timeStr?: string): DayTimePeriod {
  const mins = parseTimeMinutes(timeStr);
  if (mins < 11 * 60 + 30) return 'morning';
  if (mins < 14 * 60) return 'midday';
  if (mins < 17 * 60 + 30) return 'afternoon';
  return 'evening';
}

export function rankSavedPlacesForTrip(
  savedPlaces: SavedPlace[],
  options: {
    destination: string;
    currency: string;
    budgetAmount?: number;
    durationDays?: number;
    interests?: string[];
    travelStyle?: string;
  }
): RankedPlaceCandidate[] {
  const {
    destination,
    currency = 'USD',
    budgetAmount,
    durationDays = 3,
    interests = [],
    travelStyle = '',
  } = options;

  const targetCategories = extractTargetCategories(interests);
  const matchingDest = savedPlaces.filter((p) => doesPlaceMatchDestination(p.cityName, destination));

  const effectiveBudget = budgetAmount && budgetAmount > 0 ? budgetAmount : convertCurrencyApprox(durationDays * 80, 'USD', currency);
  const perActivityMax = Math.max(
    convertCurrencyApprox(travelStyle === 'Budget Backpacker' ? 15 : travelStyle === 'Luxury & Wellness' ? 80 : 35, 'USD', currency),
    (effectiveBudget / Math.max(1, durationDays)) * 0.45
  );

  const candidates: RankedPlaceCandidate[] = matchingDest.map((p) => {
    const costInTripCur =
      p.estimatedCost !== undefined
        ? convertCurrencyApprox(p.estimatedCost, p.currency || currency, currency)
        : 0;
    const rating = Math.min(5, Math.max(1, Number(p.rating) || 4.5));
    return {
      id: p.id,
      name: p.name,
      locationName: p.address || p.cityName || destination,
      category: normalizeCategory(p.category),
      estimatedCost: costInTripCur,
      currency,
      rating,
      notes: p.notes || (p.source ? `${p.source}` : ''),
      praiseScore: computePraiseScore(p.notes, p.source, rating),
      isFromSavedPlaces: true,
      openTime: p.openTime,
      closeTime: p.closeTime,
    };
  });

  return sortCandidatesByRatingPraiseBudget(candidates, {
    targetCategories,
    perActivityMax,
  });
}

export function sortCandidatesByRatingPraiseBudget(
  candidates: RankedPlaceCandidate[],
  options: {
    targetCategories: string[];
    perActivityMax: number;
  }
): RankedPlaceCandidate[] {
  const { targetCategories, perActivityMax } = options;

  return [...candidates].sort((a, b) => {
    // 1. Highest star rating first (descending: 5.0 -> 4.9 -> 4.8 -> ...)
    if (Math.abs(b.rating - a.rating) >= 0.05) {
      return b.rating - a.rating;
    }
    // 2. Most praised / detailed positive reviews first
    if (Math.abs(b.praiseScore - a.praiseScore) >= 0.5) {
      return b.praiseScore - a.praiseScore;
    }
    // 3. Matches selected trip interests/categories
    const aCatMatch = targetCategories.length === 0 || targetCategories.includes(a.category) ? 1 : 0;
    const bCatMatch = targetCategories.length === 0 || targetCategories.includes(b.category) ? 1 : 0;
    if (bCatMatch !== aCatMatch) {
      return bCatMatch - aCatMatch;
    }
    // 4. Fits comfortably within per-activity budget
    const aBudgetFit = a.estimatedCost <= perActivityMax ? 1 : 0;
    const bBudgetFit = b.estimatedCost <= perActivityMax ? 1 : 0;
    if (bBudgetFit !== aBudgetFit) {
      return bBudgetFit - aBudgetFit;
    }
    return a.estimatedCost - b.estimatedCost;
  });
}

export function selectOptimalSlotForCategory(
  category: RankedPlaceCandidate['category'],
  openTime?: string,
  preferredPeriod?: DayTimePeriod
): { preferredSlots: number[]; defaultTimes: string[] } {
  const defaultTimes = ['08:30 AM', '12:00 PM', '03:00 PM', '07:00 PM'];
  if (preferredPeriod === 'morning') return { preferredSlots: [0, 2, 1, 3], defaultTimes };
  if (preferredPeriod === 'midday') return { preferredSlots: [1, 3, 2, 0], defaultTimes };
  if (preferredPeriod === 'afternoon') return { preferredSlots: [2, 0, 3, 1], defaultTimes };
  if (preferredPeriod === 'evening') return { preferredSlots: [3, 1, 2, 0], defaultTimes };

  const openHour = openTime ? parseInt(openTime.split(':')[0], 10) : NaN;

  if (!Number.isNaN(openHour)) {
    if (openHour >= 16) return { preferredSlots: [3, 2, 1, 0], defaultTimes };
    if (openHour <= 7) return { preferredSlots: [0, 2, 1, 3], defaultTimes };
  }

  if (category === 'food') return { preferredSlots: [1, 3, 0, 2], defaultTimes };
  if (category === 'shopping') return { preferredSlots: [3, 2, 0, 1], defaultTimes };
  if (category === 'stay') return { preferredSlots: [0, 2, 1, 3], defaultTimes };
  return { preferredSlots: [0, 2, 1, 3], defaultTimes };
}

/**
 * Builds a scalable, time-period-diverse pool of destination-aware activities
 * so any trip (1 to 14 days) always has full-day coverage across Morning, Midday, Afternoon, and Evening.
 */
export function buildFullDayCandidatePool(params: {
  destination: string;
  durationDays: number;
  currency: string;
  language?: string;
  variation?: number;
  interests?: string[];
  travelStyle?: string;
}): RankedPlaceCandidate[] {
  const {
    destination,
    durationDays,
    currency = 'USD',
    language = 'vi',
    variation = 0,
  } = params;
  const isVi = language === 'vi';
  const daysCount = Math.max(1, Math.min(14, Number(durationDays) || 3));

  const periodTemplates: Record<
    DayTimePeriod,
    Array<{
      vi: string;
      en: string;
      cat: RankedPlaceCandidate['category'];
      costUSD: number;
      rating: number;
      notesVi: string;
      notesEn: string;
    }>
  > = {
    morning: [
      {
        vi: `Cà phê sáng & Ngắm bình minh ${destination}`,
        en: `Morning Coffee & Sunrise Overlook in ${destination}`,
        cat: 'food',
        costUSD: 5,
        rating: 4.9,
        notesVi: `Bắt đầu ngày mới với không khí trong lành, cà phê rang xay và góc ngắm bình minh yên bình.`,
        notesEn: `Start the morning in crisp air with freshly brewed coffee and serene sunrise views.`,
      },
      {
        vi: `Quán ăn sáng bản địa lâu đời tại ${destination}`,
        en: `Historic Morning Breakfast Spot in ${destination}`,
        cat: 'food',
        costUSD: 6,
        rating: 4.8,
        notesVi: `Quán sáng quen thuộc của người dân địa phương, món nóng hổi chuẩn vị và giá hợp lý.`,
        notesEn: `Beloved neighborhood breakfast eatery packed with locals and authentic flavors.`,
      },
      {
        vi: `Khám phá di tích cổ & Phố lịch sử ${destination}`,
        en: `Heritage Quarter & Landmark Walk in ${destination}`,
        cat: 'sightseeing',
        costUSD: 6,
        rating: 4.9,
        notesVi: `Buổi sáng nắng nhẹ rất lý tưởng để tản bộ, chụp ảnh kiến trúc cổ và tìm hiểu văn hóa.`,
        notesEn: `Cool morning light makes this historic district ideal for photography and cultural strolling.`,
      },
      {
        vi: `Chợ sáng nông sản & Vườn hoa ${destination}`,
        en: `Morning Farmers Market & Botanical Garden in ${destination}`,
        cat: 'sightseeing',
        costUSD: 4,
        rating: 4.7,
        notesVi: `Không khí nhộn nhịp buổi sớm với trái cây tươi, hoa rực rỡ và quà đặc sản sạch.`,
        notesEn: `Vibrant early morning market filled with fresh produce, flowers, and local treats.`,
      },
      {
        vi: `Công viên sinh thái & Hồ dạo bộ buổi sớm ${destination}`,
        en: `Lakeside Promenade & Morning Park in ${destination}`,
        cat: 'sightseeing',
        costUSD: 2,
        rating: 4.8,
        notesVi: `Tản bộ dưới hàng cây xanh mát, hít thở bầu không khí dịu nhẹ đầu ngày.`,
        notesEn: `Peaceful early walk beneath shaded lakeside trees in refreshing morning breeze.`,
      },
      {
        vi: `Thắng cảnh thiên nhiên ngoại ô ${destination}`,
        en: `Scenic Countryside & Valley Excursion near ${destination}`,
        cat: 'activity',
        costUSD: 14,
        rating: 4.9,
        notesVi: `Xuất phát sớm để tận hưởng trọn vẹn khung cảnh thiên nhiên hùng vĩ và ít đông đúc.`,
        notesEn: `Head out early to enjoy sweeping natural vistas before midday crowds arrive.`,
      },
      {
        vi: `Ngôi chùa cổ & Không gian tâm linh thanh tịnh ${destination}`,
        en: `Ancient Sanctuary & Peaceful Temple in ${destination}`,
        cat: 'sightseeing',
        costUSD: 3,
        rating: 4.8,
        notesVi: `Kiến trúc truyền thống uy nghiêm, yên tĩnh rất hợp để tham quan vãn cảnh buổi sáng.`,
        notesEn: `Serene historic temple complex ideal for a quiet cultural morning visit.`,
      },
    ],
    midday: [
      {
        vi: `Nhà hàng đặc sản địa phương trứ danh tại ${destination}`,
        en: `Top-Rated Local Specialty Kitchen in ${destination}`,
        cat: 'food',
        costUSD: 14,
        rating: 4.9,
        notesVi: `Thực đơn trưa đậm đà bản sắc vùng miền, được thực khách đánh giá sao cao nhất khu vực.`,
        notesEn: `Signature regional lunch praised by travelers for authentic taste and generous portions.`,
      },
      {
        vi: `Quán cơm gia đình & Món truyền thống ${destination}`,
        en: `Authentic Family-Style Bistro in ${destination}`,
        cat: 'food',
        costUSD: 11,
        rating: 4.8,
        notesVi: `Không gian ấm cúng, món ăn chế biến từ nguyên liệu tươi trong ngày rất vừa miệng.`,
        notesEn: `Warm local dining spot serving comforting home-style dishes from fresh market ingredients.`,
      },
      {
        vi: `Tiệm bánh thủ công & Trà chiều thư giãn ${destination}`,
        en: `Artisan Bakery & Midday Lounge in ${destination}`,
        cat: 'food',
        costUSD: 8,
        rating: 4.7,
        notesVi: `Điểm nghỉ chân mát mẻ giữa trưa với bánh nướng thơm lừng và đồ uống thanh mát.`,
        notesEn: `Cool midday oasis offering handmade pastries and refreshing signature drinks.`,
      },
      {
        vi: `Ẩm thực đường phố chọn lọc khu trung tâm ${destination}`,
        en: `Central Street Food & Noodle House in ${destination}`,
        cat: 'food',
        costUSD: 9,
        rating: 4.8,
        notesVi: `Tập hợp những món ngon bình dân nổi tiếng nhất, phục vụ nhanh gọn buổi trưa.`,
        notesEn: `Curated lunch stop featuring beloved local street-food staples at great value.`,
      },
      {
        vi: `Khu ẩm thực chợ truyền thống ${destination}`,
        en: `Traditional Market Food Hall in ${destination}`,
        cat: 'food',
        costUSD: 8,
        rating: 4.7,
        notesVi: `Đa dạng món nước, bánh dân gian và chè mát lạnh ngay trung tâm dễ di chuyển.`,
        notesEn: `Bustling covered market hall with fresh regional dishes and desserts.`,
      },
      {
        vi: `Bếp hải sản / đặc sản nướng buổi trưa ${destination}`,
        en: `Coastal & Regional Grill House in ${destination}`,
        cat: 'food',
        costUSD: 15,
        rating: 4.8,
        notesVi: `Nguyên liệu tươi ngon chế biến tại chỗ, rất hợp cho nhóm bạn hoặc gia đình.`,
        notesEn: `Freshly grilled regional specialties ideal for a hearty midday meal.`,
      },
      {
        vi: `Quán bún / phở gia truyền nổi tiếng ${destination}`,
        en: `Heritage Noodle & Broth Kitchen in ${destination}`,
        cat: 'food',
        costUSD: 7,
        rating: 4.9,
        notesVi: `Nước dùng thanh ngọt hầm kỹ nhiều giờ, luôn nằm trong top quán được khen nhiều nhất.`,
        notesEn: `Slow-simmered traditional broth praised by food critics and locals alike.`,
      },
    ],
    afternoon: [
      {
        vi: `Bảo tàng nghệ thuật & Không gian sáng tạo ${destination}`,
        en: `Art Museum & Cultural Exhibition in ${destination}`,
        cat: 'sightseeing',
        costUSD: 8,
        rating: 4.8,
        notesVi: `Tránh nắng chiều và khám phá câu chuyện lịch sử, nghệ thuật đương đại đầy cảm hứng.`,
        notesEn: `Escape the midday sun while exploring inspiring local art and cultural exhibits.`,
      },
      {
        vi: `Cung đường thiên nhiên & Điểm check-in ngoài trời ${destination}`,
        en: `Scenic Nature Trail & Panorama Spot in ${destination}`,
        cat: 'activity',
        costUSD: 12,
        rating: 4.9,
        notesVi: `Trải nghiệm dạo mát giữa mảng xanh thiên nhiên, đón gió chiều và ngắm toàn cảnh từ trên cao.`,
        notesEn: `Refreshing afternoon outdoor exploration with lush scenery and elevated viewpoints.`,
      },
      {
        vi: `Cà phê view đẹp ngắm hoàng hôn tại ${destination}`,
        en: `Golden Hour Sunset Cafe in ${destination}`,
        cat: 'food',
        costUSD: 6,
        rating: 4.9,
        notesVi: `Nên ghé từ 15:30–17:00 để đón ánh nắng hoàng hôn dịu nhẹ và chụp ảnh cực đẹp.`,
        notesEn: `Arrive around 3:30–5:00 PM for soft golden-hour light and panoramic photo spots.`,
      },
      {
        vi: `Làng nghề thủ công & Workshop trải nghiệm tại ${destination}`,
        en: `Artisan Craft Village & Workshop in ${destination}`,
        cat: 'activity',
        costUSD: 12,
        rating: 4.7,
        notesVi: `Tự tay trải nghiệm làm đồ thủ công cùng nghệ nhân bản địa và mang về kỷ niệm riêng.`,
        notesEn: `Hands-on cultural session alongside local artisans in a charming historic village.`,
      },
      {
        vi: `Tổ hợp mua sắm đặc sản & Quà lưu niệm ${destination}`,
        en: `Boutique Local Crafts & Souvenir Gallery in ${destination}`,
        cat: 'shopping',
        costUSD: 15,
        rating: 4.7,
        notesVi: `Dễ dàng chọn mua đặc sản đóng gói chất lượng và đồ thủ công mang về làm quà.`,
        notesEn: `Curated gallery for authentic regional treats, textiles, and keepsakes.`,
      },
      {
        vi: `Đài quan sát toàn cảnh & Điểm chụp ảnh hoàng hôn ${destination}`,
        en: `Skyline Deck & Golden Hour Overlook in ${destination}`,
        cat: 'sightseeing',
        costUSD: 10,
        rating: 4.9,
        notesVi: `Góc nhìn 360 độ tuyệt đẹp khi ánh chiều buông xuống trên toàn thành phố.`,
        notesEn: `Sweeping 360-degree vistas as late-afternoon light washes over the cityscape.`,
      },
      {
        vi: `Khu du lịch sinh thái & Trải nghiệm dã ngoại ${destination}`,
        en: `Eco-Park Adventure & Outdoor Relaxation in ${destination}`,
        cat: 'activity',
        costUSD: 14,
        rating: 4.8,
        notesVi: `Nhiều hoạt động vận động nhẹ nhàng, không gian rộng rãi phù hợp thư giãn buổi chiều.`,
        notesEn: `Spacious green retreat with engaging outdoor activities for a lively afternoon.`,
      },
    ],
    evening: [
      {
        vi: `Bữa tối lẩu / nướng đặc trưng & Không gian ấm cúng ${destination}`,
        en: `Signature Evening Hotpot & Grill Dinner in ${destination}`,
        cat: 'food',
        costUSD: 18,
        rating: 4.9,
        notesVi: `Bữa tối trọn vị cùng bạn đồng hành, nổi tiếng nhờ nước dùng đậm đà và phục vụ chu đáo.`,
        notesEn: `Memorable evening feast beloved for rich flavors and lively dinner atmosphere.`,
      },
      {
        vi: `Chợ đêm ẩm thực & Phố đi bộ ${destination}`,
        en: `Vibrant Night Market & Walking Street in ${destination}`,
        cat: 'shopping',
        costUSD: 14,
        rating: 4.8,
        notesVi: `Dạo phố lên đèn về đêm, thưởng thức đồ ăn vặt nóng hổi và chọn quà lưu niệm thủ công.`,
        notesEn: `Bustling illuminated night market packed with street snacks, music, and local crafts.`,
      },
      {
        vi: `Dạo bờ sông / Quảng trường đêm & Nhạc nước ${destination}`,
        en: `Evening Promenade & Waterfront Light Walk in ${destination}`,
        cat: 'sightseeing',
        costUSD: 5,
        rating: 4.8,
        notesVi: `Không gian lung linh về đêm với gió mát, biểu diễn đường phố và góc ngắm thành phố.`,
        notesEn: `Sparkling evening stroll past illuminated landmarks and lively street performances.`,
      },
      {
        vi: `Quán rooftop / Acoustic chill buổi tối tại ${destination}`,
        en: `Evening Acoustic Lounge & Night View in ${destination}`,
        cat: 'activity',
        costUSD: 12,
        rating: 4.8,
        notesVi: `Thư giãn cuối ngày với nhạc nhẹ acoustic và tầm nhìn thành phố rực rỡ ánh đèn.`,
        notesEn: `Unwind after a full day with live acoustic music and sparkling night skyline views.`,
      },
      {
        vi: `Trải nghiệm đồ nướng vỉa hè & Quán khuya ${destination}`,
        en: `Late-Night Street Grill & Dessert Alley in ${destination}`,
        cat: 'food',
        costUSD: 10,
        rating: 4.8,
        notesVi: `Thiên đường đồ nướng than hoa, ốc, chè và trà sữa nóng hoạt động nhộn nhịp đến khuya.`,
        notesEn: `Lively culinary alley famous for charcoal skewers, local sweets, and late-night bites.`,
      },
      {
        vi: `Nhà hàng sân vườn & Thưởng thức ẩm thực tối ${destination}`,
        en: `Garden Bistro Evening Tasting in ${destination}`,
        cat: 'food',
        costUSD: 20,
        rating: 4.9,
        notesVi: `Không gian đèn vàng lãng mạn, thực đơn tối tinh tế kết hợp nguyên liệu bản xứ.`,
        notesEn: `Charming lantern-lit garden restaurant highlighting seasonal local ingredients.`,
      },
      {
        vi: `Show nghệ thuật / Trải nghiệm văn hóa buổi tối ${destination}`,
        en: `Cultural Night Show & City Lights Tour in ${destination}`,
        cat: 'activity',
        costUSD: 16,
        rating: 4.8,
        notesVi: `Trải nghiệm nghệ thuật đặc sắc phản ánh đời sống văn hóa địa phương về đêm.`,
        notesEn: `Captivating evening cultural performance showcasing regional heritage.`,
      },
    ],
  };

  const periodsOrder: DayTimePeriod[] = ['morning', 'midday', 'afternoon', 'evening'];
  const targetTotal = Math.max(16, daysCount * 4);
  const generated: RankedPlaceCandidate[] = [];
  const extraPeriodTitlesVi: Record<DayTimePeriod, string[]> = {
    morning: [
      `Đạp xe khám phá cung đường xanh ${destination}`,
      `Bữa sáng đặc sản vùng ven & Cà phê vườn ${destination}`,
      `Đài ngắm toàn cảnh sương sớm ${destination}`,
      `Vườn bách thảo & Thung lũng yên bình ${destination}`,
      `Hành trình trekking nhẹ buổi sáng ${destination}`,
      `Quảng trường cổ & Phố nghệ thuật ${destination}`,
      `Suối mát & Khu nghỉ dưỡng thiên nhiên ${destination}`,
    ],
    midday: [
      `Làng ẩm thực truyền thống ngoại ô ${destination}`,
      `Quán hải sản / đặc sản nướng ven hồ ${destination}`,
      `Tiệm mì / bún lâu đời khu phố cũ ${destination}`,
      `Nhà hàng sân vườn & Ẩm thực chay thanh đạm ${destination}`,
      `Quán ăn địa phương nổi bật khu phía Bắc ${destination}`,
      `Không gian trà đạo & Bánh ngọt thủ công ${destination}`,
      `Quán cơm niêu hương vị quê nhà ${destination}`,
    ],
    afternoon: [
      `Thư viện, phòng tranh & Phố sáng tạo ${destination}`,
      `Nông trại trải nghiệm & Vườn trái cây ${destination}`,
      `Chèo kayak / Dạo thuyền ngắm hoàng hôn ${destination}`,
      `Trung tâm thủ công mỹ nghệ & Gốm truyền thống ${destination}`,
      `Tổ hợp cà phê rooftop view 360° ${destination}`,
      `Khu bảo tồn thiên nhiên & Rừng thông ${destination}`,
      `Phố mua sắm boutique & Quà địa phương ${destination}`,
    ],
    evening: [
      `Phố đi bộ ven sông & Biểu diễn đường phố ${destination}`,
      `Tiệc BBQ nướng than hoa cùng nhóm bạn ${destination}`,
      `Quán chè, bánh tráng & Ăn vặt đêm ${destination}`,
      `Nhà hàng ẩm thực bản địa phong cách hiện đại ${destination}`,
      `Du thuyền / Ngắm thành phố lên đèn về đêm ${destination}`,
      `Tiệm kem thủ công & Phố cà phê đêm ${destination}`,
      `Chợ phiên cuối tuần & Gian hàng lưu niệm ${destination}`,
    ],
  };
  const extraPeriodTitlesEn: Record<DayTimePeriod, string[]> = {
    morning: [
      `Scenic Cycling Loop & Green Belt in ${destination}`,
      `Garden Cafe & Country Breakfast in ${destination}`,
      `Early Mist Ridge & Panorama Overlook in ${destination}`,
      `Botanical Trail & Hidden Valley of ${destination}`,
      `Guided Morning Nature Hike in ${destination}`,
      `Artisan Alley & Old Town Plaza in ${destination}`,
      `Riverside Park & Botanical Conservatory in ${destination}`,
    ],
    midday: [
      `Suburban Heritage Food Village in ${destination}`,
      `Lakeside Grill & Fresh Catch Bistro in ${destination}`,
      `Old Quarter Noodle & Broth Kitchen in ${destination}`,
      `Botanical Vegetarian & Garden Kitchen in ${destination}`,
      `North Quarter Local Eatery in ${destination}`,
      `Tea Pavilion & Handmade Pastry Bar in ${destination}`,
      `Claypot & Regional Home-Cooking House in ${destination}`,
    ],
    afternoon: [
      `Contemporary Gallery & Design District in ${destination}`,
      `Orchard Farm Tour & Harvest Tasting in ${destination}`,
      `Sunset Kayak & Water Promenade in ${destination}`,
      `Pottery Studio & Local Craft Guild in ${destination}`,
      `360-Degree Rooftop Panorama Cafe in ${destination}`,
      `Forest Reserve & Canopy Walk in ${destination}`,
      `Indie Boutique & Artisanal Gift Row in ${destination}`,
    ],
    evening: [
      `Riverside Promenade & Street Performers in ${destination}`,
      `Charcoal BBQ Feast & Group Grill in ${destination}`,
      `Night Dessert & Snack Alley in ${destination}`,
      `Modern Regional Tasting Room in ${destination}`,
      `City Lights Cruise & Night Skyline in ${destination}`,
      `Artisan Gelato & Late Coffee Row in ${destination}`,
      `Weekend Night Bazaar & Craft Stalls in ${destination}`,
    ],
  };

  for (let i = 0; i < targetTotal; i++) {
    const period = periodsOrder[i % periodsOrder.length];
    const templates = periodTemplates[period];
    const tplIdx = (Math.floor(i / periodsOrder.length) + variation) % templates.length;
    const tpl = templates[tplIdx];
    const cycleNum = Math.floor(i / (periodsOrder.length * templates.length));
    const displayName =
      cycleNum === 0
        ? isVi
          ? tpl.vi
          : tpl.en
        : isVi
        ? extraPeriodTitlesVi[period][(tplIdx + cycleNum - 1) % extraPeriodTitlesVi[period].length]
        : extraPeriodTitlesEn[period][(tplIdx + cycleNum - 1) % extraPeriodTitlesEn[period].length];
    const notes = isVi ? tpl.notesVi : tpl.notesEn;

    generated.push({
      name: displayName,
      locationName: destination,
      category: tpl.cat,
      estimatedCost: convertCurrencyApprox(tpl.costUSD, 'USD', currency),
      currency,
      rating: tpl.rating,
      notes,
      praiseScore: computePraiseScore(notes, 'Top Rated', tpl.rating),
      isFromSavedPlaces: false,
      preferredPeriod: period,
    });
  }

  return generated;
}

export function mergeSavedAndGeneratedIntoDays(params: {
  destination: string;
  durationDays: number;
  currency: string;
  budgetAmount?: number;
  interests?: string[];
  travelStyle?: string;
  language?: string;
  savedPlaces: SavedPlace[];
  extraCandidates: RankedPlaceCandidate[];
  excludedSystemPlaces?: SystemPlaceLike[];
}): {
  days: Array<{
    dayNumber: number;
    title: string;
    summary: string;
    activities: Array<{
      time: string;
      title: string;
      locationName: string;
      category: string;
      estimatedCost: number;
      currency: string;
      rating: number;
      notes: string;
      isFromSavedPlaces: boolean;
      lat?: number;
      lng?: number;
    }>;
  }>;
  usedSavedCount: number;
  autoGeneratedCount: number;
  totalEstimatedCost: number;
} {
  const {
    destination,
    durationDays,
    currency = 'USD',
    budgetAmount,
    interests = [],
    travelStyle = '',
    language = 'vi',
    savedPlaces = [],
    extraCandidates = [],
    excludedSystemPlaces = [],
  } = params;

  const isVi = language === 'vi';
  const daysCount = Math.max(1, Math.min(30, Number(durationDays) || 3));
  const slotsPerDay = 4;
  const totalSlots = daysCount * slotsPerDay;
  const targetCategories = extractTargetCategories(interests);

  const effectiveBudget =
    budgetAmount && budgetAmount > 0
      ? budgetAmount
      : convertCurrencyApprox(daysCount * 80, 'USD', currency);
  const perActivityMax = Math.max(
    convertCurrencyApprox(
      travelStyle === 'Budget Backpacker' ? 15 : travelStyle === 'Luxury & Wellness' ? 85 : 35,
      'USD',
      currency
    ),
    (effectiveBudget / daysCount) * 0.5
  );

  // 1. Rank Saved Places matching destination (highest stars -> most praised -> matches trip interests -> budget fit)
  const rankedSaved = rankSavedPlacesForTrip(savedPlaces, {
    destination,
    currency,
    budgetAmount: effectiveBudget,
    durationDays: daysCount,
    interests,
    travelStyle,
  });

  // When auto-generate is enabled (caller supplies >=1 extraCandidate), ensure scalable full-day depth
  const effectiveExtraInput =
    extraCandidates.length > 0
      ? [
          ...extraCandidates,
          ...buildFullDayCandidatePool({
            destination,
            durationDays: daysCount,
            currency,
            language,
            interests,
            travelStyle,
          }),
        ]
      : [];

  // 2. Deduplicate and rank extra (auto-generated) places from highest stars -> most praised -> matches interests -> budget
  const uniqueExtras: RankedPlaceCandidate[] = [];
  for (const cand of effectiveExtraInput) {
    if (!cand?.name?.trim()) continue;
    const dupInSaved = rankedSaved.some((s) => areSimilarPlaceNames(s.name, cand.name));
    const dupInSystem =
      excludedSystemPlaces.length > 0 &&
      isDuplicateSystemPlace(
        { name: cand.name, address: cand.locationName, cityName: destination },
        excludedSystemPlaces
      );
    const dupInExtras = uniqueExtras.some((e) => areSimilarPlaceNames(e.name, cand.name));
    if (!dupInSaved && !dupInSystem && !dupInExtras) {
      uniqueExtras.push({
        ...cand,
        currency,
        praiseScore: cand.praiseScore || computePraiseScore(cand.notes, undefined, cand.rating),
        isFromSavedPlaces: false,
      });
    }
  }
  const rankedExtras = sortCandidatesByRatingPraiseBudget(uniqueExtras, {
    targetCategories,
    perActivityMax,
  });

  // 3. Budget-aware pool selection: Saved places first, then top-rated auto-generated places
  const combinedPool: RankedPlaceCandidate[] = [];
  let runningCost = 0;

  const tryPickFromPool = (pool: RankedPlaceCandidate[], needed: number) => {
    const deferred: RankedPlaceCandidate[] = [];
    for (const item of pool) {
      if (combinedPool.length >= needed) break;
      const projected = runningCost + (item.estimatedCost || 0);
      if (projected <= effectiveBudget * 1.05 || item.estimatedCost === 0) {
        combinedPool.push(item);
        runningCost = projected;
      } else {
        deferred.push(item);
      }
    }
    for (const item of deferred) {
      if (combinedPool.length >= needed) break;
      const remaining = Math.max(0, effectiveBudget - runningCost);
      const adjustedCost =
        remaining > 0
          ? Math.min(item.estimatedCost, Math.round(remaining / Math.max(1, needed - combinedPool.length)))
          : 0;
      combinedPool.push({
        ...item,
        estimatedCost: adjustedCost,
      });
      runningCost += adjustedCost;
    }
  };

  tryPickFromPool(rankedSaved, totalSlots);
  if (combinedPool.length < totalSlots && rankedExtras.length > 0) {
    // Prioritize period diversity among extras so morning/midday/afternoon/evening are well balanced
    const byPeriod: Record<DayTimePeriod, RankedPlaceCandidate[]> = {
      morning: [],
      midday: [],
      afternoon: [],
      evening: [],
    };
    const generalExtras: RankedPlaceCandidate[] = [];
    for (const ex of rankedExtras) {
      if (ex.preferredPeriod) {
        byPeriod[ex.preferredPeriod].push(ex);
      } else {
        generalExtras.push(ex);
      }
    }
    const interleavedExtras: RankedPlaceCandidate[] = [];
    const maxLen = Math.max(
      byPeriod.morning.length,
      byPeriod.midday.length,
      byPeriod.afternoon.length,
      byPeriod.evening.length
    );
    for (let i = 0; i < maxLen; i++) {
      if (byPeriod.morning[i]) interleavedExtras.push(byPeriod.morning[i]);
      if (byPeriod.midday[i]) interleavedExtras.push(byPeriod.midday[i]);
      if (byPeriod.afternoon[i]) interleavedExtras.push(byPeriod.afternoon[i]);
      if (byPeriod.evening[i]) interleavedExtras.push(byPeriod.evening[i]);
    }
    tryPickFromPool([...generalExtras, ...interleavedExtras], totalSlots);
  }

  // 4. Distribute chosen places into days & time slots smoothly, balancing across ALL days
  // so every day receives at least 3 full-day activities (Morning, Midday/Afternoon, Evening) before 4th slots fill.
  const dayBuckets: Array<Array<RankedPlaceCandidate | null>> = Array.from({ length: daysCount }, () =>
    Array(slotsPerDay).fill(null)
  );
  const slotTimes = ['08:30 AM', '12:00 PM', '03:00 PM', '07:00 PM'];

  combinedPool.forEach((place, idx) => {
    const { preferredSlots } = selectOptimalSlotForCategory(
      place.category,
      place.openTime,
      place.preferredPeriod
    );
    const counts = dayBuckets.map((slots) => slots.filter(Boolean).length);
    const minDayCount = Math.min(...counts);

    const minDays: number[] = [];
    const otherDays: number[] = [];
    for (let dOffset = 0; dOffset < daysCount; dOffset++) {
      const d = (idx + dOffset) % daysCount;
      if (counts[d] === minDayCount) minDays.push(d);
      else otherDays.push(d);
    }

    // Slot-first across least-filled days so every day receives Morning (0), Midday/Afternoon (1/2), and Evening (3)
    let placed = false;
    for (const s of preferredSlots) {
      if (placed) break;
      for (const d of minDays) {
        if (!dayBuckets[d][s]) {
          dayBuckets[d][s] = place;
          placed = true;
          break;
        }
      }
    }
    if (!placed) {
      for (const s of preferredSlots) {
        if (placed) break;
        for (const d of otherDays) {
          if (!dayBuckets[d][s]) {
            dayBuckets[d][s] = place;
            placed = true;
            break;
          }
        }
      }
    }
  });

  let usedSavedCount = 0;
  let autoGeneratedCount = 0;
  let totalEstimatedCost = 0;

  const days = dayBuckets.map((slots, idx) => {
    const dayNum = idx + 1;
    const activities = slots
      .map((item, slotIdx) => {
        if (!item) return null;
        if (item.isFromSavedPlaces) usedSavedCount += 1;
        else autoGeneratedCount += 1;
        totalEstimatedCost += item.estimatedCost || 0;

        return {
          time: slotTimes[slotIdx],
          title: item.name,
          locationName: item.locationName || destination,
          category: item.category,
          estimatedCost: item.estimatedCost || 0,
          currency,
          rating: item.rating,
          notes: item.notes || '',
          isFromSavedPlaces: item.isFromSavedPlaces,
          ...(item.lat !== undefined ? { lat: item.lat } : {}),
          ...(item.lng !== undefined ? { lng: item.lng } : {}),
        };
      })
      .filter((a): a is NonNullable<typeof a> => a !== null);

    let title = '';
    if (dayNum === 1) {
      title = isVi ? `Ngày 1: Khám phá điểm nổi bật ${destination}` : `Day 1: Top Highlights in ${destination}`;
    } else if (dayNum === daysCount) {
      title = isVi ? `Ngày ${dayNum}: Trải nghiệm chọn lọc & Thư giãn` : `Day ${dayNum}: Curated Gems & Farewell`;
    } else {
      title = isVi ? `Ngày ${dayNum}: Địa điểm đánh giá cao tại ${destination}` : `Day ${dayNum}: Top-Rated Spots in ${destination}`;
    }

    return {
      dayNumber: dayNum,
      title,
      summary: '',
      activities,
    };
  });

  return {
    days,
    usedSavedCount,
    autoGeneratedCount,
    totalEstimatedCost,
  };
}

/**
 * Preserves AI's intelligent day-by-day geographic clustering, day titles, exact times & notes,
 * while guaranteeing:
 * 1) Saved places matching destination are prioritized without duplication
 * 2) EVERY single day has AT LEAST 3 activities spanning full-day coverage (Morning, Midday/Afternoon, Evening)
 * 3) Chronological order & budget compliance
 */
export function normalizeAndEnforceAiDays(params: {
  aiDays: any[];
  destination: string;
  durationDays: number;
  currency: string;
  budgetAmount?: number;
  interests?: string[];
  travelStyle?: string;
  language?: string;
  savedPlaces: SavedPlace[];
  extraCandidates?: RankedPlaceCandidate[];
  excludedSystemPlaces?: SystemPlaceLike[];
  variation?: number;
}): {
  days: Array<{
    dayNumber: number;
    title: string;
    summary: string;
    activities: Array<{
      time: string;
      title: string;
      locationName: string;
      category: string;
      estimatedCost: number;
      currency: string;
      rating: number;
      notes: string;
      isFromSavedPlaces: boolean;
      lat?: number;
      lng?: number;
    }>;
  }>;
  usedSavedCount: number;
  autoGeneratedCount: number;
  totalEstimatedCost: number;
} {
  const {
    aiDays = [],
    destination,
    durationDays,
    currency = 'USD',
    budgetAmount,
    interests = [],
    travelStyle = '',
    language = 'vi',
    savedPlaces = [],
    extraCandidates = [],
    excludedSystemPlaces = [],
    variation = 0,
  } = params;

  const isVi = language === 'vi';
  const daysCount = Math.max(1, Math.min(30, Number(durationDays) || 3));
  const targetCategories = extractTargetCategories(interests);
  const effectiveBudget =
    budgetAmount && budgetAmount > 0
      ? budgetAmount
      : convertCurrencyApprox(daysCount * 80, 'USD', currency);
  const perActivityMax = Math.max(
    convertCurrencyApprox(
      travelStyle === 'Budget Backpacker' ? 15 : travelStyle === 'Luxury & Wellness' ? 85 : 35,
      'USD',
      currency
    ),
    (effectiveBudget / daysCount) * 0.5
  );

  const rankedSaved = rankSavedPlacesForTrip(savedPlaces, {
    destination,
    currency,
    budgetAmount: effectiveBudget,
    durationDays: daysCount,
    interests,
    travelStyle,
  });

  const usedNames: string[] = [];
  const markUsed = (name: string) => {
    if (name && !usedNames.some((u) => areSimilarPlaceNames(u, name))) {
      usedNames.push(name);
      return true;
    }
    return false;
  };

  type NormalizedAct = {
    time: string;
    title: string;
    locationName: string;
    category: RankedPlaceCandidate['category'];
    estimatedCost: number;
    currency: string;
    rating: number;
    notes: string;
    isFromSavedPlaces: boolean;
    lat?: number;
    lng?: number;
  };

  // 1. Parse AI days while preserving AI's grouping, day titles, times & rich notes
  const dayContainers: Array<{ dayNumber: number; title: string; summary: string; activities: NormalizedAct[] }> = [];

  for (let dIdx = 0; dIdx < daysCount; dIdx++) {
    const rawDay = aiDays[dIdx] || {};
    const dayNum = dIdx + 1;
    const rawActs = Array.isArray(rawDay.activities) ? rawDay.activities : [];
    const cleanedActs: NormalizedAct[] = [];

    for (const act of rawActs) {
      const title = String(act?.title || '').trim();
      if (!title) continue;
      const matchedSaved = rankedSaved.find(
        (s) =>
          areSimilarPlaceNames(s.name, title) ||
          isDuplicateSystemPlace(
            { name: title, address: act?.locationName, cityName: destination },
            [
              {
                id: s.id,
                name: s.name,
                address: s.locationName,
                cityName: destination,
              },
            ]
          )
      );
      if (!matchedSaved && excludedSystemPlaces.length > 0) {
        const existsInSystem = isDuplicateSystemPlace(
          { name: title, address: act?.locationName, cityName: destination },
          excludedSystemPlaces
        );
        if (existsInSystem) {
          continue;
        }
      }
      if (!markUsed(matchedSaved ? matchedSaved.name : title)) continue;
      cleanedActs.push({
        time: String(act?.time || '09:00 AM').trim(),
        title: matchedSaved ? matchedSaved.name : title,
        locationName: String(act?.locationName || matchedSaved?.locationName || destination).trim(),
        category: normalizeCategory(act?.category || matchedSaved?.category),
        estimatedCost: Math.max(0, Number(act?.estimatedCost ?? matchedSaved?.estimatedCost) || 0),
        currency,
        rating: Math.min(5, Math.max(1, Number(act?.rating ?? matchedSaved?.rating) || 4.8)),
        notes: String(act?.notes || matchedSaved?.notes || '').trim(),
        isFromSavedPlaces: Boolean(matchedSaved),
        ...(typeof act?.lat === 'number' ? { lat: act.lat } : {}),
        ...(typeof act?.lng === 'number' ? { lng: act.lng } : {}),
      });
    }

    const defaultTitle =
      dayNum === 1
        ? isVi
          ? `Ngày 1: Khám phá điểm nổi bật ${destination}`
          : `Day 1: Top Highlights in ${destination}`
        : dayNum === daysCount
        ? isVi
          ? `Ngày ${dayNum}: Trải nghiệm chọn lọc & Thư giãn`
          : `Day ${dayNum}: Curated Gems & Farewell`
        : isVi
        ? `Ngày ${dayNum}: Hành trình khám phá ${destination}`
        : `Day ${dayNum}: Exploring ${destination}`;

    dayContainers.push({
      dayNumber: dayNum,
      title: String(rawDay.title || '').trim() || defaultTitle,
      summary: String(rawDay.summary || '').trim(),
      activities: cleanedActs,
    });
  }

  // 2. Ensure ALL matching savedPlaces that Gemini didn't include get placed cleanly
  const missingSaved = rankedSaved.filter((s) => !usedNames.some((u) => areSimilarPlaceNames(u, s.name)));
  for (const saved of missingSaved) {
    // Pick least-populated day first
    const targetDay = [...dayContainers].sort((a, b) => a.activities.length - b.activities.length)[0];
    if (!targetDay) break;
    const slotInfo = selectOptimalSlotForCategory(saved.category, saved.openTime);
    const chosenTime =
      slotInfo.defaultTimes.find(
        (t) => !targetDay.activities.some((a) => classifyDayPeriod(a.time) === classifyDayPeriod(t))
      ) || slotInfo.defaultTimes[slotInfo.preferredSlots[0]];

    if (targetDay.activities.length >= 4) {
      // Replace lowest-rated non-saved item if day already full
      const replaceableIdx = targetDay.activities.findIndex((a) => !a.isFromSavedPlaces);
      if (replaceableIdx >= 0) {
        const replaced = targetDay.activities[replaceableIdx];
        targetDay.activities[replaceableIdx] = {
          time: replaced.time,
          title: saved.name,
          locationName: saved.locationName,
          category: saved.category,
          estimatedCost: saved.estimatedCost,
          currency,
          rating: saved.rating,
          notes: saved.notes,
          isFromSavedPlaces: true,
        };
        markUsed(saved.name);
        continue;
      }
    }

    targetDay.activities.push({
      time: chosenTime,
      title: saved.name,
      locationName: saved.locationName,
      category: saved.category,
      estimatedCost: saved.estimatedCost,
      currency,
      rating: saved.rating,
      notes: saved.notes,
      isFromSavedPlaces: true,
    });
    markUsed(saved.name);
  }

  // 3. Build ranked reserve pool for any day under 3 activities or missing morning/midday-afternoon/evening coverage
  const scalablePool = buildFullDayCandidatePool({
    destination,
    durationDays: daysCount,
    currency,
    language,
    variation,
    interests,
    travelStyle,
  });
  const reserveRaw: RankedPlaceCandidate[] = [...extraCandidates, ...scalablePool];
  const uniqueReserve: RankedPlaceCandidate[] = [];
  for (const cand of reserveRaw) {
    if (!cand?.name?.trim()) continue;
    if (usedNames.some((u) => areSimilarPlaceNames(u, cand.name))) continue;
    if (
      excludedSystemPlaces.length > 0 &&
      isDuplicateSystemPlace(
        { name: cand.name, address: cand.locationName, cityName: destination },
        excludedSystemPlaces
      )
    ) {
      continue;
    }
    if (uniqueReserve.some((u) => areSimilarPlaceNames(u.name, cand.name))) continue;
    uniqueReserve.push({ ...cand, currency, isFromSavedPlaces: false });
  }
  const rankedReserve = sortCandidatesByRatingPraiseBudget(uniqueReserve, {
    targetCategories,
    perActivityMax,
  });

  const popReserveForPeriod = (targetPeriod: DayTimePeriod): RankedPlaceCandidate | null => {
    const exactIdx = rankedReserve.findIndex((c) => c.preferredPeriod === targetPeriod);
    if (exactIdx >= 0) return rankedReserve.splice(exactIdx, 1)[0];
    // Fallback by category affinity
    const catMatchIdx = rankedReserve.findIndex((c) => {
      if (targetPeriod === 'midday') return c.category === 'food';
      if (targetPeriod === 'evening') return c.category === 'food' || c.category === 'shopping';
      if (targetPeriod === 'morning') return c.category === 'sightseeing' || c.category === 'food';
      return true;
    });
    if (catMatchIdx >= 0) return rankedReserve.splice(catMatchIdx, 1)[0];
    return rankedReserve.shift() || null;
  };

  // 4. Enforce STRICT minimum 3 activities/day covering Morning, Midday/Afternoon, and Evening
  const periodDefaultTimes: Record<DayTimePeriod, string> = {
    morning: '08:30 AM',
    midday: '12:00 PM',
    afternoon: '03:00 PM',
    evening: '07:00 PM',
  };

  for (const day of dayContainers) {
    const hasMorning = () => day.activities.some((a) => classifyDayPeriod(a.time) === 'morning');
    const hasMiddayOrAfternoon = () =>
      day.activities.some((a) => {
        const p = classifyDayPeriod(a.time);
        return p === 'midday' || p === 'afternoon';
      });
    const hasMidday = () => day.activities.some((a) => classifyDayPeriod(a.time) === 'midday');
    const hasAfternoon = () => day.activities.some((a) => classifyDayPeriod(a.time) === 'afternoon');
    const hasEvening = () => day.activities.some((a) => classifyDayPeriod(a.time) === 'evening');

    const addFromReserve = (period: DayTimePeriod) => {
      const pick = popReserveForPeriod(period);
      if (!pick) return false;
      markUsed(pick.name);
      day.activities.push({
        time: periodDefaultTimes[period],
        title: pick.name,
        locationName: pick.locationName || destination,
        category: pick.category,
        estimatedCost: pick.estimatedCost || 0,
        currency,
        rating: pick.rating,
        notes: pick.notes || '',
        isFromSavedPlaces: false,
        ...(pick.lat !== undefined ? { lat: pick.lat } : {}),
        ...(pick.lng !== undefined ? { lng: pick.lng } : {}),
      });
      return true;
    };

    if (!hasMorning()) addFromReserve('morning');
    if (!hasMiddayOrAfternoon()) addFromReserve('midday');
    if (!hasEvening()) addFromReserve('evening');

    // Ensure at least 3 activities total even if one period already had 2 items
    const fillOrder: DayTimePeriod[] = ['afternoon', 'midday', 'morning', 'evening'];
    let safety = 0;
    while (day.activities.length < 3 && safety < 6) {
      safety += 1;
      const missingPeriod =
        fillOrder.find((p) => {
          if (p === 'morning') return !hasMorning();
          if (p === 'midday') return !hasMidday();
          if (p === 'afternoon') return !hasAfternoon();
          return !hasEvening();
        }) || fillOrder[day.activities.length % fillOrder.length];
      if (!addFromReserve(missingPeriod)) break;
    }

    // Sort chronologically within each day
    day.activities.sort((a, b) => parseTimeMinutes(a.time) - parseTimeMinutes(b.time));
  }

  // 5. Soft budget compliance: keep total <= budgetAmount * 1.1 if user specified a budget
  let rawTotal = dayContainers.reduce(
    (s, d) => s + d.activities.reduce((ds, a) => ds + (Number(a.estimatedCost) || 0), 0),
    0
  );
  if (budgetAmount && budgetAmount > 0 && rawTotal > budgetAmount * 1.1) {
    const savedCost = dayContainers.reduce(
      (s, d) =>
        s + d.activities.filter((a) => a.isFromSavedPlaces).reduce((ds, a) => ds + (Number(a.estimatedCost) || 0), 0),
      0
    );
    const autoCost = rawTotal - savedCost;
    const targetAutoBudget = Math.max(0, budgetAmount * 1.02 - savedCost);
    if (autoCost > 0) {
      const ratio = targetAutoBudget / autoCost;
      for (const d of dayContainers) {
        for (const a of d.activities) {
          if (!a.isFromSavedPlaces && a.estimatedCost > 0) {
            const scaled = a.estimatedCost * ratio;
            a.estimatedCost =
              currency === 'VND'
                ? Math.max(0, Math.round(scaled / 5000) * 5000)
                : currency === 'JPY'
                ? Math.max(0, Math.round(scaled / 100) * 100)
                : Math.max(0, Math.round(scaled * 10) / 10);
          }
        }
      }
    }
  }

  let usedSavedCount = 0;
  let autoGeneratedCount = 0;
  let totalEstimatedCost = 0;
  for (const d of dayContainers) {
    for (const a of d.activities) {
      if (a.isFromSavedPlaces) usedSavedCount += 1;
      else autoGeneratedCount += 1;
      totalEstimatedCost += Number(a.estimatedCost) || 0;
    }
  }

  return {
    days: dayContainers,
    usedSavedCount,
    autoGeneratedCount,
    totalEstimatedCost,
  };
}
