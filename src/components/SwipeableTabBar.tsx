import React, { useRef, useState, useEffect, useCallback } from 'react';
import { ChevronLeft, ChevronRight, MoreHorizontal, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';

export interface TabItem {
  id: string;
  label: string;
  mobileLabel?: string;
  icon?: React.ReactNode;
  badge?: string;
}

interface SwipeableTabBarProps {
  tabs: TabItem[];
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  mobileMoreTabIds?: string[];
  variant?: 'navigation' | 'chips' | 'underline';
  chipTone?: 'teal' | 'slate';
  ariaLabel?: string;
}

export const SwipeableTabBar: React.FC<SwipeableTabBarProps> = ({
  tabs,
  activeTab,
  onSelectTab,
  mobileMoreTabIds = ['vault', 'packing'],
  variant = 'navigation',
  chipTone = 'teal',
  ariaLabel,
}) => {
  const { isVi } = useLanguage();
  const { themeId } = useTheme();
  const isClassic = themeId === 'classic';
  const containerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);

  const mouseStartXRef = useRef(0);
  const mouseScrollLeftRef = useRef(0);
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);
  const touchStartScrollLeftRef = useRef(0);
  const touchAxisRef = useRef<'x' | 'y' | null>(null);
  const hasMovedRef = useRef(false);

  // Check scroll boundary
  const updateScrollButtons = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 4);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollButtons();
    const el = containerRef.current;
    if (!el) return;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateScrollButtons());
      ro.observe(el);
    }
    window.addEventListener('resize', updateScrollButtons);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateScrollButtons);
    };
  }, [tabs, updateScrollButtons]);

  // Scroll active tab/chip into view smoothly
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const activeEl = container.querySelector(`[data-tab-id="${activeTab}"]`) as HTMLElement | null;
    if (activeEl) {
      const elLeft = activeEl.offsetLeft;
      const elWidth = activeEl.offsetWidth;
      const containerWidth = container.clientWidth;

      if (elLeft < container.scrollLeft || elLeft + elWidth > container.scrollLeft + containerWidth) {
        container.scrollTo({
          left: Math.max(0, elLeft - containerWidth / 2 + elWidth / 2),
          behavior: 'smooth',
        });
      }
    }
    const timer = window.setTimeout(updateScrollButtons, 220);
    return () => window.clearTimeout(timer);
  }, [activeTab, tabs, updateScrollButtons]);

  // Mouse drag-to-scroll handlers
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    setIsDragging(true);
    hasMovedRef.current = false;
    mouseStartXRef.current = e.clientX;
    mouseScrollLeftRef.current = el.scrollLeft;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!isDragging || !el) return;
    e.preventDefault();
    const walk = (e.clientX - mouseStartXRef.current) * 1.25;
    if (Math.abs(walk) > 5) {
      hasMovedRef.current = true;
    }
    el.scrollLeft = mouseScrollLeftRef.current - walk;
    updateScrollButtons();
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    window.setTimeout(() => {
      hasMovedRef.current = false;
    }, 50);
  };

  // Mobile touch-to-scroll handlers (prevents vertical scroll hijack & ensures smooth horizontal drag)
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el || e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartXRef.current = touch.clientX;
    touchStartYRef.current = touch.clientY;
    touchStartScrollLeftRef.current = el.scrollLeft;
    touchAxisRef.current = null;
    hasMovedRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - touchStartXRef.current;
    const dy = touch.clientY - touchStartYRef.current;

    if (!touchAxisRef.current && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
      touchAxisRef.current = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }

    if (touchAxisRef.current === 'x') {
      hasMovedRef.current = true;
      if (e.cancelable) {
        e.preventDefault();
      }
      el.scrollLeft = touchStartScrollLeftRef.current - dx;
      updateScrollButtons();
    }
  };

  const handleTouchEndOrCancel = () => {
    touchAxisRef.current = null;
    updateScrollButtons();
    window.setTimeout(() => {
      hasMovedRef.current = false;
    }, 60);
  };

  const handleScrollClick = (direction: 'left' | 'right') => {
    const el = containerRef.current;
    if (!el) return;
    const scrollAmount = Math.max(140, Math.round(el.clientWidth * 0.6));
    el.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth',
    });
    window.setTimeout(updateScrollButtons, 220);
  };

  const isHorizontalOnly = variant === 'chips' || variant === 'underline';
  const mobilePrimaryTabs = tabs.filter((t) => !mobileMoreTabIds.includes(t.id)).slice(0, 4);
  const mobileMoreTabs = tabs.filter((t) => mobileMoreTabIds.includes(t.id));
  const isMoreActive = mobileMoreTabs.some((t) => t.id === activeTab);

  const wrapperVisibilityClass = isHorizontalOnly
    ? `flex relative group/tabs items-center w-full min-w-0 select-none ${
        variant === 'underline' ? 'border-b tm-divider' : ''
      }`
    : isClassic
    ? 'hidden sm:flex relative group/tabs items-center w-full min-w-0 border-b tm-divider py-1 select-none'
    : 'hidden sm:flex relative group/tabs items-center w-full min-w-0 tm-card rounded-3xl p-1.5 select-none';

  const innerGapPaddingClass =
    variant === 'underline'
      ? `flex items-center justify-between sm:justify-start gap-4 sm:gap-6 w-full min-w-0 overflow-x-auto no-scrollbar touch-scroll-x ${
          canScrollLeft ? 'pl-7' : ''
        } ${canScrollRight ? 'pr-7' : ''}`
      : variant === 'chips'
      ? `flex items-center gap-1.5 w-full min-w-0 overflow-x-auto no-scrollbar touch-scroll-x pb-0.5 ${
          canScrollLeft ? 'pl-7' : ''
        } ${canScrollRight ? 'pr-7' : ''}`
      : `flex items-center gap-2 w-full min-w-0 overflow-x-auto no-scrollbar touch-scroll-x ${
          isClassic ? 'px-1 py-1' : 'px-0.5 py-0.5'
        } ${
          canScrollLeft ? 'pl-7' : ''
        } ${canScrollRight ? 'pr-7' : ''}`;

  return (
    <>
      <div className={wrapperVisibilityClass}>
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => handleScrollClick('left')}
            className="absolute left-0 z-10 w-6 h-6 sm:w-7 sm:h-7 tm-card rounded-full tm-text-muted hover:tm-text-ink transition-all cursor-pointer flex items-center justify-center"
            title={isVi ? 'Lướt sang trái' : 'Scroll left'}
            aria-label="Scroll left"
          >
            <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        )}

        <div
          ref={containerRef}
          role="region"
          aria-label={ariaLabel}
          onScroll={updateScrollButtons}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEndOrCancel}
          onTouchCancel={handleTouchEndOrCancel}
          className={`${innerGapPaddingClass} ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab sm:cursor-auto'
          }`}
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;

            if (variant === 'underline') {
              return (
                <button
                  key={tab.id}
                  data-tab-id={tab.id}
                  type="button"
                  onClick={() => {
                    if (!hasMovedRef.current) {
                      onSelectTab(tab.id);
                    }
                  }}
                  className={`py-2 px-1 text-xs whitespace-nowrap border-b-2 transition-colors cursor-pointer shrink-0 ${
                    isActive
                      ? 'border-[var(--tm-primary)] tm-text-primary font-semibold'
                      : 'border-transparent tm-text-muted hover:tm-text-ink font-medium'
                  }`}
                >
                  {tab.label}
                </button>
              );
            }

            if (variant === 'chips') {
              const shapeClass =
                chipTone === 'slate'
                  ? 'px-3 py-1.5 rounded-xl min-h-[34px]'
                  : 'px-3.5 py-1.5 rounded-2xl min-h-[36px]';

              return (
                <button
                  key={tab.id}
                  data-tab-id={tab.id}
                  type="button"
                  onClick={() => {
                    if (!hasMovedRef.current) {
                      onSelectTab(tab.id);
                    }
                  }}
                  className={`${shapeClass} text-xs whitespace-nowrap transition-colors cursor-pointer shrink-0 flex items-center gap-1 ${
                    isActive
                      ? 'tm-btn-primary font-semibold'
                      : 'tm-card-soft hover:border-[var(--tm-border-strong)] tm-text-ink font-medium'
                  }`}
                >
                  {tab.icon && <span className="shrink-0">{tab.icon}</span>}
                  <span>{tab.label}</span>
                  {tab.badge && (
                    <span className={`text-[10px] ${isActive ? 'opacity-80' : 'tm-text-muted'}`}>
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            }

            return (
              <button
                key={tab.id}
                data-tab-id={tab.id}
                type="button"
                onClick={() => {
                  if (!hasMovedRef.current) {
                    onSelectTab(tab.id);
                  }
                }}
                className={`flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-2xl font-bold text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer min-h-[38px] ${
                  isActive
                    ? 'tm-btn-primary ring-2 ring-[var(--tm-primary)]/18'
                    : 'tm-btn-soft'
                }`}
              >
                {tab.icon && (
                  <span className={isActive ? '' : 'tm-text-primary'}>
                    {tab.icon}
                  </span>
                )}
                <span>{tab.label}</span>
                {tab.badge && (
                  <span
                    className={`px-1.5 py-0.2 rounded-md text-[10px] font-semibold ${
                      isActive
                        ? 'tm-tab-badge-active font-bold'
                        : 'bg-[var(--tm-surface-soft)] tm-text-muted'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {canScrollRight && (
          <button
            type="button"
            onClick={() => handleScrollClick('right')}
            className="absolute right-0 z-10 w-6 h-6 sm:w-7 sm:h-7 tm-card rounded-full tm-text-muted hover:tm-text-ink transition-all cursor-pointer flex items-center justify-center"
            title={isVi ? 'Lướt sang phải' : 'Scroll right'}
            aria-label="Scroll right"
          >
            <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        )}
      </div>

      {/* Fixed Thumb-Friendly 5-Tab Mobile Bottom Navigation Bar */}
      {variant === 'navigation' && (
        <>
          {typeof document !== 'undefined' && createPortal(
            <nav
              aria-label="Mobile navigation"
              className={`sm:hidden fixed bottom-0 left-0 right-0 z-40 tm-bottom-nav backdrop-blur-md pb-[env(safe-area-inset-bottom)] select-none ${
                isClassic ? '' : 'rounded-t-[26px]'
              }`}
            >
              <div className={`grid grid-cols-5 items-stretch px-1 ${isClassic ? 'h-14' : 'h-[60px]'}`}>
                {mobilePrimaryTabs.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setIsMoreOpen(false);
                        onSelectTab(tab.id);
                      }}
                      className={`relative flex flex-col items-center justify-center gap-0.5 px-1 pt-1.5 pb-1 transition-all cursor-pointer min-w-0 min-h-[44px] ${
                        isActive ? 'tm-text-primary font-bold' : 'tm-text-muted hover:tm-text-ink font-medium'
                      }`}
                    >
                      {isActive && isClassic && (
                        <span className="absolute top-0 inset-x-3.5 h-0.5 rounded-full bg-[var(--tm-primary)]" />
                      )}
                      <span className={`px-3 py-1 transition-all ${
                        isActive
                          ? isClassic
                            ? 'bg-[var(--tm-primary-soft)] tm-text-primary rounded-xl'
                            : 'tm-btn-primary rounded-2xl -translate-y-0.5 scale-105'
                          : 'tm-text-muted rounded-xl'
                      }`}>
                        {tab.icon}
                      </span>
                      <span className="text-[10px] leading-tight truncate max-w-full">
                        {tab.mobileLabel || tab.label}
                      </span>
                    </button>
                  );
                })}

                {mobileMoreTabs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsMoreOpen((prev) => !prev)}
                    className={`relative flex flex-col items-center justify-center gap-0.5 px-1 pt-1.5 pb-1 transition-all cursor-pointer min-w-0 min-h-[44px] ${
                      isMoreActive || isMoreOpen ? 'tm-text-primary font-bold' : 'tm-text-muted hover:tm-text-ink font-medium'
                    }`}
                  >
                    {(isMoreActive || isMoreOpen) && isClassic && (
                      <span className="absolute top-0 inset-x-3.5 h-0.5 rounded-full bg-[var(--tm-primary)]" />
                    )}
                    <span className={`px-3 py-1 transition-all ${
                      isMoreActive || isMoreOpen
                        ? isClassic
                          ? 'bg-[var(--tm-primary-soft)] tm-text-primary rounded-xl'
                          : 'tm-btn-primary rounded-2xl -translate-y-0.5 scale-105'
                        : 'tm-text-muted rounded-xl'
                    }`}>
                      <MoreHorizontal className="w-4 h-4" />
                    </span>
                    <span className="text-[10px] leading-tight truncate max-w-full">
                      {isVi ? 'Thêm' : 'More'}
                    </span>
                  </button>
                )}
              </div>
            </nav>,
            document.body
          )}

          {/* Mobile "Thêm" Bottom Sheet Drawer for Travel Vault & Packing List */}
          {isMoreOpen && typeof document !== 'undefined' && createPortal(
            <div
              className="fixed inset-0 z-50 bg-sky-950/35 backdrop-blur-xs flex flex-col justify-end sm:hidden animate-in fade-in duration-150"
              onClick={() => setIsMoreOpen(false)}
            >
              <div
                className="tm-card rounded-t-3xl border-t shadow-2xl p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-2.5 animate-in slide-in-from-bottom-6 duration-200"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-1" />
                <div className="flex items-center justify-between px-1 pb-1">
                  <span className="font-display text-xs font-bold tm-text-ink uppercase tracking-wider">
                    {isVi ? 'Tiện ích chuyến đi' : 'Trip Utilities'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsMoreOpen(false)}
                    className="p-1.5 rounded-lg tm-text-muted hover:tm-text-ink cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {mobileMoreTabs.map((tab) => {
                    const isActive = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          onSelectTab(tab.id);
                          setIsMoreOpen(false);
                        }}
                        className={`flex items-center gap-2.5 p-3.5 rounded-2xl border text-left transition-all cursor-pointer min-h-[52px] ${
                          isActive
                            ? 'tm-btn-primary-soft font-bold'
                            : 'tm-card-soft hover:border-[var(--tm-border-strong)] tm-text-ink font-semibold'
                        }`}
                      >
                        <span className={`p-2 rounded-xl ${isActive ? 'tm-btn-primary' : 'tm-card tm-text-primary'}`}>
                          {tab.icon}
                        </span>
                        <span className="text-xs truncate">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body
          )}
        </>
      )}
    </>
  );
};
