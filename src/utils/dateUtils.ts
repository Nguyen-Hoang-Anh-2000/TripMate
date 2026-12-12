/**
 * Parses a date input safely in the user's local timezone.
 * When given a bare YYYY-MM-DD date string, parses at local noon (12:00:00)
 * instead of UTC midnight so negative UTC offsets never shift backward 1 day.
 */
export function parseLocalDateInput(dateInput?: Date | number | string): Date {
  if (!dateInput) return new Date();
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    const ymdMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (ymdMatch) {
      const year = Number(ymdMatch[1]);
      const month = Number(ymdMatch[2]) - 1;
      const day = Number(ymdMatch[3]);
      return new Date(year, month, day, 12, 0, 0, 0);
    }
  }
  return new Date(dateInput);
}

/**
 * Returns YYYY-MM-DD string in local user timezone to prevent
 * midnight to 7:00 AM UTC shift bugs in UTC+7 (Vietnam) and negative UTC offsets.
 */
export function getLocalDateString(dateInput?: Date | number | string): string {
  const d = parseLocalDateInput(dateInput);
  if (isNaN(d.getTime())) {
    const fallback = new Date();
    const year = fallback.getFullYear();
    const month = String(fallback.getMonth() + 1).padStart(2, '0');
    const day = String(fallback.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
