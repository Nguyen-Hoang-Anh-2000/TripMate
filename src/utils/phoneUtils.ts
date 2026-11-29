export const PHONE_DIGITS_REGEX = /^\d{8,15}$/;

export function normalizePhoneNumber(phone: string): string {
  const stripped = (phone || '').replace(/[\s\-\u2013\u2014()._]/g, '').trim();
  return stripped.replace(/^(?:\+84|0084|84)(?=\d{7,14}$)/, '0');
}

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string;
  errorVi?: string;
  errorEn?: string;
}

export function validateOptionalPhoneNumber(rawPhone: string): PhoneValidationResult {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }
  if (trimmed.length > 30) {
    return {
      valid: false,
      normalized: '',
      errorVi: 'Số điện thoại không được vượt quá 30 ký tự.',
      errorEn: 'Phone number cannot exceed 30 characters.',
    };
  }
  const normalized = normalizePhoneNumber(trimmed);
  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      normalized,
      errorVi: 'Số điện thoại không hợp lệ: không được chứa chữ cái và phải gồm 8–15 chữ số.',
      errorEn: 'Invalid phone number: letters are not allowed and it must contain 8–15 digits.',
    };
  }
  if (!PHONE_DIGITS_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      errorVi: 'Số điện thoại phải gồm 8–15 chữ số hợp lệ (sau chuẩn hóa).',
      errorEn: 'Phone number must contain 8–15 valid digits (after normalization).',
    };
  }
  return { valid: true, normalized };
}
