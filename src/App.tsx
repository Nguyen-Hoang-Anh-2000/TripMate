import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Trip, ActivityItem, Expense, PackingItem, TravelDocument, SavedPlace, TripMember, CategoryType } from './types';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { Navbar } from './components/Navbar';
import { ThemeEmptyScene } from './components/ThemeIllustrations';
import { ItineraryView } from './components/ItineraryView';
import { InteractiveMapView } from './components/InteractiveMapView';
import { SavedPlacesView } from './components/SavedPlacesView';
import { ExpenseSplitterView } from './components/ExpenseSplitterView';
import { PackingListView } from './components/PackingListView';
import { TravelVaultView } from './components/TravelVaultView';
import { SwipeableTabBar } from './components/SwipeableTabBar';
import { AIItineraryModal } from './components/AIItineraryModal';
import { AIAssistantChat } from './components/AIAssistantChat';
import { NewTripModal } from './components/NewTripModal';
import { EditTripModal } from './components/EditTripModal';
import { TravelHandbookModal } from './components/TravelHandbookModal';
import { AuthModal } from './components/AuthModal';
import { NotificationsModal } from './components/NotificationsModal';
import { AuthScreen } from './components/AuthScreen';
import { formatMoney } from './utils/formatCurrency';
import { getLocalDateString, parseLocalDateInput } from './utils/dateUtils';
import { collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, getDoc, getDocs, query, where, limit, deleteField } from 'firebase/firestore';
import { db, stripUndefinedDeep, handleFirestoreError, OperationType } from './firebase';
import { computeTripDeletionSummary, buildTripDeletionNotifications } from './utils/tripSettlementUtils';
import { buildDefaultAvatar, syncUserAvatarIntoTrips } from './utils/avatarSyncUtils';
import {
  filterTripsForUser,
  getUserTripsCacheKey,
  applyAcceptedInvitationToMembers,
  generateTripShareCode,
  parseTripShareParams,
  canJoinTripWithShareCode,
} from './utils/tripAccessUtils';
import { sanitizeTripLegacyTypos } from './utils/packingSanitizerUtils';
import {
  getUserSavedPlacesCacheKey,
  sanitizeSavedPlaceForFirestore,
  mergeSavedPlacesWithRemote,
  mergeSavedPlaceSources,
  mergeAccessibleTripSavedPlaces,
  findDuplicatePlaceByAddress,
  isDuplicateSystemPlace,
} from './utils/savedPlacesPersistence';
import {
  idbGet,
  idbSet,
  loadActiveTripIdForUser,
  saveActiveTripIdForUser,
  loadActiveTabForUser,
  saveActiveTabForUser,
  stripHeavyImagesForLocalStorageFallback,
  mergeTripListsPreservingOrder,
} from './utils/persistentCache';
import { ShareTripLinkModal } from './components/ShareTripLinkModal';
import { JoinTripByLinkModal } from './components/JoinTripByLinkModal';

import { 
  Calendar, MapPin, DollarSign, Users, Compass, 
  Map as MapIcon, BookmarkCheck, CreditCard, CheckSquare, ShieldCheck, Sparkles, Plus,
  Edit3, Trash2, Printer, Wifi, WifiOff, MoreHorizontal, ChevronRight, X,
  Wallet, Receipt, Link2
} from 'lucide-react';
import { RealtimeWeatherBadge } from './components/RealtimeWeatherBadge';

type TabType = 'itinerary' | 'expenses' | 'map' | 'places' | 'vault' | 'packing';

function AppContent() {
  const { lang, t, isVi } = useLanguage();
  const { theme } = useTheme();
  const [heroBannerFailed, setHeroBannerFailed] = useState(false);
  const { 
    currentUser,
    userProfile, 
    isLoading,
    isAuthModalOpen, 
    setIsAuthModalOpen, 
    isNotificationsModalOpen, 
    setIsNotificationsModalOpen 
  } = useAuth();

  useEffect(() => {
    setHeroBannerFailed(false);
  }, [theme.id, theme.bannerImage]);

  const getStoredIdSet = (storageKey: string): Set<string> => {
    try {
      const raw = localStorage.getItem(storageKey);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []);
    } catch {
      return new Set<string>();
    }
  };

  const persistIdSet = (storageKey: string, idSet: Set<string>) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(Array.from(idSet).slice(-100)));
    } catch {}
  };

  const deletedTripIdsRef = React.useRef<Set<string>>(getStoredIdSet('tripmate_deleted_trip_ids'));
  const pendingTripSyncIdsRef = React.useRef<Set<string>>(getStoredIdSet('tripmate_pending_trip_ids'));
  const deletedPlaceIdsRef = React.useRef<Set<string>>(getStoredIdSet('tripmate_deleted_place_ids'));
  const pendingPlaceSyncIdsRef = React.useRef<Set<string>>(getStoredIdSet('tripmate_pending_place_ids'));

  const loadCachedTripsForUser = (
    targetUser: typeof userProfile,
    deletedIds: Set<string> = deletedTripIdsRef.current
  ): Trip[] => {
    const cacheKey = getUserTripsCacheKey(targetUser?.id);
    if (!targetUser || !cacheKey) return [];
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          let cacheChanged = false;
          const sanitizedList = parsed
            .filter((t: Trip) => t && t.id && !deletedIds.has(t.id))
            .map((t: Trip) => {
              const res = sanitizeTripLegacyTypos(t);
              if (res.changed) cacheChanged = true;
              return res.trip;
            });
          if (cacheChanged) {
            try {
              localStorage.setItem(cacheKey, JSON.stringify(sanitizedList));
            } catch {}
          }
          return filterTripsForUser(sanitizedList, targetUser);
        }
      }
    } catch (e) {
      console.warn('Failed parsing cached user trips:', e);
    }
    return [];
  };

  const saveCachedTripsForUser = (userId: string | undefined | null, nextTrips: Trip[]) => {
    const cacheKey = getUserTripsCacheKey(userId);
    if (!cacheKey || !userId) return;
    // Always mirror full trips (including images) into IndexedDB (no 5MB limit)
    idbSet(`trips_${userId}`, nextTrips).catch(() => {});
    try {
      localStorage.setItem(cacheKey, JSON.stringify(nextTrips));
    } catch {
      // Fallback: strip large base64 images from localStorage copy only so metadata/edits & savedPlaces never fail quota
      try {
        const lightweight = stripHeavyImagesForLocalStorageFallback(nextTrips);
        localStorage.setItem(cacheKey, JSON.stringify(lightweight));
      } catch (e2) {
        console.warn('Error saving trips to localStorage:', e2);
      }
    }
  };

  const loadCachedSavedPlacesForUser = (
    userId: string | undefined | null,
    deletedIds: Set<string> = deletedPlaceIdsRef.current
  ): SavedPlace[] => {
    const cacheKey = getUserSavedPlacesCacheKey(userId);
    if (!cacheKey) return [];
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          return parsed.filter((p: SavedPlace) => p && p.id && !deletedIds.has(p.id));
        }
      }
    } catch (e) {
      console.warn('Failed parsing cached saved places:', e);
    }
    return [];
  };

  const saveCachedSavedPlacesForUser = (userId: string | undefined | null, nextPlaces: SavedPlace[]) => {
    const cacheKey = getUserSavedPlacesCacheKey(userId);
    if (!cacheKey || !userId) return;
    idbSet(`saved_places_${userId}`, nextPlaces).catch(() => {});
    try {
      localStorage.setItem(cacheKey, JSON.stringify(nextPlaces));
    } catch (e) {
      console.warn('Error saving saved places to localStorage:', e);
    }
  };

  const [trips, setTrips] = useState<Trip[]>(() => loadCachedTripsForUser(userProfile));
  const tripsRef = React.useRef<Trip[]>(trips);
  tripsRef.current = trips;
  const [activeTripId, setActiveTripId] = useState<string>(() => {
    const initial = loadCachedTripsForUser(userProfile);
    const storedId = loadActiveTripIdForUser(userProfile?.id);
    if (storedId && initial.some((t) => t.id === storedId)) return storedId;
    return initial[0]?.id || '';
  });
  const [activeTab, setActiveTab] = useState<TabType>(() => loadActiveTabForUser(userProfile?.id));
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>(() =>
    loadCachedSavedPlacesForUser(userProfile?.id)
  );
  const savedPlacesRef = React.useRef<SavedPlace[]>(savedPlaces);
  savedPlacesRef.current = savedPlaces;

  const effectiveSavedPlaces = React.useMemo(
    () =>
      mergeAccessibleTripSavedPlaces({
        userPlaces: savedPlaces,
        trips,
        localDeletedPlaceIds: deletedPlaceIdsRef.current,
        pendingSyncIds: pendingPlaceSyncIdsRef.current,
      }),
    [savedPlaces, trips]
  );
  const effectiveSavedPlacesRef = React.useRef<SavedPlace[]>(effectiveSavedPlaces);
  effectiveSavedPlacesRef.current = effectiveSavedPlaces;

  const selectActiveTrip = (nextTripId: string) => {
    setActiveTripId(nextTripId);
    if (nextTripId && userProfile?.id) {
      saveActiveTripIdForUser(userProfile.id, nextTripId);
    }
  };

  const selectActiveTab = (nextTab: TabType) => {
    setActiveTab(nextTab);
    if (userProfile?.id) {
      saveActiveTabForUser(userProfile.id, nextTab);
    }
  };

  // Modals & Panels
  const [isNewTripModalOpen, setIsNewTripModalOpen] = useState(false);
  const [isEditTripModalOpen, setIsEditTripModalOpen] = useState(false);
  const [isAIModalOpen, setIsAIModalOpen] = useState(false);
  const [aiTargetTrip, setAiTargetTrip] = useState<Trip | null>(null);
  const [isAiChatOpen, setIsAiChatOpen] = useState(false);
  const [isAiPackingLoading, setIsAiPackingLoading] = useState(false);
  const [isHandbookModalOpen, setIsHandbookModalOpen] = useState(false);
  const [isTripActionMenuOpen, setIsTripActionMenuOpen] = useState(false);
  const [isDesktopTripMenuOpen, setIsDesktopTripMenuOpen] = useState(false);
  const desktopTripMenuRef = React.useRef<HTMLDivElement>(null);
  const [isDeleteTripConfirmOpen, setIsDeleteTripConfirmOpen] = useState(false);
  const [tripPendingDelete, setTripPendingDelete] = useState<Trip | null>(null);
  const [isDeletingTrip, setIsDeletingTrip] = useState(false);
  const [confirmExpenseSettlementAck, setConfirmExpenseSettlementAck] = useState(false);
  const [appNotice, setAppNotice] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [showOnlineToast, setShowOnlineToast] = useState<boolean>(false);

  useEffect(() => {
    const handleOutsideMenu = (e: MouseEvent) => {
      if (desktopTripMenuRef.current && !desktopTripMenuRef.current.contains(e.target as Node)) {
        setIsDesktopTripMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideMenu);
    return () => document.removeEventListener('mousedown', handleOutsideMenu);
  }, []);
  const [invitationToast, setInvitationToast] = useState<string | null>(null);
  const [isQuickAddFabOpen, setIsQuickAddFabOpen] = useState(false);
  const [quickAddActivitySeq, setQuickAddActivitySeq] = useState(0);
  const [expenseQuickAction, setExpenseQuickAction] = useState<{ type: 'add-expense' | 'scan-receipt'; seq: number } | null>(null);
  const [isShareLinkModalOpen, setIsShareLinkModalOpen] = useState(false);
  const [joinLinkState, setJoinLinkState] = useState<{
    isOpen: boolean;
    trip: Trip | null;
    code: string;
    error: string | null;
    isJoining: boolean;
  }>({
    isOpen: false,
    trip: null,
    code: '',
    error: null,
    isJoining: false,
  });

  const appNoticeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const invitationToastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const onlineToastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (appNoticeTimerRef.current) clearTimeout(appNoticeTimerRef.current);
      if (invitationToastTimerRef.current) clearTimeout(invitationToastTimerRef.current);
      if (onlineToastTimerRef.current) clearTimeout(onlineToastTimerRef.current);
    };
  }, []);

  const showAppNotice = (msg: string, durationMs: number = 4000) => {
    if (appNoticeTimerRef.current) clearTimeout(appNoticeTimerRef.current);
    setAppNotice(msg);
    appNoticeTimerRef.current = setTimeout(() => {
      setAppNotice(null);
      appNoticeTimerRef.current = null;
    }, durationMs);
  };

  const showInvitationToast = (msg: string, durationMs: number = 5000) => {
    if (invitationToastTimerRef.current) clearTimeout(invitationToastTimerRef.current);
    setInvitationToast(msg);
    invitationToastTimerRef.current = setTimeout(() => {
      setInvitationToast(null);
      invitationToastTimerRef.current = null;
    }, durationMs);
  };

  // Capture ?joinTrip=...&code=... URL params immediately (persisting across login if unauthenticated)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const parsed = parseTripShareParams(window.location.search);
    if (parsed) {
      try {
        sessionStorage.setItem('tripmate_pending_share_join', JSON.stringify(parsed));
      } catch {}
    }
  }, []);

  // Resolve pending Share Link invitation once userProfile is signed in
  useEffect(() => {
    if (!userProfile?.id || typeof window === 'undefined') return;

    const cleanShareUrl = () => {
      try {
        sessionStorage.removeItem('tripmate_pending_share_join');
        const url = new URL(window.location.href);
        if (url.searchParams.has('joinTrip') || url.searchParams.has('code')) {
          url.searchParams.delete('joinTrip');
          url.searchParams.delete('code');
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        }
      } catch {}
    };

    let pending: { tripId: string; code: string } | null = parseTripShareParams(window.location.search);
    if (!pending) {
      try {
        const raw = sessionStorage.getItem('tripmate_pending_share_join');
        if (raw) pending = JSON.parse(raw);
      } catch {}
    }
    if (!pending?.tripId || !pending?.code) return;

    let isCancelled = false;
    setJoinLinkState({
      isOpen: true,
      trip: null,
      code: pending.code,
      error: null,
      isJoining: false,
    });

    getDoc(doc(db, 'trips', pending.tripId))
      .then((snap) => {
        if (isCancelled) return;
        if (!snap.exists()) {
          cleanShareUrl();
          setJoinLinkState({
            isOpen: true,
            trip: null,
            code: '',
            error: isVi
              ? 'Chuyến đi này không còn tồn tại hoặc đã bị xóa.'
              : 'This trip no longer exists or has been deleted.',
            isJoining: false,
          });
          return;
        }
        const remoteTrip = { id: snap.id, ...(snap.data() as Omit<Trip, 'id'>) } as Trip;
        if (!canJoinTripWithShareCode(remoteTrip, pending!.code)) {
          cleanShareUrl();
          setJoinLinkState({
            isOpen: true,
            trip: null,
            code: '',
            error: isVi
              ? 'Liên kết mời đã hết hạn hoặc mã chia sẻ không hợp lệ.'
              : 'Invite link is invalid or has been rotated by the trip organizer.',
            isJoining: false,
          });
          return;
        }

        // If user is already an accepted member or creator, open the trip directly
        const alreadyAccepted =
          remoteTrip.creatorId === userProfile.id ||
          (Array.isArray(remoteTrip.members) &&
            remoteTrip.members.some(
              (m) =>
                (m.uid === userProfile.id ||
                  (m.email && m.email.toLowerCase() === userProfile.email.toLowerCase())) &&
                m.invitationStatus !== 'pending' &&
                m.invitationStatus !== 'declined'
            ));

        if (alreadyAccepted) {
          cleanShareUrl();
          setTrips((prev) => {
            const exists = prev.some((t) => t.id === remoteTrip.id);
            const next = exists ? prev : [remoteTrip, ...prev];
            saveCachedTripsForUser(userProfile.id, next);
            return next;
          });
          selectActiveTrip(remoteTrip.id);
          setJoinLinkState({ isOpen: false, trip: null, code: '', error: null, isJoining: false });
          showAppNotice(
            isVi ? `Đã mở chuyến đi "${remoteTrip.title}".` : `Opened trip "${remoteTrip.title}".`
          );
          return;
        }

        setJoinLinkState({
          isOpen: true,
          trip: remoteTrip,
          code: pending!.code,
          error: null,
          isJoining: false,
        });
      })
      .catch(() => {
        if (isCancelled) return;
        setJoinLinkState({
          isOpen: true,
          trip: null,
          code: '',
          error: isVi
            ? 'Không thể kiểm tra liên kết mời lúc này. Vui lòng thử lại.'
            : 'Unable to verify invite link right now. Please try again.',
          isJoining: false,
        });
      });

    return () => {
      isCancelled = true;
    };
  }, [userProfile?.id]);

  const handleConfirmJoinByShareLink = async () => {
    const targetTrip = joinLinkState.trip;
    if (!targetTrip || !userProfile || joinLinkState.isJoining) return;

    setJoinLinkState((prev) => ({ ...prev, isJoining: true }));
    try {
      const updatedMembers = applyAcceptedInvitationToMembers(targetTrip.members, userProfile);
      const nextMemberUids = Array.from(new Set([...(targetTrip.memberUids || []), userProfile.id]));
      const updatedTrip: Trip = stripUndefinedDeep({
        ...targetTrip,
        members: updatedMembers,
        memberUids: nextMemberUids,
        updatedAt: new Date().toISOString(),
      });

      await setDoc(doc(db, 'trips', updatedTrip.id), updatedTrip);

      setTrips((prev) => {
        const filtered = prev.filter((t) => t.id !== updatedTrip.id);
        const next = [updatedTrip, ...filtered];
        saveCachedTripsForUser(userProfile.id, next);
        return next;
      });
      selectActiveTrip(updatedTrip.id);

      try {
        sessionStorage.removeItem('tripmate_pending_share_join');
        const url = new URL(window.location.href);
        url.searchParams.delete('joinTrip');
        url.searchParams.delete('code');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      } catch {}

      setJoinLinkState({ isOpen: false, trip: null, code: '', error: null, isJoining: false });
      showInvitationToast(
        isVi
          ? `🎉 Bạn đã tham gia "${updatedTrip.title}" qua link chia sẻ! Tiền góp ban đầu là 0đ.`
          : `🎉 Joined "${updatedTrip.title}" via Share Link! Initial contribution is 0.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trips/${targetTrip.id}`);
      setJoinLinkState((prev) => ({
        ...prev,
        isJoining: false,
        error: isVi
          ? 'Không thể tham gia chuyến đi lúc này. Vui lòng thử lại.'
          : 'Failed to join trip right now. Please try again.',
      }));
    }
  };

  const handleCloseJoinLinkModal = () => {
    try {
      sessionStorage.removeItem('tripmate_pending_share_join');
      const url = new URL(window.location.href);
      if (url.searchParams.has('joinTrip') || url.searchParams.has('code')) {
        url.searchParams.delete('joinTrip');
        url.searchParams.delete('code');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {}
    setJoinLinkState({ isOpen: false, trip: null, code: '', error: null, isJoining: false });
  };

  // Clear & re-hydrate per-user trips, savedPlaces & active view immediately when authenticated user changes
  useEffect(() => {
    try {
      localStorage.removeItem('tripmate_trips');
    } catch {}
    if (!userProfile?.id) {
      setTrips([]);
      setActiveTripId('');
      setSavedPlaces([]);
      return;
    }
    const uid = userProfile.id;
    let isCancelled = false;

    const cachedForUser = loadCachedTripsForUser(userProfile, deletedTripIdsRef.current);
    setTrips(cachedForUser);

    const savedTripId = loadActiveTripIdForUser(uid);
    setActiveTripId((prev) => {
      if (prev && cachedForUser.some((t) => t.id === prev)) return prev;
      if (savedTripId && cachedForUser.some((t) => t.id === savedTripId)) return savedTripId;
      return cachedForUser[0]?.id || '';
    });

    const savedTab = loadActiveTabForUser(uid);
    setActiveTab(savedTab);

    const cachedPlacesForUser = loadCachedSavedPlacesForUser(uid, deletedPlaceIdsRef.current);
    setSavedPlaces(cachedPlacesForUser);

    // Flush any pending local writes that were interrupted by a reload
    if (pendingTripSyncIdsRef.current.size > 0) {
      cachedForUser.forEach((lt) => {
        if (pendingTripSyncIdsRef.current.has(lt.id)) {
          persistTripToFirestore(lt);
        }
      });
    }
    if (pendingPlaceSyncIdsRef.current.size > 0) {
      cachedPlacesForUser.forEach((lp) => {
        if (pendingPlaceSyncIdsRef.current.has(lp.id)) {
          persistSavedPlaceToFirestore(lp, uid);
        }
      });
    }

    // Async hydration from IndexedDB (unlimited storage for images/trips/places)
    idbGet<Trip[]>(`trips_${uid}`).then((idbTrips) => {
      if (isCancelled || !Array.isArray(idbTrips) || idbTrips.length === 0) return;
      const accessibleIdb = filterTripsForUser(
        idbTrips.filter((t) => t && t.id && !deletedTripIdsRef.current.has(t.id)),
        userProfile
      );
      if (accessibleIdb.length === 0) return;
      const merged = mergeTripListsPreservingOrder({
        prevTrips: tripsRef.current,
        incomingTrips: accessibleIdb,
        deletedTripIds: deletedTripIdsRef.current,
        pendingTripSyncIds: pendingTripSyncIdsRef.current,
      });
      tripsRef.current = merged;
      setTrips(merged);
      saveCachedTripsForUser(uid, merged);
    }).catch(() => {});

    idbGet<SavedPlace[]>(`saved_places_${uid}`).then((idbPlaces) => {
      if (isCancelled || !Array.isArray(idbPlaces) || idbPlaces.length === 0) return;
      const merged = mergeSavedPlaceSources(
        [savedPlacesRef.current, idbPlaces],
        deletedPlaceIdsRef.current,
        pendingPlaceSyncIdsRef.current
      );
      savedPlacesRef.current = merged;
      setSavedPlaces(merged);
      saveCachedSavedPlacesForUser(uid, merged);
    }).catch(() => {});

    // Async backup recovery from user document in Firestore (protects against missing saved_places rules)
    getDoc(doc(db, 'users', uid))
      .then((userSnap) => {
        if (isCancelled || !userSnap.exists()) return;
        const userSavedPlaces = userSnap.data()?.savedPlaces;
        if (!Array.isArray(userSavedPlaces) || userSavedPlaces.length === 0) return;
        const validBackup = userSavedPlaces.filter(
          (p: SavedPlace) => p && p.id && !deletedPlaceIdsRef.current.has(p.id)
        );
        if (validBackup.length === 0) return;
        const merged = mergeSavedPlaceSources(
          [savedPlacesRef.current, validBackup],
          deletedPlaceIdsRef.current,
          pendingPlaceSyncIdsRef.current
        );
        savedPlacesRef.current = merged;
        setSavedPlaces(merged);
        saveCachedSavedPlacesForUser(uid, merged);
      })
      .catch(() => {});

    return () => {
      isCancelled = true;
    };
  }, [userProfile?.id]);

  // 1. Real-time synchronization of trips with Firestore (strictly filtered to current user's accessible trips)
  useEffect(() => {
    if (!userProfile) return;
    let isCancelled = false;
    try {
      const tripsCol = collection(db, 'trips');
      const unsub = onSnapshot(
        tripsCol,
        async (snapshot) => {
          if (isCancelled) return;
          if (snapshot.empty) {
            const pendingLocalTrips = filterTripsForUser(
              tripsRef.current.filter(
                (lt) =>
                  !deletedTripIdsRef.current.has(lt.id) &&
                  (pendingTripSyncIdsRef.current.has(lt.id) || lt.id.startsWith('trip-'))
              ),
              userProfile
            );
            tripsRef.current = pendingLocalTrips;
            setTrips(pendingLocalTrips);
            saveCachedTripsForUser(userProfile.id, pendingLocalTrips);
          } else {
            const seenIds = new Set<string>();
            const remoteTrips: Trip[] = [];
            const tripsNeedingTypoCleanup: Trip[] = [];
            snapshot.forEach((d) => {
              // Never resurrect trips deleted by the user in this session / cached tombstones
              if (!deletedTripIdsRef.current.has(d.id) && !seenIds.has(d.id)) {
                seenIds.add(d.id);
                const rawRemote: Trip = { id: d.id, ...(d.data() as Omit<Trip, 'id'>) };
                const { trip: sanitizedRemote, changed } = sanitizeTripLegacyTypos(rawRemote);
                remoteTrips.push(sanitizedRemote);
                if (changed) {
                  tripsNeedingTypoCleanup.push(sanitizedRemote);
                }
              }
            });

            if (tripsNeedingTypoCleanup.length > 0) {
              tripsNeedingTypoCleanup.forEach((cleanTrip) => {
                setDoc(doc(db, 'trips', cleanTrip.id), stripUndefinedDeep(cleanTrip)).catch(() => {});
              });
            }

            const accessibleRemoteTrips = filterTripsForUser(remoteTrips, userProfile);
            const tripsWithAvatar = userProfile.avatar
              ? syncUserAvatarIntoTrips(accessibleRemoteTrips, userProfile).nextTrips
              : accessibleRemoteTrips;
            const remoteById = new Map(tripsWithAvatar.map((rt) => [rt.id, rt]));

            const mergedTrips = mergeTripListsPreservingOrder({
              prevTrips: tripsRef.current,
              incomingTrips: tripsWithAvatar,
              deletedTripIds: deletedTripIdsRef.current,
              pendingTripSyncIds: pendingTripSyncIdsRef.current,
            });
            tripsRef.current = mergedTrips;
            setTrips(mergedTrips);
            saveCachedTripsForUser(userProfile.id, mergedTrips);

            // If local trip had newer edits than remote snapshot, re-flush to Firestore outside state updater
            mergedTrips.forEach((mt) => {
              const rt = remoteById.get(mt.id);
              if (
                rt &&
                mt.updatedAt &&
                (!rt.updatedAt || new Date(mt.updatedAt).getTime() > new Date(rt.updatedAt).getTime())
              ) {
                persistTripToFirestore(mt);
              }
            });
          }
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, 'trips');
        }
      );
      return () => {
        isCancelled = true;
        unsub();
      };
    } catch (err) {
      console.warn('Trips collection listener setup error:', err);
    }
  }, [userProfile?.id, userProfile?.email, userProfile?.phone, currentUser?.uid]);

  // 1b. Real-time synchronization of Saved Places with Firestore + per-user cache
  useEffect(() => {
    if (!userProfile?.id) return;
    let isCancelled = false;
    try {
      const placesQuery = query(
        collection(db, 'saved_places'),
        where('ownerId', '==', userProfile.id)
      );
      const unsub = onSnapshot(
        placesQuery,
        (snapshot) => {
          if (isCancelled) return;
          const seenIds = new Set<string>();
          const remotePlaces: SavedPlace[] = [];
          snapshot.forEach((d) => {
            if (!deletedPlaceIdsRef.current.has(d.id) && !seenIds.has(d.id)) {
              seenIds.add(d.id);
              remotePlaces.push({ id: d.id, ...(d.data() as Omit<SavedPlace, 'id'>) });
            }
          });

          const mergedPlaces = mergeSavedPlacesWithRemote({
            prevPlaces: savedPlacesRef.current,
            remotePlaces,
            deletedPlaceIds: deletedPlaceIdsRef.current,
            pendingSyncIds: pendingPlaceSyncIdsRef.current,
          });
          savedPlacesRef.current = mergedPlaces;
          setSavedPlaces(mergedPlaces);
          saveCachedSavedPlacesForUser(userProfile.id, mergedPlaces);
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, 'saved_places');
        }
      );
      return () => {
        isCancelled = true;
        unsub();
      };
    } catch (err) {
      console.warn('Saved places collection listener setup error:', err);
    }
  }, [userProfile?.id, currentUser?.uid]);

  // Listen to in-app invitation acceptance
  useEffect(() => {
    const handleInvitationResponded = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      const { tripId, accept, userProfile: responderProfile, invitationId, updatedTrip: remoteAcceptedTrip } = detail;

      if (accept && responderProfile) {
        const prevTrips = tripsRef.current;
        const existsInPrev = prevTrips.some((t) => t.id === tripId);
        let nextTrips: Trip[];
        let acceptedTripToPersist: Trip | null = null;
        if (existsInPrev) {
          nextTrips = prevTrips.map((t) => {
            if (t.id === tripId) {
              const updatedMembers = applyAcceptedInvitationToMembers(
                t.members,
                responderProfile,
                invitationId
              );

              const memberUids = Array.from(new Set([...(t.memberUids || []), responderProfile.id]));
              const updatedTrip = {
                ...t,
                members: updatedMembers,
                memberUids,
              };
              acceptedTripToPersist = updatedTrip;
              return updatedTrip;
            }
            return t;
          });
        } else if (remoteAcceptedTrip && remoteAcceptedTrip.id === tripId) {
          nextTrips = [remoteAcceptedTrip as Trip, ...prevTrips];
        } else {
          nextTrips = prevTrips;
        }

        tripsRef.current = nextTrips;
        setTrips(nextTrips);
        saveCachedTripsForUser(responderProfile.id, nextTrips);
        if (acceptedTripToPersist) {
          const tripToSave = acceptedTripToPersist as Trip;
          setDoc(doc(db, 'trips', tripToSave.id), stripUndefinedDeep(tripToSave)).catch((err) =>
            handleFirestoreError(err, OperationType.WRITE, `trips/${tripToSave.id}`)
          );
        }

        // Switch to the accepted trip so the user can immediately explore all information
        selectActiveTrip(tripId);
        showInvitationToast(
          isVi
            ? `🎉 Bạn đã chính thức tham gia chuyến đi! Đã mở toàn bộ lịch trình, chi tiêu và bản đồ.`
            : `🎉 You have officially joined the trip! Full itinerary, expenses and map unlocked.`
        );
      } else if (!accept && responderProfile) {
        const nextTrips = tripsRef.current.map((t) => {
          if (t.id !== tripId) return t;
          const cleanedMembers = (t.members || []).filter(
            (m) => !(m.invitationStatus === 'pending' && m.invitationId === invitationId)
          );
          return {
            ...t,
            members: cleanedMembers,
            ...(detail.declineNotification
              ? {
                  notifications: [
                    detail.declineNotification,
                    ...(t.notifications || []).filter((n) => n.id !== detail.declineNotification.id),
                  ],
                }
              : {}),
          };
        });
        tripsRef.current = nextTrips;
        setTrips(nextTrips);
        saveCachedTripsForUser(responderProfile.id, nextTrips);
      }
    };

    window.addEventListener('tripmate_invitation_responded', handleInvitationResponded);
    return () => {
      window.removeEventListener('tripmate_invitation_responded', handleInvitationResponded);
    };
  }, [isVi]);

  // Synchronize current user's avatar across matching trip members & persist to Firestore
  useEffect(() => {
    const syncTripsWithUser = (profileSnapshot?: typeof userProfile) => {
      const targetUser = profileSnapshot || userProfile;
      if (!targetUser || !targetUser.avatar) return;
      const { nextTrips, changedTripIds } = syncUserAvatarIntoTrips(tripsRef.current, targetUser);
      if (changedTripIds.length === 0) return;
      tripsRef.current = nextTrips;
      setTrips(nextTrips);
      saveCachedTripsForUser(targetUser.id, nextTrips);
      changedTripIds.forEach((cid) => {
        const updatedTrip = nextTrips.find((t) => t.id === cid);
        if (updatedTrip) {
          persistTripToFirestore(updatedTrip);
        }
      });
    };

    syncTripsWithUser(userProfile);

    const handleAvatarUpdated = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.userProfile) {
        syncTripsWithUser(detail.userProfile);
      } else if (userProfile && detail?.avatar) {
        syncTripsWithUser({ ...userProfile, avatar: detail.avatar });
      }
    };

    window.addEventListener('tripmate_user_avatar_updated', handleAvatarUpdated);
    return () => {
      window.removeEventListener('tripmate_user_avatar_updated', handleAvatarUpdated);
    };
  }, [userProfile?.id, userProfile?.avatar]);

  useEffect(() => {
    let isCancelled = false;

    const probeServerConnectivity = async (): Promise<boolean> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch('/api/health', {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        clearTimeout(timeoutId);
      }
    };

    // Active server check on mount fixes false-offline navigator.onLine in iframes/webviews
    probeServerConnectivity().then((reachable) => {
      if (!isCancelled) {
        setIsOnline(reachable || navigator.onLine);
      }
    });

    const handleOnline = async () => {
      const reachable = await probeServerConnectivity();
      if (!isCancelled && (reachable || navigator.onLine)) {
        setIsOnline(true);
        if (onlineToastTimerRef.current) clearTimeout(onlineToastTimerRef.current);
        setShowOnlineToast(true);
        onlineToastTimerRef.current = setTimeout(() => {
          setShowOnlineToast(false);
          onlineToastTimerRef.current = null;
        }, 3500);
      }
    };

    const handleOffline = async () => {
      // Double-check against server before showing offline banner (avoids false positives)
      const reachable = await probeServerConnectivity();
      if (!isCancelled) {
        setIsOnline(reachable);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      isCancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Keep activeTripId valid whenever trips list updates without wiping stored preference on transient empty load
  useEffect(() => {
    if (trips.length === 0) {
      if (activeTripId !== '') {
        setActiveTripId('');
      }
      return;
    }
    if (trips.some((t) => t.id === activeTripId)) {
      if (userProfile?.id && activeTripId) {
        saveActiveTripIdForUser(userProfile.id, activeTripId);
      }
      return;
    }
    const storedTripId = loadActiveTripIdForUser(userProfile?.id);
    const nextId =
      storedTripId && trips.some((t) => t.id === storedTripId)
        ? storedTripId
        : trips[0].id;
    setActiveTripId(nextId);
    if (userProfile?.id && nextId) {
      saveActiveTripIdForUser(userProfile.id, nextId);
    }
  }, [trips, activeTripId, userProfile?.id]);

  // Active Trip reference
  const activeTrip: Trip | undefined = trips.find((t) => t.id === activeTripId) || trips[0];

  // Safe Firestore trip persistence helper (never resurrect deleted trips, enforce schema lengths & pending sync guard)
  const persistTripToFirestore = (tripData: Trip) => {
    if (!tripData?.id || deletedTripIdsRef.current.has(tripData.id)) {
      return;
    }
    try {
      pendingTripSyncIdsRef.current.add(tripData.id);
      persistIdSet('tripmate_pending_trip_ids', pendingTripSyncIdsRef.current);

      const normalizedTrip: Trip = {
        ...tripData,
        title: (tripData.title || 'TripMate Trip').trim().slice(0, 200),
        destination: (tripData.destination || 'Destination').trim().slice(0, 200),
        creatorId: (tripData.creatorId || userProfile?.id || 'm1').slice(0, 128),
        ...(tripData.creatorName ? { creatorName: tripData.creatorName.slice(0, 150) } : {}),
        ...(tripData.country ? { country: tripData.country.slice(0, 100) } : {}),
        ...(tripData.currency ? { currency: tripData.currency.slice(0, 10) } : {}),
        ...(tripData.shareCode ? { shareCode: tripData.shareCode.slice(0, 64) } : {}),
        updatedAt: (tripData.updatedAt || new Date().toISOString()).slice(0, 50),
      };
      const sanitized = stripUndefinedDeep(normalizedTrip);
      setDoc(doc(db, 'trips', sanitized.id), sanitized)
        .then(() => {
          pendingTripSyncIdsRef.current.delete(sanitized.id);
          persistIdSet('tripmate_pending_trip_ids', pendingTripSyncIdsRef.current);
        })
        .catch((err) => {
          handleFirestoreError(err, OperationType.WRITE, `trips/${sanitized.id}`);
        });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trips/${tripData.id}`);
    }
  };

  // Safe Firestore saved place persistence helper
  const persistSavedPlaceToFirestore = (place: SavedPlace, explicitOwnerId?: string) => {
    if (!place?.id || deletedPlaceIdsRef.current.has(place.id)) return;
    const ownerId = explicitOwnerId || place.ownerId || userProfile?.id;
    if (!ownerId) return;

    try {
      pendingPlaceSyncIdsRef.current.add(place.id);
      persistIdSet('tripmate_pending_place_ids', pendingPlaceSyncIdsRef.current);
      const sanitized = sanitizeSavedPlaceForFirestore(place, ownerId);
      setDoc(doc(db, 'saved_places', sanitized.id), sanitized)
        .then(() => {
          pendingPlaceSyncIdsRef.current.delete(sanitized.id);
          persistIdSet('tripmate_pending_place_ids', pendingPlaceSyncIdsRef.current);
        })
        .catch((err) => {
          handleFirestoreError(err, OperationType.WRITE, `saved_places/${sanitized.id}`);
        });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `saved_places/${place.id}`);
    }
  };

  // Mirror saved places onto user profile doc as secondary Firestore backup (survives missing collection rules)
  const mirrorSavedPlacesToUserDoc = (userId: string | undefined | null, nextPlaces: SavedPlace[]) => {
    if (!userId) return;
    try {
      const sanitizedList = nextPlaces
        .filter(
          (p) =>
            p &&
            p.id &&
            !deletedPlaceIdsRef.current.has(p.id) &&
            (!p.ownerId || p.ownerId === userId)
        )
        .slice(0, 300)
        .map((p) => sanitizeSavedPlaceForFirestore(p, p.ownerId || userId));
      updateDoc(doc(db, 'users', userId), {
        savedPlaces: sanitizedList.length > 0 ? sanitizedList : deleteField(),
      }).catch(() => {});
    } catch {
      // Non-blocking backup
    }
  };

  // Helper to update active trip & persist to Firestore outside state updaters
  const updateActiveTrip = (updater: (prevTrip: Trip) => Trip) => {
    if (!activeTrip) return;
    const targetTripId = activeTrip.id;
    let updatedTripToPersist: Trip | null = null;
    const nextTrips = tripsRef.current.map((t) => {
      if (t.id === targetTripId) {
        const updated: Trip = {
          ...updater(t),
          updatedAt: new Date().toISOString(),
        };
        updatedTripToPersist = updated;
        return updated;
      }
      return t;
    });
    tripsRef.current = nextTrips;
    setTrips(nextTrips);
    saveCachedTripsForUser(userProfile?.id, nextTrips);
    if (updatedTripToPersist) {
      persistTripToFirestore(updatedTripToPersist);
    }
  };

  // 1. Itinerary Handlers
  const handleAddActivity = (dayNumber: number, newAct: Omit<ActivityItem, 'id'>) => {
    updateActiveTrip((trip) => {
      const updatedDays = trip.days.map((day) => {
        if (day.dayNumber === dayNumber) {
          const activityItem: ActivityItem = {
            ...newAct,
            id: `act-${Date.now()}`,
          };
          return { ...day, activities: [...day.activities, activityItem] };
        }
        return day;
      });
      return { ...trip, days: updatedDays };
    });
  };

  const handleEditActivity = (
    dayNumber: number,
    activityId: string,
    updatedActivity: Partial<ActivityItem>,
    newDayNumber?: number
  ) => {
    updateActiveTrip((trip) => {
      const targetDay = newDayNumber !== undefined ? newDayNumber : dayNumber;
      let updatedDays = trip.days;
      if (targetDay === dayNumber) {
        // Edit within the same day
        updatedDays = trip.days.map((day) => {
          if (day.dayNumber === dayNumber) {
            return {
              ...day,
              activities: day.activities.map((a) =>
                a.id === activityId ? { ...a, ...updatedActivity } : a
              ),
            };
          }
          return day;
        });
      } else {
        // Move to a different day
        let activityToMove: ActivityItem | null = null;
        const daysWithoutActivity = trip.days.map((day) => {
          if (day.dayNumber === dayNumber) {
            const found = day.activities.find((a) => a.id === activityId);
            if (found) {
              activityToMove = { ...found, ...updatedActivity };
            }
            return {
              ...day,
              activities: day.activities.filter((a) => a.id !== activityId),
            };
          }
          return day;
        });

        if (!activityToMove) return trip;

        updatedDays = daysWithoutActivity.map((day) => {
          if (day.dayNumber === targetDay) {
            return {
              ...day,
              activities: [...day.activities, activityToMove!],
            };
          }
          return day;
        });
      }

      // Also update linked expense in trip.expenses if one exists (DO NOT create new)
      let updatedExpenses = trip.expenses;
      const linkedExpenseIndex = trip.expenses.findIndex(
        (e) =>
          e.activityId === activityId ||
          (updatedActivity.expenseId && e.id === updatedActivity.expenseId) ||
          (updatedActivity.title && e.title.trim().toLowerCase() === updatedActivity.title.trim().toLowerCase() && e.receiptNote && e.receiptNote.includes(`Ngày ${dayNumber}`))
      );

      if (linkedExpenseIndex >= 0) {
        const oldExp = trip.expenses[linkedExpenseIndex];
        const newCost =
          updatedActivity.actualCost !== undefined
            ? updatedActivity.actualCost
            : updatedActivity.estimatedCost !== undefined
            ? updatedActivity.estimatedCost
            : oldExp.amount;

        updatedExpenses = trip.expenses.map((e, idx) => {
          if (idx === linkedExpenseIndex) {
            return {
              ...e,
              activityId: activityId,
              title: updatedActivity.title || e.title,
              amount: newCost,
              category: updatedActivity.category || e.category,
              paidBy: updatedActivity.paidBy || e.paidBy,
              splitWith: updatedActivity.splitWith || e.splitWith,
              memberSplits: updatedActivity.memberSplits || e.memberSplits,
            };
          }
          return e;
        });
      }

      return { ...trip, days: updatedDays, expenses: updatedExpenses };
    });
  };

  const handleToggleActivityCheck = (dayNumber: number, activityId: string) => {
    updateActiveTrip((trip) => {
      const updatedDays = trip.days.map((day) => {
        if (day.dayNumber === dayNumber) {
          const updatedActs = day.activities.map((a) =>
            a.id === activityId ? { ...a, isCompleted: !a.isCompleted } : a
          );
          return { ...day, activities: updatedActs };
        }
        return day;
      });
      return { ...trip, days: updatedDays };
    });
  };

  const handleDeleteActivity = (dayNumber: number, activityId: string) => {
    updateActiveTrip((trip) => {
      const updatedDays = trip.days.map((day) => {
        if (day.dayNumber === dayNumber) {
          return {
            ...day,
            activities: day.activities.filter((a) => a.id !== activityId),
          };
        }
        return day;
      });
      // Also delete linked expense if activity is deleted
      const updatedExpenses = trip.expenses.filter((e) => e.activityId !== activityId);
      return { ...trip, days: updatedDays, expenses: updatedExpenses };
    });
  };

  // 1.5 Handle Saving/Updating Activity Expense (Updates existing expense in-place, never duplicates!)
  const handleSaveActivityExpense = (
    dayNumber: number,
    activityId: string,
    data: {
      amount: number;
      paidBy: string;
      splitWith: string[];
      recordExpense: boolean;
      unitPrice?: number;
      expenseId?: string;
      memberSplits?: { memberId: string; amount: number }[];
      receiptImageUrl?: string;
    }
  ) => {
    updateActiveTrip((trip) => {
      let targetActivity: ActivityItem | null = null;
      let targetDayNum = dayNumber;

      for (const d of trip.days) {
        const found = d.activities.find((a) => a.id === activityId);
        if (found) {
          targetActivity = found;
          targetDayNum = d.dayNumber;
          break;
        }
      }

      if (!targetActivity) return trip;

      // Check if this activity already has an expense in trip.expenses
      const existingExpenseIndex = trip.expenses.findIndex(
        (e) =>
          e.activityId === activityId ||
          (data.expenseId && e.id === data.expenseId) ||
          (targetActivity?.expenseId && e.id === targetActivity.expenseId) ||
          (e.title.trim().toLowerCase() === targetActivity?.title.trim().toLowerCase() &&
            e.receiptNote &&
            e.receiptNote.includes(`Ngày ${targetDayNum}`))
      );

      const determinedExpenseId =
        existingExpenseIndex >= 0
          ? trip.expenses[existingExpenseIndex].id
          : data.expenseId || targetActivity.expenseId || `exp-act-${activityId}`;

      // 1. Update activity in days
      const updatedDays = trip.days.map((day) => {
        if (day.dayNumber === targetDayNum) {
          return {
            ...day,
            activities: day.activities.map((a) => {
              if (a.id === activityId) {
                return {
                  ...a,
                  isCompleted: true,
                  actualCost: data.amount,
                  estimatedCost: data.amount,
                  paidBy: data.paidBy,
                  splitWith: data.splitWith,
                  memberSplits: data.memberSplits,
                  expenseId: data.recordExpense ? determinedExpenseId : undefined,
                  receiptImageUrl: 'receiptImageUrl' in data ? data.receiptImageUrl : a.receiptImageUrl,
                };
              }
              return a;
            }),
          };
        }
        return day;
      });

      // 2. Update or add expense in expenses list
      let updatedExpenses = [...trip.expenses];

      if (data.recordExpense) {
        const expensePayload: Expense = {
          id: determinedExpenseId,
          activityId: activityId,
          title: targetActivity.title,
          amount: data.amount,
          currency: targetActivity.currency || trip.currency || 'VND',
          category: targetActivity.category || 'activity',
          paidBy: data.paidBy,
          splitWith: data.splitWith.length > 0 ? data.splitWith : trip.members.map((m) => m.id),
          memberSplits: data.memberSplits,
          date: getLocalDateString(),
          receiptNote: `${lang === 'vi' ? 'Chi tiêu tự động từ hoạt động:' : 'Auto-recorded from activity:'} ${targetActivity.title} (${lang === 'vi' ? `Ngày ${targetDayNum}` : `Day ${targetDayNum}`})`,
          receiptImageUrl: 'receiptImageUrl' in data ? data.receiptImageUrl : targetActivity.receiptImageUrl,
        };

        if (existingExpenseIndex >= 0) {
          // UPDATE existing expense in-place! Do NOT add new!
          updatedExpenses[existingExpenseIndex] = {
            ...updatedExpenses[existingExpenseIndex],
            ...expensePayload,
          };
        } else {
          // First time recording
          updatedExpenses = [expensePayload, ...updatedExpenses];
        }
      } else {
        // If user unchecked recordExpense, remove it if existed
        if (existingExpenseIndex >= 0) {
          updatedExpenses = updatedExpenses.filter((_, idx) => idx !== existingExpenseIndex);
        }
      }

      return {
        ...trip,
        days: updatedDays,
        expenses: updatedExpenses,
      };
    });
  };

  // 2. Expense Handlers
  const handleAddExpense = (newExp: Omit<Expense, 'id'>) => {
    updateActiveTrip((trip) => {
      const expenseItem: Expense = {
        ...newExp,
        id: `exp-${Date.now()}`,
      };
      return { ...trip, expenses: [expenseItem, ...trip.expenses] };
    });
  };

  const handleDeleteExpense = (expenseId?: string, activityId?: string) => {
    updateActiveTrip((trip) => {
      let updatedExpenses = trip.expenses.filter((e) => {
        if (expenseId && e.id === expenseId) return false;
        if (activityId && e.activityId === activityId) return false;
        return true;
      });

      let updatedDays = trip.days;
      if (activityId) {
        updatedDays = trip.days.map((day) => ({
          ...day,
          activities: day.activities.map((act) => {
            if (act.id === activityId) {
              return {
                ...act,
                actualCost: undefined,
                expenseId: undefined,
              };
            }
            return act;
          }),
        }));
      }

      return {
        ...trip,
        expenses: updatedExpenses,
        days: updatedDays,
      };
    });
  };

  const handleUpdateExpense = (item: {
    id: string;
    sourceType: 'completed_activity' | 'manual_expense';
    activityId?: string;
    expenseId?: string;
    title: string;
    amount: number;
    currency?: string;
    originalAmount?: number;
    originalCurrency?: string;
    exchangeRate?: number;
    category: CategoryType;
    paidBy: string;
    splitWith: string[];
    memberSplits?: { memberId: string; amount: number }[];
    date?: string;
    dayNumber?: number;
    note?: string;
    receiptImageUrl?: string;
  }) => {
    updateActiveTrip((trip) => {
      let updatedDays = [...trip.days];
      let updatedExpenses = [...trip.expenses];

      // 1. Đồng bộ sang hoạt động nếu chi tiêu thuộc hoạt động đã hoàn thành trong lịch trình
      if (item.activityId) {
        updatedDays = trip.days.map((day) => ({
          ...day,
          activities: day.activities.map((act) => {
            if (act.id === item.activityId) {
              return {
                ...act,
                title: item.title,
                actualCost: item.amount,
                estimatedCost: item.amount,
                paidBy: item.paidBy,
                splitWith: item.splitWith,
                memberSplits: item.memberSplits,
                category: item.category,
                notes: item.note ?? act.notes,
              };
            }
            return act;
          }),
        }));
      }

      // 2. Tìm và đồng bộ hoặc cập nhật trong trip.expenses
      const existingExpenseIndex = trip.expenses.findIndex(
        (e) =>
          (item.expenseId && e.id === item.expenseId) ||
          (item.activityId && e.activityId === item.activityId) ||
          e.id === item.id
      );

      const determinedId =
        existingExpenseIndex >= 0
          ? trip.expenses[existingExpenseIndex].id
          : item.expenseId ||
            (item.activityId ? `exp-act-${item.activityId}` : item.id);

      const expensePayload: Expense = {
        id: determinedId,
        activityId: item.activityId,
        title: item.title,
        amount: item.amount,
        currency: item.currency || trip.currency || 'VND',
        originalAmount: item.originalAmount,
        originalCurrency: item.originalCurrency,
        exchangeRate: item.exchangeRate,
        category: item.category,
        paidBy: item.paidBy,
        splitWith: item.splitWith && item.splitWith.length > 0 ? item.splitWith : trip.members.map((m) => m.id),
        memberSplits: item.memberSplits,
        date: item.date || getLocalDateString(),
        receiptNote: item.note,
        receiptImageUrl: item.receiptImageUrl,
      };

      if (existingExpenseIndex >= 0) {
        updatedExpenses[existingExpenseIndex] = {
          ...updatedExpenses[existingExpenseIndex],
          ...expensePayload,
        };
      } else {
        updatedExpenses = [expensePayload, ...updatedExpenses];
      }

      return {
        ...trip,
        days: updatedDays,
        expenses: updatedExpenses,
      };
    });
  };

  // 2b. Member & Fund Handlers
  const handleAddMember = (newMember: Omit<TripMember, 'id'>) => {
    updateActiveTrip((trip) => {
      const memberId = `m-${Date.now()}`;
      const defaultAvatar = buildDefaultAvatar(newMember.name || memberId);
      const isPendingOrDeclined =
        newMember.invitationStatus === 'pending' || newMember.invitationStatus === 'declined';
      const member: TripMember = {
        ...newMember,
        id: memberId,
        avatar: newMember.avatar || defaultAvatar,
        contributedAmount: isPendingOrDeclined ? 0 : (Number(newMember.contributedAmount) || 0),
      };
      const shouldAddUid =
        Boolean(newMember.uid) &&
        newMember.invitationStatus !== 'pending' &&
        newMember.invitationStatus !== 'declined';
      const nextMemberUids = shouldAddUid && newMember.uid
        ? Array.from(new Set([...(trip.memberUids || []), newMember.uid]))
        : trip.memberUids;
      return {
        ...trip,
        members: [...trip.members, member],
        ...(nextMemberUids ? { memberUids: nextMemberUids } : {}),
        fundHolderId: trip.fundHolderId || memberId,
      };
    });
  };

  const handleUpdateMember = (memberId: string, data: Partial<TripMember>) => {
    updateActiveTrip((trip) => ({
      ...trip,
      members: trip.members.map((m) =>
        m.id === memberId
          ? {
              ...m,
              ...data,
              contributedAmount:
                data.contributedAmount !== undefined
                  ? Number(data.contributedAmount)
                  : m.contributedAmount,
            }
          : m
      ),
    }));
  };

  const handleDeleteMember = (memberId: string) => {
    updateActiveTrip((trip) => {
      if (trip.members.length <= 1) return trip;
      const deletedMember = trip.members.find((m) => m.id === memberId);
      const hasPaidExpense = trip.expenses.some((e) => e.paidBy === memberId);
      const hasPaidActivity = trip.days.some((d) =>
        d.activities.some((a) => a.isCompleted && a.paidBy === memberId)
      );
      const hasContribution = (deletedMember?.contributedAmount || 0) > 0;
      if (hasPaidExpense || hasPaidActivity || hasContribution) {
        return trip;
      }
      const updatedMembers = trip.members.filter((m) => m.id !== memberId);
      const fallbackMemberId = updatedMembers[0].id;
      const nextMemberUids = Array.isArray(trip.memberUids)
        ? trip.memberUids.filter((uid) => !deletedMember?.uid || uid !== deletedMember.uid)
        : trip.memberUids;
      const updatedExpenses = trip.expenses.map((exp) => {
        const nextPaidBy = exp.paidBy === memberId ? fallbackMemberId : exp.paidBy;
        let nextSplitWith = exp.splitWith.filter((id) => id !== memberId);
        if (nextSplitWith.length === 0) nextSplitWith = [fallbackMemberId];

        // Recalculate member splits evenly across the remaining split participants to preserve total
        let nextMemberSplits = exp.memberSplits;
        if (exp.memberSplits && exp.memberSplits.length > 0) {
          const equalAmount = Math.round((exp.amount / nextSplitWith.length) * 100) / 100;
          nextMemberSplits = nextSplitWith.map((id) => ({
            memberId: id,
            amount: equalAmount,
          }));
        }

        return {
          ...exp,
          paidBy: nextPaidBy,
          splitWith: nextSplitWith,
          memberSplits: nextMemberSplits,
        };
      });
      return {
        ...trip,
        members: updatedMembers,
        ...(nextMemberUids ? { memberUids: nextMemberUids } : {}),
        expenses: updatedExpenses,
        fundHolderId: trip.fundHolderId === memberId ? fallbackMemberId : trip.fundHolderId,
      };
    });
  };

  const handleSetFundHolder = (memberId: string) => {
    updateActiveTrip((trip) => ({
      ...trip,
      fundHolderId: memberId,
    }));
  };

  // 3. Packing List Handlers
  const handleTogglePackingItem = (itemId: string) => {
    updateActiveTrip((trip) => ({
      ...trip,
      packingList: trip.packingList.map((i) =>
        i.id === itemId ? { ...i, isPacked: !i.isPacked } : i
      ),
    }));
  };

  const handleAddPackingItem = (newItem: Omit<PackingItem, 'id' | 'isPacked'>) => {
    updateActiveTrip((trip) => ({
      ...trip,
      packingList: [
        ...trip.packingList,
        { ...newItem, id: `p-${Date.now()}`, isPacked: false },
      ],
    }));
  };

  const handleEditPackingItem = (itemId: string, updated: Partial<PackingItem>) => {
    updateActiveTrip((trip) => ({
      ...trip,
      packingList: trip.packingList.map((i) =>
        i.id === itemId ? { ...i, ...updated } : i
      ),
    }));
  };

  const handleDeletePackingItem = (itemId: string) => {
    updateActiveTrip((trip) => ({
      ...trip,
      packingList: trip.packingList.filter((i) => i.id !== itemId),
    }));
  };

  const handleGenerateAiPackingList = async () => {
    if (!activeTrip) return;
    setIsAiPackingLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch('/api/gemini/packing-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          destination: activeTrip.destination,
          season: activeTrip.weatherForecast?.condition || 'pleasant',
          durationDays: activeTrip.days.length,
          language: lang,
        }),
      });

      if (!res.ok) throw new Error('Failed to generate packing items.');

      const data = await res.json();
      if (data.packingItems && Array.isArray(data.packingItems) && data.packingItems.length > 0) {
        const newItems: PackingItem[] = data.packingItems.map((pi: any, idx: number) => ({
          id: `ai-p-${Date.now()}-${idx}`,
          category: pi.category || 'Essentials',
          name: pi.name,
          quantity: pi.quantity || 1,
          isPacked: false,
        }));

        updateActiveTrip((trip) => ({
          ...trip,
          packingList: [...trip.packingList, ...newItems],
        }));
        return;
      }
      throw new Error('Empty packing list response.');
    } catch (err) {
      console.warn('Packing list AI timeout/fallback activated:', err);
      const dest = activeTrip.destination || '';
      const isCold = /đà lạt|da lat|sapa|sa pa|hà giang|ha giang|tam đảo|snow|japan|tokyo|korea|seoul|europe|iceland/i.test(dest);
      const isBeach = /vũng tàu|vung tau|phú quốc|phu quoc|nha trang|đà nẵng|da nang|quy nhơn|phan thiết|phuket|bali|beach/i.test(dest);
      const now = Date.now();

      const fallbackItems: PackingItem[] = [
        { id: `ai-p-${now}-1`, category: 'Essentials', name: isVi ? 'Căn cước công dân / Hộ chiếu' : 'ID / Passport', quantity: 1, isPacked: false },
        { id: `ai-p-${now}-2`, category: 'Electronics', name: isVi ? 'Sạc dự phòng 20.000mAh & cáp sạc nhanh' : 'Power bank 20,000mAh & fast charger', quantity: 1, isPacked: false },
        { id: `ai-p-${now}-3`, category: 'Toiletries', name: isVi ? 'Bộ vệ sinh cá nhân du lịch' : 'Travel toiletries kit', quantity: 1, isPacked: false },
        { id: `ai-p-${now}-4`, category: 'Essentials', name: isVi ? 'Thuốc cá nhân (cảm sốt, tiêu hóa, băng dán)' : 'Personal first-aid & motion medicine', quantity: 1, isPacked: false },
        ...(isCold
          ? [
              { id: `ai-p-${now}-5`, category: 'Clothing', name: isVi ? 'Áo len / Hoodie ấm giữ nhiệt' : 'Warm knit sweater / Hoodie', quantity: 2, isPacked: false },
              { id: `ai-p-${now}-6`, category: 'Clothing', name: isVi ? 'Áo khoác gió chống sương đêm' : 'Windbreaker jacket for cool nights', quantity: 1, isPacked: false },
              { id: `ai-p-${now}-7`, category: 'Gear', name: isVi ? 'Khăn choàng cổ & tất ấm' : 'Warm scarf & socks', quantity: 1, isPacked: false },
              { id: `ai-p-${now}-8`, category: 'Toiletries', name: isVi ? 'Son dưỡng môi & kem dưỡng ẩm' : 'Lip balm & moisturizer', quantity: 1, isPacked: false },
            ]
          : isBeach
          ? [
              { id: `ai-p-${now}-5`, category: 'Clothing', name: isVi ? 'Đồ bơi & áo choàng đi biển' : 'Swimwear & beach cover-up', quantity: 2, isPacked: false },
              { id: `ai-p-${now}-6`, category: 'Toiletries', name: isVi ? 'Kem chống nắng SPF 50+ & kính râm' : 'SPF 50+ sunscreen & sunglasses', quantity: 1, isPacked: false },
              { id: `ai-p-${now}-7`, category: 'Gear', name: isVi ? 'Sandal đi biển & túi chống nước điện thoại' : 'Beach sandals & waterproof phone pouch', quantity: 1, isPacked: false },
            ]
          : [
              { id: `ai-p-${now}-5`, category: 'Clothing', name: isVi ? 'Áo khoác mỏng chống nắng gió' : 'Light versatile jacket', quantity: 1, isPacked: false },
              { id: `ai-p-${now}-6`, category: 'Gear', name: isVi ? 'Ô / Dù gấp gọn che mưa nắng' : 'Compact travel umbrella', quantity: 1, isPacked: false },
            ]),
      ];
      updateActiveTrip((trip) => ({
        ...trip,
        packingList: [...trip.packingList, ...fallbackItems],
      }));
    } finally {
      clearTimeout(timeoutId);
      setIsAiPackingLoading(false);
    }
  };

  // 4. Travel Vault Handlers
  const handleAddDocument = (newDoc: Omit<TravelDocument, 'id'>) => {
    updateActiveTrip((trip) => {
      const docId = `doc-${Date.now()}`;
      let updatedExpenses = trip.expenses;
      let finalExpenseId = newDoc.expenseId;

      if (newDoc.cost && newDoc.cost > 0) {
        finalExpenseId = finalExpenseId || `exp-doc-${Date.now()}`;
        const expCategory: CategoryType =
          newDoc.docType === 'Flight Ticket' || newDoc.docType === 'Bus Ticket'
            ? 'transport'
            : newDoc.docType === 'Hotel Voucher'
            ? 'stay'
            : 'other';

        const expenseItem: Expense = {
          id: finalExpenseId,
          title: newDoc.title,
          amount: newDoc.cost,
          currency: trip.currency || 'VND',
          category: expCategory,
          paidBy: newDoc.paidBy || trip.fundHolderId || trip.members[0]?.id || 'fund',
          splitWith:
            newDoc.splitWith && newDoc.splitWith.length > 0
              ? newDoc.splitWith
              : trip.members.map((m) => m.id),
          date: newDoc.date || getLocalDateString(),
          receiptNote: `${newDoc.docType} (${newDoc.codeOrNumber || ''})`.trim(),
          ...(newDoc.imageUrl ? { receiptImageUrl: newDoc.imageUrl } : {}),
        };

        updatedExpenses = [expenseItem, ...trip.expenses];
      }

      return {
        ...trip,
        documents: [
          ...trip.documents,
          { ...newDoc, id: docId, expenseId: finalExpenseId },
        ],
        expenses: updatedExpenses,
      };
    });
  };

  const handleEditDocument = (docId: string, updatedFields: Partial<TravelDocument>) => {
    updateActiveTrip((trip) => {
      const existingDoc = trip.documents.find((d) => d.id === docId);
      if (!existingDoc) return trip;

      const mergedDoc: TravelDocument = {
        ...existingDoc,
        ...updatedFields,
      };

      let updatedExpenses = [...trip.expenses];
      const targetExpenseId = mergedDoc.expenseId || existingDoc.expenseId || `exp-doc-${docId}`;

      if (mergedDoc.cost && mergedDoc.cost > 0) {
        const expCategory: CategoryType =
          mergedDoc.docType === 'Flight Ticket' || mergedDoc.docType === 'Bus Ticket'
            ? 'transport'
            : mergedDoc.docType === 'Hotel Voucher'
            ? 'stay'
            : 'other';

        const expPayload: Expense = {
          id: targetExpenseId,
          title: mergedDoc.title,
          amount: mergedDoc.cost,
          currency: trip.currency || 'VND',
          category: expCategory,
          paidBy: mergedDoc.paidBy || trip.fundHolderId || trip.members[0]?.id || 'fund',
          splitWith:
            mergedDoc.splitWith && mergedDoc.splitWith.length > 0
              ? mergedDoc.splitWith
              : trip.members.map((m) => m.id),
          date: mergedDoc.date || getLocalDateString(),
          receiptNote: `${mergedDoc.docType} (${mergedDoc.codeOrNumber || ''})`.trim(),
          ...(mergedDoc.imageUrl ? { receiptImageUrl: mergedDoc.imageUrl } : {}),
        };

        const existingExpIdx = updatedExpenses.findIndex((e) => e.id === targetExpenseId);
        if (existingExpIdx >= 0) {
          updatedExpenses[existingExpIdx] = expPayload;
        } else {
          updatedExpenses = [expPayload, ...updatedExpenses];
        }
        mergedDoc.expenseId = targetExpenseId;
      } else if (existingDoc.expenseId) {
        updatedExpenses = updatedExpenses.filter((e) => e.id !== existingDoc.expenseId);
        mergedDoc.expenseId = undefined;
      }

      return {
        ...trip,
        documents: trip.documents.map((d) => (d.id === docId ? mergedDoc : d)),
        expenses: updatedExpenses,
      };
    });
  };

  const handleDeleteDocument = (docId: string) => {
    updateActiveTrip((trip) => {
      const doc = trip.documents.find((d) => d.id === docId);
      const expenseId = doc?.expenseId;
      return {
        ...trip,
        documents: trip.documents.filter((d) => d.id !== docId),
        expenses: expenseId ? trip.expenses.filter((e) => e.id !== expenseId) : trip.expenses,
      };
    });
  };

  // 5. Apply AI Generated Itinerary & Selected Tabs Data
  const handleApplyGeneratedItinerary = (generatedData: any) => {
    if (!generatedData) return;

    const targetId = generatedData.targetTripId || activeTrip?.id;
    if (!targetId) return;
    const selectedTabs: string[] = generatedData.selectedTabs || ['itinerary'];
    const targetTripObj = tripsRef.current.find((t) => t.id === targetId) || activeTrip;

    // Pre-build AI Saved Places so they are persisted both in the shared Trip doc and in user saved_places
    let rawNewPlaces: SavedPlace[] = [];
    if (selectedTabs.includes('places') && generatedData.savedPlaces && Array.isArray(generatedData.savedPlaces)) {
      const ownerId = userProfile?.id;
      const nowIso = new Date().toISOString();
      const baseTs = Date.now();
      const acceptedPlaces: SavedPlace[] = [];

      generatedData.savedPlaces.forEach((p: any) => {
        if (!p?.name) return;
        const cityName = p.cityName || targetTripObj?.destination || '';
        const candidateCheck = {
          name: p.name,
          address: p.address || '',
          cityName,
        };
        if (
          isDuplicateSystemPlace(candidateCheck, effectiveSavedPlacesRef.current) ||
          isDuplicateSystemPlace(candidateCheck, acceptedPlaces)
        ) {
          return;
        }
        const idx = acceptedPlaces.length;
        acceptedPlaces.push(
          sanitizeSavedPlaceForFirestore(
            {
              id: `place-gen-${baseTs}-${idx}`,
              ownerId,
              ownerName: 'AI',
              tripId: targetId,
              cityName,
              name: p.name,
              category: p.category || 'sightseeing',
              address: p.address || '',
              estimatedCost: typeof p.estimatedCost === 'number' ? p.estimatedCost : undefined,
              currency: p.currency || targetTripObj?.currency || 'USD',
              rating: typeof p.rating === 'number' ? p.rating : 4.8,
              notes: p.notes || '',
              source: p.source || (isVi ? 'AI gợi ý sao cao' : 'AI Top Rated'),
              openTime: p.openTime,
              closeTime: p.closeTime,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            ownerId || 'guest'
          )
        );
      });

      rawNewPlaces = acceptedPlaces.sort((a: SavedPlace, b: SavedPlace) => (b.rating || 0) - (a.rating || 0));
    }

    let aiUpdatedTripToPersist: Trip | null = null;
    const nextTripsAfterAi = tripsRef.current.map((trip) => {
      if (trip.id !== targetId) return trip;

      const updatedTrip = { ...trip };

      // 1. Apply Itinerary Days
      if (selectedTabs.includes('itinerary') && generatedData.days && Array.isArray(generatedData.days)) {
        const s = trip.startDate ? parseLocalDateInput(trip.startDate) : new Date();
        const newDays = generatedData.days.map((d: any, idx: number) => {
          const dayNum = d.dayNumber || idx + 1;
          const dateObj = new Date(s);
          dateObj.setDate(s.getDate() + idx);
          const dd = String(dateObj.getDate()).padStart(2, '0');
          const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
          const yyyy = dateObj.getFullYear();
          const formattedDate = `${dd}/${mm}/${yyyy}`;

          const rawTitle = (d.title || '').trim();
          const strippedTitle = rawTitle.replace(/^(ngày|day)\s*\d+[\s:–-]*/i, '').trim();
          const dayPrefix = isVi ? `Ngày ${dayNum}` : `Day ${dayNum}`;
          const finalTitle = strippedTitle && strippedTitle.toLowerCase() !== dayPrefix.toLowerCase()
            ? `${dayPrefix}: ${strippedTitle}`
            : dayPrefix;

          return {
            dayNumber: dayNum,
            date: isVi ? `Ngày ${dayNum} - ${formattedDate}` : `Day ${dayNum} - ${formattedDate}`,
            title: finalTitle,
            summary: '',
            activities: (d.activities || []).map((a: any, actIdx: number) => ({
              id: `ai-act-${Date.now()}-${dayNum}-${actIdx}`,
              time: a.time || '10:00 AM',
              title: a.title,
              locationName: a.locationName || trip.destination,
              category: (a.category as any) || 'sightseeing',
              estimatedCost: a.estimatedCost || 0,
              currency: a.currency || trip.currency,
              notes: a.notes || '',
              isCompleted: false,
              ...(typeof a.rating === 'number' ? { rating: a.rating } : {}),
              ...(typeof a.isFromSavedPlaces === 'boolean' ? { isFromSavedPlaces: a.isFromSavedPlaces } : {}),
              ...(typeof a.lat === 'number' ? { lat: a.lat } : {}),
              ...(typeof a.lng === 'number' ? { lng: a.lng } : {}),
            })),
          };
        });

        updatedTrip.days = newDays;
      }

      // 2. Apply Packing List
      if (selectedTabs.includes('packing') && generatedData.packingItems && Array.isArray(generatedData.packingItems)) {
        const newItems: PackingItem[] = generatedData.packingItems.map((item: any, idx: number) => ({
          id: `p-gen-${Date.now()}-${idx}`,
          category: item.category || 'Essentials',
          name: item.name,
          quantity: item.quantity || 1,
          isPacked: false,
        }));
        const existingNames = new Set(updatedTrip.packingList.map((i) => i.name.toLowerCase()));
        const filteredNew = newItems.filter((i) => !existingNames.has(i.name.toLowerCase()));
        updatedTrip.packingList = [...updatedTrip.packingList, ...filteredNew];
      }

      // 3. Apply Sample Expenses
      if (selectedTabs.includes('expenses') && generatedData.expenses && Array.isArray(generatedData.expenses)) {
        let members = [...updatedTrip.members];
        if (members.length === 0) {
          members = [
            {
              id: 'm1',
              ...(userProfile?.id ? { uid: userProfile.id } : {}),
              name: userProfile?.displayName || (isVi ? 'Bạn (Trưởng nhóm)' : 'Alex Rivera (You)'),
              ...(userProfile?.email ? { email: userProfile.email } : {}),
              ...(userProfile?.phone ? { phone: userProfile.phone } : {}),
              avatar: userProfile?.avatar || buildDefaultAvatar(userProfile?.displayName || 'TripMate'),
              ...(userProfile?.id ? { isRegistered: true } : {}),
            },
          ];
          updatedTrip.members = members;
          updatedTrip.fundHolderId = 'm1';
        }

        const defaultPayer = members[0].id;
        const allMemberIds = members.map((m) => m.id);

        const newExpenses: Expense[] = generatedData.expenses.map((exp: any, idx: number) => ({
          id: `exp-gen-${Date.now()}-${idx}`,
          title: exp.title,
          amount: exp.amount,
          currency: exp.currency || updatedTrip.currency || 'USD',
          category: exp.category || 'other',
          paidBy: exp.paidBy || defaultPayer,
          splitWith: exp.splitWith && exp.splitWith.length > 0 ? exp.splitWith : allMemberIds,
          date: exp.date || updatedTrip.startDate || getLocalDateString(),
          receiptNote: exp.receiptNote || (isVi ? 'Dự toán chi tiêu gợi ý từ AI' : 'Suggested expense estimate from AI'),
        }));

        updatedTrip.expenses = [...newExpenses, ...updatedTrip.expenses];
      }

      // 4. Apply Travel Documents
      if (selectedTabs.includes('vault') && generatedData.documents && Array.isArray(generatedData.documents)) {
        const newDocs: TravelDocument[] = generatedData.documents.map((doc: any, idx: number) => ({
          id: `doc-gen-${Date.now()}-${idx}`,
          title: doc.title,
          docType: doc.docType || 'Other',
          codeOrNumber: doc.codeOrNumber || '',
          date: doc.date || updatedTrip.startDate,
          cost: doc.cost,
          notes: doc.notes || '',
          urlOrFilename: doc.urlOrFilename,
        }));

        updatedTrip.documents = [...newDocs, ...updatedTrip.documents];
      }

      // 5. Merge AI Saved Places directly into shared Trip document for all group members
      if (selectedTabs.includes('places') && rawNewPlaces.length > 0) {
        const existingTripPlaces = Array.isArray(updatedTrip.savedPlaces) ? updatedTrip.savedPlaces : [];
        const existingTripIds = new Set(existingTripPlaces.map((p) => p.id));
        const tripAdded = rawNewPlaces.filter(
          (np) =>
            !existingTripIds.has(np.id) &&
            !isDuplicateSystemPlace(
              { name: np.name, address: np.address, cityName: np.cityName },
              existingTripPlaces
            )
        );
        if (tripAdded.length > 0) {
          updatedTrip.savedPlaces = [...tripAdded, ...existingTripPlaces];
        }
      }

      if (generatedData.destinationTitle && (!updatedTrip.title || updatedTrip.title.startsWith('Chuyến đi'))) {
        updatedTrip.title = generatedData.destinationTitle;
      }

      updatedTrip.updatedAt = new Date().toISOString();
      const sanitizedUpdated = stripUndefinedDeep(updatedTrip);
      aiUpdatedTripToPersist = sanitizedUpdated;
      return sanitizedUpdated;
    });
    tripsRef.current = nextTripsAfterAi;
    setTrips(nextTripsAfterAi);
    saveCachedTripsForUser(userProfile?.id, nextTripsAfterAi);
    if (aiUpdatedTripToPersist) {
      persistTripToFirestore(aiUpdatedTripToPersist);
    }

    // Also persist AI Saved Places to user saved_places collection + per-user cache/backup
    if (selectedTabs.includes('places') && rawNewPlaces.length > 0) {
      const ownerId = userProfile?.id;
      const dedupedNew = rawNewPlaces.filter(
        (np) =>
          !isDuplicateSystemPlace(
            { name: np.name, address: np.address, cityName: np.cityName },
            savedPlacesRef.current
          )
      );
      if (dedupedNew.length > 0) {
        const nextMerged = [...dedupedNew, ...savedPlacesRef.current];
        saveCachedSavedPlacesForUser(ownerId, nextMerged);
        mirrorSavedPlacesToUserDoc(ownerId, nextMerged);
        setSavedPlaces(nextMerged);
      }

      dedupedNew.forEach((np) => {
        persistSavedPlaceToFirestore(np, ownerId);
      });
    }
  };

  // 6. Create New Trip
  const handleCreateTrip = (
    newTrip: Trip,
    openAiArchitect: boolean = false,
    pendingInvitees: Array<{ uid?: string; name: string; email?: string; phone?: string; invitationId?: string }> = []
  ) => {
    const legacyPendingMembers = (newTrip.members || []).filter(
      (m) => m.invitationStatus === 'pending' && m.invitationId && (m.uid || m.email || m.phone)
    );
    const cleanedInitialMembers = (newTrip.members || []).filter(
      (m) => m.invitationStatus !== 'pending'
    );

    const tripToSave: Trip = stripUndefinedDeep({
      ...newTrip,
      members: cleanedInitialMembers,
      shareCode: newTrip.shareCode || generateTripShareCode(),
      creatorId: userProfile?.id || newTrip.creatorId || 'guest',
      ...(userProfile?.displayName || newTrip.creatorName
        ? { creatorName: userProfile?.displayName || newTrip.creatorName }
        : {}),
      memberUids: Array.from(new Set([...(newTrip.memberUids || []), ...(userProfile?.id ? [userProfile.id] : [])])),
      updatedAt: new Date().toISOString(),
    });

    const nextCreatedTrips = [tripToSave, ...tripsRef.current];
    tripsRef.current = nextCreatedTrips;
    setTrips(nextCreatedTrips);
    saveCachedTripsForUser(userProfile?.id, nextCreatedTrips);

    // Save to Firestore safely (stripped of undefined)
    persistTripToFirestore(tripToSave);

    // Send Firestore invitations for any registered members selected in NewTripModal
    // Note: Invited users are NOT added to trip.members / Expenses tab until they accept.
    const allInviteesToSend = [
      ...pendingInvitees,
      ...legacyPendingMembers.map((m) => ({
        uid: m.uid,
        name: m.name,
        email: m.email,
        phone: m.phone,
        invitationId: m.invitationId,
      })),
    ].filter((inv) => inv.invitationId && (inv.uid || inv.email || inv.phone));

    if (allInviteesToSend.length > 0) {
      allInviteesToSend.forEach((member) => {
        const invId = member.invitationId!;
        const invPayload = stripUndefinedDeep({
          tripId: tripToSave.id,
          tripTitle: tripToSave.title,
          tripDestination: tripToSave.destination,
          tripDates: `${tripToSave.startDate} - ${tripToSave.endDate}`,
          inviterId: tripToSave.creatorId || userProfile?.id || 'creator',
          inviterName:
            tripToSave.creatorName ||
            userProfile?.displayName ||
            (isVi ? 'Trưởng đoàn' : 'Trip Leader'),
          inviteeName: member.name,
          inviteeEmail: member.email,
          inviteePhone: member.phone || '',
          inviteeUid: member.uid,
          status: 'pending',
          createdAt: new Date().toISOString(),
        });
        setDoc(doc(db, 'invitations', invId), invPayload).catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `invitations/${invId}`)
        );
      });

      const invitedNames = allInviteesToSend.map((m) => m.name).join(', ');
      showAppNotice(
        isVi
          ? `✉️ Đã tạo chuyến đi và gửi lời mời tham gia qua app tới: ${invitedNames}. Họ sẽ được thêm vào tab Chi tiêu khi đồng ý.`
          : `✉️ Created trip and sent in-app invitations to: ${invitedNames}. They will appear in Expenses once accepted.`,
        5000
      );
    }

    selectActiveTrip(tripToSave.id);
    selectActiveTab('itinerary');
    if (openAiArchitect) {
      setAiTargetTrip(tripToSave);
      setIsAIModalOpen(true);
    }
  };

  // 6b. Check if active trip has any completed activities
  const hasCompletedActivities = React.useMemo(() => {
    if (!activeTrip) return false;
    return activeTrip.days.some((d) => d.activities.some((a) => a.isCompleted));
  }, [activeTrip]);

  // 6c. Update Trip Details (Title, dates, destination, budget, cover...)
  const handleUpdateTrip = (tripId: string, updatedFields: Partial<Trip> & { rearrangeAllDays?: boolean }) => {
    let updatedTripToPersist: Trip | null = null;
    const nextTrips = tripsRef.current.map((t) => {
      if (t.id !== tripId) return t;

      const start = updatedFields.startDate || t.startDate;
      const end = updatedFields.endDate || t.endDate;

      let newDays = t.days;
      if (start && end) {
        const s = parseLocalDateInput(start);
        const e = parseLocalDateInput(end);
        const diffTime = e.getTime() - s.getTime();
        const newDaysCount = Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1);
        const oldDaysCount = t.days.length;

        if (newDaysCount > oldDaysCount) {
          if (updatedFields.rearrangeAllDays) {
            // Collect all existing activities from all previous days
            const allActivities = t.days.flatMap((d) => d.activities);
            const actsPerDay = Math.ceil(allActivities.length / newDaysCount);

            newDays = Array.from({ length: newDaysCount }, (_, idx) => {
              const dayNum = idx + 1;
              const dateObj = new Date(s);
              dateObj.setDate(s.getDate() + idx);
              const dateStr = getLocalDateString(dateObj);

              const dayActs = actsPerDay > 0
                ? allActivities.slice(idx * actsPerDay, (idx + 1) * actsPerDay)
                : [];

              return {
                dayNumber: dayNum,
                date: dateStr,
                title: isVi ? `Ngày ${dayNum}` : `Day ${dayNum}`,
                summary: '',
                activities: dayActs,
              };
            });
          } else {
            // Keep days 1 to oldDaysCount as they are, append new days (oldDaysCount + 1 to newDaysCount)
            const addedDays = Array.from({ length: newDaysCount - oldDaysCount }, (_, idx) => {
              const dayNum = oldDaysCount + idx + 1;
              const dateObj = new Date(s);
              dateObj.setDate(s.getDate() + oldDaysCount + idx);
              const dateStr = getLocalDateString(dateObj);

              return {
                dayNumber: dayNum,
                date: dateStr,
                title: isVi ? `Ngày ${dayNum}` : `Day ${dayNum}`,
                summary: '',
                activities: [],
              };
            });
            newDays = [...t.days, ...addedDays];
          }
        } else if (newDaysCount < oldDaysCount) {
          // Shortening trip: keep days 1 to newDaysCount, and merge any activities from days > newDaysCount
          // into the last day (newDaysCount) so NO activities or linked expenses are silently lost!
          const truncatedDays = t.days.slice(newDaysCount);
          const extraActivities = truncatedDays.flatMap((d) => d.activities);

          newDays = t.days.slice(0, newDaysCount).map((day, idx) => {
            const dayNum = idx + 1;
            const dateObj = new Date(s);
            dateObj.setDate(s.getDate() + idx);
            const dateStr = getLocalDateString(dateObj);

            if (dayNum === newDaysCount && extraActivities.length > 0) {
              return {
                ...day,
                date: dateStr,
                activities: [...day.activities, ...extraActivities],
              };
            }
            return {
              ...day,
              date: dateStr,
            };
          });
        }
      }

      const { rearrangeAllDays, ...fieldsToUpdate } = updatedFields;
      const updatedTrip: Trip = {
        ...t,
        ...fieldsToUpdate,
        days: newDays,
        updatedAt: new Date().toISOString(),
      };
      updatedTripToPersist = updatedTrip;
      return updatedTrip;
    });

    tripsRef.current = nextTrips;
    setTrips(nextTrips);
    saveCachedTripsForUser(userProfile?.id, nextTrips);
    if (updatedTripToPersist) {
      persistTripToFirestore(updatedTripToPersist);
    }
  };

  // 6d. Delete Active Trip (Only allowed if no activities are completed, with in-app confirm modal)
  const handleDeleteTrip = () => {
    if (!activeTrip) return;
    if (hasCompletedActivities) {
      showAppNotice(
        isVi
          ? 'Không thể xóa chuyến đi vì đã có hoạt động được đánh dấu hoàn thành!'
          : 'Cannot delete trip because it has completed activities!'
      );
      return;
    }

    setTripPendingDelete(activeTrip);
    setConfirmExpenseSettlementAck(false);
    setIsDeleteTripConfirmOpen(true);
  };

  const deleteTripSummary = React.useMemo(() => {
    const target = tripPendingDelete || activeTrip;
    if (!target) return null;
    return computeTripDeletionSummary(target, userProfile, isVi ? 'vi' : 'en');
  }, [tripPendingDelete, activeTrip, userProfile, isVi]);

  const confirmDeleteActiveTrip = async () => {
    const targetTrip = tripPendingDelete || activeTrip;
    if (!targetTrip || isDeletingTrip) return;

    const summary = computeTripDeletionSummary(targetTrip, userProfile, isVi ? 'vi' : 'en');
    if (summary.hasRecordedExpenses && !confirmExpenseSettlementAck) {
      return;
    }

    const targetId = targetTrip.id;
    setIsDeletingTrip(true);

    // Mark tombstone immediately so concurrent onSnapshot / persistTripToFirestore never resurrects it
    deletedTripIdsRef.current.add(targetId);
    pendingTripSyncIdsRef.current.delete(targetId);
    persistIdSet('tripmate_pending_trip_ids', pendingTripSyncIdsRef.current);
    try {
      localStorage.setItem(
        'tripmate_deleted_trip_ids',
        JSON.stringify(Array.from(deletedTripIdsRef.current).slice(-100))
      );
    } catch (e) {
      console.warn('Error saving deleted trip tombstone:', e);
    }

    try {
      // 1. Persist cross-user notifications to participating members & both sides of every debt pair BEFORE removing trip
      const notificationsToSend = buildTripDeletionNotifications({
        trip: targetTrip,
        actor: userProfile,
        summary,
        language: isVi ? 'vi' : 'en',
      });

      if (notificationsToSend.length > 0) {
        await Promise.all(
          notificationsToSend.map((n) =>
            setDoc(doc(db, 'user_notifications', n.id), stripUndefinedDeep(n))
          )
        );
      }

      // 2. Wait for Firestore deletion confirmation BEFORE reporting success
      await deleteDoc(doc(db, 'trips', targetId));

      // 3. Hard-clean orphaned Firestore invitations & trip-generated saved_places for this deleted trip
      const removedAiPlaceIds = new Set<string>();
      const detachedManualPlaceIds = new Set<string>();
      try {
        const [invSnap, linkedPlacesSnap] = await Promise.all([
          getDocs(query(collection(db, 'invitations'), where('tripId', '==', targetId), limit(200))),
          getDocs(query(collection(db, 'saved_places'), where('tripId', '==', targetId), limit(500))),
        ]);

        const cleanupTasks: Promise<unknown>[] = [];
        invSnap.forEach((invDoc) => {
          cleanupTasks.push(deleteDoc(invDoc.ref).catch(() => {}));
        });

        linkedPlacesSnap.forEach((placeDoc) => {
          if (placeDoc.id.startsWith('place-gen-')) {
            removedAiPlaceIds.add(placeDoc.id);
            deletedPlaceIdsRef.current.add(placeDoc.id);
            pendingPlaceSyncIdsRef.current.delete(placeDoc.id);
            cleanupTasks.push(deleteDoc(placeDoc.ref).catch(() => {}));
          } else {
            detachedManualPlaceIds.add(placeDoc.id);
            cleanupTasks.push(updateDoc(placeDoc.ref, { tripId: deleteField() }).catch(() => {}));
          }
        });

        if (cleanupTasks.length > 0) {
          await Promise.all(cleanupTasks);
        }
      } catch (orphanCleanupErr) {
        console.warn('Non-blocking orphaned trip cleanup warning:', orphanCleanupErr);
      }

      // Also drop any AI-generated places scoped to targetId from local state & users/{uid} backup
      const nextLocalPlaces = savedPlacesRef.current
        .filter((p) => {
          const isTripAiPlace = p.tripId === targetId && p.id.startsWith('place-gen-');
          if (isTripAiPlace) {
            removedAiPlaceIds.add(p.id);
            deletedPlaceIdsRef.current.add(p.id);
            pendingPlaceSyncIdsRef.current.delete(p.id);
          }
          return !removedAiPlaceIds.has(p.id) && !isTripAiPlace;
        })
        .map((p) => {
          if (p.tripId === targetId || detachedManualPlaceIds.has(p.id)) {
            const { tripId: _removedTripId, ...rest } = p;
            return rest as SavedPlace;
          }
          return p;
        });

      if (removedAiPlaceIds.size > 0 || detachedManualPlaceIds.size > 0) {
        persistIdSet('tripmate_deleted_place_ids', deletedPlaceIdsRef.current);
        persistIdSet('tripmate_pending_place_ids', pendingPlaceSyncIdsRef.current);
        savedPlacesRef.current = nextLocalPlaces;
        saveCachedSavedPlacesForUser(userProfile?.id, nextLocalPlaces);
        mirrorSavedPlacesToUserDoc(userProfile?.id, nextLocalPlaces);
        setSavedPlaces(nextLocalPlaces);
      }

      try {
        localStorage.removeItem(`tripmate_vault_pin_${targetId}`);
      } catch {}

      const remainingSync = tripsRef.current.filter((t) => t.id !== targetId);
      const fallbackActiveId = remainingSync[0]?.id || '';

      tripsRef.current = remainingSync;
      setTrips(remainingSync);
      saveCachedTripsForUser(userProfile?.id, remainingSync);

      selectActiveTrip(
        activeTripId === targetId ? fallbackActiveId : activeTripId
      );

      setIsDeleteTripConfirmOpen(false);
      setTripPendingDelete(null);
      setConfirmExpenseSettlementAck(false);

      const notifySummaryText =
        notificationsToSend.length > 0
          ? isVi
            ? summary.settlements.length > 0
              ? ` Đã gửi thông báo xóa chuyến đi & giải quyết ${summary.settlements.length} khoản tiền tới các thành viên.`
              : ` Đã gửi thông báo hủy chuyến đi tới ${summary.otherMembers.length} thành viên tham gia.`
            : summary.settlements.length > 0
            ? ` Sent deletion & ${summary.settlements.length} debt settlement notification(s) to members.`
            : ` Notified ${summary.otherMembers.length} participating member(s).`
          : '';

      showAppNotice(
        (isVi
          ? `Đã xóa chuyến đi "${targetTrip.title}".`
          : `Deleted trip "${targetTrip.title}".`) + notifySummaryText
      );
    } catch (err) {
      // Roll back tombstone so UI stays consistent with server state if delete was rejected
      deletedTripIdsRef.current.delete(targetId);
      try {
        localStorage.setItem(
          'tripmate_deleted_trip_ids',
          JSON.stringify(Array.from(deletedTripIdsRef.current).slice(-100))
        );
      } catch {}
      handleFirestoreError(err, OperationType.DELETE, `trips/${targetId}`);
      setIsDeleteTripConfirmOpen(false);
      setTripPendingDelete(null);
      showAppNotice(
        isVi
          ? `Không thể xóa chuyến đi "${targetTrip.title}" trên máy chủ. Vui lòng kiểm tra kết nối hoặc quyền truy cập và thử lại.`
          : `Failed to delete trip "${targetTrip.title}" from server. Please check connection or permissions and try again.`
      );
    } finally {
      setIsDeletingTrip(false);
    }
  };

  // 7. Saved Places Handlers (Thêm, Sửa, Xóa, Sắp xếp vào Lịch trình - 4-layer + Shared Trip real-time sync)
  const handleAddSavedPlace = (place: Omit<SavedPlace, 'id' | 'createdAt'>) => {
    const duplicate = findDuplicatePlaceByAddress(
      { address: place.address, cityName: place.cityName },
      effectiveSavedPlacesRef.current
    );
    if (duplicate) {
      showAppNotice(
        isVi
          ? `Địa điểm tại địa chỉ "${duplicate.address || place.address}" đã có trong hệ thống (${duplicate.name}).`
          : `A place at address "${duplicate.address || place.address}" already exists in the system (${duplicate.name}).`
      );
      return;
    }

    const ownerId = userProfile?.id || 'guest';
    const nowIso = new Date().toISOString();
    const targetTripId = place.tripId || activeTrip?.id;
    const newPlace = sanitizeSavedPlaceForFirestore(
      {
        ...place,
        id: `place-${Date.now()}`,
        ownerId,
        ...(userProfile?.displayName ? { ownerName: userProfile.displayName } : {}),
        ...(targetTripId ? { tripId: targetTripId } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      ownerId
    );
    const next = [newPlace, ...savedPlacesRef.current];
    saveCachedSavedPlacesForUser(userProfile?.id, next);
    mirrorSavedPlacesToUserDoc(userProfile?.id, next);
    setSavedPlaces(next);
    persistSavedPlaceToFirestore(newPlace, ownerId);

    if (targetTripId) {
      let updatedTripForPlace: Trip | null = null;
      const nextTrips = tripsRef.current.map((t) => {
        if (t.id !== targetTripId) return t;
        const existingTripPlaces = Array.isArray(t.savedPlaces) ? t.savedPlaces : [];
        const nextDeletedIds = Array.isArray(t.deletedPlaceIds)
          ? t.deletedPlaceIds.filter((delId) => delId !== newPlace.id)
          : undefined;
        const updatedTrip: Trip = stripUndefinedDeep({
          ...t,
          savedPlaces: [newPlace, ...existingTripPlaces.filter((p) => p.id !== newPlace.id)],
          ...(nextDeletedIds ? { deletedPlaceIds: nextDeletedIds } : {}),
          updatedAt: nowIso,
        });
        updatedTripForPlace = updatedTrip;
        return updatedTrip;
      });
      tripsRef.current = nextTrips;
      setTrips(nextTrips);
      saveCachedTripsForUser(userProfile?.id, nextTrips);
      if (updatedTripForPlace) {
        persistTripToFirestore(updatedTripForPlace);
      }
    }
  };

  const handleEditSavedPlace = (id: string, updated: Partial<SavedPlace>) => {
    const ownerId = userProfile?.id || 'guest';
    const nowIso = new Date().toISOString();
    const existingPlace = effectiveSavedPlacesRef.current.find((p) => p.id === id);
    if (!existingPlace) return;

    const candidateAddress = 'address' in updated ? updated.address : existingPlace.address;
    const candidateCity = updated.cityName ?? existingPlace.cityName;
    if (candidateAddress && String(candidateAddress).trim()) {
      const duplicate = findDuplicatePlaceByAddress(
        { address: candidateAddress, cityName: candidateCity },
        effectiveSavedPlacesRef.current,
        id
      );
      if (duplicate) {
        showAppNotice(
          isVi
            ? `Địa điểm tại địa chỉ "${duplicate.address || candidateAddress}" đã có trong hệ thống (${duplicate.name}).`
            : `A place at address "${duplicate.address || candidateAddress}" already exists in the system (${duplicate.name}).`
        );
        return;
      }
    }

    const preservedOwnerId = existingPlace.ownerId || ownerId;
    const nextCity = (updated.cityName ?? existingPlace.cityName ?? '').trim().toLowerCase();
    const activeDest = (activeTrip?.destination || '').trim().toLowerCase();
    const isActiveTripMatch = Boolean(
      activeTrip &&
        ((Array.isArray(activeTrip.savedPlaces) && activeTrip.savedPlaces.some((p) => p.id === id)) ||
          (activeDest && nextCity === activeDest))
    );
    const targetTripId = updated.tripId || existingPlace.tripId || (isActiveTripMatch ? activeTrip?.id : undefined);

    const updatedPlace = sanitizeSavedPlaceForFirestore(
      {
        ...existingPlace,
        ...updated,
        id,
        ownerId: preservedOwnerId,
        ...(targetTripId ? { tripId: targetTripId } : {}),
        updatedAt: nowIso,
      },
      preservedOwnerId
    );

    const isInUserPlaces = savedPlacesRef.current.some((p) => p.id === id);
    if (isInUserPlaces) {
      const next = savedPlacesRef.current.map((p) => (p.id === id ? updatedPlace : p));
      saveCachedSavedPlacesForUser(userProfile?.id, next);
      mirrorSavedPlacesToUserDoc(userProfile?.id, next);
      setSavedPlaces(next);
    }

    persistSavedPlaceToFirestore(updatedPlace, preservedOwnerId);

    const tripsToPersist: Trip[] = [];
    let anyEditUpdated = false;
    const nextEditedTrips = tripsRef.current.map((t) => {
      const hasPlaceInTrip = Array.isArray(t.savedPlaces) && t.savedPlaces.some((p) => p.id === id);
      if (t.id !== targetTripId && !hasPlaceInTrip) return t;
      anyEditUpdated = true;
      const existingTripPlaces = Array.isArray(t.savedPlaces) ? t.savedPlaces : [];
      const nextTripPlaces = hasPlaceInTrip
        ? existingTripPlaces.map((p) => (p.id === id ? updatedPlace : p))
        : [updatedPlace, ...existingTripPlaces];
      const updatedTrip: Trip = stripUndefinedDeep({
        ...t,
        savedPlaces: nextTripPlaces,
        updatedAt: nowIso,
      });
      tripsToPersist.push(updatedTrip);
      return updatedTrip;
    });
    if (anyEditUpdated) {
      tripsRef.current = nextEditedTrips;
      setTrips(nextEditedTrips);
      saveCachedTripsForUser(userProfile?.id, nextEditedTrips);
      tripsToPersist.forEach((ut) => persistTripToFirestore(ut));
    }
  };

  const handleDeleteSavedPlace = async (id: string) => {
    const nowIso = new Date().toISOString();
    const existingPlace = effectiveSavedPlacesRef.current.find((p) => p.id === id);

    deletedPlaceIdsRef.current.add(id);
    persistIdSet('tripmate_deleted_place_ids', deletedPlaceIdsRef.current);
    pendingPlaceSyncIdsRef.current.delete(id);
    persistIdSet('tripmate_pending_place_ids', pendingPlaceSyncIdsRef.current);

    const next = savedPlacesRef.current.filter((p) => p.id !== id);
    savedPlacesRef.current = next;
    saveCachedSavedPlacesForUser(userProfile?.id, next);
    mirrorSavedPlacesToUserDoc(userProfile?.id, next);
    setSavedPlaces(next);

    const deletedPlaceTripsToPersist: Trip[] = [];
    let anyDeleteUpdated = false;
    const nextDeletedTrips = tripsRef.current.map((t) => {
      const hasPlaceInTrip = Array.isArray(t.savedPlaces) && t.savedPlaces.some((p) => p.id === id);
      if (t.id !== existingPlace?.tripId && !hasPlaceInTrip) return t;
      anyDeleteUpdated = true;
      const nextTripPlaces = Array.isArray(t.savedPlaces)
        ? t.savedPlaces.filter((p) => p.id !== id)
        : [];
      const isSharedTrip = (t.members?.length || 0) > 1 || (t.memberUids?.length || 0) > 1;
      const prevDeleted = Array.isArray(t.deletedPlaceIds) ? t.deletedPlaceIds : [];
      const nextDeleted = Array.from(new Set([...prevDeleted, id])).slice(-50);
      const updatedTrip: Trip = stripUndefinedDeep({
        ...t,
        savedPlaces: nextTripPlaces,
        deletedPlaceIds: isSharedTrip ? nextDeleted : undefined,
        updatedAt: nowIso,
      });
      deletedPlaceTripsToPersist.push(updatedTrip);
      return updatedTrip;
    });
    if (anyDeleteUpdated) {
      tripsRef.current = nextDeletedTrips;
      setTrips(nextDeletedTrips);
      saveCachedTripsForUser(userProfile?.id, nextDeletedTrips);
      deletedPlaceTripsToPersist.forEach((ut) => persistTripToFirestore(ut));
    }

    try {
      await deleteDoc(doc(db, 'saved_places', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `saved_places/${id}`);
    }
  };

  const handleScheduleSavedPlaceToTrip = (
    tripId: string,
    dayNumber: number,
    place: SavedPlace,
    time: string
  ) => {
    let scheduledTripToPersist: Trip | null = null;
    const nextScheduledTrips = tripsRef.current.map((t) => {
      if (t.id === tripId) {
        const newActivity: ActivityItem = {
          id: `act-${Date.now()}`,
          time: time || '10:00 AM',
          title: place.name,
          locationName: place.address ? `${place.name}, ${place.address}` : `${place.name}, ${place.cityName}`,
          category: place.category,
          estimatedCost: place.estimatedCost || 0,
          notes: place.notes || '',
          isCompleted: false,
        };

        const updatedDays = t.days.map((d) => {
          if (d.dayNumber === dayNumber) {
            return { ...d, activities: [...d.activities, newActivity] };
          }
          return d;
        });

        const updatedTrip: Trip = {
          ...t,
          days: updatedDays,
          updatedAt: new Date().toISOString(),
        };
        scheduledTripToPersist = updatedTrip;
        return updatedTrip;
      }
      return t;
    });
    tripsRef.current = nextScheduledTrips;
    setTrips(nextScheduledTrips);
    saveCachedTripsForUser(userProfile?.id, nextScheduledTrips);
    if (scheduledTripToPersist) {
      persistTripToFirestore(scheduledTripToPersist);
    }

    selectActiveTrip(tripId);
    selectActiveTab('itinerary');
  };

  // 1. Loading splash screen while verifying auth session
  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F7F9FC] flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#B4D6FB] to-[#9CC6F7] p-0.5 shadow-md shadow-sky-900/10 flex items-center justify-center animate-pulse">
          <div className="w-full h-full bg-white rounded-[14px] flex items-center justify-center text-[#255A99]">
            <Compass className="w-6 h-6 animate-spin" />
          </div>
        </div>
        <div className="mt-4 text-xs font-bold text-[#1E2E45] tracking-wider">
          TripMate
        </div>
      </div>
    );
  }

  // 2. USER REQUIREMENT:
  // "lúc tk chưa login sẽ không hiển thị thông tin gì 
  // chỉ hiển thị màn hình login có thêm nút đăng ký dành cho người chưa đăng ký 
  // backgound màn hình login này phải đẹp chuyên nghiệp đơn giản và sang trọng"
  if (!userProfile) {
    return <AuthScreen />;
  }

  const tabs = [
    { id: 'expenses', label: t('tab.expenses'), icon: <CreditCard className="w-4 h-4" /> },
    { id: 'itinerary', label: t('tab.itinerary'), icon: <Compass className="w-4 h-4" /> },
    { id: 'map', label: t('tab.map'), icon: <MapIcon className="w-4 h-4" /> },
    { id: 'places', label: t('tab.places'), mobileLabel: isVi ? 'Địa điểm' : 'Places', icon: <BookmarkCheck className="w-4 h-4" /> },
    { id: 'vault', label: t('tab.vault'), mobileLabel: isVi ? 'Vé' : 'Vault', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'packing', label: t('tab.packing'), icon: <CheckSquare className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-dvh tm-canvas">
      
      {/* Top Header Navbar */}
      <Navbar
        trips={trips}
        activeTrip={activeTrip}
        onSelectTrip={(id) => selectActiveTrip(id)}
        onOpenNewTripModal={() => setIsNewTripModalOpen(true)}
        onOpenAIItineraryModal={() => setIsAIModalOpen(true)}
        onToggleAiChat={() => setIsAiChatOpen(!isAiChatOpen)}
        isAiChatOpen={isAiChatOpen}
      />

      {/* Offline Mode Indicator Banner */}
      {!isOnline && (
        <div className="bg-amber-600 text-white text-xs px-4 py-1.5 flex items-center justify-center gap-2 font-medium shadow-2xs select-none sticky top-0 z-40">
          <WifiOff className="w-3.5 h-3.5" />
          <span>{isVi ? 'Chế độ ngoại tuyến • Lịch trình & dữ liệu của bạn đã được lưu cục bộ an toàn' : 'Offline Mode • Your itinerary and data are safely cached offline'}</span>
        </div>
      )}

      {/* Online Toast Notification */}
      {showOnlineToast && (
        <div className="fixed bottom-24 sm:bottom-5 right-5 z-50 bg-emerald-700 text-white text-xs px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 duration-200">
          <Wifi className="w-4 h-4 text-emerald-200" />
          <span className="font-semibold">{isVi ? 'Đã kết nối lại Internet' : 'Internet connection restored'}</span>
        </div>
      )}

      {/* Main Container - Mobile Optimized */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-3 sm:pt-6 pb-[calc(5.25rem+env(safe-area-inset-bottom))] sm:pb-8 space-y-4 sm:space-y-5">
        {!activeTrip ? (
          <div className="tm-card rounded-3xl p-8 sm:p-12 text-center max-w-xl mx-auto my-8 space-y-4">
            {theme.id === 'classic' ? (
              <div className="w-16 h-16 rounded-2xl tm-btn-primary-soft flex items-center justify-center mx-auto">
                <Compass className="w-8 h-8" />
              </div>
            ) : (
              <ThemeEmptyScene themeId={theme.id} variant="trip" className="w-36 h-24" />
            )}
            <div className="space-y-1.5">
              <h2 className="font-display font-extrabold text-lg sm:text-xl tm-text-ink">
                {isVi ? 'Chưa có chuyến đi nào' : 'No trips yet'}
              </h2>
              <p className="text-xs sm:text-sm tm-text-muted leading-relaxed">
                {isVi
                  ? 'Tạo chuyến đi đầu tiên hoặc kiểm tra lời mời của bạn.'
                  : 'Create your first trip or check pending invites.'}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setIsNewTripModalOpen(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl tm-btn-primary text-xs font-bold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isVi ? 'Tạo chuyến đi mới' : 'Create New Trip'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsNotificationsModalOpen(true)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl tm-btn-soft text-xs font-bold transition-colors cursor-pointer"
              >
                <span>{isVi ? 'Kiểm tra lời mời / Thông báo' : 'Check Invitations & Notices'}</span>
              </button>
            </div>
          </div>
        ) : (
          <>
        {/* Trip Scenic Anime Postcard Hero Banner */}
        <div
          className={`relative z-30 w-full rounded-2xl sm:rounded-3xl border tm-border-theme shadow-md group flex flex-col justify-between p-3.5 sm:p-5 transition-all ${
            theme.id === 'classic' ||
            ((theme.group === 'palette' || theme.group === 'color') && !activeTrip.coverImage?.startsWith('data:image/'))
              ? 'min-h-[146px] sm:min-h-[188px]'
              : 'tm-hero-postcard min-h-[200px] sm:min-h-[252px] lg:min-h-[276px]'
          }`}
          style={{ background: theme.fallbackGradient }}
        >
          <div className="absolute inset-0 rounded-2xl sm:rounded-3xl overflow-hidden pointer-events-none">
            {(() => {
              const hasCustomUpload = Boolean(activeTrip.coverImage?.startsWith('data:image/'));
              const bannerSrc =
                theme.id === 'classic'
                  ? activeTrip.coverImage || ''
                  : hasCustomUpload
                  ? activeTrip.coverImage
                  : theme.bannerImage;
              if (!bannerSrc || heroBannerFailed) return null;
              return (
                <img
                  key={`${theme.id}-${bannerSrc.slice(0, 64)}`}
                  src={bannerSrc}
                  alt={activeTrip.title}
                  referrerPolicy="no-referrer"
                  onError={() => setHeroBannerFailed(true)}
                  onLoad={() => setHeroBannerFailed(false)}
                  className="w-full h-full object-cover object-center transition-transform duration-500 group-hover:scale-[1.015]"
                />
              );
            })()}

            {/* High-legibility theme scrim gradient overlay (top sky stays bright in anime/chill themes) */}
            <div
              className="absolute inset-0"
              style={{ background: 'var(--tm-hero-scrim)' }}
            />
          </div>

          {/* Top Bar inside Banner: Date on left, AI CTA + Overflow Menu on right */}
          <div className="relative z-10 flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <div className={`inline-flex items-center gap-1.5 flex-wrap ${
                theme.id === 'classic'
                  ? 'text-white/95'
                  : 'px-2.5 py-1 rounded-xl bg-white/85 text-[#1E2E45] backdrop-blur-md border border-white/90 shadow-xs'
              }`}>
                {activeTrip.country && activeTrip.country.trim().toLowerCase() !== activeTrip.destination.trim().toLowerCase() && (
                  <span className="text-[11px] font-bold uppercase tracking-wider shrink-0">
                    {activeTrip.country} ·
                  </span>
                )}
                <span className="text-[11px] sm:text-xs font-semibold shrink-0">
                  {activeTrip.startDate} — {activeTrip.endDate}
                </span>
              </div>
            </div>

            {/* Banner Actions */}
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Primary CTA: AI Itinerary */}
              <button
                type="button"
                onClick={() => {
                  setAiTargetTrip(activeTrip);
                  setIsAIModalOpen(true);
                }}
                className="px-3.5 py-1.5 tm-btn-primary rounded-2xl transition-all flex items-center gap-1.5 cursor-pointer min-h-[36px]"
                title={isVi ? 'Lịch trình AI' : 'AI Itinerary'}
                aria-label={isVi ? 'Lịch trình AI' : 'AI Itinerary'}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px] font-bold tracking-wide whitespace-nowrap">
                  AI
                </span>
              </button>

              {/* Mobile Overflow Button */}
              <button
                type="button"
                onClick={() => setIsTripActionMenuOpen(true)}
                aria-label={isVi ? 'Tùy chọn chuyến đi' : 'Trip options'}
                className={`sm:hidden w-9 h-9 rounded-xl active:scale-95 backdrop-blur-md border transition-all flex items-center justify-center cursor-pointer shadow-xs ${
                  theme.id === 'classic'
                    ? 'bg-slate-950/30 hover:bg-slate-950/50 text-white border-white/25'
                    : 'bg-white/85 hover:bg-white text-[#1E2E45] border-white/90'
                }`}
                title={isVi ? 'Tùy chọn chuyến đi' : 'Trip options'}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {/* Desktop Overflow Button */}
              <div ref={desktopTripMenuRef} className="hidden sm:block relative">
                <button
                  type="button"
                  onClick={() => setIsDesktopTripMenuOpen((prev) => !prev)}
                  aria-label={isVi ? 'Tùy chọn chuyến đi' : 'Trip options'}
                  aria-expanded={isDesktopTripMenuOpen}
                  className={`w-9 h-9 rounded-xl backdrop-blur-md border transition-all flex items-center justify-center cursor-pointer shadow-xs ${
                    theme.id === 'classic'
                      ? 'bg-slate-950/30 hover:bg-slate-950/50 text-white border-white/25'
                      : 'bg-white/85 hover:bg-white text-[#1E2E45] border-white/90'
                  }`}
                  title={isVi ? 'Tùy chọn chuyến đi' : 'Trip options'}
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {isDesktopTripMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 w-52 tm-card rounded-2xl py-1.5 z-50 animate-in fade-in zoom-in-95 duration-100">
                    <button
                      type="button"
                      onClick={() => {
                        setIsDesktopTripMenuOpen(false);
                        setIsShareLinkModalOpen(true);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold tm-text-primary hover:bg-[var(--tm-primary-soft)]/60 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5 tm-text-primary" />
                      <span>{isVi ? 'Mời bạn qua Link' : 'Invite via Share Link'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsDesktopTripMenuOpen(false);
                        setIsHandbookModalOpen(true);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold tm-text-ink hover:bg-[var(--tm-surface-soft)] flex items-center gap-2.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 tm-text-muted" />
                      <span>{isVi ? 'Cẩm nang' : 'Handbook'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsDesktopTripMenuOpen(false);
                        setIsEditTripModalOpen(true);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-semibold tm-text-ink hover:bg-[var(--tm-surface-soft)] flex items-center gap-2.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 tm-text-muted" />
                      <span>{isVi ? 'Sửa' : 'Edit'}</span>
                    </button>
                    <div className="my-1 border-t tm-divider" />
                    <button
                      type="button"
                      onClick={() => {
                        setIsDesktopTripMenuOpen(false);
                        handleDeleteTrip();
                      }}
                      className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center gap-2.5 ${
                        hasCompletedActivities
                          ? 'text-slate-400 cursor-not-allowed opacity-60'
                          : 'text-rose-600 hover:bg-rose-50 cursor-pointer'
                      }`}
                      title={
                        hasCompletedActivities
                          ? (isVi ? 'Chỉ được xóa chuyến đi nếu chưa có hoạt động nào hoàn thành' : 'Cannot delete: has completed activities')
                          : (isVi ? 'Xóa chuyến đi' : 'Delete Trip')
                      }
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{isVi ? 'Xóa' : 'Delete'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom section of Banner: Title & Metadata */}
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 min-w-0 max-w-full">
            <div className="min-w-0 flex-1">
              <h1
                className="font-display font-bold text-xl sm:text-2xl lg:text-3xl text-white tracking-tight truncate max-w-full drop-shadow-md"
                title={activeTrip.title}
              >
                {activeTrip.title}
              </h1>

              {/* Sub-details: Destination, Budget, Weather */}
              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 text-xs text-white/95 mt-1 drop-shadow-xs font-medium">
                <span className="flex items-center gap-1 text-white font-semibold">
                  <MapPin className="w-3.5 h-3.5 text-sky-200 shrink-0" />
                  {activeTrip.destination}
                </span>
                <span className="text-white/50">·</span>
                <span className="flex items-center gap-1 font-bold text-emerald-200 tabular-nums">
                  <Wallet className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
                  <span>{formatMoney(activeTrip.budgetTotal, activeTrip.currency, lang)}</span>
                </span>
                <span className="text-white/50">·</span>
                <RealtimeWeatherBadge destination={activeTrip.destination} />
              </div>
            </div>
          </div>
        </div>

        {/* Swipeable & Draggable Navigation Tab Bar */}
        <SwipeableTabBar
          tabs={tabs}
          activeTab={activeTab}
          onSelectTab={(tabId) => selectActiveTab(tabId as TabType)}
          mobileMoreTabIds={['vault', 'packing']}
        />

        {/* Tab View Contents */}
        <div className="transition-all duration-300">
          {activeTab === 'itinerary' && (
            <ItineraryView
              trip={activeTrip}
              savedPlaces={effectiveSavedPlaces}
              onAddActivity={handleAddActivity}
              onEditActivity={handleEditActivity}
              onToggleActivityCheck={handleToggleActivityCheck}
              onDeleteActivity={handleDeleteActivity}
              onOpenAIModal={() => {
                setAiTargetTrip(activeTrip);
                setIsAIModalOpen(true);
              }}
              onAddExpense={handleAddExpense}
              onSaveActivityExpense={handleSaveActivityExpense}
              onDeleteExpense={handleDeleteExpense}
              onNavigateToExpenses={() => selectActiveTab('expenses')}
              externalQuickAddTrigger={quickAddActivitySeq}
            />
          )}

          {activeTab === 'map' && (
            <InteractiveMapView trip={activeTrip} savedPlaces={effectiveSavedPlaces} />
          )}

          {activeTab === 'places' && (
            <SavedPlacesView
              savedPlaces={effectiveSavedPlaces}
              activeTrip={activeTrip}
              trips={trips}
              onAddPlace={handleAddSavedPlace}
              onEditPlace={handleEditSavedPlace}
              onDeletePlace={handleDeleteSavedPlace}
              onScheduleToTrip={handleScheduleSavedPlaceToTrip}
            />
          )}

          {activeTab === 'expenses' && (
            <ExpenseSplitterView
              trip={activeTrip}
              onAddExpense={handleAddExpense}
              onDeleteExpense={handleDeleteExpense}
              onAddMember={handleAddMember}
              onUpdateMember={handleUpdateMember}
              onDeleteMember={handleDeleteMember}
              onSetFundHolder={handleSetFundHolder}
              onUpdateExpense={handleUpdateExpense}
              onUpdateTrip={handleUpdateTrip}
              externalQuickAction={expenseQuickAction}
              onConsumeQuickAction={() => setExpenseQuickAction(null)}
            />
          )}

          {activeTab === 'packing' && (
            <PackingListView
              trip={activeTrip}
              onToggleItem={handleTogglePackingItem}
              onAddItem={handleAddPackingItem}
              onEditItem={handleEditPackingItem}
              onDeleteItem={handleDeletePackingItem}
              onGenerateAiPackingList={handleGenerateAiPackingList}
              isAiLoading={isAiPackingLoading}
            />
          )}

          {activeTab === 'vault' && (
            <TravelVaultView
              trip={activeTrip}
              onAddDocument={handleAddDocument}
              onEditDocument={handleEditDocument}
              onDeleteDocument={handleDeleteDocument}
              onUpdateTrip={handleUpdateTrip}
            />
          )}
        </div>
          </>
        )}
      </main>

      {/* Mobile Floating '+' Quick-Add FAB */}
      {activeTrip && (
        <div className="sm:hidden fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] right-4 z-40 flex flex-col items-end gap-2">
          {isQuickAddFabOpen && (
            <div className="flex flex-col items-end gap-2 animate-in fade-in slide-in-from-bottom-2 duration-150">
              <button
                type="button"
                onClick={() => {
                  setIsQuickAddFabOpen(false);
                  selectActiveTab('expenses');
                  setExpenseQuickAction({ type: 'scan-receipt', seq: Date.now() });
                }}
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl tm-btn-primary text-xs font-bold shadow-lg transition-colors cursor-pointer"
              >
                <Receipt className="w-4 h-4" />
                <span>{isVi ? '+ Quét hóa đơn AI' : '+ Scan Receipt AI'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsQuickAddFabOpen(false);
                  selectActiveTab('expenses');
                  setExpenseQuickAction({ type: 'add-expense', seq: Date.now() });
                }}
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl tm-btn-primary text-xs font-bold shadow-lg transition-colors cursor-pointer"
              >
                <CreditCard className="w-4 h-4" />
                <span>{isVi ? '+ Thêm chi tiêu' : '+ Add Expense'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsQuickAddFabOpen(false);
                  selectActiveTab('itinerary');
                  setQuickAddActivitySeq((s) => s + 1);
                }}
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl tm-btn-primary text-xs font-bold shadow-lg transition-colors cursor-pointer"
              >
                <Calendar className="w-4 h-4" />
                <span>{isVi ? '+ Thêm hoạt động' : '+ Add Activity'}</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsQuickAddFabOpen((prev) => !prev)}
            aria-label={isVi ? 'Thao tác nhanh' : 'Quick Add'}
            className={`w-12 h-12 rounded-full tm-btn-primary shadow-xl border border-white/30 flex items-center justify-center transition-all cursor-pointer ${
              isQuickAddFabOpen ? 'rotate-45' : 'active:scale-95'
            }`}
          >
            <Plus className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* AI Itinerary Generator Modal */}
      {activeTrip && (
        <AIItineraryModal
          key={aiTargetTrip?.id || activeTrip.id}
          isOpen={isAIModalOpen}
          onClose={() => {
            setIsAIModalOpen(false);
            setAiTargetTrip(null);
          }}
          onApplyGeneratedItinerary={handleApplyGeneratedItinerary}
          targetTrip={aiTargetTrip || activeTrip}
          savedPlaces={effectiveSavedPlaces}
          initialDestination={aiTargetTrip ? aiTargetTrip.destination : activeTrip.destination}
          initialDurationDays={aiTargetTrip ? aiTargetTrip.days.length : (activeTrip.days?.length || 3)}
          initialBudget={aiTargetTrip ? aiTargetTrip.budgetTotal : activeTrip.budgetTotal}
        />
      )}

      {/* Floating AI Assistant Chat */}
      {activeTrip && (
        <AIAssistantChat
          isOpen={isAiChatOpen}
          onClose={() => setIsAiChatOpen(false)}
          trip={activeTrip}
          onAddActivity={handleAddActivity}
          onAddDocument={handleAddDocument}
          onAddExpense={handleAddExpense}
          onNavigateToTab={(tab) => selectActiveTab(tab)}
        />
      )}

      {/* Share Link Modal */}
      {activeTrip && (
        <ShareTripLinkModal
          isOpen={isShareLinkModalOpen}
          onClose={() => setIsShareLinkModalOpen(false)}
          trip={activeTrip}
          onUpdateTrip={handleUpdateTrip}
        />
      )}

      {/* Join Trip via Share Link Modal */}
      <JoinTripByLinkModal
        isOpen={joinLinkState.isOpen}
        trip={joinLinkState.trip}
        error={joinLinkState.error}
        isJoining={joinLinkState.isJoining}
        onConfirmJoin={handleConfirmJoinByShareLink}
        onClose={handleCloseJoinLinkModal}
      />

      {/* New Trip Modal */}
      <NewTripModal
        isOpen={isNewTripModalOpen}
        onClose={() => setIsNewTripModalOpen(false)}
        onCreateTrip={handleCreateTrip}
      />

      {/* Edit Trip Modal */}
      {isEditTripModalOpen && activeTrip && (
        <EditTripModal
          key={activeTrip.id}
          isOpen={isEditTripModalOpen}
          onClose={() => setIsEditTripModalOpen(false)}
          trip={activeTrip}
          onUpdateTrip={handleUpdateTrip}
        />
      )}

      {/* Travel Handbook / Print PDF Modal */}
      {isHandbookModalOpen && activeTrip && (
        <TravelHandbookModal
          trip={activeTrip}
          isOpen={isHandbookModalOpen}
          onClose={() => setIsHandbookModalOpen(false)}
        />
      )}

      {/* Auth / Profile Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
      />

      {/* In-app Notifications / Trip Invitations Modal */}
      <NotificationsModal
        isOpen={isNotificationsModalOpen}
        onClose={() => setIsNotificationsModalOpen(false)}
        activeTrip={activeTrip}
        trips={trips}
        onUpdateTrip={handleUpdateTrip}
        onSelectTrip={(tripId) => {
          selectActiveTrip(tripId);
          selectActiveTab('expenses');
        }}
      />

      {/* Mobile Trip Action Bottom Sheet (Option A - Spacious & Luxe) */}
      {isTripActionMenuOpen && activeTrip && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-50 bg-sky-950/35 backdrop-blur-xs flex flex-col justify-end sm:hidden animate-in fade-in duration-150"
          onClick={() => setIsTripActionMenuOpen(false)}
        >
          <div
            className="tm-card rounded-t-3xl border-b-0 shadow-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto animate-in slide-in-from-bottom-8 duration-200 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Grab handle bar */}
            <div className="w-12 h-1.5 rounded-full bg-slate-300 mx-auto -mt-1" />

            {/* Trip summary header */}
            <div className="flex items-start justify-between border-b tm-divider pb-3 pt-1">
              <div className="min-w-0 pr-2">
                <span className="text-[10px] font-bold uppercase tracking-wider tm-text-primary">
                  {activeTrip.country}
                </span>
                <h4 className="font-display font-extrabold text-base tm-text-ink truncate mt-0.5">
                  {activeTrip.title}
                </h4>
                <p className="text-xs tm-text-muted flex items-center gap-1 mt-0.5">
                  <MapPin className="w-3.5 h-3.5 opacity-70 shrink-0" />
                  <span>{activeTrip.destination}</span>
                  <span>·</span>
                  <span>{activeTrip.startDate} — {activeTrip.endDate}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTripActionMenuOpen(false)}
                className="p-2 tm-text-muted hover:text-[var(--tm-ink)] hover:bg-[var(--tm-surface-soft)] rounded-xl transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Actions list - secondary trip actions tucked inside ⋯ menu (AI Itinerary is primary on Banner) */}
            <div className="space-y-2">
              {/* Invite via Share Link */}
              <button
                type="button"
                onClick={() => {
                  setIsShareLinkModalOpen(true);
                  setIsTripActionMenuOpen(false);
                }}
                className="tm-btn-primary-soft w-full flex items-center justify-between p-3.5 rounded-2xl active:scale-[0.99] transition-all text-left cursor-pointer min-h-[48px]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/80 tm-text-primary flex items-center justify-center shrink-0">
                    <Link2 className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold tm-text-ink">
                    {isVi ? 'Mời bạn qua Link chia sẻ' : 'Invite via Share Link'}
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 tm-text-primary shrink-0" />
              </button>

              {/* Export Travel Handbook PDF */}
              <button
                type="button"
                onClick={() => {
                  setIsHandbookModalOpen(true);
                  setIsTripActionMenuOpen(false);
                }}
                className="tm-card-soft w-full flex items-center justify-between p-3.5 rounded-2xl hover:bg-[var(--tm-primary-soft)] active:scale-[0.99] transition-all text-left cursor-pointer min-h-[48px]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <Printer className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold tm-text-ink">
                    {isVi ? 'Cẩm nang PDF' : 'Travel Handbook PDF'}
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 tm-text-muted shrink-0" />
              </button>

              {/* Edit Trip */}
              <button
                type="button"
                onClick={() => {
                  setIsEditTripModalOpen(true);
                  setIsTripActionMenuOpen(false);
                }}
                className="tm-card-soft w-full flex items-center justify-between p-3.5 rounded-2xl hover:bg-[var(--tm-primary-soft)] active:scale-[0.99] transition-all text-left cursor-pointer min-h-[48px]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/80 tm-text-ink flex items-center justify-center shrink-0">
                    <Edit3 className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-bold tm-text-ink">
                    {isVi ? 'Sửa chuyến đi' : 'Edit Trip'}
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 tm-text-muted shrink-0" />
              </button>

              {/* Delete Trip */}
              <button
                type="button"
                onClick={() => {
                  setIsTripActionMenuOpen(false);
                  handleDeleteTrip();
                }}
                className={`w-full flex items-center justify-between p-3.5 rounded-2xl border transition-all text-left min-h-[48px] ${
                  hasCompletedActivities
                    ? 'bg-slate-50/60 border-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                    : 'bg-rose-50/60 hover:bg-rose-100/70 border-rose-200 text-rose-700 active:scale-[0.99] cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    hasCompletedActivities ? 'bg-slate-200 text-slate-400' : 'bg-rose-100 text-rose-600'
                  }`}>
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold">
                      {isVi ? 'Xóa chuyến đi' : 'Delete Trip'}
                    </div>
                    {hasCompletedActivities && (
                      <div className="text-xs text-slate-500">
                        {isVi ? 'Đã có hoạt động hoàn thành' : 'Contains completed items'}
                      </div>
                    )}
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
              </button>
            </div>

            {/* Close Button */}
            <button
              type="button"
              onClick={() => setIsTripActionMenuOpen(false)}
              className="w-full py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
            >
              {isVi ? 'Đóng' : 'Close'}
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* In-app Delete Trip Confirmation Modal */}
      {isDeleteTripConfirmOpen && (tripPendingDelete || activeTrip) && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-50 bg-sky-950/35 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => {
            if (isDeletingTrip) return;
            setIsDeleteTripConfirmOpen(false);
            setTripPendingDelete(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative tm-card w-full max-w-md rounded-3xl shadow-2xl p-5 space-y-4 animate-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto"
          >
            <button
              type="button"
              disabled={isDeletingTrip}
              onClick={() => {
                setIsDeleteTripConfirmOpen(false);
                setTripPendingDelete(null);
                setConfirmExpenseSettlementAck(false);
              }}
              aria-label={isVi ? 'Đóng' : 'Close'}
              className="absolute top-3.5 right-3.5 p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-start gap-3 pr-7">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display font-bold tm-text-ink text-sm sm:text-base">
                  {isVi ? 'Xóa chuyến đi?' : 'Delete Trip?'}
                </h3>
                <p className="text-xs tm-text-muted mt-1 leading-relaxed">
                  {isVi
                    ? `Bạn có chắc chắn muốn xóa chuyến đi "${(tripPendingDelete || activeTrip)!.title}" không? Hành động này không thể hoàn tác.`
                    : `Are you sure you want to delete "${(tripPendingDelete || activeTrip)!.title}"? This action cannot be undone.`}
                </p>
              </div>
            </div>

            {deleteTripSummary && deleteTripSummary.hasOtherMembers && (
              <div className="p-3 rounded-xl bg-teal-50/80 border border-teal-200 text-xs text-teal-900 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span>
                    {isVi
                      ? `Chuyến đi có ${deleteTripSummary.otherMembers.length} thành viên khác tham gia`
                      : `${deleteTripSummary.otherMembers.length} other participating member(s)`}
                  </span>
                </div>
                <p className="text-[11px] text-teal-800 leading-relaxed">
                  {isVi
                    ? `Sau khi xóa, hệ thống sẽ tự động gửi thông báo tới: ${deleteTripSummary.otherMembers.map((m) => m.name).join(', ')}.`
                    : `Upon deletion, notifications will be sent to: ${deleteTripSummary.otherMembers.map((m) => m.name).join(', ')}.`}
                </p>
              </div>
            )}

            {deleteTripSummary && deleteTripSummary.hasRecordedExpenses && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5 text-xs">
                <div className="font-bold text-amber-900 flex items-center gap-1.5">
                  <DollarSign className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    {isVi
                      ? `Chuyến đi đã ghi nhận ${deleteTripSummary.recordedExpensesCount} khoản chi tiêu (${formatMoney(deleteTripSummary.totalSpent, deleteTripSummary.currency, lang)})`
                      : `${deleteTripSummary.recordedExpensesCount} recorded expense(s) (${formatMoney(deleteTripSummary.totalSpent, deleteTripSummary.currency, lang)})`}
                  </span>
                </div>

                {deleteTripSummary.settlements.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-amber-900">
                      {isVi
                        ? 'Công nợ cần gửi thông báo giải quyết cho cả 2 bên:'
                        : 'Unsettled balances (notifications sent to both sides):'}
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {deleteTripSummary.settlements.map((s, idx) => (
                        <div
                          key={`${s.fromId}-${s.toId}-${idx}`}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 text-[11px]"
                        >
                          <span className="font-semibold text-slate-800">
                            {s.fromName} {isVi ? 'thiếu' : 'owes'} {s.toName}
                          </span>
                          <span className="font-extrabold text-rose-600">
                            {formatMoney(s.amount, s.currency, lang)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-amber-800">
                    {isVi
                      ? 'Các khoản chi tiêu đã cân bằng công nợ; hệ thống vẫn sẽ thông báo cho thành viên biết chuyến đi đã bị xóa.'
                      : 'Expenses are currently balanced; members will still be notified that the trip was deleted.'}
                  </p>
                )}

                <label className="flex items-start gap-2 pt-1.5 border-t border-amber-200/80 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmExpenseSettlementAck}
                    onChange={(e) => setConfirmExpenseSettlementAck(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400 text-rose-600 focus:ring-rose-500 cursor-pointer"
                  />
                  <span className="text-[11px] font-semibold text-slate-800 leading-snug">
                    {isVi
                      ? 'Xác nhận xóa và gửi thông báo công nợ cho nhóm.'
                      : 'Confirm deletion and notify group of balances.'}
                  </span>
                </label>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isDeletingTrip}
                onClick={() => {
                  setIsDeleteTripConfirmOpen(false);
                  setTripPendingDelete(null);
                  setConfirmExpenseSettlementAck(false);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 rounded-xl cursor-pointer transition-colors"
              >
                {isVi ? 'Hủy' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={
                  isDeletingTrip ||
                  Boolean(deleteTripSummary?.hasRecordedExpenses && !confirmExpenseSettlementAck)
                }
                onClick={confirmDeleteActiveTrip}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-xs cursor-pointer transition-colors"
              >
                {isDeletingTrip
                  ? (isVi ? 'Đang xóa & gửi thông báo...' : 'Deleting & notifying...')
                  : deleteTripSummary && (deleteTripSummary.hasOtherMembers || deleteTripSummary.hasRecordedExpenses)
                  ? (isVi ? 'Xác nhận xóa & gửi thông báo' : 'Confirm Delete & Notify')
                  : (isVi ? 'Xác nhận xóa' : 'Confirm Delete')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* In-app Warning / Notice Toast */}
      {appNotice && (
        <div className="fixed bottom-24 sm:bottom-6 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-6 z-50 max-w-md w-[calc(100%-2rem)] sm:w-auto tm-card px-4 py-3 rounded-2xl shadow-xl border-amber-300 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-3 duration-200">
          <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
            <Trash2 className="w-4 h-4" />
          </div>
          <p className="text-xs font-semibold tm-text-ink leading-relaxed flex-1">
            {appNotice}
          </p>
          <button
            type="button"
            onClick={() => setAppNotice(null)}
            className="tm-text-muted hover:tm-text-ink p-1 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Floating Invitation Acceptance Toast */}
      {invitationToast && (
        <div className="fixed bottom-24 sm:bottom-6 right-6 z-50 max-w-md tm-card px-4 py-3 rounded-2xl shadow-xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-3 duration-200">
          <div className="w-8 h-8 rounded-full bg-[var(--tm-primary-soft)] tm-text-primary flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <p className="text-xs font-semibold tm-text-ink leading-relaxed flex-1">
            {invitationToast}
          </p>
          <button
            onClick={() => setInvitationToast(null)}
            className="tm-text-muted hover:tm-text-ink p-1 rounded-lg"
          >
            ✕
          </button>
        </div>
      )}

    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <LanguageProvider>
          <AppContent />
        </LanguageProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
