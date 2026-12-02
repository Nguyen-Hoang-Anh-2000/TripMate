import { Trip } from '../types';

export type PersistentTabType = 'itinerary' | 'expenses' | 'map' | 'places' | 'vault' | 'packing';

const VALID_TABS: ReadonlySet<string> = new Set([
  'itinerary',
  'expenses',
  'map',
  'places',
  'vault',
  'packing',
]);

const IDB_NAME = 'tripmate_idb_v1';
const IDB_STORE = 'cache';
const IDB_VERSION = 1;

const openIdb = (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

export const idbGet = async <T>(key: string): Promise<T | null> => {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

export const idbSet = async <T>(key: string, value: T): Promise<boolean> => {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(value, key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
};

export const getActiveTripStorageKey = (userId?: string | null): string | null => {
  const cleanId = (userId || '').trim();
  return cleanId ? `tripmate_active_trip_${cleanId}` : null;
};

export const getActiveTabStorageKey = (userId?: string | null): string | null => {
  const cleanId = (userId || '').trim();
  return cleanId ? `tripmate_active_tab_${cleanId}` : null;
};

export const loadActiveTripIdForUser = (userId?: string | null): string => {
  const key = getActiveTripStorageKey(userId);
  if (!key || typeof localStorage === 'undefined') return '';
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
};

export const saveActiveTripIdForUser = (userId: string | undefined | null, tripId: string): void => {
  const key = getActiveTripStorageKey(userId);
  if (!key || !tripId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, tripId);
  } catch {
    // Ignore storage error
  }
};

export const loadActiveTabForUser = (userId?: string | null): PersistentTabType => {
  const key = getActiveTabStorageKey(userId);
  if (!key || typeof localStorage === 'undefined') return 'itinerary';
  try {
    const val = localStorage.getItem(key) || '';
    return VALID_TABS.has(val) ? (val as PersistentTabType) : 'itinerary';
  } catch {
    return 'itinerary';
  }
};

export const saveActiveTabForUser = (userId: string | undefined | null, tab: PersistentTabType): void => {
  const key = getActiveTabStorageKey(userId);
  if (!key || !VALID_TABS.has(tab) || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, tab);
  } catch {
    // Ignore storage error
  }
};

/**
 * Strips heavy inline base64 images (> 40KB) ONLY for the synchronous localStorage fallback
 * when the browser's 5MB localStorage quota is exceeded. Full images remain safely stored
 * in IndexedDB and Firestore.
 */
export const stripHeavyImagesForLocalStorageFallback = (trips: Trip[]): Trip[] => {
  return trips.map((trip) => ({
    ...trip,
    coverImage:
      trip.coverImage && trip.coverImage.startsWith('data:image/') && trip.coverImage.length > 40000
        ? ''
        : trip.coverImage,
    documents: Array.isArray(trip.documents)
      ? trip.documents.map((doc) => ({
          ...doc,
          urlOrFilename:
            doc.urlOrFilename && doc.urlOrFilename.startsWith('data:image/') && doc.urlOrFilename.length > 40000
              ? ''
              : doc.urlOrFilename,
          imageUrl:
            doc.imageUrl && doc.imageUrl.startsWith('data:image/') && doc.imageUrl.length > 40000
              ? ''
              : doc.imageUrl,
        }))
      : [],
    expenses: Array.isArray(trip.expenses)
      ? trip.expenses.map((exp) => ({
          ...exp,
          receiptImageUrl:
            exp.receiptImageUrl && exp.receiptImageUrl.startsWith('data:image/') && exp.receiptImageUrl.length > 40000
              ? ''
              : exp.receiptImageUrl,
        }))
      : [],
  }));
};

const parseTimeMs = (iso?: string): number => {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
};

export const pickNewerTrip = (a: Trip, b: Trip, pendingSyncIds: Set<string>): Trip => {
  const aPending = pendingSyncIds.has(a.id);
  const bPending = pendingSyncIds.has(b.id);
  if (aPending && !bPending) return a;
  if (bPending && !aPending) return b;
  const aMs = parseTimeMs(a.updatedAt);
  const bMs = parseTimeMs(b.updatedAt);
  if (aMs !== bMs) return aMs > bMs ? a : b;
  return a;
};

export const mergeTripListsPreservingOrder = ({
  prevTrips,
  incomingTrips,
  deletedTripIds,
  pendingTripSyncIds,
}: {
  prevTrips: Trip[];
  incomingTrips: Trip[];
  deletedTripIds: Set<string>;
  pendingTripSyncIds: Set<string>;
}): Trip[] => {
  const incomingById = new Map<string, Trip>();
  incomingTrips.forEach((t) => {
    if (!t?.id || deletedTripIds.has(t.id)) return;
    incomingById.set(t.id, t);
  });

  const merged: Trip[] = [];
  const seen = new Set<string>();

  // 1. Keep previous order for already-known trips so UI doesn't jump across reloads/snapshots
  prevTrips.forEach((lt) => {
    if (!lt?.id || deletedTripIds.has(lt.id) || seen.has(lt.id)) return;
    seen.add(lt.id);
    const rt = incomingById.get(lt.id);
    if (rt) {
      merged.push(pickNewerTrip(lt, rt, pendingTripSyncIds));
    } else if (lt.id.startsWith('trip-') || pendingTripSyncIds.has(lt.id)) {
      merged.push(lt);
    }
  });

  // 2. Append any newly discovered remote/IDB trips
  incomingTrips.forEach((rt) => {
    if (!rt?.id || deletedTripIds.has(rt.id) || seen.has(rt.id)) return;
    seen.add(rt.id);
    merged.push(rt);
  });

  return merged;
};
