import React from 'react';
import { Compass } from 'lucide-react';
import { ThemeId, THEME_CONFIGS } from '../context/ThemeContext';

/**
 * Custom ink-outlined Japanese Anime & Cozy Chill vector illustrations
 * plus clean palette-matched crests for the 5 curated travel color palettes.
 * When themeId === 'classic', components render clean original Lucide icons instead.
 */

const PALETTE_THEME_IDS: ReadonlySet<ThemeId> = new Set([
  'modern',
  'luxury',
  'nature',
  'vibrant',
  'summer',
]);

export const ThemeBrandCrest: React.FC<{ themeId: ThemeId; className?: string }> = ({
  themeId,
  className = 'w-9 h-9',
}) => {
  if (themeId === 'classic') {
    return (
      <div className={`${className} rounded-xl bg-teal-600 flex items-center justify-center text-white shadow-xs shrink-0`}>
        <Compass className="w-5 h-5" />
      </div>
    );
  }

  if (PALETTE_THEME_IDS.has(themeId) || themeId.startsWith('color-')) {
    return (
      <div
        className={`${className} rounded-xl flex items-center justify-center shadow-xs shrink-0`}
        style={{
          background: 'var(--tm-primary-bg, var(--tm-primary))',
          color: 'var(--tm-btn-text, #ffffff)',
        }}
      >
        <Compass className="w-5 h-5" />
      </div>
    );
  }

  if (themeId === '14') {
    // Soft Matcha Sage Camp Tent & Warm Lantern Crest
    return (
      <div className={`${className} rounded-2xl bg-[#4A876E] border border-[#32604D] shadow-xs flex items-center justify-center shrink-0 overflow-hidden`}>
        <svg viewBox="0 0 40 40" className="w-7 h-7" fill="none" aria-hidden="true">
          <circle cx="30" cy="10" r="3" fill="#FDE68A" />
          <path d="M5 31L20 11L35 31H5Z" fill="#F9EAC8" stroke="#1E2E45" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M20 11L26 31H14L20 11Z" fill="#E09172" stroke="#1E2E45" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M17.5 31V24.5C17.5 23.1 18.6 22 20 22C21.4 22 22.5 23.1 22.5 24.5V31" fill="#4A876E" stroke="#1E2E45" strokeWidth="1.5" />
          <path d="M4 32H36" stroke="#1E2E45" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  if (themeId === '3') {
    // Gentle Sea-Glass Sailboat Crest
    return (
      <div className={`${className} rounded-2xl bg-[#3D8F9C] border border-[#27656F] shadow-xs flex items-center justify-center shrink-0 overflow-hidden`}>
        <svg viewBox="0 0 40 40" className="w-7 h-7" fill="none" aria-hidden="true">
          <circle cx="29" cy="11" r="3.8" fill="#FDE68A" stroke="#1B353D" strokeWidth="1.4" />
          <path d="M19 8V25H10L19 8Z" fill="#FFFFFF" stroke="#1B353D" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M20.5 11V25H29L20.5 11Z" fill="#E89E68" stroke="#1B353D" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M7 27H33L29.5 32.5H10.5L7 27Z" fill="#FFFDF7" stroke="#1B353D" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M5 34C9 32.5 13 35 17 34C21 33 25 35 29 34C32 33.2 34 34 36 34.5" stroke="#BAE6FD" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  if (themeId === '4') {
    // Dusty Coral Sunset Retro Van Crest
    return (
      <div className={`${className} rounded-2xl bg-[#C8654F] border border-[#96412F] shadow-xs flex items-center justify-center shrink-0 overflow-hidden`}>
        <svg viewBox="0 0 40 40" className="w-7 h-7" fill="none" aria-hidden="true">
          <circle cx="28" cy="11" r="4.2" fill="#FDE68A" stroke="#38251E" strokeWidth="1.4" />
          <rect x="6" y="15" width="26" height="14" rx="5" fill="#FFFFFF" stroke="#38251E" strokeWidth="1.8" />
          <path d="M6 23H32" stroke="#E68970" strokeWidth="2.8" />
          <rect x="10" y="17.5" width="6.5" height="4.5" rx="1" fill="#DBEAFE" stroke="#38251E" strokeWidth="1.3" />
          <rect x="19.5" y="17.5" width="7.5" height="4.5" rx="1" fill="#DBEAFE" stroke="#38251E" strokeWidth="1.3" />
          <circle cx="13" cy="29.5" r="3.1" fill="#38251E" stroke="#FFFFFF" strokeWidth="1.4" />
          <circle cx="25.5" cy="29.5" r="3.1" fill="#38251E" stroke="#FFFFFF" strokeWidth="1.4" />
        </svg>
      </div>
    );
  }

  if (themeId === 'galaxy') {
    // Luminous Pastel Starlight Galaxy Ringed Planet & Stars Crest
    return (
      <div className={`${className} rounded-2xl bg-gradient-to-br from-[#A9CEFB] to-[#8DBDF8] border border-[#6B9EE8] shadow-xs flex items-center justify-center shrink-0 overflow-hidden`}>
        <svg viewBox="0 0 40 40" className="w-7 h-7" fill="none" aria-hidden="true">
          <circle cx="10.5" cy="11.5" r="1.4" fill="#FFFBEB" />
          <circle cx="30" cy="10" r="1.2" fill="#FEF3C7" />
          <circle cx="29.5" cy="29.5" r="1.3" fill="#FFFBEB" />
          <circle cx="20" cy="20" r="7.5" fill="#FEF3C7" stroke="#13345B" strokeWidth="1.6" />
          <ellipse cx="20" cy="20" rx="13.5" ry="4.2" transform="rotate(-24 20 20)" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M15.5 16C17 14.5 19.5 14 21.5 14.5" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" opacity="0.9" />
        </svg>
      </div>
    );
  }

  // Default Theme 13: Soft Morning Periwinkle Sky & Coastal Train Crest
  return (
    <div className={`${className} rounded-2xl bg-gradient-to-br from-[#B4D6FB] to-[#9CC6F7] border border-[#7CAEEB] shadow-xs flex items-center justify-center shrink-0 overflow-hidden`}>
      <svg viewBox="0 0 40 40" className="w-7 h-7" fill="none" aria-hidden="true">
        <path d="M7 11C10 8.5 14 9 16 11C18.5 10.5 21 12 20 14H8C6 14 5.5 12 7 11Z" fill="#FFFFFF" opacity="0.96" />
        <rect x="7" y="13.5" width="26" height="15" rx="5" fill="#FFFFFF" stroke="#183B63" strokeWidth="1.7" />
        <path d="M7 22H33" stroke="#85B8F5" strokeWidth="3" />
        <rect x="10.5" y="16" width="5.5" height="4.5" rx="1.2" fill="#DCEBFD" stroke="#183B63" strokeWidth="1.3" />
        <rect x="17.5" y="16" width="5.5" height="4.5" rx="1.2" fill="#E6F0FD" stroke="#183B63" strokeWidth="1.3" />
        <rect x="24.5" y="16" width="5" height="4.5" rx="1.2" fill="#DCEBFD" stroke="#183B63" strokeWidth="1.3" />
        <circle cx="12" cy="25.5" r="1.5" fill="#F2A794" />
        <circle cx="28" cy="25.5" r="1.5" fill="#F2A794" />
        <path d="M6 31.5H34" stroke="#F2A794" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </div>
  );
};

export const ThemeHeroStamp: React.FC<{ themeId: ThemeId; isVi: boolean }> = () => null;

export const ThemeWalletMascot: React.FC<{ themeId: ThemeId; className?: string }> = ({
  themeId,
  className = 'w-11 h-11',
}) => {
  if (themeId === 'classic') return null;

  const cfg = THEME_CONFIGS[themeId] || THEME_CONFIGS['13'];

  return (
    <svg viewBox="0 0 48 48" className={`${className} shrink-0`} fill="none" aria-hidden="true">
      <circle cx="34" cy="12" r="7" fill="#FDE68A" stroke={cfg.inkHex} strokeWidth="1.8" />
      <path d="M34 9V15M31 12H37" stroke="#B45309" strokeWidth="1.7" strokeLinecap="round" />
      <rect x="6" y="16" width="32" height="24" rx="7" fill={cfg.primaryHex} stroke={cfg.inkHex} strokeWidth="1.9" />
      <path d="M6 23H38" stroke="rgba(255,255,255,0.45)" strokeWidth="2" />
      <rect x="26" y="25" width="14" height="8" rx="4" fill="#FFFFFF" stroke={cfg.inkHex} strokeWidth="1.8" />
      <circle cx="31" cy="29" r="2" fill={cfg.accentHex} />
      <circle cx="15" cy="30" r="1.4" fill="#FFFFFF" />
      <circle cx="20" cy="30" r="1.4" fill="#FFFFFF" />
    </svg>
  );
};

export const ThemeEmptyScene: React.FC<{
  themeId: ThemeId;
  variant?: 'trip' | 'expenses' | 'itinerary' | 'places' | 'packing' | 'vault';
  className?: string;
}> = ({ themeId, variant = 'trip', className = 'w-28 h-20' }) => {
  if (themeId === 'classic') return null;

  const cfg = THEME_CONFIGS[themeId] || THEME_CONFIGS['13'];
  const primary = cfg.primaryHex;
  const accent = cfg.accentHex;
  const skyBg = cfg.canvasHex === '#FFFFFF' || cfg.canvasHex === '#FDFDFD' ? '#F3F6FA' : cfg.canvasHex;

  return (
    <div className="mx-auto inline-flex items-center justify-center">
      <svg viewBox="0 0 140 96" className={className} fill="none" aria-hidden="true">
        <rect x="6" y="8" width="128" height="80" rx="22" fill={skyBg} stroke={cfg.inkHex} strokeWidth="1.7" />
        {/* Clouds */}
        <path d="M24 30C27 25 35 25 38 29C42 29 45 33 43 36H22C19 35 20 31 24 30Z" fill="#FFFFFF" opacity="0.96" />
        <path d="M96 25C99 21 106 21 109 25C113 25 115 29 112 31H94C91 30 92 26 96 25Z" fill="#FFFFFF" opacity="0.96" />
        <circle cx="112" cy="24" r="8" fill="#FDE68A" stroke={cfg.inkHex} strokeWidth="1.6" />
        {/* Horizon hill/wave */}
        <path d="M8 70C32 58 64 76 132 62V78C132 83 128 86 122 86H18C12 86 8 82 8 76V70Z" fill="#FFFFFF" opacity="0.82" />
        {variant === 'expenses' ? (
          <>
            <rect x="44" y="34" width="52" height="36" rx="9" fill={primary} stroke={cfg.inkHex} strokeWidth="1.8" />
            <rect x="74" y="47" width="24" height="11" rx="5.5" fill="#FFFFFF" stroke={cfg.inkHex} strokeWidth="1.7" />
            <circle cx="80" cy="52.5" r="2.2" fill={accent} />
            <circle cx="52" cy="28" r="7" fill="#FDE68A" stroke={cfg.inkHex} strokeWidth="1.7" />
          </>
        ) : variant === 'packing' ? (
          <>
            <rect x="46" y="34" width="48" height="38" rx="9" fill={accent} stroke={cfg.inkHex} strokeWidth="1.8" />
            <path d="M58 34V27C58 25 60 24 62 24H78C80 24 82 25 82 27V34" stroke={cfg.inkHex} strokeWidth="1.8" />
            <path d="M46 47H94" stroke="#FFFFFF" strokeWidth="2.8" />
            <circle cx="70" cy="47" r="4" fill="#FDE68A" stroke={cfg.inkHex} strokeWidth="1.6" />
          </>
        ) : (
          <>
            {/* Cute coastal anime train / travel carriage */}
            <rect x="30" y="38" width="80" height="32" rx="10" fill="#FFFFFF" stroke={cfg.inkHex} strokeWidth="1.8" />
            <path d="M30 56H110" stroke={primary} strokeWidth="5.5" />
            <rect x="39" y="43" width="14" height="10" rx="2.5" fill="#DCEBFD" stroke={cfg.inkHex} strokeWidth="1.5" />
            <rect x="59" y="43" width="14" height="10" rx="2.5" fill="#E6F0FD" stroke={cfg.inkHex} strokeWidth="1.5" />
            <rect x="79" y="43" width="14" height="10" rx="2.5" fill="#DCEBFD" stroke={cfg.inkHex} strokeWidth="1.5" />
            <circle cx="42" cy="64" r="2.5" fill={accent} />
            <circle cx="98" cy="64" r="2.5" fill={accent} />
            <path d="M22 73H118" stroke={primary} strokeWidth="2.2" strokeLinecap="round" />
          </>
        )}
      </svg>
    </div>
  );
};
