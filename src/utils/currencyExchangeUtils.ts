export interface SupportedCurrencyInfo {
  code: string;
  symbol: string;
  nameVi: string;
  nameEn: string;
  zeroDecimal?: boolean;
}

export const SUPPORTED_CURRENCIES: SupportedCurrencyInfo[] = [
  { code: 'VND', symbol: '₫', nameVi: 'Việt Nam Đồng', nameEn: 'Vietnamese Dong', zeroDecimal: true },
  { code: 'USD', symbol: '$', nameVi: 'Đô la Mỹ', nameEn: 'US Dollar' },
  { code: 'JPY', symbol: '¥', nameVi: 'Yên Nhật', nameEn: 'Japanese Yen', zeroDecimal: true },
  { code: 'KRW', symbol: '₩', nameVi: 'Won Hàn Quốc', nameEn: 'South Korean Won', zeroDecimal: true },
  { code: 'THB', symbol: '฿', nameVi: 'Baht Thái', nameEn: 'Thai Baht' },
  { code: 'SGD', symbol: 'S$', nameVi: 'Đô la Singapore', nameEn: 'Singapore Dollar' },
  { code: 'EUR', symbol: '€', nameVi: 'Euro', nameEn: 'Euro' },
  { code: 'GBP', symbol: '£', nameVi: 'Bảng Anh', nameEn: 'British Pound' },
  { code: 'AUD', symbol: 'A$', nameVi: 'Đô la Úc', nameEn: 'Australian Dollar' },
  { code: 'TWD', symbol: 'NT$', nameVi: 'Đài tệ', nameEn: 'Taiwan Dollar' },
  { code: 'CNY', symbol: '¥', nameVi: 'Nhân dân tệ', nameEn: 'Chinese Yuan' },
  { code: 'MYR', symbol: 'RM', nameVi: 'Ringgit Malaysia', nameEn: 'Malaysian Ringgit' },
  { code: 'IDR', symbol: 'Rp', nameVi: 'Rupiah Indonesia', nameEn: 'Indonesian Rupiah', zeroDecimal: true },
];

// Reference exchange rates against 1 USD
export const FALLBACK_USD_RATES: Record<string, number> = {
  USD: 1,
  VND: 25450,
  JPY: 152,
  KRW: 1385,
  THB: 34.5,
  SGD: 1.34,
  EUR: 0.92,
  GBP: 0.79,
  AUD: 1.53,
  TWD: 32.3,
  CNY: 7.24,
  MYR: 4.42,
  IDR: 15850,
};

const FX_STORAGE_KEY = 'tripmate_fx_rates_v1';
const FX_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export function normalizeCurrencyCode(code?: string | null): string {
  const clean = String(code || 'VND').trim().toUpperCase();
  return clean || 'VND';
}

export function isZeroDecimalCurrency(code?: string | null): boolean {
  const curr = normalizeCurrencyCode(code);
  return curr === 'VND' || curr === 'JPY' || curr === 'KRW' || curr === 'IDR';
}

export function getReferenceRate(
  fromCurrency: string,
  toCurrency: string,
  ratesMap: Record<string, number> = FALLBACK_USD_RATES
): number {
  const from = normalizeCurrencyCode(fromCurrency);
  const to = normalizeCurrencyCode(toCurrency);
  if (from === to) return 1;

  const map = { ...FALLBACK_USD_RATES, ...(ratesMap || {}) };
  const fromPerUsd = map[from];
  const toPerUsd = map[to];

  if (
    typeof fromPerUsd !== 'number' ||
    typeof toPerUsd !== 'number' ||
    !Number.isFinite(fromPerUsd) ||
    !Number.isFinite(toPerUsd) ||
    fromPerUsd <= 0 ||
    toPerUsd <= 0
  ) {
    return 1;
  }

  const rawRate = toPerUsd / fromPerUsd;
  if (rawRate >= 100) {
    return Math.round(rawRate * 100) / 100;
  }
  if (rawRate >= 1) {
    return Math.round(rawRate * 10000) / 10000;
  }
  return Math.round(rawRate * 1000000) / 1000000;
}

export function convertCurrencyWithRate(
  amount: number,
  rate: number,
  targetCurrency: string = 'VND'
): number {
  const cleanAmount = Number(amount);
  const cleanRate = Number(rate);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || !Number.isFinite(cleanRate) || cleanRate <= 0) {
    return 0;
  }
  const converted = cleanAmount * cleanRate;
  if (isZeroDecimalCurrency(targetCurrency)) {
    return Math.round(converted);
  }
  return Math.round(converted * 100) / 100;
}

export function formatExchangeRateText(
  fromCurrency: string,
  toCurrency: string,
  rate: number,
  lang: 'vi' | 'en' = 'vi'
): string {
  const from = normalizeCurrencyCode(fromCurrency);
  const to = normalizeCurrencyCode(toCurrency);
  const cleanRate = Number(rate) || 0;
  const formattedRate =
    cleanRate >= 100
      ? cleanRate.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 2 })
      : cleanRate.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return `1 ${from} = ${formattedRate} ${to}`;
}

export interface ExchangeRatesResult {
  rates: Record<string, number>;
  source: string;
  updatedAt: string;
}

export function readCachedExchangeRates(): ExchangeRatesResult | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(FX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExchangeRatesResult & { expiresAt?: number };
    if (parsed && parsed.rates && parsed.expiresAt && parsed.expiresAt > Date.now()) {
      return {
        rates: { ...FALLBACK_USD_RATES, ...parsed.rates },
        source: parsed.source || 'cache',
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
    }
  } catch {
    // Ignore storage issues
  }
  return null;
}

export async function fetchLatestExchangeRates(forceRefresh = false): Promise<ExchangeRatesResult> {
  if (!forceRefresh) {
    const cached = readCachedExchangeRates();
    if (cached) return cached;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('/api/exchange-rates', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.success && json?.rates && typeof json.rates === 'object') {
        const mergedRates: Record<string, number> = { ...FALLBACK_USD_RATES };
        for (const [k, v] of Object.entries(json.rates)) {
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
            mergedRates[k.toUpperCase()] = v;
          }
        }
        const payload: ExchangeRatesResult = {
          rates: mergedRates,
          source: String(json.source || 'live'),
          updatedAt: String(json.updatedAt || new Date().toISOString()),
        };
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(
              FX_STORAGE_KEY,
              JSON.stringify({ ...payload, expiresAt: Date.now() + FX_CACHE_TTL_MS })
            );
          }
        } catch {
          // Ignore storage quota issues
        }
        return payload;
      }
    }
  } catch {
    // Fall back gracefully
  } finally {
    clearTimeout(timeoutId);
  }

  return {
    rates: { ...FALLBACK_USD_RATES },
    source: 'offline-reference',
    updatedAt: new Date().toISOString(),
  };
}
