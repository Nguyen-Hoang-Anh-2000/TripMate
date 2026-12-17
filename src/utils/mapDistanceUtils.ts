export interface ComparablePlaceInput {
  id: string;
  title: string;
  locationName?: string;
  lat: number;
  lng: number;
  dayNumber?: number;
  time?: string;
  source?: 'itinerary' | 'saved';
}

export interface ComparedPlaceResult extends ComparablePlaceInput {
  selectionIndex: number;
  distanceFromOriginKm: number;
  rankNearest: number;
  deltaFromNearestKm: number;
  percentOfMax: number;
}

export interface ComparisonLeg {
  fromId: string;
  toId: string;
  fromRank: number;
  toRank: number;
  fromTitle: string;
  toTitle: string;
  distanceKm: number;
}

export interface DistanceComparisonSummary {
  items: ComparedPlaceResult[];
  itemsSortedByNearest: ComparedPlaceResult[];
  legs: ComparisonLeg[];
  nearestItem: ComparedPlaceResult | null;
  secondNearestItem: ComparedPlaceResult | null;
  farthestItem: ComparedPlaceResult | null;
  legsChainKm: number;
}

export const COMPARISON_PALETTE = [
  '#059669', // #1 Nearest - Emerald
  '#0284c7', // #2 - Sky
  '#7c3aed', // #3 - Violet
  '#ea580c', // #4 - Orange
  '#db2777', // #5 - Pink
  '#0d9488', // #6 - Teal
  '#d97706', // #7 - Amber
  '#2563eb', // #8 - Blue
];

export const getComparisonColor = (rankIndexZeroBased: number): string =>
  COMPARISON_PALETTE[Math.max(0, rankIndexZeroBased) % COMPARISON_PALETTE.length];

/**
 * Haversine formula to calculate straight-line distance in km,
 * multiplied by 1.22 urban road factor (matches map route estimates).
 */
export const calculateDistanceKm = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightDistance = R * c;
  return Math.round(straightDistance * 1.22 * 100) / 100;
};

export const formatDistance = (km: number): string => {
  if (km < 1) {
    const meters = Math.max(10, Math.round(km * 1000));
    return `${meters} m`;
  }
  return `${km.toFixed(1)} km`;
};

export const formatEstimatedTravelTime = (km: number, isVi: boolean): string => {
  if (km <= 0.05) return isVi ? '~1 phút' : '~1 min';
  // Walking speed (~4.5 km/h) for short distances < 0.8 km, city transport (~28 km/h) otherwise
  const minutes =
    km < 0.8
      ? Math.max(1, Math.round((km / 4.5) * 60))
      : Math.max(2, Math.round((km / 28) * 60));
  if (minutes >= 60) {
    const hrs = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return isVi
      ? rem > 0
        ? `~${hrs}g ${rem}p`
        : `~${hrs} giờ`
      : rem > 0
      ? `~${hrs}h ${rem}m`
      : `~${hrs}h`;
  }
  return isVi ? `~${minutes} phút` : `~${minutes} min`;
};

export const buildDistanceComparisonSummary = (
  origin: { lat: number; lng: number },
  selectedPlaces: ComparablePlaceInput[]
): DistanceComparisonSummary => {
  if (selectedPlaces.length === 0) {
    return {
      items: [],
      itemsSortedByNearest: [],
      legs: [],
      nearestItem: null,
      secondNearestItem: null,
      farthestItem: null,
      legsChainKm: 0,
    };
  }

  const rawWithDist = selectedPlaces.map((place, index) => ({
    ...place,
    selectionIndex: index,
    distanceFromOriginKm: calculateDistanceKm(origin.lat, origin.lng, place.lat, place.lng),
  }));

  const sortedAsc = [...rawWithDist].sort(
    (a, b) => a.distanceFromOriginKm - b.distanceFromOriginKm
  );
  const rankMap = new Map<string, number>();
  sortedAsc.forEach((item, idx) => {
    rankMap.set(item.id, idx + 1);
  });

  const minDistance = sortedAsc[0].distanceFromOriginKm;
  const maxDistance = sortedAsc[sortedAsc.length - 1].distanceFromOriginKm;

  const items: ComparedPlaceResult[] = rawWithDist.map((item) => ({
    ...item,
    rankNearest: rankMap.get(item.id) || 1,
    deltaFromNearestKm:
      Math.round(Math.max(0, item.distanceFromOriginKm - minDistance) * 100) / 100,
    percentOfMax:
      maxDistance > 0
        ? Math.max(10, Math.round((item.distanceFromOriginKm / maxDistance) * 100))
        : 100,
  }));

  const itemsSortedByNearest = [...items].sort((a, b) => a.rankNearest - b.rankNearest);

  const legs: ComparisonLeg[] = [];
  let legsChainKm = 0;
  for (let i = 0; i < itemsSortedByNearest.length - 1; i++) {
    const from = itemsSortedByNearest[i];
    const to = itemsSortedByNearest[i + 1];
    const dist = calculateDistanceKm(from.lat, from.lng, to.lat, to.lng);
    legsChainKm += dist;
    legs.push({
      fromId: from.id,
      toId: to.id,
      fromRank: from.rankNearest,
      toRank: to.rankNearest,
      fromTitle: from.title,
      toTitle: to.title,
      distanceKm: dist,
    });
  }

  return {
    items,
    itemsSortedByNearest,
    legs,
    nearestItem: itemsSortedByNearest[0] || null,
    secondNearestItem: itemsSortedByNearest[1] || null,
    farthestItem: itemsSortedByNearest[itemsSortedByNearest.length - 1] || null,
    legsChainKm: Math.round(legsChainKm * 100) / 100,
  };
};
