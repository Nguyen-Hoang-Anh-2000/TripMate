import React, { useState } from 'react';
import { 
  Mail, Phone, User, ArrowRight, Sparkles, CheckCircle2, 
  Globe, Lock, AlertCircle, ArrowLeft, Eye, EyeOff, Camera, Copy, ExternalLink
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { ForgotPasswordFlow } from './ForgotPasswordFlow';
import { compressAvatarImage } from '../utils/imageUtils';
import { validateImageUploadFile } from '../utils/fileValidationUtils';
import { validateOptionalPhoneNumber } from '../utils/phoneUtils';

import { ThemeBrandCrest } from './ThemeIllustrations';

export const AuthScreen: React.FC = () => {
  const { loginWithGoogle, loginWithEmailAndPhone, googleAuthError, clearGoogleAuthError, inAppBrowserInfo } = useAuth();
  const { lang, setLang, isVi } = useLanguage();
  const [copiedInAppLink, setCopiedInAppLink] = useState(false);

  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  
  // Login fields
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  
  // Register fields
  const [registerName, setRegisterName] = useState('');
  const [registerEmail, setRegisterEmail] = useState('');
  const [registerPhone, setRegisterPhone] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [registerAvatar, setRegisterAvatar] = useState<string>('');
  const [isCompressingAvatar, setIsCompressingAvatar] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const hasPendingShareLink = React.useMemo(() => {
    try {
      return Boolean(sessionStorage.getItem('tripmate_pending_share_join'));
    } catch {
      return false;
    }
  }, []);

  const toggleLanguage = () => {
    setLang(lang === 'en' ? 'vi' : 'en');
  };

  const RFC_EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const val = loginIdentifier.trim();
    const pwd = loginPassword.trim();
    if (!val) {
      setErrorMessage(isVi ? 'Vui lòng nhập Email hoặc Số điện thoại.' : 'Please enter your Email or Phone number.');
      return;
    }
    if (!pwd) {
      setErrorMessage(isVi ? 'Vui lòng nhập mật khẩu để đăng nhập.' : 'Please enter your password.');
      return;
    }

    setIsSubmitting(true);
    const res = await loginWithEmailAndPhone(val, undefined, undefined, false, pwd);
    setIsSubmitting(false);

    if (!res.success && res.message) {
      setErrorMessage(res.message);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setPhoneError(null);
    setSuccessMessage(null);

    const cleanName = registerName.trim();
    const cleanEmail = registerEmail.trim();
    const cleanPhone = registerPhone.trim();
    const cleanPassword = registerPassword.trim();

    if (!cleanName) {
      setErrorMessage(isVi ? 'Vui lòng nhập họ và tên của bạn.' : 'Please enter your full name.');
      return;
    }
    if (cleanName.length > 150) {
      setErrorMessage(isVi ? 'Họ và tên không được vượt quá 150 ký tự.' : 'Full name cannot exceed 150 characters.');
      return;
    }
    if (!cleanEmail || !RFC_EMAIL_REGEX.test(cleanEmail)) {
      setErrorMessage(isVi ? 'Vui lòng nhập địa chỉ Email hợp lệ (ví dụ: name@domain.com).' : 'Please enter a valid email address (e.g. name@domain.com).');
      return;
    }
    const phoneValidation = validateOptionalPhoneNumber(cleanPhone);
    if (!phoneValidation.valid) {
      const msg = isVi ? phoneValidation.errorVi! : phoneValidation.errorEn!;
      setPhoneError(msg);
      setErrorMessage(msg);
      return;
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      setErrorMessage(isVi ? 'Vui lòng nhập mật khẩu tối thiểu 6 ký tự để bảo vệ tài khoản.' : 'Password must be at least 6 characters.');
      return;
    }

    setIsSubmitting(true);
    const res = await loginWithEmailAndPhone(cleanEmail, cleanName, phoneValidation.normalized, true, cleanPassword, registerAvatar || undefined);
    setIsSubmitting(false);

    if (!res.success && res.message) {
      setErrorMessage(res.message);
    } else {
      setSuccessMessage(isVi ? 'Đăng ký thành công! Đang chuyển vào ứng dụng...' : 'Registration successful! Entering app...');
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#F7F9FC] text-[#1E2E45] flex flex-col justify-between relative overflow-x-hidden overflow-y-auto font-sans">
      
      {/* Soft Calm Pastel Ambient Mist Background */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div 
          className="absolute -top-32 -left-16 w-[480px] sm:w-[680px] h-[420px] sm:h-[520px] rounded-full blur-[110px] opacity-65"
          style={{
            background: 'radial-gradient(circle, rgba(167, 206, 250, 0.42) 0%, rgba(196, 224, 252, 0.18) 52%, transparent 82%)'
          }}
        />
        <div 
          className="absolute -bottom-32 -right-16 w-[420px] sm:w-[560px] h-[420px] sm:h-[520px] rounded-full blur-[110px] opacity-55"
          style={{
            background: 'radial-gradient(circle, rgba(242, 167, 148, 0.34) 0%, rgba(253, 232, 225, 0.22) 50%, transparent 80%)'
          }}
        />
      </div>

      {/* Top Header with Brand Mark and Language Switcher */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-8 py-3.5 sm:py-5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <ThemeBrandCrest themeId="13" className="w-10 h-10 sm:w-11 sm:h-11" />
          <div>
            <span className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-[#1E2E45] block leading-none">
              TripMate
            </span>
            <span className="text-[10px] font-bold tracking-wide text-[#255A99] block mt-0.5">
              Smart Travel Hub
            </span>
          </div>
        </div>

        {/* Language Switcher */}
        <button
          onClick={toggleLanguage}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-[#1E2E45] bg-white/85 hover:bg-white border border-[#DCE6F2] shadow-xs transition-colors cursor-pointer min-h-[36px]"
          title={isVi ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
        >
          <Globe className="w-3.5 h-3.5 text-[#255A99]" />
          <span>{isVi ? 'Tiếng Việt' : 'English'}</span>
        </button>
      </header>

      {/* Main Centered Login & Register Card */}
      <main className="relative z-10 w-full max-w-md mx-auto px-3.5 sm:px-4 py-2 sm:py-6 my-auto">
        <div className="backdrop-blur-xl bg-white/95 border border-[#DCE6F2] rounded-3xl p-4 sm:p-7 shadow-[0_14px_40px_-14px_rgba(30,46,69,0.12)] relative overflow-hidden transition-all duration-200">

          {/* Optional clean header only in register mode */}
          {mode === 'register' && (
            <div className="text-center mb-4 animate-in fade-in duration-150">
              <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#1E2E45] tracking-tight">
                {isVi ? 'Đăng ký tài khoản mới' : 'Create an Account'}
              </h2>
            </div>
          )}

          {/* Segmented Tab Switcher (Đăng nhập / Đăng ký) */}
          {mode !== 'forgot' && (
            <div className="grid grid-cols-2 p-1 bg-[#F1F5FA] border border-[#E2EAF4] rounded-2xl mb-4 sm:mb-5">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMessage(null);
                  setPhoneError(null);
                  setSuccessMessage(null);
                }}
                className={`py-2.5 sm:py-2 px-2 text-xs font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                  mode === 'login'
                    ? 'tm-btn-primary'
                    : 'text-[#63758D] hover:text-[#1E2E45]'
                }`}
              >
                {isVi ? 'Đăng nhập' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setErrorMessage(null);
                  setPhoneError(null);
                  setSuccessMessage(null);
                }}
                className={`py-2.5 sm:py-2 px-2 text-xs font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                  mode === 'register'
                    ? 'tm-btn-primary'
                    : 'text-[#63758D] hover:text-[#1E2E45]'
                }`}
              >
                {isVi ? 'Đăng ký' : 'Sign Up'}
              </button>
            </div>
          )}

          {/* Pending Share Link invitation banner */}
          {hasPendingShareLink && (
            <div className="mb-4 p-3 bg-[#EAF2FC] border border-[#B8CDE8] rounded-xl text-[#13345B] text-xs font-medium leading-relaxed">
              {isVi
                ? 'Bạn đã mở đường link mời tham gia chuyến đi. Hãy đăng nhập hoặc đăng ký tài khoản để vào nhóm ngay!'
                : 'You opened a trip invite link. Sign in or create an account to join the trip right away!'}
            </div>
          )}

          {/* In-app Browser (Messenger / Facebook / Zalo) Warning Banner */}
          {inAppBrowserInfo.isInApp && mode === 'login' && (
            <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs space-y-2 leading-relaxed">
              <div className="flex items-start gap-2">
                <ExternalLink className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  {isVi
                    ? `Bạn đang mở từ trình duyệt nội bộ của ${inAppBrowserInfo.appName}. Google chặn đăng nhập tại đây — hãy bấm "⋯" → "Mở bằng trình duyệt" (Chrome / Safari) hoặc đăng nhập bằng Email/SĐT bên dưới.`
                    : `Opened inside ${inAppBrowserInfo.appName}'s in-app browser, which blocks Google Sign-In. Tap "⋯" → "Open in browser" (Chrome / Safari) or use Email/Phone below.`}
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    setCopiedInAppLink(true);
                    setTimeout(() => setCopiedInAppLink(false), 2500);
                  } catch {}
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>
                  {copiedInAppLink
                    ? isVi ? 'Đã sao chép link!' : 'Link copied!'
                    : isVi ? 'Sao chép link để mở Chrome / Safari' : 'Copy link for Chrome / Safari'}
                </span>
              </button>
            </div>
          )}

          {/* Error & Success Toasts */}
          {(errorMessage || googleAuthError) && (
            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              <span>{errorMessage || googleAuthError}</span>
            </div>
          )}
          {successMessage && (
            <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* 1. LOGIN MODE */}
          {mode === 'login' && (
            <div className="space-y-3.5 sm:space-y-4">
              {/* Google Sign In */}
              <button
                type="button"
                onClick={async () => {
                  if (isSubmitting) return;
                  setErrorMessage(null);
                  clearGoogleAuthError();
                  setIsSubmitting(true);
                  try {
                    const res = await loginWithGoogle();
                    if (!res.success && res.message) {
                      setErrorMessage(res.message);
                    }
                  } finally {
                    setIsSubmitting(false);
                  }
                }}
                disabled={isSubmitting}
                className="w-full py-2.5 px-4 bg-white hover:bg-[#F7FAFE] active:scale-[0.99] border border-[#DCE6F2] rounded-xl font-bold text-xs text-[#1E2E45] transition-all flex items-center justify-center gap-2.5 shadow-xs cursor-pointer disabled:opacity-50 min-h-[42px]"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                </svg>
                <span>{isVi ? 'Đăng nhập với Google' : 'Sign in with Google'}</span>
              </button>

              <div className="h-px bg-[#E2EAF4]" />

              {/* Login Form */}
              <form noValidate onSubmit={handleLoginSubmit} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-[#1E2E45] mb-1.5">
                    {isVi ? 'Email hoặc Số điện thoại' : 'Email or Phone Number'}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#63758D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      placeholder={isVi ? 'name@example.com hoặc 09xx...' : 'name@example.com or phone'}
                      value={loginIdentifier}
                      onChange={(e) => setLoginIdentifier(e.target.value)}
                      className="tm-input w-full text-sm sm:text-xs py-2.5 pl-9 pr-3 rounded-xl transition-colors min-h-[42px]"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-bold text-[#1E2E45]">
                      {isVi ? 'Mật khẩu' : 'Password'}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setErrorMessage(null);
                        setSuccessMessage(null);
                      }}
                      className="text-xs sm:text-[11px] font-bold text-[#255A99] hover:underline transition-colors cursor-pointer shrink-0"
                    >
                      {isVi ? 'Quên mật khẩu?' : 'Forgot password?'}
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#63758D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      placeholder="••••••"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      className="tm-input w-full text-sm sm:text-xs py-2.5 pl-9 pr-10 rounded-xl transition-colors min-h-[42px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword(!showLoginPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#63758D] hover:text-[#1E2E45] transition-colors cursor-pointer"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> : <Eye className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  data-testid="login-submit-btn"
                  className="tm-btn-primary w-full py-3 sm:py-2.5 px-4 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 min-h-[42px]"
                >
                  <span>{isSubmitting ? (isVi ? 'Đang xác thực...' : 'Authenticating...') : (isVi ? 'Đăng nhập' : 'Sign In')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}

          {/* 1.5 FORGOT PASSWORD MODE */}
          {mode === 'forgot' && (
            <ForgotPasswordFlow
              theme="light"
              initialIdentifier={loginIdentifier}
              onBack={() => {
                setMode('login');
                setErrorMessage(null);
              }}
              onSuccess={(accountEmail) => {
                setLoginIdentifier(accountEmail);
                setLoginPassword('');
                setMode('login');
                setErrorMessage(null);
                setSuccessMessage(
                  isVi
                    ? 'Đặt lại mật khẩu thành công! Vui lòng đăng nhập bằng mật khẩu mới.'
                    : 'Password reset successful! Please sign in with your new password.'
                );
              }}
            />
          )}

          {/* 2. REGISTER MODE (DÀNH CHO NGƯỜI CHƯA ĐĂNG KÝ) */}
          {mode === 'register' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              <form noValidate onSubmit={handleRegisterSubmit} className="space-y-3.5">
                {/* Optional Avatar Upload */}
                <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#F1F5FA] border border-[#E2EAF4]">
                  <label className="relative cursor-pointer group shrink-0" title={isVi ? 'Chọn ảnh đại diện' : 'Choose profile photo'}>
                    <img
                      src={
                        registerAvatar ||
                        `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(registerName.trim() || 'TripMate')}`
                      }
                      alt={registerName || 'Avatar preview'}
                      className="w-12 h-12 rounded-full object-cover border-2 border-[#94BFEF] bg-white shadow-xs group-hover:opacity-85 transition-opacity"
                    />
                    <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#F2A794] text-[#4D2016] border border-white flex items-center justify-center shadow-xs">
                      <Camera className="w-3 h-3" />
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        const validation = validateImageUploadFile(file);
                        if (!validation.valid) {
                          setErrorMessage(isVi ? validation.errorVi! : validation.errorEn!);
                          return;
                        }
                        setErrorMessage(null);
                        setIsCompressingAvatar(true);
                        try {
                          const compressed = await compressAvatarImage(file);
                          setRegisterAvatar(compressed);
                        } catch (err) {
                          console.warn('Avatar upload error:', err);
                          setErrorMessage(isVi ? 'Không thể xử lý ảnh đại diện.' : 'Unable to process avatar image.');
                        } finally {
                          setIsCompressingAvatar(false);
                        }
                      }}
                    />
                  </label>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[#1E2E45]">
                      {isVi ? 'Ảnh đại diện' : 'Profile Avatar'}{' '}
                      <span className="text-[10px] font-normal text-[#63758D]">({isVi ? 'Tùy chọn' : 'Optional'})</span>
                    </div>
                    <p className="text-[10px] text-[#63758D] mt-0.5 leading-snug">
                      {isCompressingAvatar
                        ? (isVi ? 'Đang xử lý ảnh...' : 'Processing image...')
                        : (isVi ? 'Tải ảnh cá nhân để đồng bộ ở Banner và Chi tiêu.' : 'Upload a photo synced across Banner and Expenses.')}
                    </p>
                    {registerAvatar && (
                      <button
                        type="button"
                        onClick={() => setRegisterAvatar('')}
                        className="mt-1 text-[10px] font-semibold text-rose-600 hover:text-rose-700 cursor-pointer"
                      >
                        {isVi ? 'Gỡ ảnh đã chọn' : 'Remove photo'}
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1E2E45] mb-1.5">
                    {isVi ? 'Họ và tên của bạn' : 'Full Name'} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#63758D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={150}
                      placeholder={isVi ? 'VD: Nguyễn Văn A' : 'e.g. Alex Morgan'}
                      value={registerName}
                      onChange={(e) => setRegisterName(e.target.value)}
                      className="tm-input w-full text-sm sm:text-xs py-2.5 pl-9 pr-3 rounded-xl transition-colors min-h-[42px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1E2E45] mb-1.5">
                    {isVi ? 'Địa chỉ Email' : 'Email Address'} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#63758D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      maxLength={120}
                      placeholder="name@example.com"
                      value={registerEmail}
                      onChange={(e) => setRegisterEmail(e.target.value)}
                      className="tm-input w-full text-sm sm:text-xs py-2.5 pl-9 pr-3 rounded-xl transition-colors min-h-[42px]"
                    />
                  </div>
                  <p className="text-[10px] text-[#63758D] mt-1">
                    {isVi ? 'Dùng để người tạo chuyến đi tìm kiếm và gửi lời mời qua app.' : 'Used by trip creators to invite you into trips.'}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1E2E45] mb-1.5">
                    {isVi ? 'Số điện thoại' : 'Phone Number'} <span className="text-[#63758D] font-normal">({isVi ? 'Tùy chọn' : 'Optional'})</span>
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-[#63758D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      maxLength={30}
                      placeholder="09xx xxx xxx"
                      value={registerPhone}
                      onChange={(e) => {
                        setRegisterPhone(e.target.value);
                        if (phoneError) setPhoneError(null);
                      }}
                      onBlur={() => {
                        const res = validateOptionalPhoneNumber(registerPhone);
                        setPhoneError(res.valid ? null : (isVi ? res.errorVi! : res.errorEn!));
                      }}
                      className={`tm-input w-full text-sm sm:text-xs py-2.5 pl-9 pr-3 rounded-xl transition-colors min-h-[42px] ${
                        phoneError
                          ? 'border-rose-400 focus:border-rose-400'
                          : ''
                      }`}
                    />
                  </div>
                  {phoneError && (
                    <p role="alert" data-testid="register-phone-error" className="mt-1 text-[11px] font-medium text-rose-600 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-500" />
                      <span>{phoneError}</span>
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1E2E45] mb-1.5">
                    {isVi ? 'Thiết lập mật khẩu' : 'Password'} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#63758D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showRegisterPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      maxLength={64}
                      placeholder={isVi ? 'Ít nhất 6 ký tự' : 'At least 6 characters'}
                      value={registerPassword}
                      onChange={(e) => setRegisterPassword(e.target.value)}
                      className="tm-input w-full text-sm sm:text-xs py-2.5 pl-9 pr-10 rounded-xl transition-colors min-h-[42px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegisterPassword(!showRegisterPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#63758D] hover:text-[#1E2E45] transition-colors cursor-pointer"
                    >
                      {showRegisterPassword ? <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> : <Eye className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  data-testid="register-submit-btn"
                  className="tm-btn-primary w-full py-3 sm:py-2.5 px-4 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-2 min-h-[42px]"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isSubmitting ? (isVi ? 'Đang tạo tài khoản...' : 'Creating Account...') : (isVi ? 'Đăng ký tài khoản' : 'Create Account')}</span>
                </button>
              </form>

              {/* Switch back to Login */}
              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMessage(null);
                  }}
                  className="text-xs text-[#63758D] hover:text-[#1E2E45] font-semibold cursor-pointer transition-colors inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>{isVi ? 'Đã có tài khoản? Quay lại Đăng nhập' : 'Already have an account? Sign in'}</span>
                </button>
              </div>
            </div>
          )}

        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 w-full text-center py-3 sm:py-4 text-[11px] font-medium text-[#63758D] shrink-0">
        <span>TripMate © 2026</span>
      </footer>

    </div>
  );
};
