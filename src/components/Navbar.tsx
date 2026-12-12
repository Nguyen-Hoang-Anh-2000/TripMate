import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Compass, Plus, MessageSquare, Globe, ChevronDown, Bell, User, LogOut,
  ChevronRight, KeyRound, Mail, Phone, Lock, Eye, EyeOff, ArrowLeft,
  AlertCircle, CheckCircle2, X, Camera, Loader2
} from 'lucide-react';
import { Trip } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { ForgotPasswordFlow } from './ForgotPasswordFlow';
import { PWAInstallButton } from './PWAInstallButton';
import { ThemeQuickSwitcher } from './ThemeQuickSwitcher';
import { ThemeBrandCrest } from './ThemeIllustrations';
import { useTheme } from '../context/ThemeContext';
import { compressAvatarImage } from '../utils/imageUtils';
import { validateImageUploadFile } from '../utils/fileValidationUtils';

interface NavbarProps {
  trips: Trip[];
  activeTrip?: Trip;
  onSelectTrip: (tripId: string) => void;
  onOpenNewTripModal: () => void;
  onOpenAIItineraryModal: () => void;
  onToggleAiChat: () => void;
  isAiChatOpen: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  trips,
  activeTrip,
  onSelectTrip,
  onOpenNewTripModal,
  onToggleAiChat,
  isAiChatOpen,
}) => {
  const { lang, setLang } = useLanguage();
  const { themeId } = useTheme();
  const isClassic = themeId === 'classic';
  const {
    userProfile,
    invitations,
    userNotifications,
    setIsAuthModalOpen,
    openAuthModal,
    setIsNotificationsModalOpen,
    changePassword,
    updateUserAvatar,
    logout,
  } = useAuth();

  const notifStorageKey = `tripmate_read_notifs_${userProfile?.id || 'guest'}`;
  const [readNotifKeys, setReadNotifKeys] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(notifStorageKey);
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const syncReadKeys = () => {
      try {
        const saved = localStorage.getItem(notifStorageKey);
        setReadNotifKeys(saved ? (JSON.parse(saved) as string[]) : []);
      } catch {
        setReadNotifKeys([]);
      }
    };
    syncReadKeys();
    window.addEventListener('tripmate_notifs_read_updated', syncReadKeys);
    window.addEventListener('storage', syncReadKeys);
    return () => {
      window.removeEventListener('tripmate_notifs_read_updated', syncReadKeys);
      window.removeEventListener('storage', syncReadKeys);
    };
  }, [notifStorageKey]);

  const totalUnreadNotificationsCount = useMemo(() => {
    const unreadInvs = invitations.filter(
      (i) => i.status === 'pending' && !readNotifKeys.includes(`inv_${i.id}`)
    ).length;
    const unreadTripNotifs = trips.reduce((sum, tr) => {
      const count = (tr.notifications || []).filter(
        (n) => n.status === 'pending' || !readNotifKeys.includes(`notif_${n.id}`)
      ).length;
      return sum + count;
    }, 0);
    const unreadUserNotifs = (userNotifications || []).filter(
      (u) => u.status === 'unread' && !readNotifKeys.includes(`unotif_${u.id}`)
    ).length;
    return unreadInvs + unreadTripNotifs + unreadUserNotifs;
  }, [invitations, trips, userNotifications, readNotifKeys]);

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mobileSheetView, setMobileSheetView] = useState<'main' | 'change-password' | 'forgot-password'>('main');

  // Inline Change Password states inside Mobile Avatar Sheet
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [sheetErrorMsg, setSheetErrorMsg] = useState<string | null>(null);
  const [sheetSuccessMsg, setSheetSuccessMsg] = useState<string | null>(null);
  const [isSubmittingPwd, setIsSubmittingPwd] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);

  useEffect(() => {
    if (!isMobileMenuOpen) {
      setMobileSheetView('main');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setSheetErrorMsg(null);
      setSheetSuccessMsg(null);
    }
  }, [isMobileMenuOpen]);

  const toggleLanguage = () => {
    setLang(lang === 'en' ? 'vi' : 'en');
  };

  const isVi = lang === 'vi';

  const handleMobileChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSheetErrorMsg(null);
    setSheetSuccessMsg(null);

    if (userProfile?.passwordHash && !currentPassword.trim()) {
      setSheetErrorMsg(isVi ? 'Vui lòng nhập mật khẩu hiện tại.' : 'Please enter your current password.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setSheetErrorMsg(isVi ? 'Mật khẩu mới phải có tối thiểu 6 ký tự.' : 'New password must be at least 6 characters.');
      return;
    }
    if (newPassword.trim() !== confirmNewPassword.trim()) {
      setSheetErrorMsg(isVi ? 'Xác nhận mật khẩu mới không khớp.' : 'New password confirmation does not match.');
      return;
    }

    setIsSubmittingPwd(true);
    const res = await changePassword(currentPassword, newPassword);
    setIsSubmittingPwd(false);

    if (!res.success) {
      setSheetErrorMsg(res.message || (isVi ? 'Đổi mật khẩu thất bại.' : 'Failed to change password.'));
      return;
    }

    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setMobileSheetView('main');
    setSheetSuccessMsg(
      isVi
        ? 'Đổi mật khẩu thành công! Mật khẩu mới đã được cập nhật.'
        : 'Password changed successfully!'
    );
  };

  const handleMobileAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const validation = validateImageUploadFile(file);
    if (!validation.valid) {
      setSheetErrorMsg(isVi ? validation.errorVi! : validation.errorEn!);
      return;
    }
    setSheetErrorMsg(null);
    setSheetSuccessMsg(null);
    setIsUploadingAvatar(true);
    try {
      const compressed = await compressAvatarImage(file, 160, 0.82);
      const res = await updateUserAvatar(compressed);
      if (res.success) {
        setSheetSuccessMsg(
          isVi
            ? 'Đã cập nhật & đồng bộ ảnh đại diện lên banner và chi tiêu!'
            : 'Avatar updated & synced across banner and expenses!'
        );
      } else if (res.message) {
        setSheetErrorMsg(res.message);
      }
    } catch {
      setSheetErrorMsg(isVi ? 'Không thể xử lý ảnh đại diện.' : 'Unable to process avatar image.');
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 tm-nav backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-13 sm:h-14 gap-2">
          
          {/* Left: Theme-Aware Illustrated Brand Crest & Compact Trip Selector */}
          <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
            <ThemeBrandCrest themeId={themeId} className={isClassic ? 'w-8 h-8' : 'w-9 h-9'} />

            <span className="font-display text-base font-extrabold tm-text-ink tracking-tight hidden md:inline shrink-0">
              TripMate
            </span>

            {/* Quick Trip Selector */}
            {trips.length > 0 && activeTrip ? (
              <div className="relative flex items-center min-w-0 max-w-[155px] sm:max-w-[235px]">
                <select
                  value={activeTrip.id}
                  onChange={(e) => onSelectTrip(e.target.value)}
                  className={`w-full appearance-none text-xs font-bold tm-input bg-[var(--tm-surface-soft)] hover:border-[var(--tm-border-strong)] py-1.5 pl-3 pr-7 cursor-pointer truncate transition-colors min-h-[36px] ${
                    isClassic ? 'rounded-xl' : 'rounded-2xl shadow-[0_2px_0_rgba(15,23,42,0.06)]'
                  }`}
                  title={activeTrip.title}
                >
                  {trips.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.title}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 tm-text-primary absolute right-2 pointer-events-none shrink-0" />
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenNewTripModal}
                className="sm:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold tm-btn-primary transition-colors cursor-pointer min-h-[36px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isVi ? 'Tạo chuyến' : 'New Trip'}</span>
              </button>
            )}
          </div>

          {/* Right Actions: Clean, spacious, and responsive */}
          <div className="flex items-center gap-1.5 shrink-0">
            
            {/* Desktop Only Actions */}
            <div className="hidden sm:flex items-center gap-1.5">
              {/* New Trip Button */}
              <button
                type="button"
                onClick={onOpenNewTripModal}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold tm-btn-primary transition-colors cursor-pointer min-h-[36px]"
                title={isVi ? 'Tạo chuyến đi mới' : 'New Trip'}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isVi ? 'Tạo chuyến đi' : 'New Trip'}</span>
              </button>

              {/* AI Assistant Button */}
              <button
                type="button"
                disabled={!activeTrip}
                onClick={onToggleAiChat}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors min-h-[36px] ${
                  !activeTrip
                    ? 'tm-card-soft opacity-55 cursor-not-allowed'
                    : isAiChatOpen
                    ? 'tm-btn-primary-soft cursor-pointer'
                    : 'tm-btn-soft cursor-pointer'
                }`}
                title={
                  !activeTrip
                    ? isVi
                      ? 'Hãy tạo hoặc tham gia chuyến đi để dùng Trợ lý AI'
                      : 'Create or join a trip to use AI Assistant'
                    : isVi
                    ? 'Mở trợ lý AI'
                    : 'Open AI Assistant'
                }
              >
                <MessageSquare className={`w-3.5 h-3.5 ${!activeTrip ? 'tm-text-muted' : 'tm-text-primary'}`} />
                <span>{isVi ? 'Trợ lý AI' : 'AI Assistant'}</span>
              </button>
            </div>

            {/* Notification Bell (Both Mobile & Desktop) */}
            <button
              type="button"
              onClick={() => setIsNotificationsModalOpen(true)}
              className="relative inline-flex items-center justify-center w-9 h-9 rounded-xl tm-btn-soft transition-colors cursor-pointer"
              title={isVi ? `Thông báo (${totalUnreadNotificationsCount} mới)` : `Notifications (${totalUnreadNotificationsCount} unread)`}
            >
              <Bell className="w-4 h-4 tm-text-ink" />
              {totalUnreadNotificationsCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full bg-[var(--tm-accent)] text-[9px] font-extrabold text-[var(--tm-accent-text,#ffffff)] shadow-xs">
                  {totalUnreadNotificationsCount}
                </span>
              )}
            </button>

            {/* Desktop User Profile Button */}
            {userProfile ? (
              <div className="hidden sm:flex items-center">
                <button
                  type="button"
                  onClick={() => openAuthModal('profile')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold tm-btn-primary-soft transition-colors cursor-pointer min-h-[36px]"
                  title={userProfile.displayName}
                >
                  <img
                    src={userProfile.avatar}
                    alt={userProfile.displayName}
                    className="w-6 h-6 rounded-full object-cover border border-[var(--tm-primary)]/40 shrink-0"
                  />
                  <span className="max-w-[110px] truncate font-bold">
                    {userProfile.displayName}
                  </span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsAuthModalOpen(true)}
                className="hidden sm:inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold tm-btn-primary transition-colors cursor-pointer min-h-[36px]"
              >
                <User className="w-3.5 h-3.5" />
                <span>{isVi ? 'Đăng nhập' : 'Sign In'}</span>
              </button>
            )}

            {/* Mobile Only: Avatar / Account Menu Button */}
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              className="sm:hidden flex items-center justify-center w-9 h-9 rounded-xl tm-btn-soft active:scale-95 transition-all cursor-pointer overflow-hidden"
              title={isVi ? 'Tài khoản & Tùy chọn' : 'Account & Menu'}
            >
              {userProfile ? (
                <img
                  src={userProfile.avatar}
                  alt={userProfile.displayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-4 h-4 tm-text-ink" />
              )}
            </button>

          </div>

        </div>
      </div>

      {/* Mobile Avatar Sheet: Direct Account Info + Inline Change Password + Quick Actions */}
      {isMobileMenuOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-50 bg-sky-950/35 backdrop-blur-xs flex flex-col justify-end sm:hidden animate-in fade-in duration-150"
          onClick={() => setIsMobileMenuOpen(false)}
        >
          <div
            className="tm-card rounded-t-3xl border-t shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto animate-in slide-in-from-bottom-8 duration-200 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Handle & Top Header */}
            <div className="w-12 h-1.5 rounded-full bg-slate-300 mx-auto -mt-1" />

            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-extrabold tm-text-ink">
                  {mobileSheetView === 'change-password'
                    ? isVi
                      ? 'Đổi mật khẩu tài khoản'
                      : 'Change Password'
                    : mobileSheetView === 'forgot-password'
                    ? isVi
                      ? 'Khôi phục mật khẩu'
                      : 'Reset Password'
                    : isVi
                    ? 'Tài khoản TripMate'
                    : 'TripMate Account'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-1.5 tm-text-muted hover:tm-text-ink rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Feedback Toasts */}
            {sheetErrorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <span>{sheetErrorMsg}</span>
              </div>
            )}
            {sheetSuccessMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>{sheetSuccessMsg}</span>
              </div>
            )}

            {/* Full TripMate Account Info Card */}
            {mobileSheetView !== 'forgot-password' && (
              <div className="p-3.5 bg-[var(--tm-primary-soft)]/70 rounded-2xl border border-[var(--tm-border-strong)] flex items-center gap-3">
                {userProfile ? (
                  <>
                    <label className="relative shrink-0 cursor-pointer group" title={isVi ? 'Thêm / Đổi ảnh đại diện' : 'Add / Change avatar'}>
                      <img
                        src={userProfile.avatar}
                        alt={userProfile.displayName}
                        className="w-14 h-14 rounded-full object-cover border-2 border-[var(--tm-primary)] shadow-xs"
                      />
                      <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full tm-btn-primary border-2 border-white flex items-center justify-center shadow-xs">
                        {isUploadingAvatar ? <Loader2 className="w-3 h-3 animate-spin" /> : <Camera className="w-3 h-3" />}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={isUploadingAvatar}
                        onChange={handleMobileAvatarChange}
                        className="hidden"
                      />
                    </label>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-extrabold tm-text-ink truncate">
                        {userProfile.displayName}
                      </div>
                      <div className="text-xs tm-text-muted truncate flex items-center gap-1 mt-0.5">
                        <Mail className="w-3 h-3 opacity-70 shrink-0" />
                        <span className="truncate">{userProfile.email}</span>
                      </div>
                      {userProfile.phone && (
                        <div className="text-xs tm-text-muted truncate flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3 opacity-70 shrink-0" />
                          <span>{userProfile.phone}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-2 flex-wrap mt-1.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-md text-[10px] font-bold">
                          ✓ {isVi ? 'Tài khoản hoạt động' : 'Active Account'}
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <div
                    onClick={() => {
                      openAuthModal('profile');
                      setIsMobileMenuOpen(false);
                    }}
                    className="flex items-center justify-between w-full cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center shrink-0">
                        <User className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="text-sm font-bold tm-text-ink">
                          {isVi ? 'Khách du lịch' : 'Guest Traveler'}
                        </h4>
                        <p className="text-xs tm-text-muted">
                          {isVi ? 'Chạm để đăng nhập hoặc đăng ký →' : 'Tap to sign in or register →'}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 tm-text-primary shrink-0" />
                  </div>
                )}
              </div>
            )}

            {/* VIEW 1: MAIN ACCOUNT & QUICK ACTIONS */}
            {mobileSheetView === 'main' && (
              <div className="space-y-2">
                {/* 1. Theme & Background Selector (Collapsed by default, expands on tap) */}
                <ThemeQuickSwitcher variant="account-accordion" />

                {/* 2. New Trip */}
                <button
                  type="button"
                  onClick={() => {
                    onOpenNewTripModal();
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-2xl hover:bg-[var(--tm-surface-soft)] transition-colors text-left cursor-pointer border border-transparent hover:border-[var(--tm-border)]"
                >
                  <div className="w-10 h-10 rounded-xl tm-btn-primary flex items-center justify-center shrink-0">
                    <Plus className="w-5 h-5" />
                  </div>
                  <div className="flex-1">
                    <div className="text-xs font-bold tm-text-ink">
                      {isVi ? 'Tạo chuyến đi mới' : 'Create New Trip'}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 tm-text-muted shrink-0" />
                </button>

                {/* 3. AI Assistant Chat */}
                {activeTrip && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleAiChat();
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 p-3 rounded-2xl hover:bg-[var(--tm-primary-soft)]/50 transition-colors text-left cursor-pointer border border-transparent hover:border-[var(--tm-border-strong)]"
                  >
                    <div className="w-10 h-10 rounded-xl tm-btn-primary-soft flex items-center justify-center shrink-0">
                      <MessageSquare className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <div className="text-xs font-bold tm-text-ink flex items-center gap-1.5">
                        <span>{isVi ? 'Trợ lý du lịch AI' : 'AI Travel Assistant'}</span>
                        <span className="px-1.5 py-0.2 rounded-full text-[9px] font-extrabold tm-badge-primary">
                          Gemini
                        </span>
                      </div>
                      <div className="text-[11px] tm-text-muted">
                        {isVi ? 'Hỏi đáp địa điểm, văn hóa, ẩm thực' : 'Ask about local spots, tips & culture'}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 tm-text-muted shrink-0" />
                  </button>
                )}

                {/* 4. Add to Home Screen */}
                {userProfile && <PWAInstallButton variant="sheet-row" />}

                {/* 5. Language Switcher */}
                <div className="flex items-center justify-between gap-2 p-3 rounded-2xl tm-card-soft">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl tm-card flex items-center justify-center shrink-0">
                      <Globe className="w-4 h-4 tm-text-primary" />
                    </div>
                    <div className="text-xs font-bold tm-text-ink truncate">
                      {isVi ? 'Ngôn ngữ hiển thị' : 'App Language'}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 p-1 tm-segmented rounded-xl shrink-0">
                    <button
                      type="button"
                      aria-pressed={lang === 'vi'}
                      data-active={lang === 'vi'}
                      onClick={() => setLang('vi')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-none cursor-pointer whitespace-nowrap ${
                        lang === 'vi'
                          ? 'bg-white tm-text-primary shadow-2xs'
                          : 'bg-transparent tm-text-muted hover:tm-text-ink'
                      }`}
                    >
                      Tiếng Việt
                    </button>
                    <button
                      type="button"
                      aria-pressed={lang === 'en'}
                      data-active={lang === 'en'}
                      onClick={() => setLang('en')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-none cursor-pointer whitespace-nowrap ${
                        lang === 'en'
                          ? 'bg-white tm-text-primary shadow-2xs'
                          : 'bg-transparent tm-text-muted hover:tm-text-ink'
                      }`}
                    >
                      English
                    </button>
                  </div>
                </div>

                {/* 6. Change Password */}
                {userProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setSheetErrorMsg(null);
                      setSheetSuccessMsg(null);
                      setMobileSheetView('change-password');
                    }}
                    className="w-full flex items-center gap-3 p-3 rounded-2xl tm-btn-primary-soft transition-colors text-left cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-xl tm-btn-primary flex items-center justify-center shrink-0">
                      <KeyRound className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-bold tm-text-ink">{isVi ? 'Đổi mật khẩu' : 'Change Password'}</div>
                      <div className="text-[11px] tm-text-muted truncate">
                        {isVi ? 'Đổi mật khẩu hoặc khôi phục khi quên' : 'Update or reset password'}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 tm-text-primary shrink-0" />
                  </button>
                )}

                {/* 7. Sign Out (if logged in) */}
                {userProfile && (
                  <button
                    type="button"
                    onClick={async () => {
                      await logout();
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-3 p-3 rounded-2xl hover:bg-rose-50 active:bg-rose-100/60 transition-colors text-left cursor-pointer text-rose-700 border border-transparent hover:border-rose-200/60"
                  >
                    <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0">
                      <LogOut className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <div className="text-xs font-bold">{isVi ? 'Đăng xuất' : 'Sign Out'}</div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-rose-300 shrink-0" />
                  </button>
                )}

                {/* Close Sheet Button */}
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="w-full py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  >
                    {isVi ? 'Đóng' : 'Close'}
                  </button>
                </div>
              </div>
            )}

            {/* VIEW 2: INLINE CHANGE PASSWORD FORM + FORGOT PASSWORD LINK */}
            {mobileSheetView === 'change-password' && userProfile && (
              <form noValidate onSubmit={handleMobileChangePassword} className="space-y-3.5 animate-in fade-in duration-150">
                {userProfile.passwordHash ? (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-xs font-bold tm-text-ink">
                        {isVi ? 'Mật khẩu hiện tại' : 'Current Password'}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setSheetErrorMsg(null);
                          setSheetSuccessMsg(null);
                          setMobileSheetView('forgot-password');
                        }}
                        className="text-xs font-bold tm-text-primary hover:underline cursor-pointer"
                      >
                        {isVi ? 'Quên mật khẩu?' : 'Forgot password?'}
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 tm-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showCurrentPwd ? 'text' : 'password'}
                        required
                        placeholder="••••••"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="tm-input w-full pl-9 pr-10 py-2.5 text-sm sm:text-xs rounded-xl"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPwd(!showCurrentPwd)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 tm-text-muted hover:tm-text-ink cursor-pointer"
                      >
                        {showCurrentPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between gap-2">
                    <span>
                      {isVi
                        ? 'Tài khoản Google chưa có mật khẩu riêng. Bạn có thể thiết lập ngay bên dưới.'
                        : 'Google account has no local password yet. Set one below.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSheetErrorMsg(null);
                        setSheetSuccessMsg(null);
                        setMobileSheetView('forgot-password');
                      }}
                      className="text-[11px] font-bold tm-text-primary hover:underline shrink-0 cursor-pointer"
                    >
                      {isVi ? 'Xác thực OTP' : 'Use OTP'}
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold tm-text-ink mb-1.5">
                    {isVi ? 'Mật khẩu mới' : 'New Password'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 tm-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showNewPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      maxLength={64}
                      placeholder={isVi ? 'Ít nhất 6 ký tự' : 'At least 6 characters'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="tm-input w-full pl-9 pr-10 py-2.5 text-sm sm:text-xs rounded-xl"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPwd(!showNewPwd)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 tm-text-muted hover:tm-text-ink cursor-pointer"
                    >
                      {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold tm-text-ink mb-1.5">
                    {isVi ? 'Xác nhận mật khẩu mới' : 'Confirm New Password'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 tm-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showConfirmPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      maxLength={64}
                      placeholder={isVi ? 'Nhập lại mật khẩu mới' : 'Re-enter new password'}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="tm-input w-full pl-9 pr-10 py-2.5 text-sm sm:text-xs rounded-xl"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPwd(!showConfirmPwd)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 tm-text-muted hover:tm-text-ink cursor-pointer"
                    >
                      {showConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSheetErrorMsg(null);
                      setMobileSheetView('main');
                    }}
                    className="tm-btn-soft px-4 py-2.5 rounded-xl font-bold text-xs transition-colors cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{isVi ? 'Quay lại' : 'Back'}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingPwd}
                    className="tm-btn-primary flex-1 py-2.5 px-4 rounded-xl font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isSubmittingPwd
                      ? isVi
                        ? 'Đang cập nhật...'
                        : 'Updating...'
                      : isVi
                      ? 'Cập nhật mật khẩu'
                      : 'Update Password'}
                  </button>
                </div>
              </form>
            )}

            {/* VIEW 3: INLINE FORGOT PASSWORD FLOW INSIDE MOBILE AVATAR SHEET */}
            {mobileSheetView === 'forgot-password' && userProfile && (
              <ForgotPasswordFlow
                theme="light"
                initialAccount={userProfile}
                onBack={() => {
                  setSheetErrorMsg(null);
                  setMobileSheetView('change-password');
                }}
                onSuccess={() => {
                  setCurrentPassword('');
                  setNewPassword('');
                  setConfirmNewPassword('');
                  setMobileSheetView('main');
                  setSheetSuccessMsg(
                    isVi
                      ? 'Đã khôi phục và đặt lại mật khẩu mới thành công!'
                      : 'Password has been reset successfully!'
                  );
                }}
              />
            )}
          </div>
        </div>,
        document.body
      )}
    </header>
  );
};
