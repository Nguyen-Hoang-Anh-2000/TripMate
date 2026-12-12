import React, { useState } from 'react';
import { Palette, Check, ChevronDown, RotateCcw } from 'lucide-react';
import { useTheme, ThemeId, ThemeMeta } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';

interface ThemeQuickSwitcherProps {
  variant?: 'account-accordion' | 'sheet-grid';
  onSelectCallback?: () => void;
}

const ThemeThumb: React.FC<{ item: ThemeMeta; className?: string }> = ({ item, className = '' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      className={`relative overflow-hidden ${className}`}
      style={{ background: item.fallbackGradient }}
    >
      {item.bannerImage && !imgFailed ? (
        <img
          src={item.bannerImage}
          alt={item.nameVi}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover object-center"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-between px-2.5">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-white/95">
            <span>Teal · Slate</span>
          </span>
          <RotateCcw className="w-3.5 h-3.5 text-white/75" />
        </div>
      )}
    </div>
  );
};

function getHexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0.5;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export const ThemeQuickSwitcher: React.FC<ThemeQuickSwitcherProps> = ({
  onSelectCallback,
}) => {
  const { themeId, theme, setThemeId, themes } = useTheme();
  const { isVi } = useLanguage();
  const [isExpanded, setIsExpanded] = useState(false);

  const animeChillThemes = themes.filter((t) => t.group === 'scenic' && t.id !== 'classic');
  const classicTheme = themes.find((t) => t.id === 'classic');
  const colorThemes = themes.filter((t) => t.group === 'color');

  const groupedColorRows: Array<{ label: string; items: ThemeMeta[] }> = [];
  colorThemes.forEach((item) => {
    const label = isVi ? item.paletteGroupVi || '' : item.paletteGroupEn || '';
    const existing = groupedColorRows.find((g) => g.label === label);
    if (existing) {
      existing.items.push(item);
    } else {
      groupedColorRows.push({ label, items: [item] });
    }
  });

  const handleChoose = (id: ThemeId) => {
    setThemeId(id);
    onSelectCallback?.();
  };

  const activeSummaryLabel =
    theme.group === 'color' && theme.hex
      ? `${isVi ? theme.shortVi : theme.shortEn} (${theme.hex})`
      : isVi
      ? theme.shortVi
      : theme.shortEn;

  const isLightDot = theme.group === 'color' && getHexLuminance(theme.primaryHex) > 0.72;

  return (
    <div className="rounded-2xl tm-card-soft border border-[var(--tm-border)] overflow-hidden transition-colors">
      {/* Compact single-row trigger (collapsed by default so Account stays clean) */}
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        data-testid="account-theme-toggle"
        className="w-full flex items-center justify-between gap-2.5 p-3 text-left cursor-pointer hover:bg-[var(--tm-primary-soft)]/35 transition-colors min-h-[44px]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl tm-card flex items-center justify-center shrink-0">
            <Palette className="w-4 h-4 tm-text-primary" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold tm-text-ink truncate">
              {isVi ? 'Giao diện & Hình nền' : 'Theme & Background'}
            </div>
            <div className="text-[11px] tm-text-muted truncate flex items-center gap-1.5">
              <span className="truncate">{activeSummaryLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">
                {isExpanded
                  ? isVi
                    ? 'Thu gọn'
                    : 'Hide'
                  : isVi
                  ? 'Nhấn để chọn'
                  : 'Tap to choose'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`w-4 h-4 rounded-full border shrink-0 ${
              isLightDot ? 'border-slate-300' : 'border-black/10'
            }`}
            style={{
              background:
                theme.id === 'classic' || theme.group === 'color'
                  ? theme.primaryHex
                  : `linear-gradient(135deg, ${theme.primaryHex} 0%, ${theme.accentHex} 100%)`,
            }}
          />
          <ChevronDown
            className={`w-4 h-4 tm-text-muted transition-transform duration-200 ${
              isExpanded ? 'rotate-180 tm-text-primary' : ''
            }`}
          />
        </div>
      </button>

      {/* Detailed theme thumbnails & 25 color choices — revealed ONLY when the user clicks the row */}
      {isExpanded && (
        <div
          data-testid="account-theme-details"
          className="px-3 pb-3 pt-2.5 border-t tm-divider space-y-3 animate-in fade-in duration-150"
        >
          {/* Section 1: Scenic & Classic Background Themes */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold tm-text-muted px-0.5">
              {isVi ? 'Hình nền phong cảnh' : 'Scenic Backgrounds'}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {animeChillThemes.map((item, idx) => {
                const active = item.id === themeId;
                const checkInk = item.id === '13' || item.id === 'galaxy' ? 'text-[#13345B]' : 'text-white';
                const spanFull = animeChillThemes.length % 2 === 1 && idx === animeChillThemes.length - 1;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleChoose(item.id)}
                    aria-pressed={active}
                    className={`${spanFull ? 'col-span-2' : ''} group relative rounded-xl p-1.5 text-left transition-all cursor-pointer border min-h-[44px] ${
                      active
                        ? 'bg-white border-[var(--tm-primary-bevel)] ring-2 ring-[var(--tm-primary)]/30 shadow-xs'
                        : 'bg-white/80 hover:bg-white border-[var(--tm-border)]'
                    }`}
                  >
                    <ThemeThumb item={item} className={`w-full ${spanFull ? 'h-16' : 'h-12'} rounded-lg mb-1.5`} />
                    <div className="flex items-center justify-between gap-1 px-0.5">
                      <div className="min-w-0">
                        <div className="text-[11px] font-extrabold tm-text-ink truncate">
                          {isVi ? item.shortVi : item.shortEn}
                        </div>
                        <div className="text-[10px] tm-text-muted truncate">
                          {item.id === '13'
                            ? isVi
                              ? 'Mặc định'
                              : 'Default'
                            : isVi
                            ? item.subtitleVi.split('•')[0].trim()
                            : item.subtitleEn}
                        </div>
                      </div>
                      {active ? (
                        <span
                          className={`w-4 h-4 rounded-full ${checkInk} flex items-center justify-center shrink-0 ring-1 ring-black/10`}
                          style={{ backgroundColor: item.primaryHex }}
                        >
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      ) : (
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: item.primaryHex }}
                        />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {classicTheme && (
              <button
                type="button"
                onClick={() => handleChoose(classicTheme.id)}
                aria-pressed={themeId === 'classic'}
                className={`w-full flex items-center justify-between gap-2.5 p-2 rounded-xl text-left transition-all cursor-pointer border min-h-[44px] ${
                  themeId === 'classic'
                    ? 'bg-white border-[var(--tm-primary)] ring-2 ring-[var(--tm-primary)]/20 shadow-xs'
                    : 'bg-white/80 hover:bg-white border-[var(--tm-border)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-white"
                    style={{ background: classicTheme.fallbackGradient }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11px] font-extrabold tm-text-ink truncate">
                      {isVi ? classicTheme.nameVi : classicTheme.nameEn}
                    </div>
                    <div className="text-[10px] tm-text-muted truncate">
                      {isVi ? classicTheme.subtitleVi : classicTheme.subtitleEn}
                    </div>
                  </div>
                </div>
                {themeId === 'classic' ? (
                  <span
                    className="w-4 h-4 rounded-full text-white flex items-center justify-center shrink-0"
                    style={{ backgroundColor: classicTheme.primaryHex }}
                  >
                    <Check className="w-2.5 h-2.5" />
                  </span>
                ) : (
                  <span
                    className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10"
                    style={{ backgroundColor: classicTheme.primaryHex }}
                  />
                )}
              </button>
            )}
          </div>

          {/* Section 2: 25 Individual Selectable Colors */}
          <div className="pt-2.5 border-t tm-divider space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div className="text-[11px] font-bold tm-text-muted shrink-0">
                {isVi ? '25 lựa chọn màu' : '25 Color Choices'}
              </div>
              {theme.group === 'color' && theme.hex && (
                <div className="text-[10px] font-bold tm-text-primary truncate">
                  {isVi ? theme.shortVi : theme.shortEn} · {theme.hex}
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              {groupedColorRows.map((group) => (
                <div key={group.label} className="space-y-1.5">
                  <div className="text-[10px] font-bold tm-text-ink/80 px-0.5 truncate">
                    {group.label}
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {group.items.map((item) => {
                      const active = item.id === themeId;
                      const hex = item.hex || item.primaryHex;
                      const lum = getHexLuminance(hex);
                      const isVeryLight = lum > 0.72;
                      const checkTone = lum > 0.32 ? 'text-slate-900' : 'text-white';
                      const shortName = isVi ? item.shortVi : item.shortEn;
                      const roleName = isVi ? item.roleVi : item.roleEn;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleChoose(item.id)}
                          aria-pressed={active}
                          aria-label={`${shortName} (${hex})`}
                          title={`${shortName}${roleName ? ` · ${roleName}` : ''} · ${hex}`}
                          data-testid={`theme-color-${hex.replace('#', '').toLowerCase()}`}
                          className={`group rounded-xl p-1 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer border min-h-[44px] ${
                            active
                              ? 'bg-white border-[var(--tm-primary-bevel)] ring-2 ring-[var(--tm-primary)]/35 shadow-xs'
                              : 'bg-white/85 hover:bg-white border-[var(--tm-border)]'
                          }`}
                        >
                          <span
                            className={`w-full h-7 rounded-lg flex items-center justify-center border transition-transform group-hover:scale-[1.02] ${
                              isVeryLight ? 'border-slate-300' : 'border-black/15'
                            }`}
                            style={{ backgroundColor: hex }}
                          >
                            {active && <Check className={`w-3.5 h-3.5 stroke-[2.75] ${checkTone}`} />}
                          </span>
                          <span className="text-[9px] font-mono font-bold tabular-nums whitespace-nowrap tm-text-ink leading-none">
                            {hex}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
