import { SavedPlace, Trip } from '../types';
import { stripUndefinedDeep } from './firestoreSanitizer';

export const getUserSavedPlacesCacheKey = (userId?: string | null): string | null => {
  const cleanId = (userId || '').trim();
  if (!cleanId) return null;
  return `tripmate_saved_places_${cleanId}`;
};

export const sanitizeSavedPlaceForFirestore = (
  place: SavedPlace,
  ownerId: string
): SavedPlace => {
  const safeId = String(place.id || `place-${Date.now()}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  const safeOwnerId = String(ownerId || place.ownerId || 'guest')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  const safeTripId = place.tripId
    ? String(place.tripId)
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 128)
    : '';
  const safeOwnerName =
    place.ownerName !== undefined && String(place.ownerName).trim()
      ? String(place.ownerName).trim().slice(0, 150)
      : '';
  const createdIso = String(place.createdAt || new Date().toISOString()).slice(0, 50);
  const updatedIso = String(place.updatedAt || place.createdAt || createdIso).slice(0, 50);

  const normalized: SavedPlace = {
    id: safeId || `place-${Date.now()}`,
    ownerId: safeOwnerId || 'guest',
    ...(safeOwnerName ? { ownerName: safeOwnerName } : {}),
    ...(safeTripId ? { tripId: safeTripId } : {}),
    cityName: String(place.cityName || '').trim().slice(0, 150) || 'Global',
    name: String(place.name || '').trim().slice(0, 200) || 'Saved Place',
    category: String(place.category || 'sightseeing').trim().slice(0, 50) || 'sightseeing',
    ...(place.address !== undefined && String(place.address).trim()
      ? { address: String(place.address).trim().slice(0, 300) }
      : {}),
    ...(typeof place.estimatedCost === 'number' && Number.isFinite(place.estimatedCost)
      ? { estimatedCost: place.estimatedCost }
      : {}),
    ...(place.currency !== undefined && String(place.currency).trim()
      ? { currency: String(place.currency).trim().slice(0, 10) }
      : {}),
    ...(typeof place.rating === 'number' && Number.isFinite(place.rating)
      ? { rating: place.rating }
      : {}),
    ...(place.notes !== undefined && String(place.notes).trim()
      ? { notes: String(place.notes).trim().slice(0, 2000) }
      : {}),
    ...(place.source !== undefined && String(place.source).trim()
      ? { source: String(place.source).trim().slice(0, 1000) }
      : {}),
    ...(place.openTime !== undefined && String(place.openTime).trim()
      ? { openTime: String(place.openTime).trim().slice(0, 20) }
      : {}),
    ...(place.closeTime !== undefined && String(place.closeTime).trim()
      ? { closeTime: String(place.closeTime).trim().slice(0, 20) }
      : {}),
    createdAt: createdIso,
    updatedAt: updatedIso,
  };

  return stripUndefinedDeep(normalized);
};

const getPlaceTimestampMs = (place: SavedPlace): number => {
  const ts = new Date(place.updatedAt || place.createdAt || 0).getTime();
  return Number.isFinite(ts) ? ts : 0;
};

export const sortSavedPlaces = (places: SavedPlace[]): SavedPlace[] => {
  return [...places].sort((a, b) => {
    const timeDiff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) return timeDiff;
    return (b.rating || 0) - (a.rating || 0);
  });
};

export const mergeSavedPlacesWithRemote = ({
  prevPlaces,
  remotePlaces,
  deletedPlaceIds,
  pendingSyncIds,
}: {
  prevPlaces: SavedPlace[];
  remotePlaces: SavedPlace[];
  deletedPlaceIds: Set<string>;
  pendingSyncIds: Set<string>;
}): SavedPlace[] => {
  const byId = new Map<string, SavedPlace>();

  // 1. Add remote places that haven't been locally deleted
  remotePlaces.forEach((rp) => {
    if (!rp?.id || deletedPlaceIds.has(rp.id)) return;
    byId.set(rp.id, rp);
  });

  // 2. Overlay any locally-created or locally-edited items (pending, newer updatedAt, or local place-*)
  prevPlaces.forEach((lp) => {
    if (!lp?.id || deletedPlaceIds.has(lp.id)) return;
    const existingRemote = byId.get(lp.id);
    if (!existingRemote) {
      if (pendingSyncIds.has(lp.id) || lp.id.startsWith('place-')) {
        byId.set(lp.id, lp);
      }
      return;
    }
    if (pendingSyncIds.has(lp.id) || getPlaceTimestampMs(lp) > getPlaceTimestampMs(existingRemote)) {
      byId.set(lp.id, lp);
    }
  });

  return sortSavedPlaces(Array.from(byId.values()));
};

export const mergeSavedPlaceSources = (
  sources: SavedPlace[][],
  deletedPlaceIds: Set<string>,
  pendingSyncIds: Set<string> = new Set()
): SavedPlace[] => {
  const byId = new Map<string, SavedPlace>();
  sources.forEach((list) => {
    if (!Array.isArray(list)) return;
    list.forEach((place) => {
      if (!place?.id || deletedPlaceIds.has(place.id)) return;
      const existing = byId.get(place.id);
      if (!existing) {
        byId.set(place.id, place);
        return;
      }
      if (
        (pendingSyncIds.has(place.id) && !pendingSyncIds.has(existing.id)) ||
        getPlaceTimestampMs(place) > getPlaceTimestampMs(existing)
      ) {
        byId.set(place.id, place);
      }
    });
  });
  return sortSavedPlaces(Array.from(byId.values()));
};

/**
 * Merges the signed-in user's own saved places with places shared across any accessible trips.
 * Honors both local tombstones and per-trip `deletedPlaceIds` so group additions, edits, and
 * deletions sync consistently across all participating trip members while preserving trip isolation.
 */
export const mergeAccessibleTripSavedPlaces = ({
  userPlaces,
  trips,
  localDeletedPlaceIds,
  pendingSyncIds = new Set<string>(),
}: {
  userPlaces: SavedPlace[];
  trips: Trip[];
  localDeletedPlaceIds: Set<string>;
  pendingSyncIds?: Set<string>;
}): SavedPlace[] => {
  const combinedDeleted = new Set<string>(localDeletedPlaceIds);
  const tripPlaceLists: SavedPlace[][] = [];

  trips.forEach((trip) => {
    if (!trip?.id) return;
    if (Array.isArray(trip.deletedPlaceIds)) {
      trip.deletedPlaceIds.forEach((id) => {
        if (typeof id === 'string' && id) combinedDeleted.add(id);
      });
    }
    if (Array.isArray(trip.savedPlaces) && trip.savedPlaces.length > 0) {
      tripPlaceLists.push(
        trip.savedPlaces.map((p) => (p.tripId ? p : { ...p, tripId: trip.id }))
      );
    }
  });

  return mergeSavedPlaceSources(
    [userPlaces, ...tripPlaceLists],
    combinedDeleted,
    pendingSyncIds
  );
};
