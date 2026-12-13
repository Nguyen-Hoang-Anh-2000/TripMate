import React, { createContext, useContext, useState, useEffect } from 'react';
import { 
  User, 
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut as firebaseSignOut, 
  onAuthStateChanged
} from 'firebase/auth';
import { 
  doc, 
  setDoc, 
  getDoc, 
  collection, 
  query, 
  where, 
  getDocs, 
  onSnapshot, 
  updateDoc,
  deleteDoc,
  limit
} from 'firebase/firestore';
import { auth, db, googleProvider, prewarmGoogleAuthPopup, handleFirestoreError, OperationType } from '../firebase';
import { UserProfile, TripInvitation, UserTripNotification } from '../types';
import { hashStringSHA256 } from '../utils/cryptoUtils';
import { normalizePhoneNumber, validateOptionalPhoneNumber } from '../utils/phoneUtils';
import { applyAcceptedInvitationToMembers, applyDeclinedInvitationToTripData } from '../utils/tripAccessUtils';

const GOOGLE_REDIRECT_PENDING_KEY = 'tripmate_google_redirect_pending';

export interface InAppBrowserInfo {
  isInApp: boolean;
  appName: 'Messenger' | 'Facebook' | 'Instagram' | 'Zalo' | 'TikTok' | 'Line' | 'In-App Browser' | null;
}

export const detectInAppBrowser = (userAgentInput?: string): InAppBrowserInfo => {
  const ua =
    userAgentInput !== undefined
      ? userAgentInput
      : typeof navigator !== 'undefined'
      ? navigator.userAgent || ''
      : '';
  if (!ua) return { isInApp: false, appName: null };

  if (/Messenger|FBAN\/Messenger/i.test(ua)) {
    return { isInApp: true, appName: 'Messenger' };
  }
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) {
    return { isInApp: true, appName: 'Facebook' };
  }
  if (/Instagram/i.test(ua)) {
    return { isInApp: true, appName: 'Instagram' };
  }
  if (/Zalo/i.test(ua)) {
    return { isInApp: true, appName: 'Zalo' };
  }
  if (/TikTok|musical_ly|BytedanceWebview/i.test(ua)) {
    return { isInApp: true, appName: 'TikTok' };
  }
  if (/Line\//i.test(ua)) {
    return { isInApp: true, appName: 'Line' };
  }
  if (/;\s*wv\)/i.test(ua)) {
    return { isInApp: true, appName: 'In-App Browser' };
  }
  return { isInApp: false, appName: null };
};

const isRunningInIframe = (): boolean => {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
};

const formatGoogleSignInError = (
  code: string,
  rawMessage: string,
  inIframe: boolean,
  vi: boolean
): string => {
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain') {
    return vi
      ? `Tên miền "${hostname}" chưa được cấp phép đăng nhập Google trên Firebase. Vui lòng vào Firebase Console → Authentication → Settings → Authorized domains và thêm "${hostname}".`
      : `Domain "${hostname}" is not authorized for Google Sign-In. Add "${hostname}" under Firebase Console → Authentication → Settings → Authorized domains.`;
  }

  if (code === 'auth/operation-not-allowed') {
    return vi
      ? 'Phương thức đăng nhập Google chưa được bật trong Firebase Console (Authentication → Sign-in method → Google).'
      : 'Google Sign-In is not enabled in Firebase Console (Authentication → Sign-in method → Google).';
  }

  if (code === 'auth/web-storage-unsupported') {
    return vi
      ? 'Trình duyệt đang chặn cookie hoặc bộ nhớ bên thứ ba cho xác thực Google (thường gặp trên Edge chặn theo dõi Strict, chế độ ẩn danh hoặc Safari). Vui lòng cho phép cookie/pop-up cho trang này hoặc đăng nhập bằng Email/SĐT.'
      : 'Browser blocked third-party cookies/storage required for Google Sign-In (common in Incognito, Edge Strict tracking prevention, or Safari). Allow cookies/pop-ups for this site or use Email/Phone sign-in.';
  }

  if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
    return inIframe
      ? vi
        ? 'Không thể mở popup Google trong khung xem trước. Bạn có thể mở ứng dụng ở tab mới hoặc sử dụng "Đăng nhập bằng Email/SĐT".'
        : 'Unable to open Google sign-in popup in preview mode. Open in a new tab or use Email/Phone sign-in.'
      : vi
      ? `Trình duyệt đang chặn cửa sổ đăng nhập Google (${code}). Vui lòng cho phép Pop-up cho "${hostname}" trong cài đặt trình duyệt hoặc đăng nhập bằng Email/SĐT.`
      : `Browser blocked the Google sign-in window (${code}). Please allow pop-ups for "${hostname}" in browser settings or use Email/Phone sign-in.`;
  }

  if (code === 'auth/popup-closed-by-user') {
    return vi
      ? 'Cửa sổ đăng nhập Google đã bị đóng trước khi hoàn tất. Vui lòng thử lại.'
      : 'Google sign-in popup was closed before completion. Please try again.';
  }

  if (code === 'auth/cancelled-popup-request') {
    return vi
      ? 'Yêu cầu đăng nhập Google trước đó đã bị hủy do thao tác lặp lại. Vui lòng nhấn 1 lần và chờ cửa sổ đăng nhập.'
      : 'Previous Google sign-in request was cancelled. Please click once and wait for the popup.';
  }

  if (code === 'auth/network-request-failed') {
    return vi
      ? 'Lỗi kết nối mạng hoặc trình chặn quảng cáo đang chặn tải Google Auth (apis.google.com). Vui lòng kiểm tra mạng/tắt chặn quảng cáo rồi thử lại.'
      : 'Network error or ad-blocker prevented loading Google Auth (apis.google.com). Check your connection/ad-blocker and try again.';
  }

  if (code === 'auth/internal-error') {
    return vi
      ? 'Không thể kết nối phiên xác thực Google (auth/internal-error). Vui lòng tắt chặn theo dõi/chặn cookie bên thứ ba hoặc đăng nhập bằng Email/SĐT.'
      : 'Google Auth session failed (auth/internal-error). Please allow third-party storage/pop-ups or sign in with Email/Phone.';
  }

  return inIframe
    ? vi
      ? `Không thể mở popup Google trong khung xem trước (${code || 'error'}). Bạn có thể dùng "Đăng nhập bằng Email/SĐT".`
      : `Unable to open Google sign-in popup in preview mode (${code || 'error'}). Please use Email/Phone sign-in.`
    : vi
    ? `Đăng nhập Google không thành công (${code || rawMessage || 'unknown'}). Vui lòng thử lại hoặc dùng Email/SĐT.`
    : `Google sign-in failed (${code || rawMessage || 'unknown'}). Please try again or use Email/Phone sign-in.`;
};

export const RFC_EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const LEGACY_DEMO_TEST_USER_IDS = new Set([
  'usr_lsclqe_9da542',
  'usr_gpl628_haem1l',
  'usr_3u5n9au_hacu6n',
  'usr_3oyprmk_pybx3f',
  'usr_38m4ti7_wa4nfc',
  'usr_siolc4_rm3agt',
  'usr_tq1do0_ugth8i',
]);

const LEGACY_DEMO_PHONES = new Set(['0901234567', '0912345678', '0987654321', '0933221100', '0901234568']);

const isLegacyTestOrDemoUserDoc = (docId: string, data: any): boolean => {
  if (LEGACY_DEMO_TEST_USER_IDS.has(docId)) return true;
  const email = String(data?.email || '').trim().toLowerCase();
  return email.endsWith('@tripmate.app') || email.endsWith('@example.com');
};

const isViLang = () => typeof window === 'undefined' || localStorage.getItem('tripmate_lang') !== 'en';

export type AuthModalView = 'profile' | 'change-password' | 'forgot-password';

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  isLoading: boolean;
  inAppBrowserInfo: InAppBrowserInfo;
  googleAuthError: string | null;
  clearGoogleAuthError: () => void;
  loginWithGoogle: () => Promise<{ success: boolean; message?: string }>;
  loginWithEmailAndPhone: (email: string, displayName?: string, phone?: string, isRegister?: boolean, password?: string, customAvatar?: string) => Promise<{ success: boolean; message?: string }>;
  updateUserAvatar: (avatarUrl: string) => Promise<{ success: boolean; message?: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; message?: string }>;
  findAccountForReset: (identifier: string) => Promise<{ success: boolean; account?: UserProfile; message?: string }>;
  resetAccountPassword: (userId: string, newPassword: string) => Promise<{ success: boolean; message?: string }>;
  logout: () => Promise<void>;
  invitations: TripInvitation[];
  unreadInvitationsCount: number;
  respondToInvitation: (invitationId: string, accept: boolean, tripId: string) => Promise<void>;
  userNotifications: UserTripNotification[];
  markUserNotificationsRead: (notificationIds: string[]) => Promise<void>;
  deleteUserNotifications: (notificationIds: string[]) => Promise<void>;
  deleteInvitations: (invitationIds: string[]) => Promise<void>;
  searchRegisteredUser: (searchVal: string) => Promise<UserProfile | null>;
  isAuthModalOpen: boolean;
  setIsAuthModalOpen: (open: boolean) => void;
  authModalView: AuthModalView;
  setAuthModalView: (view: AuthModalView) => void;
  openAuthModal: (view?: AuthModalView) => void;
  isNotificationsModalOpen: boolean;
  setIsNotificationsModalOpen: (open: boolean) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(() => {
    if (typeof localStorage === 'undefined') return null;
    try {
      const cached = localStorage.getItem('tripmate_user_profile');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.id && !isLegacyTestOrDemoUserDoc(parsed.id, parsed)) {
          return parsed as UserProfile;
        }
      }
    } catch {
      // Ignore parse failure
    }
    return null;
  });
  const [isLoading, setIsLoading] = useState(true);
  const inAppBrowserInfo = React.useMemo(() => detectInAppBrowser(), []);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<TripInvitation[]>([]);
  const [userNotifications, setUserNotifications] = useState<UserTripNotification[]>([]);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalView, setAuthModalView] = useState<AuthModalView>('profile');
  const [isNotificationsModalOpen, setIsNotificationsModalOpen] = useState(false);

  const clearGoogleAuthError = () => setGoogleAuthError(null);

  const openAuthModal = (view: AuthModalView = 'profile') => {
    setAuthModalView(view);
    setIsAuthModalOpen(true);
  };

  // Sync user profile to Firestore
  const syncUserProfile = async (user: User, customName?: string, customPhone?: string) => {
    try {
      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      const email = (user.email || `${user.uid}@tripmate.app`).slice(0, 200);
      const rawName = (customName || user.displayName || email.split('@')[0] || 'TripMate User').trim();
      const displayName = (rawName || 'TripMate User').slice(0, 150);
      const fallbackAvatar = `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(displayName)}`;
      const candidateAvatar = user.photoURL && user.photoURL.length <= 60000 ? user.photoURL : fallbackAvatar;
      const avatar = candidateAvatar.length <= 60000 ? candidateAvatar : fallbackAvatar;

      let profile: UserProfile;
      if (userSnap.exists()) {
        const data = userSnap.data() as UserProfile;
        const resolvedPhone = customPhone || data.phone || '';
        const resolvedNormPhone = normalizePhoneNumber(resolvedPhone);
        profile = {
          ...data,
          id: user.uid,
          displayName: customName || data.displayName || displayName,
          phone: resolvedPhone,
          normalizedPhone: resolvedNormPhone || data.normalizedPhone || '',
          avatar: data.avatar || avatar,
        };
        await updateDoc(userRef, {
          displayName: profile.displayName,
          phone: profile.phone || '',
          normalizedPhone: profile.normalizedPhone || '',
          avatar: profile.avatar,
        });
      } else {
        const resolvedPhone = customPhone || '';
        const resolvedNormPhone = normalizePhoneNumber(resolvedPhone);
        profile = {
          id: user.uid,
          displayName,
          email,
          phone: resolvedPhone,
          normalizedPhone: resolvedNormPhone,
          avatar,
          createdAt: new Date().toISOString(),
        };
        await setDoc(userRef, profile);
      }
      if (profile.normalizedPhone) {
        rememberRegisteredPhone(profile.normalizedPhone);
      }
      setUserProfile(profile);
      // Cache local storage
      localStorage.setItem('tripmate_user_profile', JSON.stringify(profile));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'users');
    }
  };

  // Auth state listener & local profile restoration
  useEffect(() => {
    try {
      localStorage.removeItem('tripmate_firestore_seeded');
      if (localStorage.getItem('tripmate_testdata_cleaned_v1') !== '1') {
        localStorage.setItem('tripmate_testdata_cleaned_v1', '1');
        localStorage.removeItem('tripmate_trips');
        const rawPhones = localStorage.getItem('tripmate_known_phones');
        if (rawPhones) {
          const parsedPhones = JSON.parse(rawPhones);
          if (Array.isArray(parsedPhones)) {
            const keptPhones = parsedPhones.filter(
              (p) => !LEGACY_DEMO_PHONES.has(normalizePhoneNumber(String(p || '')))
            );
            localStorage.setItem('tripmate_known_phones', JSON.stringify(keptPhones));
          }
        }
      }
    } catch {}

    // 1. Immediately check local stored user profile for instant fast render
    const cached = localStorage.getItem('tripmate_user_profile');
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.id && !isLegacyTestOrDemoUserDoc(parsed.id, parsed)) {
          setUserProfile(parsed);
        } else if (parsed && parsed.id) {
          localStorage.removeItem('tripmate_user_profile');
        }
      } catch (e) {
        console.warn('Failed parsing cached profile:', e);
      }
    }

    // 2. Pre-warm Google auth iframe/gapi on desktop & handle pending redirect sign-in result
    prewarmGoogleAuthPopup();
    const inIframe = isRunningInIframe();
    let hadPendingRedirect = false;
    try {
      hadPendingRedirect = sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
    } catch {}

    getRedirectResult(auth)
      .then(async (res) => {
        try {
          sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
        } catch {}
        if (res?.user) {
          setGoogleAuthError(null);
          await syncUserProfile(res.user);
          setIsAuthModalOpen(false);
        } else if (hadPendingRedirect && !auth.currentUser) {
          const vi = isViLang();
          setGoogleAuthError(
            vi
              ? 'Trình duyệt đã chặn lưu phiên chuyển hướng Google chéo trang (chính sách bảo mật cookie bên thứ ba trên Chrome/Edge/Safari). Vui lòng cho phép Pop-up cho trang này rồi thử lại, hoặc đăng nhập bằng Email/SĐT.'
              : 'Browser blocked cross-site redirect session storage (third-party cookie/storage partitioning). Please allow pop-ups for this site and try again, or sign in with Email/Phone.'
          );
        }
      })
      .catch((err) => {
        try {
          sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
        } catch {}
        const code = String(err?.code || '');
        const rawMsg = String(err?.message || '');
        console.warn('Google redirect sign-in error:', code || err);
        if (hadPendingRedirect || code) {
          setGoogleAuthError(formatGoogleSignInError(code, rawMsg, inIframe, isViLang()));
        }
      });

    // 3. Firebase Auth state listener
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (user) {
        setGoogleAuthError(null);
        await syncUserProfile(user);
      }
      setIsLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Listen to in-app invitations for active user profile or currentUser (by UID & Email)
  useEffect(() => {
    const targetUid = userProfile?.id || currentUser?.uid;
    const targetEmail = (userProfile?.email || currentUser?.email || '').trim().toLowerCase();

    if (!targetUid && !targetEmail) {
      setInvitations([]);
      return;
    }

    try {
      const invRef = collection(db, 'invitations');
      const unsubs: (() => void)[] = [];
      const invitationsBySource = new Map<string, Map<string, TripInvitation>>();

      const updateList = () => {
        const merged = new Map<string, TripInvitation>();
        invitationsBySource.forEach((sourceMap) => {
          sourceMap.forEach((val, key) => merged.set(key, val));
        });
        setInvitations(Array.from(merged.values()));
      };

      if (targetUid) {
        const qUid = query(invRef, where('inviteeUid', '==', targetUid), limit(100));
        const unsubUid = onSnapshot(
          qUid,
          (snapshot) => {
            const nextMap = new Map<string, TripInvitation>();
            snapshot.forEach((d) => {
              nextMap.set(d.id, { id: d.id, ...(d.data() as Omit<TripInvitation, 'id'>) });
            });
            invitationsBySource.set('uid', nextMap);
            updateList();
          },
          (err) => console.warn('Error listening to invitations by UID:', err)
        );
        unsubs.push(unsubUid);
      }

      if (targetEmail) {
        const qEmail = query(invRef, where('inviteeEmail', '==', targetEmail), limit(100));
        const unsubEmail = onSnapshot(
          qEmail,
          (snapshot) => {
            const nextMap = new Map<string, TripInvitation>();
            snapshot.forEach((d) => {
              nextMap.set(d.id, { id: d.id, ...(d.data() as Omit<TripInvitation, 'id'>) });
            });
            invitationsBySource.set('email', nextMap);
            updateList();
          },
          (err) => console.warn('Error listening to invitations by Email:', err)
        );
        unsubs.push(unsubEmail);
      }

      return () => {
        unsubs.forEach((u) => u());
      };
    } catch (e) {
      console.warn('Firestore invitation query error:', e);
    }
  }, [currentUser, userProfile?.id, userProfile?.email]);

  // Listen to persistent cross-user notifications (e.g., trip deletions & expense debt settlements)
  useEffect(() => {
    const targetUid = userProfile?.id || currentUser?.uid;
    const targetEmail = (userProfile?.email || currentUser?.email || '').trim().toLowerCase();
    const targetPhone = (userProfile?.phone || '').trim();

    if (!targetUid && !targetEmail && !targetPhone) {
      setUserNotifications([]);
      return;
    }

    try {
      const notifRef = collection(db, 'user_notifications');
      const unsubs: (() => void)[] = [];
      const notifBySource = new Map<string, Map<string, UserTripNotification>>();

      const syncList = () => {
        const merged = new Map<string, UserTripNotification>();
        notifBySource.forEach((sourceMap) => {
          sourceMap.forEach((val, key) => merged.set(key, val));
        });
        setUserNotifications(
          Array.from(merged.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          )
        );
      };

      if (targetUid) {
        const qUid = query(notifRef, where('targetUid', '==', targetUid), limit(100));
        unsubs.push(
          onSnapshot(
            qUid,
            (snapshot) => {
              const nextMap = new Map<string, UserTripNotification>();
              snapshot.forEach((d) => {
                nextMap.set(d.id, { id: d.id, ...(d.data() as Omit<UserTripNotification, 'id'>) });
              });
              notifBySource.set('uid', nextMap);
              syncList();
            },
            (err) => console.warn('Error listening to user_notifications by UID:', err)
          )
        );
      }

      if (targetEmail) {
        const qEmail = query(notifRef, where('targetEmail', '==', targetEmail), limit(100));
        unsubs.push(
          onSnapshot(
            qEmail,
            (snapshot) => {
              const nextMap = new Map<string, UserTripNotification>();
              snapshot.forEach((d) => {
                nextMap.set(d.id, { id: d.id, ...(d.data() as Omit<UserTripNotification, 'id'>) });
              });
              notifBySource.set('email', nextMap);
              syncList();
            },
            (err) => console.warn('Error listening to user_notifications by Email:', err)
          )
        );
      }

      if (targetPhone) {
        const qPhone = query(notifRef, where('targetPhone', '==', targetPhone), limit(100));
        unsubs.push(
          onSnapshot(
            qPhone,
            (snapshot) => {
              const nextMap = new Map<string, UserTripNotification>();
              snapshot.forEach((d) => {
                nextMap.set(d.id, { id: d.id, ...(d.data() as Omit<UserTripNotification, 'id'>) });
              });
              notifBySource.set('phone', nextMap);
              syncList();
            },
            (err) => console.warn('Error listening to user_notifications by Phone:', err)
          )
        );
      }

      return () => {
        unsubs.forEach((u) => u());
      };
    } catch (e) {
      console.warn('Firestore user_notifications query error:', e);
    }
  }, [currentUser, userProfile?.id, userProfile?.email, userProfile?.phone]);

  // Login with Google
  const loginWithGoogle = async (): Promise<{ success: boolean; message?: string }> => {
    const vi = isViLang();
    const inIframe = isRunningInIframe();
    const inAppInfo = detectInAppBrowser();
    setGoogleAuthError(null);

    if (inAppInfo.isInApp) {
      const appLabel = inAppInfo.appName || 'In-App Browser';
      const msg = vi
        ? `Bạn đang mở TripMate trong trình duyệt nội bộ của ${appLabel}. Google chặn đăng nhập trong WebView (lỗi disallowed_useragent / chặn Pop-up). Hãy bấm dấu "⋯" → "Mở bằng trình duyệt" (Chrome / Safari), hoặc đăng nhập bằng Email/SĐT bên dưới.`
        : `You opened TripMate inside ${appLabel}'s in-app browser. Google blocks sign-in inside embedded WebViews (disallowed_useragent / blocked pop-up). Tap "⋯" → "Open in browser" (Chrome / Safari), or sign in with Email/Phone below.`;
      setGoogleAuthError(msg);
      return { success: false, message: msg };
    }

    try {
      const res = await signInWithPopup(auth, googleProvider);
      if (res.user) {
        await syncUserProfile(res.user);
        setIsAuthModalOpen(false);
      }
      return { success: true };
    } catch (err: any) {
      const code = String(err?.code || '');
      const rawMessage = String(err?.message || '');
      console.error('Google sign-in error:', code || err);

      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        if (!inIframe) {
          try {
            sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
            await signInWithRedirect(auth, googleProvider);
            return { success: true };
          } catch (redirectErr: any) {
            try {
              sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
            } catch {}
            const redirectCode = String(redirectErr?.code || '');
            const redirectMsg = String(redirectErr?.message || '');
            const formatted = formatGoogleSignInError(redirectCode || code, redirectMsg, inIframe, vi);
            setGoogleAuthError(formatted);
            return { success: false, message: formatted };
          }
        }
      }

      const formatted = formatGoogleSignInError(code, rawMessage, inIframe, vi);
      setGoogleAuthError(formatted);
      return {
        success: false,
        message: formatted,
      };
    }
  };

  // Sign In / Registration with Email & Phone
  const getKnownRegisteredPhones = (): Set<string> => {
    const phones = new Set<string>();
    try {
      const raw = localStorage.getItem('tripmate_known_phones');
      const arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) {
        arr.forEach((p) => {
          const norm = normalizePhoneNumber(String(p || ''));
          if (norm) phones.add(norm);
        });
      }
    } catch {}
    return phones;
  };

  const rememberRegisteredPhone = (phoneVal: string) => {
    const norm = normalizePhoneNumber(phoneVal);
    if (!norm) return;
    try {
      const existing = getKnownRegisteredPhones();
      existing.add(norm);
      localStorage.setItem('tripmate_known_phones', JSON.stringify(Array.from(existing)));
    } catch {}
  };

  const loginWithEmailAndPhone = async (
    emailOrPhone: string, 
    displayName?: string, 
    phone?: string,
    isRegister?: boolean,
    password?: string,
    customAvatar?: string
  ): Promise<{ success: boolean; message?: string }> => {
    try {
      const cleanInput = emailOrPhone.trim().toLowerCase();
      const rawPhone = (phone || '').trim();
      const cleanPhone = normalizePhoneNumber(rawPhone);
      const isInputEmail = cleanInput.includes('@');
      const cleanEmail = isInputEmail ? cleanInput : '';
      const fallbackPhone = !isInputEmail ? normalizePhoneNumber(emailOrPhone.trim()) : cleanPhone;

      // Deterministic user ID generation for in-app session (never reuse stale auth.currentUser.uid on new registration)
      const seed = cleanEmail || fallbackPhone || 'user';
      const generatedUid = 'usr_' + Math.abs(seed.split('').reduce((acc, char) => (acc << 5) - acc + char.charCodeAt(0), 0)).toString(36) + '_' + Date.now().toString(36).slice(-6);
      const targetUid = isRegister ? generatedUid : (auth.currentUser?.uid || generatedUid);

      const usersRef = collection(db, 'users');

      // ----------------------------------------------------------------------
      // CASE 1: ĐĂNG KÝ TÀI KHOẢN MỚI (isRegister === true)
      // ----------------------------------------------------------------------
      const vi = isViLang();
      if (isRegister) {
        if (!cleanEmail || !RFC_EMAIL_REGEX.test(cleanEmail)) {
          return {
            success: false,
            message: vi
              ? 'Định dạng Email không hợp lệ (ví dụ: name@domain.com).'
              : 'Invalid email format (e.g. name@domain.com).',
          };
        }

        const cleanName = (displayName || '').trim();
        if (cleanName.length > 150) {
          return {
            success: false,
            message: vi
              ? 'Họ và tên không được vượt quá 150 ký tự.'
              : 'Full name cannot exceed 150 characters.',
          };
        }

        const phoneValidation = validateOptionalPhoneNumber(rawPhone);
        if (!phoneValidation.valid) {
          return {
            success: false,
            message: vi ? phoneValidation.errorVi : phoneValidation.errorEn,
          };
        }

        if (!password || password.trim().length < 6) {
          return {
            success: false,
            message: vi
              ? 'Vui lòng thiết lập mật khẩu tối thiểu 6 ký tự để bảo vệ tài khoản.'
              : 'Password must be at least 6 characters.',
          };
        }

        const normalizedCleanPhone = phoneValidation.normalized;

        // 1. Kiểm tra trùng Email
        const qEmail = query(usersRef, where('email', '==', cleanEmail));
        const snapEmail = await getDocs(qEmail);
        const realEmailExists = snapEmail.docs.some((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
        if (realEmailExists) {
          return {
            success: false,
            message: vi
              ? 'Email này đã được đăng ký tài khoản. Vui lòng nhập Email khác hoặc chuyển sang tab Đăng nhập.'
              : 'This email is already registered. Please use another email or sign in.',
          };
        }

        // 2. Kiểm tra trùng Số điện thoại đã chuẩn hóa (trên Firestore normalizedPhone/phone và cache)
        if (normalizedCleanPhone) {
          let phoneExists = getKnownRegisteredPhones().has(normalizedCleanPhone);
          if (!phoneExists) {
            const [snapNorm, snapPhone, snapAll] = await Promise.all([
              getDocs(query(usersRef, where('normalizedPhone', '==', normalizedCleanPhone))),
              getDocs(query(usersRef, where('phone', '==', normalizedCleanPhone))),
              getDocs(usersRef),
            ]);
            const matchedInDocs = [...snapNorm.docs, ...snapPhone.docs, ...snapAll.docs].some((docSnap) => {
              const docData = docSnap.data() as any;
              if (isLegacyTestOrDemoUserDoc(docSnap.id, docData)) return false;
              const storedNorm = normalizePhoneNumber(String(docData?.normalizedPhone || docData?.phone || ''));
              if (storedNorm) rememberRegisteredPhone(storedNorm);
              return storedNorm === normalizedCleanPhone;
            });
            phoneExists = matchedInDocs;
          }
          if (phoneExists) {
            return {
              success: false,
              message: vi
                ? 'ERR-AUTH-02: Số điện thoại này đã được sử dụng cho tài khoản khác. Vui lòng nhập số điện thoại khác.'
                : 'ERR-AUTH-02: This phone number is already used by another account.',
            };
          }
        }

        // Hash mật khẩu an toàn
        const passwordHash = await hashStringSHA256(password.trim(), 'tripmate_auth_pwd');

        // Tạo tài khoản mới hợp lệ
        const finalName = cleanName || cleanEmail.split('@')[0];
        const cleanCustomAvatar = customAvatar && customAvatar.trim().length <= 60000 ? customAvatar.trim() : '';
        const finalAvatar = cleanCustomAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(finalName)}`;

        const profile: UserProfile = {
          id: targetUid,
          displayName: finalName,
          email: cleanEmail,
          phone: normalizedCleanPhone,
          normalizedPhone: normalizedCleanPhone,
          avatar: finalAvatar,
          passwordHash,
          createdAt: new Date().toISOString(),
        };

        await setDoc(doc(db, 'users', targetUid), profile);
        if (normalizedCleanPhone) rememberRegisteredPhone(normalizedCleanPhone);
        setUserProfile(profile);
        localStorage.setItem('tripmate_user_profile', JSON.stringify(profile));
        setIsAuthModalOpen(false);
        return { success: true };
      }

      // ----------------------------------------------------------------------
      // CASE 2: ĐĂNG NHẬP (isRegister === false hoặc undefined)
      // ----------------------------------------------------------------------
      let existingUserDoc: any = null;

      // Tìm theo Email
      if (cleanEmail) {
        const qEmail = query(usersRef, where('email', '==', cleanEmail));
        const snapEmail = await getDocs(qEmail);
        existingUserDoc = snapEmail.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data())) || null;
      }

      // Tìm theo Số điện thoại nếu chưa tìm thấy bằng Email
      if (!existingUserDoc && fallbackPhone) {
        const [snapNorm, snapPhone] = await Promise.all([
          getDocs(query(usersRef, where('normalizedPhone', '==', fallbackPhone))),
          getDocs(query(usersRef, where('phone', '==', fallbackPhone))),
        ]);
        const realNorm = snapNorm.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
        const realPhone = snapPhone.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
        if (realNorm) {
          existingUserDoc = realNorm;
        } else if (realPhone) {
          existingUserDoc = realPhone;
        } else {
          const allUsersSnap = await getDocs(usersRef);
          existingUserDoc =
            allUsersSnap.docs.find((docSnap) => {
              const docData = docSnap.data() as any;
              if (isLegacyTestOrDemoUserDoc(docSnap.id, docData)) return false;
              const storedPhone = docData?.normalizedPhone || docData?.phone;
              return storedPhone ? normalizePhoneNumber(String(storedPhone)) === fallbackPhone : false;
            }) || null;
        }
      }

      // Nếu không tìm thấy tài khoản đã đăng ký
      if (!existingUserDoc) {
        return {
          success: false,
          message: vi
            ? 'Tài khoản không tồn tại trong hệ thống. Vui lòng kiểm tra lại Email / Số điện thoại hoặc chuyển sang tab Đăng ký.'
            : 'Account does not exist in the system. Please check your Email / Phone or switch to Sign Up.',
        };
      }

      const data = existingUserDoc.data() as UserProfile;

      // Xác thực mật khẩu: bắt buộc nhập và khớp passwordHash
      if (!password || !password.trim()) {
        return {
          success: false,
          message: vi
            ? 'Vui lòng nhập mật khẩu tài khoản để đăng nhập.'
            : 'Please enter your account password to sign in.',
        };
      }

      if (data.passwordHash) {
        const inputHash = await hashStringSHA256(password.trim(), 'tripmate_auth_pwd');
        if (data.passwordHash !== inputHash && data.passwordHash !== password.trim()) {
          return {
            success: false,
            message: vi
              ? 'Mật khẩu đăng nhập không chính xác. Vui lòng thử lại.'
              : 'Incorrect password. Please try again.',
          };
        }
      } else {
        // Tài khoản chưa thiết lập mật khẩu cục bộ: lưu mật khẩu mới từ lần đăng nhập này
        const newHash = await hashStringSHA256(password.trim(), 'tripmate_auth_pwd');
        await updateDoc(doc(db, 'users', existingUserDoc.id), { passwordHash: newHash });
      }

      // Đăng nhập thành công với tài khoản đã tìm thấy
      const profile: UserProfile = {
        ...data,
        id: existingUserDoc.id,
      };

      setUserProfile(profile);
      localStorage.setItem('tripmate_user_profile', JSON.stringify(profile));
      setIsAuthModalOpen(false);
      return { success: true };

    } catch (err: any) {
      console.error('Email/Phone login error:', err);
      return {
        success: false,
        message: err?.message || (isViLang() ? 'Lỗi xử lý xác thực.' : 'Authentication error.'),
      };
    }
  };

  // Find an existing registered account in Firestore users collection for Password Reset (NEVER auto-create)
  const findAccountForReset = async (
    identifier: string
  ): Promise<{ success: boolean; account?: UserProfile; message?: string }> => {
    const vi = isViLang();
    const rawTrimmed = identifier.trim();
    if (!rawTrimmed) {
      return {
        success: false,
        message: vi
          ? 'Vui lòng nhập Email hoặc Số điện thoại đã đăng ký.'
          : 'Please enter your registered Email or Phone number.',
      };
    }

    try {
      const usersRef = collection(db, 'users');
      let foundDoc: any = null;

      if (rawTrimmed.includes('@')) {
        const cleanEmail = rawTrimmed.toLowerCase();
        if (!RFC_EMAIL_REGEX.test(cleanEmail)) {
          return {
            success: false,
            message: vi
              ? 'Định dạng Email không hợp lệ (ví dụ: name@domain.com).'
              : 'Invalid email format (e.g. name@domain.com).',
          };
        }
        const qEmail = query(usersRef, where('email', '==', cleanEmail));
        const snapEmail = await getDocs(qEmail);
        foundDoc = snapEmail.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data())) || null;
      } else {
        const compactPhone = normalizePhoneNumber(rawTrimmed);
        const [snapNorm, snapPhone] = await Promise.all([
          getDocs(query(usersRef, where('normalizedPhone', '==', compactPhone || rawTrimmed))),
          getDocs(query(usersRef, where('phone', '==', compactPhone || rawTrimmed))),
        ]);
        const realNorm = snapNorm.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
        const realPhone = snapPhone.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
        if (realNorm) {
          foundDoc = realNorm;
        } else if (realPhone) {
          foundDoc = realPhone;
        } else if (compactPhone) {
          const allUsersSnap = await getDocs(usersRef);
          foundDoc =
            allUsersSnap.docs.find((docSnap) => {
              const docData = docSnap.data() as any;
              if (isLegacyTestOrDemoUserDoc(docSnap.id, docData)) return false;
              const storedPhone = docData?.normalizedPhone || docData?.phone;
              return storedPhone ? normalizePhoneNumber(String(storedPhone)) === compactPhone : false;
            }) || null;
        }
      }

      if (!foundDoc) {
        return {
          success: false,
          message: vi
            ? 'Tài khoản không tồn tại trong hệ thống. Vui lòng kiểm tra lại Email / Số điện thoại hoặc đăng ký tài khoản mới.'
            : 'Account does not exist in the system. Please check your Email / Phone or sign up.',
        };
      }

      const accountData = {
        id: foundDoc.id,
        ...(foundDoc.data() as Omit<UserProfile, 'id'>),
      };

      return {
        success: true,
        account: accountData,
      };
    } catch (err: any) {
      console.error('Find account for reset error:', err);
      handleFirestoreError(err, OperationType.GET, 'users');
      return {
        success: false,
        message: vi
          ? 'Không thể kiểm tra tài khoản lúc này. Vui lòng thử lại.'
          : 'Unable to verify account right now. Please try again.',
      };
    }
  };

  // Reset password for a verified existing user ID in Firestore
  const resetAccountPassword = async (
    userId: string,
    newPassword: string
  ): Promise<{ success: boolean; message?: string }> => {
    const vi = isViLang();
    const cleanNew = newPassword.trim();
    if (cleanNew.length < 6) {
      return {
        success: false,
        message: vi
          ? 'Mật khẩu mới phải có tối thiểu 6 ký tự.'
          : 'New password must be at least 6 characters.',
      };
    }
    if (cleanNew.length > 64) {
      return {
        success: false,
        message: vi
          ? 'Mật khẩu mới không được vượt quá 64 ký tự.'
          : 'New password cannot exceed 64 characters.',
      };
    }

    try {
      const userRef = doc(db, 'users', userId);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        return {
          success: false,
          message: vi
            ? 'Tài khoản không tồn tại trong hệ thống.'
            : 'Account does not exist in the system.',
        };
      }

      const passwordHash = await hashStringSHA256(cleanNew, 'tripmate_auth_pwd');
      await updateDoc(userRef, { passwordHash });

      // If resetting the currently logged-in user, keep local profile in sync
      if (userProfile && userProfile.id === userId) {
        const updatedProfile: UserProfile = {
          ...userProfile,
          passwordHash,
        };
        setUserProfile(updatedProfile);
        localStorage.setItem('tripmate_user_profile', JSON.stringify(updatedProfile));
      }

      return { success: true };
    } catch (err: any) {
      console.error('Reset password error:', err);
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
      return {
        success: false,
        message:
          err?.message ||
          (vi ? 'Không thể đặt lại mật khẩu. Vui lòng thử lại.' : 'Unable to reset password. Please try again.'),
      };
    }
  };

  // Change password for currently logged-in user
  const changePassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; message?: string }> => {
    const vi = isViLang();
    if (!userProfile) {
      return {
        success: false,
        message: vi
          ? 'Bạn cần đăng nhập để thực hiện đổi mật khẩu.'
          : 'You must sign in to change your password.',
      };
    }

    const cleanCurrent = currentPassword.trim();
    const cleanNew = newPassword.trim();

    if (cleanNew.length < 6) {
      return {
        success: false,
        message: vi
          ? 'Mật khẩu mới phải có tối thiểu 6 ký tự.'
          : 'New password must be at least 6 characters.',
      };
    }
    if (cleanNew.length > 64) {
      return {
        success: false,
        message: vi
          ? 'Mật khẩu mới không được vượt quá 64 ký tự.'
          : 'New password cannot exceed 64 characters.',
      };
    }

    try {
      const userRef = doc(db, 'users', userProfile.id);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        return {
          success: false,
          message: vi
            ? 'Tài khoản không tồn tại trong hệ thống.'
            : 'Account does not exist in the system.',
        };
      }

      const userData = userSnap.data() as UserProfile;

      if (userData.passwordHash) {
        if (!cleanCurrent) {
          return {
            success: false,
            message: vi ? 'Vui lòng nhập mật khẩu hiện tại.' : 'Please enter your current password.',
          };
        }
        const currentHash = await hashStringSHA256(cleanCurrent, 'tripmate_auth_pwd');
        if (userData.passwordHash !== currentHash && userData.passwordHash !== cleanCurrent) {
          return {
            success: false,
            message: vi ? 'Mật khẩu hiện tại không chính xác.' : 'Current password is incorrect.',
          };
        }
      }

      const newHash = await hashStringSHA256(cleanNew, 'tripmate_auth_pwd');
      if (userData.passwordHash && (userData.passwordHash === newHash || cleanCurrent === cleanNew)) {
        return {
          success: false,
          message: vi
            ? 'Mật khẩu mới phải khác mật khẩu hiện tại.'
            : 'New password must differ from current password.',
        };
      }

      await updateDoc(userRef, { passwordHash: newHash });

      const updatedProfile: UserProfile = {
        ...userProfile,
        ...userData,
        id: userProfile.id,
        passwordHash: newHash,
      };
      setUserProfile(updatedProfile);
      localStorage.setItem('tripmate_user_profile', JSON.stringify(updatedProfile));

      return { success: true };
    } catch (err: any) {
      console.error('Change password error:', err);
      handleFirestoreError(err, OperationType.UPDATE, `users/${userProfile.id}`);
      return {
        success: false,
        message:
          err?.message ||
          (vi
            ? 'Không thể đổi mật khẩu lúc này. Vui lòng thử lại.'
            : 'Unable to change password right now. Please try again.'),
      };
    }
  };

  // Update logged-in user's avatar & propagate sync event to trips (banner + expenses)
  const updateUserAvatar = async (
    avatarUrl: string
  ): Promise<{ success: boolean; message?: string }> => {
    const vi = isViLang();
    if (!userProfile) {
      return {
        success: false,
        message: vi ? 'Bạn cần đăng nhập để cập nhật ảnh đại diện.' : 'Please sign in to update your avatar.',
      };
    }

    const cleanAvatar = (avatarUrl || '').trim();
    if (!cleanAvatar) {
      return {
        success: false,
        message: vi ? 'Ảnh đại diện không hợp lệ.' : 'Invalid avatar image.',
      };
    }
    if (cleanAvatar.length > 60000) {
      return {
        success: false,
        message: vi
          ? 'Ảnh quá lớn, vui lòng chọn ảnh có dung lượng nhỏ hơn.'
          : 'Image is too large, please choose a smaller image.',
      };
    }

    try {
      const userRef = doc(db, 'users', userProfile.id);
      await updateDoc(userRef, { avatar: cleanAvatar });

      const updatedProfile: UserProfile = {
        ...userProfile,
        avatar: cleanAvatar,
      };
      setUserProfile(updatedProfile);
      localStorage.setItem('tripmate_user_profile', JSON.stringify(updatedProfile));

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('tripmate_user_avatar_updated', {
            detail: { userId: userProfile.id, avatar: cleanAvatar, userProfile: updatedProfile },
          })
        );
      }

      return { success: true };
    } catch (err: any) {
      console.error('Update avatar error:', err);
      handleFirestoreError(err, OperationType.UPDATE, `users/${userProfile.id}`);
      return {
        success: false,
        message: err?.message || (vi ? 'Không thể lưu ảnh đại diện. Vui lòng thử lại.' : 'Unable to save avatar.'),
      };
    }
  };

  const logout = async () => {
    try {
      await firebaseSignOut(auth);
      setUserProfile(null);
      localStorage.removeItem('tripmate_user_profile');
      localStorage.removeItem('tripmate_trips');
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  // Search registered user by email or phone
  const searchRegisteredUser = async (searchVal: string): Promise<UserProfile | null> => {
    const val = searchVal.trim().toLowerCase();
    if (!val) return null;

    try {
      const usersRef = collection(db, 'users');
      // 1. Search by email
      const qEmail = query(usersRef, where('email', '==', val));
      const snapEmail = await getDocs(qEmail);
      const emailMatch = snapEmail.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
      if (emailMatch) {
        return { id: emailMatch.id, ...(emailMatch.data() as Omit<UserProfile, 'id'>) };
      }

      // 2. Search by normalizedPhone / phone
      const normalizedSearchPhone = normalizePhoneNumber(val);
      const [snapNorm, snapPhone] = await Promise.all([
        getDocs(query(usersRef, where('normalizedPhone', '==', normalizedSearchPhone || val))),
        getDocs(query(usersRef, where('phone', '==', normalizedSearchPhone || val))),
      ]);
      const normMatch = snapNorm.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
      if (normMatch) {
        return { id: normMatch.id, ...(normMatch.data() as Omit<UserProfile, 'id'>) };
      }
      const phoneMatch = snapPhone.docs.find((d) => !isLegacyTestOrDemoUserDoc(d.id, d.data()));
      if (phoneMatch) {
        return { id: phoneMatch.id, ...(phoneMatch.data() as Omit<UserProfile, 'id'>) };
      }
    } catch (err) {
      console.warn('User search error:', err);
    }
    return null;
  };

  // Accept or decline trip invitation
  const respondToInvitation = async (invitationId: string, accept: boolean, tripId: string) => {
    try {
      const invRef = doc(db, 'invitations', invitationId);
      const existingInv = invitations.find((i) => i.id === invitationId);
      const newStatus = accept ? 'accepted' : 'declined';
      await updateDoc(invRef, {
        status: newStatus,
        respondedAt: new Date().toISOString(),
      });

      // Update local state immediately
      setInvitations((prev) =>
        prev.map((i) => (i.id === invitationId ? { ...i, status: newStatus } : i))
      );

      // Sync directly into the trip in Firestore
      let acceptedTripSnapshot: any = null;
      let declineNotificationSnapshot: any = null;
      if (accept && userProfile) {
        try {
          const tripRef = doc(db, 'trips', tripId);
          const tripSnap = await getDoc(tripRef);
          if (tripSnap.exists()) {
            const tripData = tripSnap.data() as any;
            const existingMembers: any[] = Array.isArray(tripData.members) ? tripData.members : [];
            const updatedMembers = applyAcceptedInvitationToMembers(existingMembers, userProfile, invitationId);
            const memberUids = Array.from(new Set([...(tripData.memberUids || []), userProfile.id]));
            await updateDoc(tripRef, {
              members: updatedMembers,
              memberUids,
            });
            acceptedTripSnapshot = {
              id: tripId,
              ...tripData,
              members: updatedMembers,
              memberUids,
            };
          }
        } catch (tripSyncErr) {
          console.warn('Error updating trip members on accept:', tripSyncErr);
        }
      } else if (!accept) {
        try {
          let fallbackInviteeName = (existingInv as any)?.inviteeName || existingInv?.inviteeEmail;
          if (!fallbackInviteeName) {
            const invSnap = await getDoc(invRef);
            if (invSnap.exists()) {
              const invData = invSnap.data() as any;
              fallbackInviteeName = invData.inviteeName || invData.inviteeEmail;
            }
          }
          const tripRef = doc(db, 'trips', tripId);
          const tripSnap = await getDoc(tripRef);
          if (tripSnap.exists()) {
            const tripData = tripSnap.data() as any;
            const { members, notifications, declineNotification } = applyDeclinedInvitationToTripData(
              tripData,
              userProfile,
              invitationId,
              fallbackInviteeName
            );
            declineNotificationSnapshot = declineNotification;
            await updateDoc(tripRef, {
              members,
              notifications,
            });
          }
        } catch (declineSyncErr) {
          console.warn('Error notifying participating members on decline:', declineSyncErr);
        }
      }

      if (!accept) {
        await deleteDoc(invRef);
        setInvitations((prev) => prev.filter((i) => i.id !== invitationId));
      }

      // Trigger event or callback for trip synchronization
      window.dispatchEvent(
        new CustomEvent('tripmate_invitation_responded', {
          detail: {
            invitationId,
            tripId,
            accept,
            userProfile,
            updatedTrip: acceptedTripSnapshot,
            declineNotification: declineNotificationSnapshot,
          },
        })
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `invitations/${invitationId}`);
    }
  };

  const markUserNotificationsRead = async (notificationIds: string[]) => {
    const cleanIds = Array.from(new Set(notificationIds.filter(Boolean)));
    if (cleanIds.length === 0) return;
    const readAt = new Date().toISOString();
    setUserNotifications((prev) =>
      prev.map((n) => (cleanIds.includes(n.id) ? { ...n, status: 'read', readAt } : n))
    );
    await Promise.all(
      cleanIds.map((nid) =>
        updateDoc(doc(db, 'user_notifications', nid), {
          status: 'read',
          readAt,
        }).catch((err) => console.warn('Failed marking user notification read:', err))
      )
    );
  };

  const deleteUserNotifications = async (notificationIds: string[]) => {
    const cleanIds = Array.from(new Set(notificationIds.filter(Boolean)));
    if (cleanIds.length === 0) return;
    setUserNotifications((prev) => prev.filter((n) => !cleanIds.includes(n.id)));
    await Promise.all(
      cleanIds.map((nid) =>
        deleteDoc(doc(db, 'user_notifications', nid)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, `user_notifications/${nid}`)
        )
      )
    );
  };

  const deleteInvitations = async (invitationIds: string[]) => {
    const cleanIds = Array.from(new Set(invitationIds.filter(Boolean)));
    if (cleanIds.length === 0) return;
    setInvitations((prev) => prev.filter((i) => !cleanIds.includes(i.id)));
    await Promise.all(
      cleanIds.map((invId) =>
        deleteDoc(doc(db, 'invitations', invId)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, `invitations/${invId}`)
        )
      )
    );
  };

  const unreadInvitationsCount = invitations.filter((i) => i.status === 'pending').length;

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        isLoading,
        inAppBrowserInfo,
        googleAuthError,
        clearGoogleAuthError,
        loginWithGoogle,
        loginWithEmailAndPhone,
        updateUserAvatar,
        changePassword,
        findAccountForReset,
        resetAccountPassword,
        logout,
        invitations,
        unreadInvitationsCount,
        respondToInvitation,
        userNotifications,
        markUserNotificationsRead,
        deleteUserNotifications,
        deleteInvitations,
        searchRegisteredUser,
        isAuthModalOpen,
        setIsAuthModalOpen,
        authModalView,
        setAuthModalView,
        openAuthModal,
        isNotificationsModalOpen,
        setIsNotificationsModalOpen,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
