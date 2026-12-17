import React, { useMemo, useRef, useState } from 'react';
import {
  X,
  Download,
  FileText,
  Loader2,
  Check,
  Compass,
  AlertCircle,
} from 'lucide-react';
import type { SavedPlace, Trip } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { formatMoney } from '../utils/formatCurrency';
import {
  buildSavedPlacesFilterSummary,
  buildSavedPlacesPdfFilename,
  formatShortUrlLabel,
  getCategoryPastelStyle,
  isAiGeneratedPlace,
  paginateSavedPlacesForPdf,
  type SavedPlacesPdfFilterInfo,
} from '../utils/savedPlacesPdfUtils';

interface SavedPlacesPdfModalProps {
  isOpen: boolean;
  onClose: () => void;
  places: SavedPlace[];
  totalSavedCount: number;
  trip: Trip;
  filterInfo: SavedPlacesPdfFilterInfo;
}

export const SavedPlacesPdfModal: React.FC<SavedPlacesPdfModalProps> = ({
  isOpen,
  onClose,
  places,
  totalSavedCount,
  trip,
  filterInfo,
}) => {
  const { lang, t } = useLanguage();
  const isVi = lang === 'vi';
  const tabTitle = t('tab.places');

  const [showMeta, setShowMeta] = useState(true);
  const [showNotes, setShowNotes] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportSuccess, setExportSuccess] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const capturePageRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Always paginate in ultra-compact mode (20-24+ items per A4 page)
  const pages = useMemo(
    () =>
      paginateSavedPlacesForPdf(places, {
        density: 'ultra-compact',
        showNotes,
        showLinks,
      }),
    [places, showNotes, showLinks]
  );

  const filterSummary = useMemo(
    () => buildSavedPlacesFilterSummary(filterInfo, places.length, totalSavedCount, isVi),
    [filterInfo, places.length, totalSavedCount, isVi]
  );

  const exportDateStr = useMemo(() => {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }, []);

  if (!isOpen) return null;

  // Compute global 1-based row index per page
  const pageStartOffsets: number[] = [];
  let runningCount = 0;
  for (const pageRows of pages) {
    pageStartOffsets.push(runningCount);
    runningCount += pageRows.length;
  }

  const handleDownloadPdf = async () => {
    if (pages.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    setExportError(null);
    setExportSuccess(false);

    try {
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready;
      }

      const [{ jsPDF }, html2canvasModule] = await Promise.all([
        import('jspdf'),
        import('html2canvas-pro'),
      ]);
      const html2canvas = html2canvasModule.default;

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      for (let i = 0; i < pages.length; i += 1) {
        const pageEl = capturePageRefs.current[i];
        if (!pageEl) continue;

        const canvas = await html2canvas(pageEl, {
          scale: 2,
          useCORS: true,
          backgroundColor: '#FFFFFF',
          width: 794,
          height: 1123,
          windowWidth: 794,
          logging: false,
        });

        const imgData = canvas.toDataURL('image/jpeg', 0.92);
        if (i > 0) {
          pdf.addPage('a4', 'portrait');
        }
        pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
      }

      const filename = buildSavedPlacesPdfFilename(
        trip?.destination || trip?.title || 'TripMate',
        filterInfo
      );
      pdf.save(filename);
      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 3000);
    } catch (err) {
      console.error('Failed to generate Saved Places PDF:', err);
      setExportError(
        isVi
          ? 'Không thể tạo PDF trên thiết bị này. Vui lòng thử lại sau.'
          : 'Could not generate PDF on this device. Please try again.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const renderA4Pages = (assignRefs: boolean) =>
    pages.map((pageRows, pageIdx) => {
      const startIndex = pageStartOffsets[pageIdx] || 0;

      return (
        <div
          key={`a4-page-${pageIdx}`}
          ref={
            assignRefs
              ? (el) => {
                  capturePageRefs.current[pageIdx] = el;
                }
              : undefined
          }
          className="a4-sheet w-[794px] h-[1123px] bg-[#FFFFFF] text-[var(--tm-ink)] flex flex-col justify-between px-[26px] py-[20px] shrink-0 overflow-hidden font-['Be_Vietnam_Pro',sans-serif] border border-[var(--tm-border)]"
        >
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Theme-Matched Soft Modern Anime Header */}
            {pageIdx === 0 ? (
              <div className="rounded-[14px] border border-[var(--tm-border-strong)] bg-gradient-to-r from-[var(--tm-primary-soft)] via-[var(--tm-canvas)] to-[var(--tm-accent-soft)] px-3.5 py-2.5 mb-2.5 shrink-0">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-6 h-6 rounded-[8px] bg-[#FFFFFF] border border-[var(--tm-border)] flex items-center justify-center shrink-0">
                      <Compass className="w-3.5 h-3.5 text-[var(--tm-primary-ink)]" />
                    </div>
                    <h2 className="font-['Quicksand',sans-serif] font-bold text-[14px] tracking-tight text-[var(--tm-ink)] truncate">
                      {isVi ? 'Nhật Ký Địa Điểm' : 'Saved Places Journal'}
                      {trip?.destination ? ` · ${trip.destination}` : ''}
                    </h2>
                  </div>
                  <div className="text-[9.5px] font-semibold text-[var(--tm-muted)] whitespace-nowrap tabular-nums shrink-0">
                    {places.length} {isVi ? 'địa điểm' : 'places'} · {exportDateStr}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 mt-1 text-[9.5px] text-[var(--tm-muted)] pl-8">
                  <span className="truncate font-medium">
                    <strong className="text-[var(--tm-primary-ink)]">
                      {isVi ? 'Bộ lọc:' : 'Filter:'}
                    </strong>{' '}
                    {filterSummary}
                  </span>
                  {trip?.title && (
                    <span className="truncate text-[var(--tm-muted)] max-w-[220px] shrink-0">
                      {trip.title}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between px-3 py-1.5 mb-2 rounded-[10px] bg-[var(--tm-primary-soft)] border border-[var(--tm-border)] text-[9.5px] text-[var(--tm-muted)] shrink-0">
                <span className="font-semibold text-[var(--tm-ink)] truncate">
                  {isVi ? 'Nhật ký địa điểm' : 'Saved Places'} · {trip?.destination || trip?.title || 'TripMate'} ({isVi ? 'tiếp theo' : 'cont.'})
                </span>
                <span className="truncate max-w-[340px]">{filterSummary}</span>
              </div>
            )}

            {/* Ultra-Compact Airy Table */}
            <div className="rounded-[12px] border border-[var(--tm-border)] overflow-hidden bg-[#FFFFFF]">
              <table className="w-full border-collapse table-fixed">
                <thead>
                  <tr className="bg-[var(--tm-surface-soft)] border-b border-[var(--tm-border)] text-[9px] font-bold text-[var(--tm-primary-ink)] text-left">
                    <th className="w-[28px] py-1.5 px-1 text-center">#</th>
                    <th className="py-1.5 px-2">
                      {isVi ? 'Địa điểm & Địa chỉ' : 'Place & Address'}
                    </th>
                    <th className="w-[106px] py-1.5 px-2">
                      {isVi ? 'Phân loại & Sao' : 'Category & Rating'}
                    </th>
                    {showMeta && (
                      <th className="w-[96px] py-1.5 px-2 text-right">
                        {isVi ? 'Giờ & Giá' : 'Hours & Est.'}
                      </th>
                    )}
                    {(showNotes || showLinks) && (
                      <th className="w-[170px] py-1.5 px-2">
                        {isVi ? 'Ghi chú & Nguồn' : 'Notes & Link'}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((place, rowIdx) => {
                    const globalNum = String(startIndex + rowIdx + 1).padStart(2, '0');
                    const catStyle = getCategoryPastelStyle(place.category);
                    const isAi = isAiGeneratedPlace(place);
                    const creatorLabel = isAi ? 'AI' : place.ownerName;
                    const isZebra = rowIdx % 2 === 1;
                    const hasUrl = Boolean(place.source && /^https?:\/\//i.test(place.source.trim()));
                    const rawNotes = String(place.notes || '').trim();
                    const clippedNotes =
                      rawNotes.length > 48 ? `${rawNotes.slice(0, 47)}…` : rawNotes;

                    return (
                      <tr
                        key={place.id}
                        className={`border-b border-[var(--tm-border)] last:border-b-0 align-top ${
                          isZebra ? 'bg-[var(--tm-canvas)]' : 'bg-[#FFFFFF]'
                        }`}
                      >
                        {/* Index */}
                        <td className="py-[4px] px-1 text-center font-bold text-[9px] text-[var(--tm-primary-ink)] tabular-nums">
                          {globalNum}
                        </td>

                        {/* Name + City + Creator + Single-line Address */}
                        <td className="py-[4px] px-2">
                          <div className="flex items-center gap-1 flex-wrap leading-tight">
                            <span className="font-bold text-[9.5px] text-[var(--tm-ink)] truncate max-w-[205px]">
                              {place.name}
                            </span>
                            {place.cityName && (
                              <span className="text-[8px] font-semibold text-[var(--tm-primary-ink)] bg-[var(--tm-primary-soft)] border border-[var(--tm-border)] px-1 py-[1px] rounded-[4px] leading-none">
                                {place.cityName}
                              </span>
                            )}
                            {creatorLabel && (
                              <span className="text-[7.5px] font-semibold text-[var(--tm-accent-ink)] bg-[var(--tm-accent-soft)] px-1 py-[1px] rounded-[4px] leading-none">
                                {creatorLabel}
                              </span>
                            )}
                          </div>
                          {place.address && (
                            <div className="text-[8px] text-[var(--tm-muted)] leading-snug mt-[1px] truncate">
                              📍 {place.address}
                            </div>
                          )}
                        </td>

                        {/* Soft Modern Pastel Category + Rating */}
                        <td className="py-[4px] px-2">
                          <div
                            className={`inline-flex items-center gap-1 px-1.5 py-[2px] rounded-[6px] border text-[8px] font-semibold leading-none ${catStyle.bgClass} ${catStyle.textClass} ${catStyle.borderClass}`}
                          >
                            <span>{catStyle.emoji}</span>
                            <span>{isVi ? catStyle.labelVi : catStyle.labelEn}</span>
                          </div>
                          {place.rating ? (
                            <div className="text-[8px] font-bold text-[#B45309] mt-[2px] tabular-nums leading-none">
                              ★ {Number(place.rating).toFixed(1)}
                            </div>
                          ) : null}
                        </td>

                        {/* Hours & Estimated Cost */}
                        {showMeta && (
                          <td className="py-[4px] px-2 text-right tabular-nums">
                            {(place.openTime || place.closeTime) && (
                              <div className="text-[8px] font-medium text-[var(--tm-muted)] leading-tight">
                                {place.openTime || '08:00'}–{place.closeTime || '22:00'}
                              </div>
                            )}
                            <div className="text-[8.5px] font-bold text-[var(--tm-primary-ink)] mt-[1px] leading-tight">
                              {place.estimatedCost !== undefined && place.estimatedCost > 0
                                ? formatMoney(place.estimatedCost, place.currency || 'VND', lang)
                                : (isVi ? 'Miễn phí' : 'Free')}
                            </div>
                          </td>
                        )}

                        {/* Single-line Notes & Source Link */}
                        {(showNotes || showLinks) && (
                          <td className="py-[4px] px-2">
                            {showNotes && clippedNotes && (
                              <div className="text-[8px] text-[var(--tm-ink)] leading-snug italic truncate">
                                {clippedNotes}
                              </div>
                            )}
                            {showLinks && place.source && (
                              <div className="text-[7.5px] text-[var(--tm-primary-ink)] font-medium truncate mt-[1px]">
                                {hasUrl
                                  ? `🔗 ${formatShortUrlLabel(place.source)}`
                                  : `✨ ${place.source}`}
                              </div>
                            )}
                            {(!showNotes || !clippedNotes) && (!showLinks || !place.source) && (
                              <span className="text-[8px] text-[var(--tm-muted)]">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* A4 Footer */}
          <div className="pt-2 mt-2 border-t border-[var(--tm-border)] flex items-center justify-between text-[8.5px] text-[var(--tm-muted)] shrink-0">
            <span className="font-medium">
              TripMate · {isVi ? `Nhật ký ${tabTitle}` : `${tabTitle} Journal`}
            </span>
            <span className="font-semibold tabular-nums text-[var(--tm-ink)]">
              {isVi ? 'Trang' : 'Page'} {pageIdx + 1} / {pages.length} ·{' '}
              {isVi ? `Tổng: ${places.length} mục` : `Total: ${places.length} items`}
            </span>
          </div>
        </div>
      );
    });

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-hidden">
      <div className="tm-card rounded-2xl sm:rounded-3xl shadow-2xl max-w-5xl w-full max-h-[94vh] flex flex-col overflow-hidden">
        {/* Top Action Bar */}
        <div className="p-3.5 sm:p-4 tm-modal-header flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-white/30 border border-white/40 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm sm:text-base truncate">
                {isVi ? `Xuất file "${tabTitle}"` : `Export "${tabTitle}"`}
              </h3>
              <p className="text-[11px] opacity-85 truncate">{filterSummary}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={pages.length === 0 || isExportingPdf}
              className="px-3 sm:px-3.5 py-2 tm-btn-primary text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isExportingPdf ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isVi ? 'Đang tạo PDF...' : 'Creating PDF...'}</span>
                </>
              ) : exportSuccess ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>{isVi ? 'Đã tải xong!' : 'Downloaded!'}</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>{isVi ? 'Tải PDF' : 'Download PDF'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 hover:bg-black/10 rounded-xl transition-colors cursor-pointer shrink-0"
              aria-label={isVi ? 'Đóng' : 'Close'}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Slim Column Toggle Toolbar (Always Ultra-Compact — No Density Switcher) */}
        <div className="px-4 py-2 bg-[var(--tm-surface-soft)] border-b tm-divider flex flex-wrap items-center justify-between gap-2.5 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold tm-text-muted text-[11px]">
              {isVi ? 'Cột hiển thị:' : 'Columns:'}
            </span>

            <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-medium tm-text-ink">
              <input
                type="checkbox"
                checked={showMeta}
                onChange={(e) => setShowMeta(e.target.checked)}
                className="rounded accent-teal-600"
              />
              <span>{isVi ? 'Giờ & Giá' : 'Hours & Cost'}</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-medium tm-text-ink">
              <input
                type="checkbox"
                checked={showNotes}
                onChange={(e) => setShowNotes(e.target.checked)}
                className="rounded accent-teal-600"
              />
              <span>{isVi ? 'Ghi chú' : 'Notes'}</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-medium tm-text-ink">
              <input
                type="checkbox"
                checked={showLinks}
                onChange={(e) => setShowLinks(e.target.checked)}
                className="rounded accent-teal-600"
              />
              <span>{isVi ? 'Link nguồn' : 'Links'}</span>
            </label>
          </div>

          <span className="text-[11px] font-bold tm-text-primary tabular-nums">
            {pages.length} {isVi ? 'trang A4' : pages.length === 1 ? 'A4 page' : 'A4 pages'} · {places.length}{' '}
            {isVi ? 'mục' : 'items'}
          </span>
        </div>

        {/* Error Alert if direct PDF generation fails */}
        {exportError && (
          <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{exportError}</span>
          </div>
        )}

        {/* Scrollable A4 Preview Stage matching active app background */}
        <div className="flex-1 overflow-auto bg-[var(--tm-canvas)] p-3 sm:p-5">
          <div className="flex flex-col items-center gap-5 min-w-fit">
            {renderA4Pages(false)}
          </div>
        </div>
      </div>

      {/* Unscaled Off-screen A4 Capture Container */}
      <div
        aria-hidden="true"
        className="fixed -left-[12000px] top-0 w-[794px] pointer-events-none select-none"
      >
        {renderA4Pages(true)}
      </div>
    </div>
  );
};
