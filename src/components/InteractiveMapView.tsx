import React, { useEffect, useRef, useState, useMemo } from 'react';
import L from 'leaflet';
import { Trip, ActivityItem, SavedPlace } from '../types';
import {
  MapPin, Navigation, Calendar, ChevronDown, ChevronUp, LocateFixed,
  ArrowLeftRight, Check, X, RotateCcw, Search
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatMoney } from '../utils/formatCurrency';
import { formatToDDMMYYYY } from './ItineraryView';
import {
  calculateDistanceKm,
  formatDistance,
  formatEstimatedTravelTime,
  getComparisonColor,
  buildDistanceComparisonSummary,
  ComparablePlaceInput,
} from '../utils/mapDistanceUtils';

export { formatDistance };

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface InteractiveMapViewProps {
  trip: Trip;
  savedPlaces?: SavedPlace[];
}

type MapMode = 'google-roadmap' | 'google-satellite' | 'google-terrain';
type SortMode = 'itinerary' | 'nearest' | 'compare';

export interface ResolvedWaypoint {
  activity: ActivityItem;
  dayNumber: number;
  dayDate?: string;
  dayTitle?: string;
  orderInDay: number;
  globalOrder: number;
  lat: number;
  lng: number;
  distanceKm?: number;
  rankNearest?: number;
}

export const getRankLabel = (rank: number, isVi: boolean): string => {
  if (isVi) {
    if (rank === 1) return 'Gần nhất (#1)';
    if (rank === 2) return 'Gần nhì (#2)';
    if (rank === 3) return 'Gần thứ 3 (#3)';
    return `Thứ #${rank}`;
  } else {
    if (rank === 1) return 'Nearest (#1)';
    if (rank === 2) return '2nd Nearest (#2)';
    if (rank === 3) return '3rd Nearest (#3)';
    return `#${rank}`;
  }
};

export const InteractiveMapView: React.FC<InteractiveMapViewProps> = ({ trip, savedPlaces = [] }) => {
  const { lang } = useLanguage();
  const isVi = lang === 'vi';
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersMapRef = useRef<Map<string, L.Marker>>(new Map());

  const [selectedActivity, setSelectedActivity] = useState<ActivityItem | null>(null);
  const [mapMode, setMapMode] = useState<MapMode>('google-roadmap');
  const [sortMode, setSortMode] = useState<SortMode>('itinerary');
  const [selectedDayFilter, setSelectedDayFilter] = useState<'all' | number>('all');

  // Collapse/Expand state for each day in itinerary list (default expanded, toggled by chevron-up/chevron-down)
  const [collapsedDays, setCollapsedDays] = useState<Record<number, boolean>>({});
  // Mobile bottom-sheet drawer toggle for Route Stops so map occupies primary mobile viewport
  const [isMobileStopsOpen, setIsMobileStopsOpen] = useState(false);

  const toggleDayCollapse = (dayNumber: number) => {
    setCollapsedDays((prev) => ({
      ...prev,
      [dayNumber]: !prev[dayNumber],
    }));
  };

  // User device current location state for distance calculation & sorting
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
    label: string;
    isSimulated?: boolean;
  } | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'locating' | 'granted' | 'denied' | 'unavailable'>('idle');

  // Multi-place distance comparison state (any number of user-selected places)
  const [compareSelectedIds, setCompareSelectedIds] = useState<string[]>([]);
  const [compareSearchQuery, setCompareSearchQuery] = useState('');
  const [isComparePickerOpen, setIsComparePickerOpen] = useState(false);
  const comparePickerRef = useRef<HTMLDivElement>(null);

  // Day Droplist state (no search)
  const [isDayDropdownOpen, setIsDayDropdownOpen] = useState(false);
  const dayDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dayDropdownRef.current && !dayDropdownRef.current.contains(e.target as Node)) {
        setIsDayDropdownOpen(false);
      }
      if (comparePickerRef.current && !comparePickerRef.current.contains(e.target as Node)) {
        setIsComparePickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Reset selected comparison stops when switching to a different trip
  useEffect(() => {
    setCompareSelectedIds([]);
    setCompareSearchQuery('');
    setIsComparePickerOpen(false);
  }, [trip.id]);

  // Helper to get destination center coordinates
  const getDestinationCoords = (dest: string): [number, number] => {
    const d = dest.toLowerCase();
    if (d.includes('đà lạt') || d.includes('da lat') || d.includes('dalat')) return [11.9404, 108.4583];
    if (d.includes('vũng tàu') || d.includes('vung tau')) return [10.3460, 107.0843];
    if (d.includes('đà nẵng') || d.includes('da nang')) return [16.0544, 108.2022];
    if (d.includes('hà nội') || d.includes('ha noi') || d.includes('hanoi')) return [21.0285, 105.8542];
    if (d.includes('hồ chí minh') || d.includes('saigon') || d.includes('sài gòn')) return [10.8231, 106.6297];
    if (d.includes('phú quốc') || d.includes('phu quoc')) return [10.2899, 103.9840];
    if (d.includes('nha trang')) return [12.2388, 109.1967];
    if (d.includes('hội an') || d.includes('hoi an')) return [15.8801, 108.3380];
    if (d.includes('huế') || d.includes('hue')) return [16.4637, 107.5909];
    if (d.includes('sapa') || d.includes('sa pa')) return [22.3364, 103.8438];
    if (d.includes('hạ long') || d.includes('ha long')) return [20.9599, 107.0425];
    if (d.includes('quy nhơn') || d.includes('quy nhon')) return [13.7820, 109.2197];
    if (d.includes('mũi né') || d.includes('mui ne') || d.includes('phan thiết')) return [10.9333, 108.1000];
    if (d.includes('cần thơ') || d.includes('can tho')) return [10.0452, 105.7469];
    if (d.includes('tokyo') || d.includes('japan')) return [35.6762, 139.6503];
    if (d.includes('paris') || d.includes('france')) return [48.8566, 2.3522];
    if (d.includes('positano') || d.includes('amalfi') || d.includes('italy')) return [40.6281, 14.4850];
    return [11.9404, 108.4583];
  };

  const [baseLat, baseLng] = useMemo(() => getDestinationCoords(trip.destination), [trip.destination]);

  // Fetch device's real GPS location or fallback to destination center
  const ensureUserLocation = (forceRefresh = false) => {
    if (userLocation && !userLocation.isSimulated && !forceRefresh) return;

    setIsLocating(true);
    setGpsStatus('locating');
    if (!('geolocation' in navigator)) {
      setGpsStatus('unavailable');
      setUserLocation({
        lat: baseLat,
        lng: baseLng,
        label: isVi ? `Trung tâm ${trip.destination}` : `${trip.destination} Center`,
        isSimulated: true,
      });
      setIsLocating(false);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsStatus('granted');
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
          label: isVi ? 'Vị trí hiện tại của thiết bị (GPS)' : 'Device Current Location (GPS)',
          isSimulated: false,
        });
        setIsLocating(false);
      },
      (err) => {
        setGpsStatus(err?.code === 1 ? 'denied' : 'unavailable');
        setUserLocation((prev) =>
          prev && !prev.isSimulated
            ? prev
            : {
                lat: baseLat,
                lng: baseLng,
                label: isVi ? `Trung tâm ${trip.destination}` : `${trip.destination} Center`,
                isSimulated: true,
              }
        );
        setIsLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: forceRefresh ? 0 : 15000 }
    );
  };

  const handleActivateNearestSort = () => {
    setSortMode('nearest');
    ensureUserLocation(!userLocation || Boolean(userLocation.isSimulated));
  };

  const handleActivateCompareMode = () => {
    setSortMode('compare');
    ensureUserLocation(!userLocation || Boolean(userLocation.isSimulated));
  };

  const toggleComparePlace = (id: string) => {
    setCompareSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleCompareRef = useRef(toggleComparePlace);
  toggleCompareRef.current = toggleComparePlace;

  // Build resolved waypoints with coordinates, day info, and distances
  const allResolvedWaypoints = useMemo<ResolvedWaypoint[]>(() => {
    const list: ResolvedWaypoint[] = [];
    const totalCount = trip.days.reduce((sum, d) => sum + d.activities.length, 0);
    let globalIdx = 0;

    // Effective reference point for distance calculation (user location if available, otherwise destination center)
    const refLat = userLocation ? userLocation.lat : baseLat;
    const refLng = userLocation ? userLocation.lng : baseLng;

    trip.days.forEach((day) => {
      day.activities.forEach((act, idxInDay) => {
        let lat = act.lat;
        let lng = act.lng;

        if (!lat || !lng) {
          const angle = (globalIdx / Math.max(totalCount, 1)) * Math.PI * 2;
          const radius = 0.011 + (globalIdx % 4) * 0.007;
          lat = baseLat + Math.sin(angle) * radius;
          lng = baseLng + Math.cos(angle) * radius;
        }

        const distanceKm = calculateDistanceKm(refLat, refLng, lat, lng);

        list.push({
          activity: act,
          dayNumber: day.dayNumber,
          dayDate: day.date,
          dayTitle: day.title,
          orderInDay: idxInDay + 1,
          globalOrder: globalIdx + 1,
          lat,
          lng,
          distanceKm,
        });

        globalIdx++;
      });
    });

    return list;
  }, [trip.days, baseLat, baseLng, userLocation]);

  // Filter waypoints by selected day ('all' or specific dayNumber) and compute nearest ranks
  const filteredWaypoints = useMemo<ResolvedWaypoint[]>(() => {
    const base =
      selectedDayFilter === 'all'
        ? allResolvedWaypoints
        : allResolvedWaypoints.filter((w) => w.dayNumber === selectedDayFilter);

    const sortedByDist = [...base].sort(
      (a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)
    );
    const rankMap = new Map<string, number>();
    sortedByDist.forEach((item, index) => {
      rankMap.set(item.activity.id, index + 1);
    });

    const withRanks = base.map((item) => ({
      ...item,
      rankNearest: rankMap.get(item.activity.id),
    }));

    if (sortMode === 'nearest') {
      return [...withRanks].sort(
        (a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)
      );
    }

    return withRanks;
  }, [allResolvedWaypoints, selectedDayFilter, sortMode]);

  // Catalog of all places available for distance comparison (itinerary stops + matching saved places)
  const comparableCatalog = useMemo<ComparablePlaceInput[]>(() => {
    const items: ComparablePlaceInput[] = filteredWaypoints.map((w) => ({
      id: w.activity.id,
      title: w.activity.title,
      locationName: w.activity.locationName,
      lat: w.lat,
      lng: w.lng,
      dayNumber: w.dayNumber,
      time: w.activity.time,
      source: 'itinerary',
    }));

    const existingNames = new Set(
      allResolvedWaypoints.map((w) => w.activity.title.trim().toLowerCase())
    );
    const destLower = trip.destination.trim().toLowerCase();

    const matchingSaved = savedPlaces.filter((sp) => {
      if (existingNames.has(sp.name.trim().toLowerCase())) return false;
      const cityLower = (sp.cityName || '').trim().toLowerCase();
      if (!destLower || !cityLower) return true;
      return cityLower.includes(destLower) || destLower.includes(cityLower);
    });

    matchingSaved.forEach((sp, idx) => {
      const spWithCoords = sp as SavedPlace & { lat?: number; lng?: number };
      let lat = typeof spWithCoords.lat === 'number' ? spWithCoords.lat : undefined;
      let lng = typeof spWithCoords.lng === 'number' ? spWithCoords.lng : undefined;
      if ((lat === undefined || lng === undefined) && sp.source) {
        const coordMatch = sp.source.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
        if (coordMatch) {
          lat = parseFloat(coordMatch[1]);
          lng = parseFloat(coordMatch[2]);
        }
      }
      if (lat === undefined || lng === undefined) {
        const angle = ((idx + 0.5) / Math.max(matchingSaved.length, 1)) * Math.PI * 2;
        const radius = 0.015 + (idx % 3) * 0.008;
        lat = baseLat + Math.sin(angle) * radius;
        lng = baseLng + Math.cos(angle) * radius;
      }
      items.push({
        id: `saved-${sp.id}`,
        title: sp.name,
        locationName: sp.address || sp.cityName,
        lat,
        lng,
        source: 'saved',
      });
    });

    return items;
  }, [filteredWaypoints, allResolvedWaypoints, savedPlaces, trip.destination, baseLat, baseLng]);

  const effectiveOrigin = useMemo(
    () =>
      userLocation || {
        lat: baseLat,
        lng: baseLng,
        label: isVi ? `Trung tâm ${trip.destination}` : `${trip.destination} Center`,
        isSimulated: true,
      },
    [userLocation, baseLat, baseLng, isVi, trip.destination]
  );

  const selectedComparablePlaces = useMemo(() => {
    const byId = new Map(comparableCatalog.map((item) => [item.id, item]));
    return compareSelectedIds
      .map((id) => byId.get(id))
      .filter((item): item is ComparablePlaceInput => Boolean(item));
  }, [comparableCatalog, compareSelectedIds]);

  const comparisonSummary = useMemo(
    () => buildDistanceComparisonSummary(effectiveOrigin, selectedComparablePlaces),
    [effectiveOrigin, selectedComparablePlaces]
  );

  const comparisonRankById = useMemo(() => {
    const map = new Map<string, { rank: number; color: string; distanceKm: number }>();
    comparisonSummary.itemsSortedByNearest.forEach((item) => {
      map.set(item.id, {
        rank: item.rankNearest,
        color: getComparisonColor(item.rankNearest - 1),
        distanceKm: item.distanceFromOriginKm,
      });
    });
    return map;
  }, [comparisonSummary]);

  const filteredCompareCatalog = useMemo(() => {
    const normalizeText = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .trim();
    const q = normalizeText(compareSearchQuery);
    if (!q) return comparableCatalog;
    return comparableCatalog.filter((item) => {
      const hay = normalizeText(
        `${item.title} ${item.locationName || ''} ${item.dayNumber ? `ngay ${item.dayNumber} day ${item.dayNumber}` : ''}`
      );
      return hay.includes(q);
    });
  }, [comparableCatalog, compareSearchQuery]);

  const getTileUrl = (mode: MapMode) => {
    switch (mode) {
      case 'google-roadmap':
        return 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';
      case 'google-satellite':
        return 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}';
      case 'google-terrain':
        return 'https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}';
      default:
        return 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}';
    }
  };

  const isMapAlive = (map: L.Map | null): map is L.Map => {
    if (!map || mapInstanceRef.current !== map) return false;
    const internal = map as unknown as {
      _mapPane?: HTMLElement;
      _container?: HTMLElement;
    };
    return Boolean(internal._mapPane && internal._container && internal._container.isConnected);
  };

  // Change tile layer when mapMode changes
  useEffect(() => {
    if (!isMapAlive(mapInstanceRef.current)) return;
    const map = mapInstanceRef.current;

    if (tileLayerRef.current && map.hasLayer(tileLayerRef.current)) {
      map.removeLayer(tileLayerRef.current);
    }

    const newLayer = L.tileLayer(getTileUrl(mapMode), {
      attribution: '&copy; Google Maps',
      maxNativeZoom: mapMode === 'google-terrain' ? 15 : 19,
      maxZoom: 19,
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    }).addTo(map);

    tileLayerRef.current = newLayer;
    const resizeTimer = window.setTimeout(() => {
      if (isMapAlive(map)) {
        try {
          map.invalidateSize({ animate: false });
        } catch {
          // Ignore if map was torn down before timeout fired
        }
      }
    }, 120);

    return () => {
      window.clearTimeout(resizeTimer);
    };
  }, [mapMode]);

  // Initialize and update markers & route lines on map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: [baseLat, baseLng],
        zoom: 13,
        maxZoom: 19,
        scrollWheelZoom: true,
        zoomAnimation: false,
        fadeAnimation: false,
        markerZoomAnimation: false,
      });

      const initialLayer = L.tileLayer(getTileUrl(mapMode), {
        attribution: '&copy; Google Maps',
        maxNativeZoom: mapMode === 'google-terrain' ? 15 : 19,
        maxZoom: 19,
        subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      }).addTo(map);

      tileLayerRef.current = initialLayer;
      mapInstanceRef.current = map;
    }

    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;
    const initTimer = window.setTimeout(() => {
      if (isMapAlive(map)) {
        try {
          map.invalidateSize({ animate: false });
        } catch {
          // Ignore if unmounted
        }
      }
    }, 80);

    map.off('click');
    map.on('click', (e: L.LeafletMouseEvent) => {
      if (sortMode === 'nearest' || sortMode === 'compare') {
        setUserLocation({
          lat: e.latlng.lat,
          lng: e.latlng.lng,
          label: isVi ? 'Vị trí đã chọn trên bản đồ' : 'Selected Map Position',
          isSimulated: true,
        });
      }
    });

    // Clear previous markers & polylines
    map.eachLayer((layer) => {
      if (layer instanceof L.Marker || layer instanceof L.Polyline || layer instanceof L.CircleMarker) {
        map.removeLayer(layer);
      }
    });
    markersMapRef.current.clear();

    const latLngBounds: L.LatLngExpression[] = [];

    // 1. If in 'nearest' or 'compare' mode, show current location pin
    if ((sortMode === 'nearest' || sortMode === 'compare') && effectiveOrigin) {
      latLngBounds.push([effectiveOrigin.lat, effectiveOrigin.lng]);

      const userIcon = L.divIcon({
        className: 'custom-user-location-marker',
        html: `
          <div style="
            display: flex;
            align-items: center;
            gap: 5px;
            background: #0f172a;
            color: white;
            padding: 4px 9px;
            border-radius: 999px;
            font-size: 11px;
            font-weight: 800;
            box-shadow: 0 4px 14px rgba(15,23,42,0.45);
            border: 2px solid #38bdf8;
            white-space: nowrap;
          ">
            <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#38bdf8;box-shadow:0 0 8px #38bdf8;"></span>
            <span>${userLocation && !userLocation.isSimulated ? (isVi ? 'Vị trí thiết bị' : 'Device GPS') : (isVi ? 'Vị trí của tôi' : 'My Location')}</span>
          </div>
        `,
        iconSize: [120, 26],
        iconAnchor: [60, 13],
      });

      const uMarker = L.marker([effectiveOrigin.lat, effectiveOrigin.lng], {
        icon: userIcon,
        zIndexOffset: 1000,
      }).addTo(map);

      uMarker.bindPopup(`
        <div style="font-family: inherit; padding: 4px; min-width: 165px;">
          <strong style="color: #0284c7; font-size: 12px; display: block;">📍 ${userLocation ? `${escapeHtml(userLocation.label)}` : `${escapeHtml(effectiveOrigin.label)}`}</strong>
          <p style="margin: 3px 0 0; color: #64748b; font-size: 11px;">
            ${isVi ? 'Chạm vào bản đồ để đổi điểm mốc hoặc bấm Định vị GPS thiết bị.' : 'Tap map to move point or tap GPS for device location.'}
          </p>
        </div>
      `);
    }

    const DAY_COLORS = ['#ea4335', '#0d9488', '#2563eb', '#7c3aed', '#d97706', '#db2777', '#059669'];

    if (sortMode === 'compare') {
      // COMPARE MODE: Render all comparable places with nearest-rank badges (#1 nearest -> #N)
      const hasAnySelected = comparisonSummary.itemsSortedByNearest.length > 0;
      comparableCatalog.forEach((item) => {
        const selInfo = comparisonRankById.get(item.id);
        const distFromOrigin = calculateDistanceKm(
          effectiveOrigin.lat,
          effectiveOrigin.lng,
          item.lat,
          item.lng
        );

        if (!hasAnySelected || selInfo) {
          latLngBounds.push([item.lat, item.lng]);
        }

        const pinColor = selInfo ? selInfo.color : '#64748b';
        const opacityStyle = !hasAnySelected || selInfo ? '1' : '0.68';
        const prefix = selInfo ? `#${selInfo.rank}` : '+';
        const distLabel = formatDistance(distFromOrigin);

        const customIcon = L.divIcon({
          className: 'custom-leaflet-marker',
          html: `
            <div style="
              background: ${pinColor};
              color: white;
              opacity: ${opacityStyle};
              padding: 4px 8px;
              border-radius: 14px;
              font-size: 11px;
              font-weight: 700;
              box-shadow: 0 3px 10px rgba(0,0,0,0.26);
              border: 2px solid white;
              white-space: nowrap;
              display: flex;
              align-items: center;
              gap: 4px;
              max-width: 174px;
              overflow: hidden;
            ">
              <span style="background: rgba(255,255,255,0.26); padding: 0.5px 5px; border-radius: 6px; font-weight: 800; font-size: 10px; flex-shrink: 0;">${escapeHtml(prefix)}</span>
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1;">${escapeHtml(item.title)}</span>
              <span style="flex-shrink: 0; font-size: 10px; opacity: 0.94;">(${escapeHtml(distLabel)})</span>
            </div>
          `,
          iconSize: [172, 26],
          iconAnchor: [86, 13],
        });

        const marker = L.marker([item.lat, item.lng], {
          icon: customIcon,
          zIndexOffset: selInfo ? (selInfo.rank === 1 ? 800 : 600) : 100,
        }).addTo(map);
        markersMapRef.current.set(item.id, marker);

        marker.on('click', () => {
          toggleCompareRef.current(item.id);
        });

        const gmapsLink = `https://www.google.com/maps/dir/?api=1&origin=${effectiveOrigin.lat},${effectiveOrigin.lng}&destination=${encodeURIComponent(
          item.locationName ? `${item.locationName}, ${trip.destination}` : item.title
        )}`;

        const statusBadgeText = selInfo
          ? selInfo.rank === 1
            ? isVi
              ? '#1 · Gần vị trí bạn nhất'
              : '#1 · Closest to you'
            : isVi
            ? `Hạng #${selInfo.rank}`
            : `Rank #${selInfo.rank}`
          : isVi
          ? 'Chạm để chọn so sánh'
          : 'Tap to compare';

        marker.bindPopup(`
          <div style="font-family: inherit; padding: 3px; min-width: 185px;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px;">
              <span style="background: ${selInfo ? escapeHtml(selInfo.color) : '#475569'}; color: white; font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 6px;">
                ${escapeHtml(statusBadgeText)}
              </span>
              <span style="background: #ecfdf5; color: #047857; font-size: 10px; font-weight: 800; padding: 2px 6px; border-radius: 6px;">
                📏 ${escapeHtml(distLabel)}
              </span>
            </div>
            <strong style="color: #0f172a; font-size: 13px; display: block; margin-bottom: 2px;">
              ${escapeHtml(item.title)}
            </strong>
            ${item.locationName ? `<p style="margin: 2px 0 6px; color: #64748b; font-size: 11px;">📍 ${escapeHtml(item.locationName)}</p>` : ''}
            <a
              href="${escapeHtml(gmapsLink)}"
              target="_blank"
              rel="noopener noreferrer"
              style="display: inline-flex; align-items: center; gap: 4px; padding: 5px 10px; background: #1a73e8; color: white; border-radius: 8px; font-size: 11px; font-weight: bold; text-decoration: none;"
            >
              <span>${isVi ? 'Chỉ đường từ vị trí tôi ↗' : 'Directions from me ↗'}</span>
            </a>
          </div>
        `);
      });

      // Draw radial dashed lines from effectiveOrigin to each user-selected place
      comparisonSummary.itemsSortedByNearest.forEach((item) => {
        const lineColor = getComparisonColor(item.rankNearest - 1);
        const line = L.polyline(
          [
            [effectiveOrigin.lat, effectiveOrigin.lng],
            [item.lat, item.lng],
          ],
          {
            color: lineColor,
            weight: item.rankNearest === 1 ? 4 : 2.5,
            dashArray: item.rankNearest === 1 ? undefined : '6, 6',
            opacity: item.rankNearest === 1 ? 0.95 : 0.8,
          }
        ).addTo(map);
        line.bindTooltip(
          `#${item.rankNearest} ${escapeHtml(item.title)}: ${escapeHtml(formatDistance(item.distanceFromOriginKm))}`,
          { sticky: true, direction: 'center' }
        );
      });
    } else {
      // ITINERARY / NEAREST MODES: Render waypoint pins
      filteredWaypoints.forEach((wp, idx) => {
        const { activity: act, lat, lng, dayNumber, distanceKm, rankNearest } = wp;
        latLngBounds.push([lat, lng]);

        const gmapsSearchLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          act.locationName ? `${act.locationName}, ${trip.destination}` : act.title
        )}`;

        const gmapsDirectFromMeLink = userLocation
          ? `https://www.google.com/maps/dir/?api=1&origin=${userLocation.lat},${userLocation.lng}&destination=${encodeURIComponent(
              act.locationName ? `${act.locationName}, ${trip.destination}` : act.title
            )}`
          : gmapsSearchLink;

        const isNearest = sortMode === 'nearest' && rankNearest === 1;
        const isSecondNearest = sortMode === 'nearest' && rankNearest === 2;
        const pinColor = isNearest
          ? '#059669'
          : isSecondNearest
          ? '#0284c7'
          : DAY_COLORS[(dayNumber - 1) % DAY_COLORS.length];

        const badgePrefix =
          sortMode === 'nearest' && rankNearest
            ? `#${rankNearest}`
            : selectedDayFilter === 'all'
            ? `${isVi ? 'N' : 'D'}${dayNumber}.${wp.orderInDay}`
            : `${idx + 1}`;

        const distSuffix =
          sortMode === 'nearest' && distanceKm !== undefined ? ` (${formatDistance(distanceKm)})` : '';

        const customIcon = L.divIcon({
          className: 'custom-leaflet-marker',
          html: `
            <div style="
              background: ${pinColor};
              color: white;
              padding: 4px 8px;
              border-radius: 14px;
              font-size: 11px;
              font-weight: 700;
              box-shadow: 0 3px 10px rgba(0,0,0,0.26);
              border: 2px solid white;
              white-space: nowrap;
              display: flex;
              align-items: center;
              gap: 4px;
              max-width: 158px;
              overflow: hidden;
            ">
              <span style="background: rgba(255,255,255,0.24); padding: 0.5px 4.5px; border-radius: 6px; font-weight: 800; font-size: 10px; flex-shrink: 0;">${escapeHtml(badgePrefix)}</span>
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1;">${escapeHtml(act.title)}</span>
              ${distSuffix ? `<span style="flex-shrink: 0; font-size: 10px; opacity: 0.92;">${escapeHtml(distSuffix)}</span>` : ''}
            </div>
          `,
          iconSize: [158, 26],
          iconAnchor: [79, 13],
        });

        const marker = L.marker([lat, lng], { icon: customIcon }).addTo(map);
        markersMapRef.current.set(act.id, marker);

        marker.on('click', () => {
          setSelectedActivity(act);
        });

        marker.bindPopup(`
          <div style="font-family: inherit; padding: 3px; min-width: 190px;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px;">
              <span style="background: #f1f5f9; color: #334155; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 6px;">
                ${isVi ? `Ngày ${dayNumber}` : `Day ${dayNumber}`} • ${escapeHtml(act.time)}
              </span>
              ${
                distanceKm !== undefined
                  ? `<span style="background: #ecfdf5; color: #047857; font-size: 10px; font-weight: 800; padding: 2px 6px; border-radius: 6px;">
                      📏 ${escapeHtml(formatDistance(distanceKm))}
                    </span>`
                  : ''
              }
            </div>
            <strong style="color: #0f172a; font-size: 13px; display: block; margin-bottom: 2px;">
              ${escapeHtml(act.title)}
            </strong>
            <p style="margin: 2px 0 6px; color: #64748b; font-size: 11px;">📍 ${escapeHtml(act.locationName)}</p>
            ${
              act.estimatedCost
                ? `<div style="margin-bottom: 8px; font-size: 11px; font-weight: 700; color: #0d9488;">
                    💰 ${escapeHtml(formatMoney(act.estimatedCost, act.currency || trip.currency, lang))}
                  </div>`
                : ''
            }
            <a
              href="${escapeHtml(gmapsDirectFromMeLink)}"
              target="_blank"
              rel="noopener noreferrer"
              style="
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 5px 10px;
                background: #1a73e8;
                color: white;
                border-radius: 8px;
                font-size: 11px;
                font-weight: bold;
                text-decoration: none;
              "
            >
              <span>${isVi ? 'Mở Google Maps ↗' : 'Open Google Maps ↗'}</span>
            </a>
          </div>
        `);
      });

      // Draw route lines
      if (filteredWaypoints.length > 1) {
        const routeCoords: L.LatLngExpression[] = filteredWaypoints.map((w) => [w.lat, w.lng]);
        L.polyline(routeCoords, {
          color: '#1a73e8',
          weight: 3.5,
          dashArray: '8, 8',
          opacity: 0.85,
        }).addTo(map);
      }
    }

    if (isMapAlive(map)) {
      try {
        map.stop();
        if (latLngBounds.length > 1) {
          map.fitBounds(L.latLngBounds(latLngBounds), { padding: [40, 40], animate: false });
        } else if (latLngBounds.length === 1) {
          map.setView(latLngBounds[0], 14, { animate: false });
        } else {
          map.setView([baseLat, baseLng], 13, { animate: false });
        }
      } catch {
        // Ignore view transition errors if map pane is detached
      }
    }

    const resizeObserver = new ResizeObserver(() => {
      if (isMapAlive(map)) {
        try {
          map.invalidateSize({ animate: false });
        } catch {
          // Ignore if map was unmounted
        }
      }
    });

    if (mapContainerRef.current) {
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      window.clearTimeout(initTimer);
      resizeObserver.disconnect();
    };
  }, [
    filteredWaypoints,
    comparableCatalog,
    comparisonSummary,
    comparisonRankById,
    effectiveOrigin,
    userLocation,
    sortMode,
    selectedDayFilter,
    baseLat,
    baseLng,
    isVi,
    lang,
    trip.currency,
    trip.destination,
  ]);

  // Cleanup map instance on unmount
  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        const mapToRemove = mapInstanceRef.current;
        mapInstanceRef.current = null;
        tileLayerRef.current = null;
        markersMapRef.current.clear();
        try {
          mapToRemove.stop();
          mapToRemove.off();
          mapToRemove.remove();
        } catch {
          // Ignore teardown errors if DOM container was already detached
        }
      }
    };
  }, []);

  // Focus a waypoint on the map when clicked in the list
  const handleSelectWaypointCard = (wp: ResolvedWaypoint) => {
    setSelectedActivity(wp.activity);
    const map = mapInstanceRef.current;
    const marker = markersMapRef.current.get(wp.activity.id);
    if (isMapAlive(map)) {
      try {
        map.stop();
        map.setView([wp.lat, wp.lng], Math.max(map.getZoom(), 15), { animate: false });
      } catch {
        // Ignore if map was detached
      }
    }
    if (marker && isMapAlive(map)) {
      marker.openPopup();
    }
  };

  // Full Route URL on Google Maps (respects selected day filter)
  const fullGoogleMapsRouteUrl = useMemo(() => {
    if (filteredWaypoints.length === 0) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(trip.destination)}`;
    }
    const first = filteredWaypoints[0].activity;
    const last = filteredWaypoints[filteredWaypoints.length - 1].activity;

    const origin = userLocation
      ? `${userLocation.lat},${userLocation.lng}`
      : encodeURIComponent(`${first.locationName || first.title}, ${trip.destination}`);
    const destination = encodeURIComponent(`${last.locationName || last.title}, ${trip.destination}`);

    const waypointItems = userLocation ? filteredWaypoints.slice(0, -1) : filteredWaypoints.slice(1, -1);

    if (waypointItems.length === 0) {
      return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}`;
    }

    const waypoints = waypointItems
      .slice(0, 8)
      .map((w) => encodeURIComponent(`${w.activity.locationName || w.activity.title}, ${trip.destination}`))
      .join('|');

    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&waypoints=${waypoints}`;
  }, [filteredWaypoints, trip.destination, userLocation]);

  // Google Maps route URL across selected comparison stops (ordered nearest -> farthest from current location)
  const compareGoogleMapsRouteUrl = useMemo(() => {
    const ordered = comparisonSummary.itemsSortedByNearest;
    if (ordered.length === 0) return fullGoogleMapsRouteUrl;
    const origin = `${effectiveOrigin.lat},${effectiveOrigin.lng}`;
    const last = ordered[ordered.length - 1];
    const destination = encodeURIComponent(
      last.locationName ? `${last.locationName}, ${trip.destination}` : `${last.title}, ${trip.destination}`
    );
    const middle = ordered
      .slice(0, -1)
      .slice(0, 8)
      .map((i) =>
        encodeURIComponent(
          i.locationName ? `${i.locationName}, ${trip.destination}` : `${i.title}, ${trip.destination}`
        )
      )
      .join('|');
    return middle
      ? `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&waypoints=${middle}`
      : `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}`;
  }, [comparisonSummary.itemsSortedByNearest, effectiveOrigin, trip.destination, fullGoogleMapsRouteUrl]);

  // Group filteredWaypoints by day
  const groupedByDay = useMemo(() => {
    const groups: {
      dayNumber: number;
      dateStr: string;
      dayTitle: string;
      items: ResolvedWaypoint[];
    }[] = [];

    trip.days.forEach((d) => {
      if (selectedDayFilter !== 'all' && d.dayNumber !== selectedDayFilter) return;
      const items = filteredWaypoints.filter((w) => w.dayNumber === d.dayNumber);
      const formattedDate = formatToDDMMYYYY(d.date, d.dayNumber, trip.startDate);
      const cleanTitle = d.title ? d.title.replace(/^(ngày|day)\s*\d+[\s:–-]*/i, '').trim() : '';
      groups.push({
        dayNumber: d.dayNumber,
        dateStr: formattedDate,
        dayTitle: cleanTitle,
        items,
      });
    });

    return groups;
  }, [trip.days, trip.startDate, selectedDayFilter, filteredWaypoints]);

  return (
    <div className="space-y-3">
      {/* 1. Mobile-First Clean Header Bar */}
      <div className="tm-card rounded-3xl px-3.5 py-2.5 flex items-center justify-between gap-3 relative z-30">
        {/* Left: Merged Google Maps Route Button (Icon Mũi Tên Con Diều) + Destination Title + Stop Count */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <a
            href={fullGoogleMapsRouteUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={isVi ? 'Mở chỉ đường lộ trình trên Google Maps' : 'Open route directions in Google Maps'}
            className="tm-btn-primary w-9 h-9 rounded-xl active:scale-95 flex items-center justify-center shrink-0 transition-all cursor-pointer group"
          >
            <Navigation className="w-4 h-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </a>

          <div className="min-w-0 flex-1">
            <h2 className="font-display font-extrabold tm-text-ink text-xs sm:text-sm truncate leading-tight">
              {trip.destination}
            </h2>
            <p className="text-[11px] font-semibold tm-text-muted flex items-center gap-1 mt-0.5 truncate">
              <MapPin className="w-3 h-3 tm-text-primary shrink-0" />
              <span>
                {filteredWaypoints.length} {isVi ? 'địa điểm' : filteredWaypoints.length === 1 ? 'stop' : 'stops'}
              </span>
            </p>
          </div>
        </div>

        {/* Right: Clean Day Droplist (No Search Input) */}
        <div className="relative shrink-0" ref={dayDropdownRef}>
          <button
            type="button"
            onClick={() => setIsDayDropdownOpen(!isDayDropdownOpen)}
            className={`flex items-center justify-between gap-2 text-xs font-bold py-2 px-3 rounded-xl border transition-colors cursor-pointer min-w-[132px] sm:min-w-[155px] ${
              selectedDayFilter !== 'all'
                ? 'border-teal-500 bg-teal-50/80 text-teal-900'
                : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              <Calendar className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              <span className="truncate">
                {selectedDayFilter === 'all'
                  ? (isVi ? 'Tất cả ngày' : 'All Days')
                  : (isVi ? `Ngày ${selectedDayFilter}` : `Day ${selectedDayFilter}`)}
              </span>
            </span>
            <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${isDayDropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          {/* Clean Day Droplist Menu */}
          {isDayDropdownOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-56 sm:w-64 bg-white rounded-2xl border border-slate-200 shadow-xl z-50 p-1.5 space-y-0.5 max-h-64 overflow-y-auto animate-in fade-in zoom-in-95 duration-100">
              <button
                type="button"
                onClick={() => {
                  setSelectedDayFilter('all');
                  setIsDayDropdownOpen(false);
                }}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
                  selectedDayFilter === 'all'
                    ? 'bg-teal-50 text-teal-800 font-bold'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span>{isVi ? 'Tất cả các ngày' : 'All Days'}</span>
                <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                  {allResolvedWaypoints.length}
                </span>
              </button>

              {trip.days.map((d) => {
                const shortDate = formatToDDMMYYYY(d.date, d.dayNumber, trip.startDate).slice(0, 5);
                const isSelected = selectedDayFilter === d.dayNumber;
                return (
                  <button
                    key={d.dayNumber}
                    type="button"
                    onClick={() => {
                      setSelectedDayFilter(d.dayNumber);
                      setIsDayDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-teal-50 text-teal-800 font-bold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-slate-900">
                        {isVi ? `Ngày ${d.dayNumber}` : `Day ${d.dayNumber}`}
                      </span>
                      {shortDate && (
                        <span className="text-slate-400 ml-1 font-normal text-[11px]">
                          ({shortDate})
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full shrink-0 ml-2">
                      {d.activities.length}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. Main Map & Waypoints List Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
        {/* Interactive Google Map Box */}
        <div className="lg:col-span-2 tm-card rounded-3xl p-1.5 sm:p-2 relative overflow-hidden flex flex-col h-[410px] sm:h-[480px] lg:h-[560px]">
          {/* Floating Map Mode Switcher (Top Right, Compact) */}
          <div className="absolute top-3 right-3 z-20 bg-white/95 backdrop-blur-md p-1 rounded-xl border tm-border-theme shadow-md flex items-center gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMapMode('google-roadmap')}
              className={`px-2 py-1 rounded-lg text-[10px] sm:text-[11px] font-bold transition-colors cursor-pointer ${
                mapMode === 'google-roadmap' ? 'tm-btn-primary' : 'tm-text-muted hover:bg-[var(--tm-surface-soft)]'
              }`}
            >
              {isVi ? 'Bản đồ' : 'Map'}
            </button>
            <button
              type="button"
              onClick={() => setMapMode('google-satellite')}
              className={`px-2 py-1 rounded-lg text-[10px] sm:text-[11px] font-bold transition-colors cursor-pointer ${
                mapMode === 'google-satellite' ? 'tm-btn-primary' : 'tm-text-muted hover:bg-[var(--tm-surface-soft)]'
              }`}
            >
              {isVi ? 'Vệ tinh' : 'Satellite'}
            </button>
            <button
              type="button"
              onClick={() => setMapMode('google-terrain')}
              className={`px-2 py-1 rounded-lg text-[10px] sm:text-[11px] font-bold transition-colors cursor-pointer ${
                mapMode === 'google-terrain' ? 'tm-btn-primary' : 'tm-text-muted hover:bg-[var(--tm-surface-soft)]'
              }`}
            >
              {isVi ? 'Địa hình' : 'Terrain'}
            </button>
          </div>

          <div ref={mapContainerRef} className="w-full h-full flex-1 rounded-2xl"></div>
        </div>

        {/* Side Location List / Mobile Collapsible Bottom Sheet */}
        <div className="tm-card rounded-3xl p-3.5 flex flex-col justify-between overflow-hidden lg:max-h-[560px]">
          <div className="flex flex-col flex-1 overflow-hidden">
            {/* List Header + Mobile Sheet Toggle + 3-Mode Segmented Switcher */}
            <div className="space-y-2 pb-2.5 border-b border-slate-100 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsMobileStopsOpen(!isMobileStopsOpen)}
                  className="lg:pointer-events-none flex items-center gap-1.5 min-w-0 text-left cursor-pointer lg:cursor-default"
                  aria-expanded={isMobileStopsOpen}
                >
                  <h3 className="font-extrabold text-slate-900 text-xs sm:text-sm truncate">
                    {sortMode === 'compare'
                      ? (isVi ? 'So sánh khoảng cách' : 'Compare Distances')
                      : sortMode === 'nearest'
                      ? (isVi ? 'Gần nhất → Xa nhất' : 'Nearest to Farthest')
                      : (isVi ? `Điểm dừng lộ trình (${filteredWaypoints.length})` : `Route Stops (${filteredWaypoints.length})`)}
                  </h3>
                  <span className="lg:hidden text-slate-500 shrink-0">
                    {isMobileStopsOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                  </span>
                </button>

                {(sortMode === 'nearest' || sortMode === 'compare') && (
                  <button
                    type="button"
                    onClick={() => ensureUserLocation(true)}
                    disabled={isLocating}
                    className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                    title={isVi ? 'Cập nhật vị trí GPS hiện tại' : 'Refresh GPS location'}
                  >
                    <LocateFixed className={`w-3 h-3 text-sky-600 ${isLocating ? 'animate-spin' : ''}`} />
                    <span>{isLocating ? (isVi ? 'Đang định vị...' : 'Locating...') : (isVi ? 'Định vị GPS' : 'GPS')}</span>
                  </button>
                )}
              </div>

              {/* 3-Tab Mode Toggle: Theo ngày | Gần → Xa | So sánh */}
              <div className="grid grid-cols-3 gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200/80">
                <button
                  type="button"
                  onClick={() => {
                    setSortMode('itinerary');
                    setIsMobileStopsOpen(true);
                  }}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer truncate ${
                    sortMode === 'itinerary'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isVi ? 'Theo ngày' : 'By Day'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileStopsOpen(true);
                    handleActivateNearestSort();
                  }}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 truncate ${
                    sortMode === 'nearest'
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title={isVi ? 'Sắp xếp từ gần vị trí hiện tại nhất đến xa nhất kèm số km' : 'Sort from nearest to farthest with km distance'}
                >
                  <LocateFixed className={`w-3 h-3 shrink-0 ${isLocating && sortMode === 'nearest' ? 'animate-spin' : ''}`} />
                  <span className="truncate">{isVi ? 'Gần → Xa' : 'Nearest'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileStopsOpen(true);
                    handleActivateCompareMode();
                  }}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 truncate ${
                    sortMode === 'compare'
                      ? 'tm-btn-primary shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title={isVi ? 'Chọn nhiều địa điểm để so sánh khoảng cách và xem điểm gần bạn nhất' : 'Select any number of places to compare distance from you and find the closest one'}
                >
                  <ArrowLeftRight className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {compareSelectedIds.length > 0
                      ? (isVi ? `So sánh (${compareSelectedIds.length})` : `Compare (${compareSelectedIds.length})`)
                      : (isVi ? 'So sánh' : 'Compare')}
                  </span>
                </button>
              </div>
            </div>

            {/* Scrollable Stops Container (Collapsible drawer on mobile, always visible on lg desktop) */}
            <div className={`${isMobileStopsOpen ? 'max-h-[420px] mt-2.5' : 'hidden'} lg:block lg:max-h-none lg:mt-2.5 space-y-2.5 overflow-y-auto flex-1 pr-0.5 overscroll-contain`}>
              {sortMode === 'compare' ? (
                /* MODE C: Device Current Location + Searchable Checkbox Picker + Ranked Results */
                <div className="space-y-2.5">
                  {/* Device Current Location Card */}
                  <div
                    className={`px-2.5 py-2 rounded-xl border flex items-center justify-between gap-2 text-[11px] ${
                      userLocation && !userLocation.isSimulated
                        ? 'bg-emerald-50/80 border-emerald-200/90'
                        : 'bg-sky-50/80 border-sky-200/80'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isLocating
                              ? 'bg-amber-500 animate-pulse'
                              : userLocation && !userLocation.isSimulated
                              ? 'bg-emerald-500'
                              : 'bg-sky-500'
                          }`}
                        />
                        <span className="truncate">
                          {isLocating
                            ? isVi
                              ? 'Đang lấy vị trí thiết bị...'
                              : 'Getting device GPS...'
                            : userLocation && !userLocation.isSimulated
                            ? isVi
                              ? 'Vị trí hiện tại của thiết bị (GPS)'
                              : 'Device Current Location (GPS)'
                            : gpsStatus === 'denied'
                            ? isVi
                              ? 'Thiết bị chưa cấp quyền GPS'
                              : 'Device GPS permission denied'
                            : isVi
                            ? `Tạm tính từ: ${effectiveOrigin.label}`
                            : `Using: ${effectiveOrigin.label}`}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-600 truncate mt-0.5 tabular-nums">
                        {userLocation && !userLocation.isSimulated
                          ? `${effectiveOrigin.lat.toFixed(4)}, ${effectiveOrigin.lng.toFixed(4)}${
                              userLocation.accuracy ? ` (±${userLocation.accuracy}m)` : ''
                            }`
                          : isVi
                          ? `Mốc hiện tại: ${effectiveOrigin.label}`
                          : `Reference: ${effectiveOrigin.label}`}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => ensureUserLocation(true)}
                      disabled={isLocating}
                      className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-bold text-slate-800 flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <LocateFixed className={`w-3 h-3 text-sky-600 ${isLocating ? 'animate-spin' : ''}`} />
                      <span>
                        {userLocation && !userLocation.isSimulated
                          ? isVi
                            ? 'Cập nhật'
                            : 'Refresh'
                          : isVi
                          ? 'Lấy GPS'
                          : 'Use GPS'}
                      </span>
                    </button>
                  </div>

                  {/* Searchable Checkbox Dropdown Picker (no dumped list by default) */}
                  <div className="relative" ref={comparePickerRef}>
                    <div className="flex items-center gap-1.5 bg-white border border-slate-300 focus-within:border-teal-500 focus-within:ring-2 focus-within:ring-teal-500/15 rounded-xl px-2.5 py-1.5 transition-all">
                      <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <input
                        type="text"
                        value={compareSearchQuery}
                        onFocus={() => setIsComparePickerOpen(true)}
                        onChange={(e) => {
                          setCompareSearchQuery(e.target.value);
                          setIsComparePickerOpen(true);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setIsComparePickerOpen(false);
                          }
                        }}
                        placeholder={
                          isVi
                            ? 'Tìm tên địa điểm để check chọn...'
                            : 'Search places to check...'
                        }
                        aria-label={isVi ? 'Tìm địa điểm để so sánh' : 'Search places to compare'}
                        className="w-full min-w-0 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      />
                      {compareSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setCompareSearchQuery('')}
                          aria-label={isVi ? 'Xóa từ khóa tìm kiếm' : 'Clear search'}
                          className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsComparePickerOpen((prev) => !prev)}
                        aria-expanded={isComparePickerOpen}
                        aria-label={isVi ? 'Mở danh sách chọn địa điểm' : 'Toggle place checklist'}
                        className="pl-1.5 border-l border-slate-200 flex items-center gap-1 text-[10px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer shrink-0"
                      >
                        <span className="tabular-nums">
                          {compareSelectedIds.length > 0
                            ? `${compareSelectedIds.length}/${comparableCatalog.length}`
                            : `${comparableCatalog.length}`}
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            isComparePickerOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>

                    {/* Searchable Checkbox Results Panel (shown only when searching or opened) */}
                    {(isComparePickerOpen || compareSearchQuery.trim().length > 0) && (
                      <div className="mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-lg overflow-hidden">
                        <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2 text-[10px] font-bold text-slate-600">
                          <span>
                            {isVi
                              ? `${filteredCompareCatalog.length} địa điểm phù hợp`
                              : `${filteredCompareCatalog.length} matching places`}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            {filteredCompareCatalog.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const filteredIds = filteredCompareCatalog.map((i) => i.id);
                                  const allChecked = filteredIds.every((id) =>
                                    compareSelectedIds.includes(id)
                                  );
                                  if (allChecked) {
                                    setCompareSelectedIds((prev) =>
                                      prev.filter((id) => !filteredIds.includes(id))
                                    );
                                  } else {
                                    setCompareSelectedIds((prev) =>
                                      Array.from(new Set([...prev, ...filteredIds]))
                                    );
                                  }
                                }}
                                className="text-teal-700 hover:underline cursor-pointer"
                              >
                                {filteredCompareCatalog.every((i) => compareSelectedIds.includes(i.id))
                                  ? isVi
                                    ? 'Bỏ chọn'
                                    : 'Uncheck all'
                                  : isVi
                                  ? 'Chọn hết'
                                  : 'Check all'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setIsComparePickerOpen(false)}
                              className="px-1.5 py-0.5 rounded bg-slate-200/80 hover:bg-slate-300 text-slate-800 cursor-pointer"
                            >
                              {isVi ? 'Xong' : 'Done'}
                            </button>
                          </div>
                        </div>

                        <div className="max-h-56 overflow-y-auto p-1.5 space-y-1 overscroll-contain">
                          {filteredCompareCatalog.length === 0 ? (
                            <div className="text-center py-4 text-slate-400 text-xs">
                              {isVi
                                ? 'Không tìm thấy địa điểm khớp từ khóa.'
                                : 'No matching places found.'}
                            </div>
                          ) : (
                            filteredCompareCatalog.map((item) => {
                              const isChecked = compareSelectedIds.includes(item.id);
                              const selInfo = comparisonRankById.get(item.id);
                              const distKm = calculateDistanceKm(
                                effectiveOrigin.lat,
                                effectiveOrigin.lng,
                                item.lat,
                                item.lng
                              );

                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => toggleComparePlace(item.id)}
                                  className={`w-full text-left p-2 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                                    isChecked
                                      ? 'border-teal-400 bg-teal-50/60'
                                      : 'border-slate-100 bg-white hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <span
                                      className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                                        isChecked
                                          ? 'bg-teal-600 border-teal-600 text-white'
                                          : 'border-slate-300 bg-white text-transparent'
                                      }`}
                                    >
                                      <Check className="w-3 h-3" />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                                        <span className="truncate">{item.title}</span>
                                        {selInfo && (
                                          <span
                                            style={{ backgroundColor: selInfo.color }}
                                            className="px-1 py-px rounded text-[9px] font-extrabold text-white shrink-0 tabular-nums"
                                          >
                                            #{selInfo.rank}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[10px] text-slate-500 truncate">
                                        {item.dayNumber
                                          ? `${isVi ? `Ngày ${item.dayNumber}` : `Day ${item.dayNumber}`}${
                                              item.time ? ` · ${item.time}` : ''
                                            }`
                                          : item.source === 'saved'
                                          ? isVi
                                            ? 'Địa điểm đã lưu'
                                            : 'Saved place'
                                          : ''}
                                        {item.locationName ? ` · ${item.locationName}` : ''}
                                      </div>
                                    </div>
                                  </div>

                                  <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-1.5 py-0.5 rounded-md shrink-0 tabular-nums">
                                    {formatDistance(distKm)}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Closest Winner Highlight + Ranked Results for selected places */}
                  {comparisonSummary.itemsSortedByNearest.length > 0 && comparisonSummary.nearestItem && (
                    <div className="p-2.5 rounded-2xl bg-slate-50/90 border border-slate-200/90 space-y-2">
                      {/* Nearest Place Highlight Banner */}
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-300/90 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-extrabold uppercase tracking-wide text-emerald-700">
                            {isVi ? 'Gần vị trí bạn nhất' : 'Closest to your location'}
                          </span>
                          <span className="text-xs font-extrabold text-emerald-800 tabular-nums">
                            {formatDistance(comparisonSummary.nearestItem.distanceFromOriginKm)} ·{' '}
                            {formatEstimatedTravelTime(comparisonSummary.nearestItem.distanceFromOriginKm, isVi)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                              {comparisonSummary.nearestItem.title}
                            </div>
                            {comparisonSummary.secondNearestItem && (
                              <div className="text-[10px] font-medium text-emerald-800/90 truncate mt-0.5">
                                {isVi
                                  ? `Gần hơn "${comparisonSummary.secondNearestItem.title}" ${formatDistance(comparisonSummary.secondNearestItem.deltaFromNearestKm)}`
                                  : `${formatDistance(comparisonSummary.secondNearestItem.deltaFromNearestKm)} closer than "${comparisonSummary.secondNearestItem.title}"`}
                              </div>
                            )}
                          </div>
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&origin=${effectiveOrigin.lat},${effectiveOrigin.lng}&destination=${encodeURIComponent(
                              comparisonSummary.nearestItem.locationName
                                ? `${comparisonSummary.nearestItem.locationName}, ${trip.destination}`
                                : `${comparisonSummary.nearestItem.title}, ${trip.destination}`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold flex items-center gap-1 shrink-0 transition-colors"
                          >
                            <Navigation className="w-3 h-3" />
                            <span>{isVi ? 'Đi ngay' : 'Go'}</span>
                          </a>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-1.5 pt-0.5">
                        <span className="text-[11px] font-extrabold text-slate-800">
                          {isVi
                            ? `Xếp hạng ${comparisonSummary.itemsSortedByNearest.length} điểm đã chọn`
                            : `Ranked (${comparisonSummary.itemsSortedByNearest.length} selected)`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCompareSelectedIds([])}
                          className="px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-[10px] font-bold text-slate-500 cursor-pointer flex items-center gap-0.5 shrink-0"
                          title={isVi ? 'Xóa chọn tất cả' : 'Clear selection'}
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          <span>{isVi ? 'Xóa chọn' : 'Clear'}</span>
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        {comparisonSummary.itemsSortedByNearest.map((item) => {
                          const badgeColor = getComparisonColor(item.rankNearest - 1);
                          const isClosest = item.rankNearest === 1;
                          return (
                            <div
                              key={item.id}
                              onClick={() => {
                                const map = mapInstanceRef.current;
                                const marker = markersMapRef.current.get(item.id);
                                if (isMapAlive(map)) {
                                  map.setView([item.lat, item.lng], Math.max(map.getZoom(), 14), { animate: false });
                                }
                                if (marker && isMapAlive(map)) marker.openPopup();
                              }}
                              className={`p-2 rounded-xl bg-white border transition-colors cursor-pointer ${
                                isClosest ? 'border-emerald-300 shadow-2xs' : 'border-slate-200/80 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                  <span
                                    style={{ backgroundColor: badgeColor }}
                                    className="px-1.5 h-5 min-w-6 rounded-md text-white font-extrabold text-[10px] flex items-center justify-center shrink-0 tabular-nums"
                                  >
                                    #{item.rankNearest}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-bold text-slate-900 truncate">
                                      {item.title}
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[10px] text-slate-500 mt-0.5">
                                      <span className="tabular-nums">
                                        {formatEstimatedTravelTime(item.distanceFromOriginKm, isVi)}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      {isClosest ? (
                                        <span className="font-bold text-emerald-700">
                                          {isVi ? 'Gần nhất' : 'Closest'}
                                        </span>
                                      ) : (
                                        <span className="tabular-nums text-slate-500">
                                          +{formatDistance(item.deltaFromNearestKm)} {isVi ? 'so với gần nhất' : 'vs closest'}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-xs font-extrabold text-slate-900 tabular-nums">
                                    {formatDistance(item.distanceFromOriginKm)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleComparePlace(item.id);
                                    }}
                                    aria-label={isVi ? `Bỏ ${item.title}` : `Remove ${item.title}`}
                                    className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {/* Relative distance comparison bar */}
                              <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  style={{
                                    width: `${item.percentOfMax}%`,
                                    backgroundColor: badgeColor,
                                  }}
                                  className="h-full rounded-full transition-all duration-200"
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Consecutive Leg Distances & Google Maps Link when >= 2 places selected */}
                      {comparisonSummary.legs.length > 0 && (
                        <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                          <div className="flex items-center justify-between text-[10px] font-bold text-slate-600">
                            <span>{isVi ? 'Khoảng cách nối tiếp các điểm:' : 'Distances between selected spots:'}</span>
                            <span className="tabular-nums text-slate-800">
                              {isVi ? 'Tổng:' : 'Total:'} {formatDistance(comparisonSummary.legsChainKm)}
                            </span>
                          </div>
                          <div className="space-y-1">
                            {comparisonSummary.legs.map((leg) => (
                              <div
                                key={`${leg.fromId}-${leg.toId}`}
                                className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] text-slate-700 flex items-center justify-between gap-2"
                              >
                                <span className="truncate font-medium">
                                  #{leg.fromRank} {leg.fromTitle} → #{leg.toRank} {leg.toTitle}
                                </span>
                                <strong className="shrink-0 tabular-nums text-slate-900">
                                  {formatDistance(leg.distanceKm)}
                                </strong>
                              </div>
                            ))}
                          </div>
                          <a
                            href={compareGoogleMapsRouteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full py-1.5 px-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Navigation className="w-3 h-3" />
                            <span>
                              {isVi
                                ? `Chỉ đường qua ${comparisonSummary.itemsSortedByNearest.length} điểm trên Google Maps`
                                : `Directions for ${comparisonSummary.itemsSortedByNearest.length} spots on Google Maps`}
                            </span>
                          </a>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : filteredWaypoints.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-xs">
                  {isVi ? 'Chưa có địa điểm nào.' : 'No stops yet.'}
                </div>
              ) : sortMode === 'nearest' ? (
                /* MODE A: Sorted strictly from Nearest to Farthest with km distance */
                <div className="space-y-1.5">
                  {filteredWaypoints.map((wp, idx) => {
                    const act = wp.activity;
                    const rank = wp.rankNearest || idx + 1;
                    const itemMapsLink = userLocation
                      ? `https://www.google.com/maps/dir/?api=1&origin=${userLocation.lat},${userLocation.lng}&destination=${encodeURIComponent(
                          act.locationName ? `${act.locationName}, ${trip.destination}` : act.title
                        )}`
                      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                          act.locationName ? `${act.locationName}, ${trip.destination}` : act.title
                        )}`;

                    return (
                      <div
                        key={act.id}
                        onClick={() => handleSelectWaypointCard(wp)}
                        className={`p-2.5 rounded-xl border transition-all cursor-pointer ${
                          selectedActivity?.id === act.id
                            ? 'border-emerald-500 bg-emerald-50/70 shadow-2xs'
                            : rank === 1
                            ? 'border-emerald-200 bg-emerald-50/30 hover:bg-emerald-50/60'
                            : 'border-slate-100 bg-slate-50/60 hover:bg-slate-100/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded font-extrabold text-[10px] text-white shrink-0 ${
                                  rank === 1
                                    ? 'bg-emerald-600'
                                    : rank === 2
                                    ? 'bg-sky-600'
                                    : rank === 3
                                    ? 'bg-indigo-600'
                                    : 'bg-slate-600'
                                }`}
                              >
                                {getRankLabel(rank, isVi)}
                              </span>

                              {wp.distanceKm !== undefined && (
                                <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-100/80 px-1.5 py-0.5 rounded border border-emerald-200">
                                  📏 {formatDistance(wp.distanceKm)}
                                </span>
                              )}

                              <span className="text-[10px] font-semibold text-slate-400">
                                {isVi ? `Ngày ${wp.dayNumber}` : `Day ${wp.dayNumber}`} • {act.time}
                              </span>
                            </div>

                            <h4 className="text-xs font-bold text-slate-900 truncate mt-1">{act.title}</h4>
                            <p className="text-[11px] text-slate-500 truncate mt-0.5">
                              {act.locationName}
                            </p>
                          </div>

                          <a
                            href={itemMapsLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="w-7 h-7 rounded-lg bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white flex items-center justify-center transition-colors shrink-0"
                            title={isVi ? 'Chỉ đường Google Maps' : 'Open in Google Maps'}
                          >
                            <Navigation className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* MODE B: Grouped & Ordered by Day (with km distance badge) */
                <div className="space-y-3">
                  {groupedByDay.map((group) => {
                    const isCollapsed = !!collapsedDays[group.dayNumber];

                    return (
                      <div key={group.dayNumber} className="space-y-1.5">
                        {/* Day Header with Toggle Button */}
                        <div
                          onClick={() => toggleDayCollapse(group.dayNumber)}
                          className="sticky top-0 z-10 bg-slate-100/95 backdrop-blur-xs px-2.5 py-1.5 rounded-xl border border-slate-200/70 flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-200/60 transition-colors select-none"
                          title={isCollapsed ? (isVi ? 'Hiện địa điểm' : 'Show places') : (isVi ? 'Ẩn địa điểm' : 'Hide places')}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="px-2 py-0.5 rounded-md bg-teal-600 text-white font-bold text-[10px] shrink-0">
                              {isVi ? `Ngày ${group.dayNumber}` : `Day ${group.dayNumber}`}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-600 truncate">
                              {group.dateStr}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] font-bold text-slate-500">
                              {group.items.length} {isVi ? 'điểm' : group.items.length === 1 ? 'stop' : 'stops'}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleDayCollapse(group.dayNumber);
                              }}
                              className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-white/70 transition-colors cursor-pointer"
                              title={isCollapsed ? (isVi ? 'Hiện địa điểm' : 'Show places') : (isVi ? 'Ẩn địa điểm' : 'Hide places')}
                            >
                              {isCollapsed ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronUp className="w-3.5 h-3.5 text-teal-600" />
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Places of this day - hidden when collapsed */}
                        {!isCollapsed && (
                          group.items.length === 0 ? (
                            <p className="text-[11px] text-slate-400 italic px-2 py-1.5">
                              {isVi ? 'Chưa có hoạt động' : 'No activities'}
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {group.items.map((wp) => {
                                const act = wp.activity;
                                const itemMapsLink = userLocation
                                  ? `https://www.google.com/maps/dir/?api=1&origin=${userLocation.lat},${userLocation.lng}&destination=${encodeURIComponent(
                                      act.locationName ? `${act.locationName}, ${trip.destination}` : act.title
                                    )}`
                                  : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                                      act.locationName ? `${act.locationName}, ${trip.destination}` : act.title
                                    )}`;

                                return (
                                  <div
                                    key={act.id}
                                    onClick={() => handleSelectWaypointCard(wp)}
                                    className={`p-2.5 rounded-xl border transition-all cursor-pointer ${
                                      selectedActivity?.id === act.id
                                        ? 'border-blue-500 bg-blue-50/60 shadow-2xs'
                                        : 'border-slate-100 bg-slate-50/50 hover:bg-slate-100/80'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="w-4 h-4 rounded-full bg-red-600 text-white font-extrabold text-[10px] flex items-center justify-center shrink-0">
                                            {wp.orderInDay}
                                          </span>
                                          <span className="text-[10px] font-bold text-slate-500">
                                            {act.time}
                                          </span>
                                          {wp.distanceKm !== undefined && (
                                            <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                                              {formatDistance(wp.distanceKm)}
                                            </span>
                                          )}
                                        </div>
                                        <h4 className="text-xs font-bold text-slate-900 truncate mt-0.5">{act.title}</h4>
                                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                                          {act.locationName}
                                        </p>
                                      </div>

                                      <a
                                        href={itemMapsLink}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        className="w-7 h-7 rounded-lg bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white flex items-center justify-center transition-colors shrink-0"
                                        title={isVi ? 'Mở trên Google Maps' : 'Open in Google Maps'}
                                      >
                                        <Navigation className="w-3.5 h-3.5" />
                                      </a>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
