import type { SavedPlace, Trip } from '../types.ts';
import { stripUndefinedDeep } from './firestoreSanitizer.ts';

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

export const normalizeAddressForDuplicateCheck = (address?: string | null): string => {
  const raw = String(address || '').trim();
  if (!raw) return '';

  return raw
    .toLowerCase()
    .replace(/(^|[\s,;.(])(?:việt\s+nam|viet\s+nam|vietnam)(?=$|[\s,;.)])/g, '$1 ')
    .replace(/(^|[\s,;.(])(?:số|so)\s+(?=\d)/g, '$1')
    .replace(/(^|[\s,;.(])(?:đường|duong|đ\.)\s+/g, '$1')
    .replace(/(^|[\s,;.(])(?:thành\s+phố|thanh\s+pho|tp\.?)\s+/g, '$1')
    .replace(/(^|[\s,;.(])(?:tỉnh|tinh)\s+/g, '$1')
    .replace(/(^|[\s,;.(])(?:phường|phuong|p)\.?\s*(\d+[a-z]?)(?=$|[\s,;.)])/g, '$1p$2 ')
    .replace(/(^|[\s,;.(])(?:quận|quan|q)\.?\s*(\d+[a-z]?)(?=$|[\s,;.)])/g, '$1q$2 ')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*\/\s*/g, '/')
    .replace(/[.,;:()\-_'"`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

export const buildComparablePlaceAddressKey = (
  address?: string | null,
  cityName?: string | null
): { addressOnly: string; withCity: string; city: string } => {
  const addressOnly = normalizeAddressForDuplicateCheck(address);
  const city = normalizeAddressForDuplicateCheck(cityName);
  if (!addressOnly) {
    return { addressOnly: '', withCity: '', city };
  }
  const withCity =
    city && !addressOnly.includes(city)
      ? `${addressOnly} ${city}`.replace(/\s+/g, ' ').trim()
      : addressOnly;
  return { addressOnly, withCity, city };
};

export const isSamePlaceAddress = (
  candidate: { address?: string | null; cityName?: string | null },
  existing: { address?: string | null; cityName?: string | null }
): boolean => {
  const a = buildComparablePlaceAddressKey(candidate.address, candidate.cityName);
  const b = buildComparablePlaceAddressKey(existing.address, existing.cityName);
  if (!a.addressOnly || !b.addressOnly) return false;
  if (a.addressOnly === b.addressOnly) {
    // If both specify different non-empty cities and neither address includes a city, avoid cross-city false positives
    if (a.city && b.city && a.city !== b.city && !a.addressOnly.includes(a.city) && !b.addressOnly.includes(b.city)) {
      return false;
    }
    return true;
  }
  return Boolean(a.withCity && b.withCity && a.withCity === b.withCity);
};

export const findDuplicatePlaceByAddress = (
  candidate: { address?: string | null; cityName?: string | null },
  places: SavedPlace[],
  excludePlaceId?: string | null
): SavedPlace | null => {
  const candidateKey = buildComparablePlaceAddressKey(candidate.address, candidate.cityName);
  if (!candidateKey.addressOnly) return null;

  for (const place of places) {
    if (!place?.id || (excludePlaceId && place.id === excludePlaceId)) continue;
    if (!place.address || !String(place.address).trim()) continue;
    if (isSamePlaceAddress(candidate, place)) {
      return place;
    }
  }
  return null;
};

export interface SystemPlaceLike {
  id?: string | null;
  name?: string | null;
  address?: string | null;
  locationName?: string | null;
  cityName?: string | null;
}

const CITY_ALIAS_GROUPS: string[][] = [
  ['ho chi minh', 'sai gon', 'saigon', 'tphcm', 'tp hcm', 'hcm'],
  ['ha noi', 'hanoi'],
  ['da nang', 'danang', 'hoi an', 'hoian'],
  ['da lat', 'dalat'],
  ['vung tau', 'vungtau'],
  ['phu quoc', 'phuquoc'],
  ['nha trang', 'nhatrang'],
  ['tokyo', 'japan', 'nhat ban'],
];

const normalizeSystemText = (str?: string | null): string =>
  String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();

const normalizeSystemPlaceKey = (name?: string | null): string =>
  normalizeSystemText(name)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const areSimilarSystemPlaceNames = (a?: string | null, b?: string | null): boolean => {
  const ka = normalizeSystemPlaceKey(a);
  const kb = normalizeSystemPlaceKey(b);
  if (!ka || !kb) return false;
  if (ka === kb || ka.includes(kb) || kb.includes(ka)) return true;
  const wordsA = new Set(ka.split(' ').filter((w) => w.length > 2));
  const wordsB = new Set(kb.split(' ').filter((w) => w.length > 2));
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  let overlap = 0;
  wordsA.forEach((w) => {
    if (wordsB.has(w)) overlap += 1;
  });
  const ratio = overlap / Math.min(wordsA.size, wordsB.size);
  return overlap >= 3 && ratio >= 0.75;
};

const areCompatibleCities = (cityA?: string | null, cityB?: string | null, addressB?: string | null): boolean => {
  const a = normalizeSystemText(cityA);
  const b = normalizeSystemText(cityB);
  const addrB = normalizeSystemText(addressB);
  if (!a || !b || a === 'global' || b === 'global') return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  if (addrB && (addrB.includes(a) || a.includes(addrB))) return true;
  return CITY_ALIAS_GROUPS.some(
    (group) =>
      group.some((alias) => a.includes(alias)) &&
      group.some((alias) => b.includes(alias) || (addrB && addrB.includes(alias)))
  );
};

export const hasSpecificStreetAddress = (
  address?: string | null,
  cityName?: string | null
): boolean => {
  const { addressOnly, city } = buildComparablePlaceAddressKey(address, cityName);
  if (!addressOnly || addressOnly.length < 4) return false;
  if (city && addressOnly === city) return false;
  return true;
};

export const isDuplicateSystemPlace = (
  candidate: SystemPlaceLike,
  existingPlaces: SystemPlaceLike[],
  options?: { excludePlaceId?: string | null }
): boolean => {
  const candName = String(candidate.name || '').trim();
  const candAddress = String(candidate.address || candidate.locationName || '').trim();
  const candCity = String(candidate.cityName || '').trim();
  if (!candName && !candAddress) return false;

  const candHasSpecificAddr = hasSpecificStreetAddress(candAddress, candCity);
  const excludePlaceId = options?.excludePlaceId;

  for (const existing of existingPlaces) {
    if (!existing) continue;
    if (excludePlaceId && existing.id && existing.id === excludePlaceId) continue;

    const exName = String(existing.name || '').trim();
    const exAddress = String(existing.address || existing.locationName || '').trim();
    const exCity = String(existing.cityName || '').trim();

    if (candHasSpecificAddr && hasSpecificStreetAddress(exAddress, exCity)) {
      if (
        isSamePlaceAddress(
          { address: candAddress, cityName: candCity },
          { address: exAddress, cityName: exCity }
        )
      ) {
        return true;
      }
    }

    if (candName && exName && areSimilarSystemPlaceNames(candName, exName)) {
      if (areCompatibleCities(candCity, exCity, exAddress)) {
        return true;
      }
      const normCandName = normalizeSystemPlaceKey(candName);
      const normExName = normalizeSystemPlaceKey(exName);
      if (normCandName === normExName && normCandName.split(' ').length >= 3) {
        return true;
      }
    }
  }

  return false;
};

export const filterOutExistingSystemPlaces = <T extends SystemPlaceLike>(
  candidates: T[],
  existingPlaces: SystemPlaceLike[]
): T[] => {
  const accepted: T[] = [];
  for (const cand of candidates) {
    if (!cand) continue;
    if (isDuplicateSystemPlace(cand, existingPlaces)) continue;
    if (isDuplicateSystemPlace(cand, accepted)) continue;
    accepted.push(cand);
  }
  return accepted;
};

export const buildCompactSystemPlaceList = (
  places: SystemPlaceLike[],
  maxCount: number = 500
): Array<{ id?: string; name: string; cityName: string; address?: string }> => {
  const result: Array<{ id?: string; name: string; cityName: string; address?: string }> = [];
  for (const p of places) {
    if (result.length >= maxCount) break;
    const name = String(p?.name || '').trim().slice(0, 200);
    const address = String(p?.address || p?.locationName || '').trim().slice(0, 300);
    const cityName = String(p?.cityName || '').trim().slice(0, 150);
    if (!name && !address) continue;
    const item = {
      ...(p?.id ? { id: String(p.id) } : {}),
      name,
      cityName,
      ...(address ? { address } : {}),
    };
    if (!isDuplicateSystemPlace(item, result)) {
      result.push(item);
    }
  }
  return result;
};


