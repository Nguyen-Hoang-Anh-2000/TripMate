import { SavedPlace } from '../types';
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

  const normalized: SavedPlace = {
    id: safeId || `place-${Date.now()}`,
    ownerId: safeOwnerId || 'guest',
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
      ? { source: String(place.source).trim().slice(0, 200) }
      : {}),
    ...(place.openTime !== undefined && String(place.openTime).trim()
      ? { openTime: String(place.openTime).trim().slice(0, 20) }
      : {}),
    ...(place.closeTime !== undefined && String(place.closeTime).trim()
      ? { closeTime: String(place.closeTime).trim().slice(0, 20) }
      : {}),
    createdAt: String(place.createdAt || new Date().toISOString()).slice(0, 50),
  };

  return stripUndefinedDeep(normalized);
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

  // 2. Overlay any locally-created or locally-edited pending items so reloads or in-flight writes never lose data
  prevPlaces.forEach((lp) => {
    if (!lp?.id || deletedPlaceIds.has(lp.id)) return;
    if (!byId.has(lp.id) || pendingSyncIds.has(lp.id)) {
      if (pendingSyncIds.has(lp.id) || lp.id.startsWith('place-')) {
        byId.set(lp.id, lp);
      }
    }
  });

  return Array.from(byId.values()).sort((a, b) => {
    const timeDiff = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) return timeDiff;
    return (b.rating || 0) - (a.rating || 0);
  });
};
