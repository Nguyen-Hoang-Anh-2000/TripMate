import React, { useState, useMemo, useRef, useEffect } from 'react';
import { SavedPlace, CategoryType, Trip } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { ThemeEmptyScene } from './ThemeIllustrations';
import {
  MapPin, Plus, Search, Trash2, CalendarPlus, ExternalLink,
  Star, Tag, Camera, Utensils, Hotel, Car, ShoppingBag,
  Sparkles, Filter, X, Check, ChevronDown, Clock, AlertCircle, Link2, Loader2, FileText
} from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { formatMoney } from '../utils/formatCurrency';
import { findDuplicatePlaceByAddress } from '../utils/savedPlacesPersistence';
import { SavedPlacesPdfModal } from './SavedPlacesPdfModal';

interface SavedPlacesViewProps {
  savedPlaces: SavedPlace[];
  activeTrip: Trip;
  trips: Trip[];
  onAddPlace: (place: Omit<SavedPlace, 'id' | 'createdAt'>) => void;
  onEditPlace: (id: string, place: Partial<SavedPlace>) => void;
  onDeletePlace: (id: string) => void;
  onScheduleToTrip: (tripId: string, dayNumber: number, place: SavedPlace, time: string) => void;
}

export const SavedPlacesView: React.FC<SavedPlacesViewProps> = ({
  savedPlaces,
  activeTrip,
  trips,
  onAddPlace,
  onEditPlace,
  onDeletePlace,
  onScheduleToTrip,
}) => {
  const { lang, t } = useLanguage();
  const { themeId } = useTheme();
  const isClassic = themeId === 'classic';
  const isVi = lang === 'vi';

  // Filters (auto-sync with activeTrip destination)
  const matchingTripCity = useMemo(() => {
    const dest = (activeTrip?.destination || '').trim().toLowerCase();
    if (!dest) return 'all';
    const match = savedPlaces.find((p) => {
      const c = (p.cityName || '').trim().toLowerCase();
      return c === dest || c.includes(dest) || dest.includes(c);
    });
    return match ? match.cityName : 'all';
  }, [activeTrip?.destination, savedPlaces]);

  const [selectedCity, setSelectedCity] = useState<string>(() => matchingTripCity);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedRating, setSelectedRating] = useState<number | 'all'>('all');
  const prevActiveTripIdRef = useRef<string | undefined>(activeTrip?.id);

  useEffect(() => {
    if (prevActiveTripIdRef.current !== activeTrip?.id) {
      prevActiveTripIdRef.current = activeTrip?.id;
      setSelectedCity(matchingTripCity);
    }
  }, [activeTrip?.id, matchingTripCity]);

  // Compact Filters popover state (City, Category, Rating)
  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(false);
  const [isCityDropdownOpen, setIsCityDropdownOpen] = useState(false);
  const [citySearchInput, setCitySearchInput] = useState('');
  const cityDropdownRef = useRef<HTMLDivElement>(null);
  const filterPanelRef = useRef<HTMLDivElement>(null);

  // Close popovers on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (cityDropdownRef.current && !cityDropdownRef.current.contains(event.target as Node)) {
        setIsCityDropdownOpen(false);
      }
      if (filterPanelRef.current && !filterPanelRef.current.contains(event.target as Node)) {
        setIsFilterPanelOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingPlace, setEditingPlace] = useState<SavedPlace | null>(null);
  const [schedulingPlace, setSchedulingPlace] = useState<SavedPlace | null>(null);
  const [placeToDelete, setPlaceToDelete] = useState<SavedPlace | null>(null);
  const [placeFormError, setPlaceFormError] = useState<string | null>(null);
  const [isSavingPlace, setIsSavingPlace] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);

  // Form state for Add/Edit
  const [formName, setFormName] = useState('');
  const [formCity, setFormCity] = useState('');
  const [formNewCity, setFormNewCity] = useState('');
  const [formCategory, setFormCategory] = useState<CategoryType>('sightseeing');
  const [formAddress, setFormAddress] = useState('');
  const [formCost, setFormCost] = useState<string>('');
  const [formCurrency, setFormCurrency] = useState('VND');
  const [formRating, setFormRating] = useState<number>(5);
  const [formOpenTime, setFormOpenTime] = useState<string>('08:00');
  const [formCloseTime, setFormCloseTime] = useState<string>('22:00');
  const [formNotes, setFormNotes] = useState('');
  const [formSource, setFormSource] = useState('');

  // Form state for Scheduling to trip
  const [scheduleTripId, setScheduleTripId] = useState(activeTrip.id);
  const [scheduleDayNumber, setScheduleDayNumber] = useState(1);
  const [scheduleTime, setScheduleTime] = useState('09:00 AM');
  const [scheduleSuccessMsg, setScheduleSuccessMsg] = useState('');

  // Extract unique cities list
  const cityList = useMemo(() => {
    const set = new Set<string>();
    savedPlaces.forEach((p) => {
      if (p.cityName) set.add(p.cityName);
    });
    // Add active trip destination if not present
    if (activeTrip.destination) {
      set.add(activeTrip.destination);
    }
    return Array.from(set);
  }, [savedPlaces, activeTrip.destination]);

  // Filtered cities list for search-like droplist
  const filteredCitiesForDropdown = useMemo(() => {
    const q = citySearchInput.trim().toLowerCase();
    if (!q) return cityList;
    return cityList.filter((c) => c.toLowerCase().includes(q));
  }, [citySearchInput, cityList]);

  // Filtered places
  const filteredPlaces = useMemo(() => {
    return savedPlaces.filter((p) => {
      const matchCity = selectedCity === 'all' || p.cityName.toLowerCase() === selectedCity.toLowerCase();
      const matchCat = selectedCategory === 'all' || p.category === selectedCategory;
      const matchRating = selectedRating === 'all' || (p.rating || 5) === selectedRating;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.address && p.address.toLowerCase().includes(q)) ||
        (p.notes && p.notes.toLowerCase().includes(q)) ||
        (p.cityName && p.cityName.toLowerCase().includes(q));
      return matchCity && matchCat && matchRating && matchSearch;
    });
  }, [savedPlaces, selectedCity, selectedCategory, selectedRating, searchQuery]);

  const categories: { label: string; value: CategoryType | 'all' }[] = [
    { label: t('cat.all'), value: 'all' },
    { label: t('cat.sightseeing'), value: 'sightseeing' },
    { label: t('cat.food'), value: 'food' },
    { label: t('cat.stay'), value: 'stay' },
    { label: t('cat.activity'), value: 'activity' },
    { label: t('cat.shopping'), value: 'shopping' },
    { label: t('cat.transport'), value: 'transport' },
  ];

  const getCategoryIcon = (cat: CategoryType) => {
    switch (cat) {
      case 'food': return <Utensils className="w-3.5 h-3.5" />;
      case 'sightseeing': return <Camera className="w-3.5 h-3.5" />;
      case 'stay': return <Hotel className="w-3.5 h-3.5" />;
      case 'transport': return <Car className="w-3.5 h-3.5" />;
      case 'shopping': return <ShoppingBag className="w-3.5 h-3.5" />;
      default: return <Tag className="w-3.5 h-3.5" />;
    }
  };

  // Open add modal
  const handleOpenAdd = () => {
    setPlaceFormError(null);
    setIsSavingPlace(false);
    setEditingPlace(null);
    setFormName('');
    setFormCity(selectedCity !== 'all' ? selectedCity : (activeTrip.destination || 'Đà Lạt'));
    setFormNewCity('');
    setFormCategory('sightseeing');
    setFormAddress('');
    setFormCost('');
    setFormCurrency('VND');
    setFormRating(5);
    setFormOpenTime('08:00');
    setFormCloseTime('22:00');
    setFormNotes('');
    setFormSource('');
    setIsAddModalOpen(true);
  };

  // Open edit modal
  const handleOpenEdit = (place: SavedPlace) => {
    setPlaceFormError(null);
    setIsSavingPlace(false);
    setEditingPlace(place);
    setFormName(place.name);
    setFormCity(place.cityName);
    setFormNewCity('');
    setFormCategory(place.category);
    setFormAddress(place.address || '');
    setFormCost(place.estimatedCost !== undefined ? String(place.estimatedCost) : '');
    setFormCurrency(place.currency || 'VND');
    setFormRating(place.rating !== undefined ? place.rating : 5);
    setFormOpenTime(place.openTime || '08:00');
    setFormCloseTime(place.closeTime || '22:00');
    setFormNotes(place.notes || '');
    setFormSource(place.source || '');
    setIsAddModalOpen(true);
  };

  // Save place (Create or Update) with system-wide duplicate address lookup
  const handleSavePlace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingPlace) return;
    setPlaceFormError(null);

    if (!formName.trim()) {
      setPlaceFormError(isVi ? 'Vui lòng nhập tên địa điểm.' : 'Please enter a place name.');
      return;
    }

    const finalCity = formCity === '__new__' ? formNewCity.trim() : formCity.trim();
    if (!finalCity) {
      setPlaceFormError(isVi ? 'Vui lòng nhập tên thành phố.' : 'Please enter a city name.');
      return;
    }

    const trimmedAddress = formAddress.trim();
    const excludeId = editingPlace?.id || null;

    if (trimmedAddress) {
      const tripSavedPlaces = trips.flatMap((tripItem) =>
        Array.isArray(tripItem.savedPlaces) ? tripItem.savedPlaces : []
      );
      const localPool = [...savedPlaces, ...tripSavedPlaces];
      let duplicate = findDuplicatePlaceByAddress(
        { address: trimmedAddress, cityName: finalCity },
        localPool,
        excludeId
      );

      if (!duplicate) {
        setIsSavingPlace(true);
        try {
          let deletedIds = new Set<string>();
          try {
            const rawDeleted = localStorage.getItem('tripmate_deleted_place_ids');
            const parsed = rawDeleted ? JSON.parse(rawDeleted) : [];
            if (Array.isArray(parsed)) {
              deletedIds = new Set(parsed.filter((x) => typeof x === 'string'));
            }
          } catch {}

          const timeoutPromise = new Promise<null>((resolve) => {
            window.setTimeout(() => resolve(null), 3500);
          });
          const snap = await Promise.race([
            getDocs(collection(db, 'saved_places')),
            timeoutPromise,
          ]);
          if (snap) {
            const systemPlaces: SavedPlace[] = [];
            snap.forEach((docSnap) => {
              if (deletedIds.has(docSnap.id)) return;
              systemPlaces.push({
                id: docSnap.id,
                ...(docSnap.data() as Omit<SavedPlace, 'id'>),
              });
            });
            duplicate = findDuplicatePlaceByAddress(
              { address: trimmedAddress, cityName: finalCity },
              systemPlaces,
              excludeId
            );
          }
        } catch {
          // Offline or restricted context fallback: rely on local/trip pool check above
        } finally {
          setIsSavingPlace(false);
        }
      }

      if (duplicate) {
        setPlaceFormError(
          isVi
            ? `Địa điểm tại địa chỉ "${duplicate.address || trimmedAddress}" đã có trong hệ thống (${duplicate.name}${duplicate.cityName ? ` · ${duplicate.cityName}` : ''}). Không thể lưu trùng địa điểm.`
            : `A place at address "${duplicate.address || trimmedAddress}" already exists in the system (${duplicate.name}${duplicate.cityName ? ` · ${duplicate.cityName}` : ''}). Duplicate places cannot be saved.`
        );
        return;
      }
    }

    if (editingPlace) {
      onEditPlace(editingPlace.id, {
        name: formName.trim(),
        cityName: finalCity,
        category: formCategory,
        address: trimmedAddress || undefined,
        estimatedCost: formCost ? parseFloat(formCost) : undefined,
        currency: formCurrency,
        rating: formRating,
        openTime: formOpenTime || undefined,
        closeTime: formCloseTime || undefined,
        notes: formNotes.trim() || undefined,
        source: formSource.trim() || undefined,
      });
    } else {
      onAddPlace({
        name: formName.trim(),
        cityName: finalCity,
        category: formCategory,
        address: trimmedAddress || undefined,
        estimatedCost: formCost ? parseFloat(formCost) : undefined,
        currency: formCurrency,
        rating: formRating,
        openTime: formOpenTime || undefined,
        closeTime: formCloseTime || undefined,
        notes: formNotes.trim() || undefined,
        source: formSource.trim() || undefined,
      });
    }

    if (selectedCity !== 'all' && selectedCity.toLowerCase() !== finalCity.toLowerCase()) {
      setSelectedCity(finalCity);
    }
    setIsAddModalOpen(false);
  };

  // Open schedule modal
  const handleOpenSchedule = (place: SavedPlace) => {
    setSchedulingPlace(place);
    setScheduleTripId(activeTrip.id);
    setScheduleDayNumber(1);
    setScheduleTime('09:00 AM');
    setScheduleSuccessMsg('');
  };

  // Confirm schedule to trip
  const handleConfirmSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedulingPlace) return;

    onScheduleToTrip(scheduleTripId, scheduleDayNumber, schedulingPlace, scheduleTime);
    setScheduleSuccessMsg(
      isVi
        ? `Đã thêm "${schedulingPlace.name}" vào Ngày ${scheduleDayNumber}!`
        : `Added "${schedulingPlace.name}" to Day ${scheduleDayNumber}!`
    );
    setTimeout(() => {
      setSchedulingPlace(null);
      setScheduleSuccessMsg('');
    }, 1200);
  };

  const targetTripObj = trips.find((t) => t.id === scheduleTripId) || activeTrip;

  return (
    <div className="space-y-4">
      {/* Top Header & Search Bar */}
      <div className="tm-card rounded-3xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2.5 flex-wrap">
          <span className="text-xs font-bold px-3 py-1.5 rounded-2xl tm-badge-primary">
            {filteredPlaces.length} {isVi ? 'địa điểm' : (filteredPlaces.length === 1 ? 'place' : 'places')}
          </span>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsPdfModalOpen(true)}
              disabled={filteredPlaces.length === 0}
              title={
                filteredPlaces.length === 0
                  ? (isVi ? 'Không có địa điểm nào phù hợp để xuất PDF' : 'No matching places to export')
                  : (isVi ? `Xuất PDF ${filteredPlaces.length} địa điểm đang hiển thị` : `Export ${filteredPlaces.length} visible places to PDF`)
              }
              className="px-3 py-2 tm-btn-soft font-semibold text-xs rounded-2xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer min-h-[38px] shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FileText className="w-4 h-4 tm-text-primary" />
              <span>{isVi ? 'Xuất PDF' : 'Export PDF'}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenAdd}
              className="px-3.5 py-2 tm-btn-primary font-semibold text-xs rounded-2xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer min-h-[38px] shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{isVi ? 'Thêm địa điểm' : 'Add Place'}</span>
            </button>
          </div>
        </div>

        {/* Compact 1-Row Filter Bar: Search Input + Filters Popover Button */}
        <div className="flex items-center gap-2 pt-1">
          {/* 1. Text Search Input */}
          <div className="flex-1 relative min-w-0">
            <Search className="w-3.5 h-3.5 tm-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isVi ? 'Tìm theo tên, thành phố, địa chỉ...' : 'Search by name, city, address...'}
              aria-label={isVi ? 'Tìm địa điểm' : 'Search places'}
              className="w-full text-xs pl-8 pr-7 py-2.5 rounded-xl tm-input"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 tm-text-muted hover:tm-text-ink p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* 2. Consolidated Bộ lọc (Filters) Popover */}
          <div className="relative shrink-0" ref={filterPanelRef}>
            {(() => {
              const activeFilterCount =
                (selectedCity !== 'all' ? 1 : 0) +
                (selectedCategory !== 'all' ? 1 : 0) +
                (selectedRating !== 'all' ? 1 : 0);
              return (
                <button
                  type="button"
                  onClick={() => setIsFilterPanelOpen(!isFilterPanelOpen)}
                  aria-label={isVi ? 'Bộ lọc' : 'Filters'}
                  title={isVi ? 'Bộ lọc' : 'Filters'}
                  className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[38px] ${
                    activeFilterCount > 0
                      ? 'tm-btn-primary-soft'
                      : 'tm-btn-soft'
                  }`}
                >
                  <Filter className="w-4 h-4 tm-text-primary shrink-0" />
                  {activeFilterCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full tm-btn-primary text-[10px] font-bold">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              );
            })()}

            {isFilterPanelOpen && (
              <div className="fixed inset-x-3 bottom-24 sm:inset-x-auto sm:bottom-auto sm:absolute sm:right-0 sm:top-full sm:mt-1.5 sm:w-80 tm-card rounded-2xl shadow-2xl z-50 p-4 space-y-3 animate-in fade-in zoom-in-95 duration-100">
                <div className="flex items-center justify-between pb-2 border-b tm-divider">
                  <span className="text-xs font-bold tm-text-ink">
                    {isVi ? 'Lọc địa điểm' : 'Filter Places'}
                  </span>
                  <div className="flex items-center gap-2">
                    {(selectedCity !== 'all' || selectedCategory !== 'all' || selectedRating !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCity('all');
                          setSelectedCategory('all');
                          setSelectedRating('all');
                          setCitySearchInput('');
                        }}
                        className="text-[11px] font-semibold tm-text-primary hover:underline cursor-pointer"
                      >
                        {isVi ? 'Đặt lại' : 'Reset'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsFilterPanelOpen(false)}
                      className="p-1 tm-text-muted hover:tm-text-ink rounded-lg cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* City Filter */}
                <div className="space-y-1 relative" ref={cityDropdownRef}>
                  <label className="block text-[11px] font-semibold tm-text-muted">
                    {isVi ? 'Thành phố' : 'City'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsCityDropdownOpen(!isCityDropdownOpen)}
                    className="w-full flex items-center justify-between text-xs font-semibold py-2 px-2.5 rounded-xl tm-btn-soft cursor-pointer truncate"
                  >
                    <span className="truncate flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 tm-text-primary shrink-0" />
                      <span className="truncate">
                        {selectedCity === 'all'
                          ? (isVi ? `Tất cả thành phố (${savedPlaces.length})` : `All Cities (${savedPlaces.length})`)
                          : `${selectedCity} (${savedPlaces.filter((p) => p.cityName.toLowerCase() === selectedCity.toLowerCase()).length})`}
                      </span>
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 tm-text-muted transition-transform ${isCityDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isCityDropdownOpen && (
                    <div className="mt-1 tm-card rounded-xl shadow-lg p-2 space-y-1.5 max-h-48 overflow-y-auto">
                      <input
                        type="text"
                        value={citySearchInput}
                        onChange={(e) => setCitySearchInput(e.target.value)}
                        placeholder={isVi ? 'Tìm thành phố...' : 'Search city...'}
                        aria-label={isVi ? 'Tìm thành phố' : 'Search city'}
                        className="tm-input w-full text-xs px-2.5 py-1.5 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCity('all');
                          setIsCityDropdownOpen(false);
                          setCitySearchInput('');
                        }}
                        className={`w-full text-left px-2 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between cursor-pointer ${
                          selectedCity === 'all' ? 'tm-btn-primary-soft font-bold' : 'tm-text-ink hover:bg-[var(--tm-surface-soft)]'
                        }`}
                      >
                        <span>{isVi ? 'Tất cả thành phố' : 'All Cities'}</span>
                        <span className="text-[11px] tm-text-muted">{savedPlaces.length}</span>
                      </button>
                      {filteredCitiesForDropdown.map((city) => {
                        const count = savedPlaces.filter((p) => p.cityName.toLowerCase() === city.toLowerCase()).length;
                        const isSelected = selectedCity.toLowerCase() === city.toLowerCase();
                        return (
                          <button
                            key={city}
                            type="button"
                            onClick={() => {
                              setSelectedCity(city);
                              setIsCityDropdownOpen(false);
                              setCitySearchInput('');
                            }}
                            className={`w-full text-left px-2 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between cursor-pointer ${
                              isSelected ? 'tm-btn-primary-soft font-bold' : 'tm-text-ink hover:bg-[var(--tm-surface-soft)]'
                            }`}
                          >
                            <span className="truncate">{city}</span>
                            <span className="text-[11px] tm-text-muted shrink-0 ml-1">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Category Select */}
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold tm-text-muted">
                    {isVi ? 'Thể loại' : 'Category'}
                  </label>
                  <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    className="tm-input w-full text-xs font-semibold py-2 px-2.5 rounded-xl cursor-pointer"
                  >
                    {categories.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Rating Filter */}
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold tm-text-muted">
                    {isVi ? 'Đánh giá' : 'Rating'}
                  </label>
                  <select
                    value={String(selectedRating)}
                    onChange={(e) => setSelectedRating(e.target.value === 'all' ? 'all' : parseInt(e.target.value, 10))}
                    className="tm-input w-full text-xs font-semibold py-2 px-2.5 rounded-xl cursor-pointer"
                  >
                    <option value="all">{isVi ? '⭐ Tất cả sao' : '⭐ All stars'}</option>
                    <option value="5">⭐⭐⭐⭐⭐ 5 {isVi ? 'sao' : 'stars'}</option>
                    <option value="4">⭐⭐⭐⭐ 4 {isVi ? 'sao' : 'stars'}</option>
                    <option value="3">⭐⭐⭐ 3 {isVi ? 'sao' : 'stars'}</option>
                    <option value="2">⭐⭐ 2 {isVi ? 'sao' : 'stars'}</option>
                    <option value="1">⭐ 1 {isVi ? 'sao' : 'star'}</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => setIsFilterPanelOpen(false)}
                  className="w-full py-2 tm-btn-primary text-xs font-bold rounded-xl cursor-pointer transition-colors"
                >
                  {isVi ? `Xem ${filteredPlaces.length} địa điểm` : `Show ${filteredPlaces.length} places`}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Places Grid (Đã lưu) */}
      {filteredPlaces.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredPlaces.map((place) => {
              const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                place.address ? `${place.name} ${place.address}` : `${place.name} ${place.cityName}`
              )}`;

              return (
                <div
                  key={place.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenEdit(place)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenEdit(place);
                    }
                  }}
                  aria-label={isVi ? `Chỉnh sửa địa điểm ${place.name}` : `Edit place ${place.name}`}
                  className="tm-card rounded-3xl hover:border-[var(--tm-border-strong)] transition-all p-4 flex flex-col justify-between space-y-3 group cursor-pointer text-left"
                >
                  {/* Header info */}
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-md tm-badge-primary">
                          {place.cityName}
                        </span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-md tm-card-soft flex items-center gap-1">
                          {getCategoryIcon(place.category)}
                          <span>{t(`cat.${place.category}`)}</span>
                        </span>
                        {/^sp-\d+$/i.test(place.id) && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200/80">
                            {isVi ? 'Gợi ý mẫu' : 'Sample Pick'}
                          </span>
                        )}
                        {(() => {
                          const isAiPlace =
                            place.ownerName === 'AI' || /^(place-gen|p-auto|p-saved)-/i.test(place.id);
                          const creatorLabel = isAiPlace ? 'AI' : place.ownerName;
                          if (!creatorLabel) return null;
                          return (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md tm-badge-accent truncate max-w-[140px] inline-flex items-center gap-1">
                              {isAiPlace && <Sparkles className="w-2.5 h-2.5 shrink-0" />}
                              <span>{creatorLabel}</span>
                            </span>
                          );
                        })()}
                      </div>

                      {/* Star Rating */}
                      {place.rating ? (
                        <div className="flex items-center gap-0.5 text-amber-500 text-xs shrink-0">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          <span className="font-bold tm-text-ink text-[11px]">{place.rating}</span>
                        </div>
                      ) : null}
                    </div>

                    <div>
                      <h3 className="font-display text-sm font-bold tm-text-ink group-hover:tm-text-primary transition-colors line-clamp-1">
                        {place.name}
                      </h3>

                      {place.address && (
                        <p className="text-xs tm-text-muted flex items-start gap-1 mt-1 line-clamp-2">
                          <MapPin className="w-3 h-3 opacity-75 shrink-0 mt-0.5" />
                          <span>{place.address}</span>
                        </p>
                      )}
                    </div>

                    {/* Link (if URL saved in source) */}
                    {place.source && /^https?:\/\//i.test(place.source.trim()) && (
                      <a
                        href={place.source.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1.5 rounded-xl tm-btn-primary-soft text-[11px] font-semibold transition-colors"
                        title={place.source.trim()}
                      >
                        <Link2 className="w-3.5 h-3.5 tm-text-primary shrink-0" />
                        <span className="truncate">{place.source.trim()}</span>
                        <ExternalLink className="w-3 h-3 tm-text-primary shrink-0" />
                      </a>
                    )}

                    {/* Notes / Tips */}
                    {place.notes && (
                      <div className="bg-amber-50/75 border border-amber-200/60 rounded-xl p-2.5 text-xs text-amber-900">
                        <div className="font-semibold text-[11px] flex items-center gap-1 text-amber-800 mb-0.5">
                          <Sparkles className="w-3 h-3 text-amber-600" />
                          <span>
                            {place.source && !/^https?:\/\//i.test(place.source.trim())
                              ? place.source
                              : (isVi ? 'Ghi chú / Mách nước' : 'Tips & Notes')}
                          </span>
                        </div>
                        <p className="text-slate-700 line-clamp-3 italic">{place.notes}</p>
                      </div>
                    )}

                    {/* Estimated Cost & Hours */}
                    <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                      {place.estimatedCost !== undefined && place.estimatedCost > 0 ? (
                        <div className="font-bold text-emerald-700 tabular-nums">
                          {isVi ? 'Giá: ' : 'Est: '}
                          {formatMoney(place.estimatedCost, place.currency || 'VND', lang)}
                        </div>
                      ) : <div />}

                      {(place.openTime || place.closeTime) && (
                        <div className="flex items-center gap-1 text-[11px] tm-text-muted font-medium">
                          <Clock className="w-3 h-3 opacity-75" />
                          <span>{place.openTime || '08:00'} - {place.closeTime || '22:00'}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom Actions */}
                  <div className="pt-2 border-t tm-divider flex items-center justify-between gap-1.5">
                    {/* Google Maps link button */}
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="p-2 rounded-xl tm-btn-primary-soft transition-colors text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      title={isVi ? 'Xem trên Google Maps' : 'View on Google Maps'}
                    >
                      <MapPin className="w-3.5 h-3.5 tm-text-primary" />
                      <span className="hidden sm:inline">Google Maps</span>
                      <ExternalLink className="w-3 h-3 tm-text-primary" />
                    </a>

                    <div className="flex items-center gap-1">
                      {/* Delete */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPlaceToDelete(place);
                        }}
                        className="p-2 rounded-xl hover:bg-rose-50 tm-text-muted hover:text-rose-600 transition-colors cursor-pointer"
                        title={isVi ? 'Xóa địa điểm' : 'Delete place'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      {/* Schedule to Itinerary */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenSchedule(place);
                        }}
                        className="px-2.5 py-1.5 tm-btn-primary font-bold text-xs rounded-xl transition-colors flex items-center gap-1 cursor-pointer"
                        title={isVi ? 'Xếp vào lịch trình' : 'Schedule to trip'}
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                        <span>{isVi ? '+ Vào lịch trình' : '+ Add to Trip'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="tm-card rounded-3xl p-8 text-center space-y-3">
            {isClassic ? (
              <div className="w-12 h-12 rounded-full tm-badge-primary flex items-center justify-center mx-auto text-xl">
                📍
              </div>
            ) : (
              <ThemeEmptyScene themeId={themeId} variant="places" className="w-32 h-22" />
            )}
            <h3 className="font-display font-bold tm-text-ink text-sm sm:text-base">
              {isVi ? 'Chưa có địa điểm nào phù hợp' : 'No places found'}
            </h3>
            <p className="text-xs tm-text-muted max-w-md mx-auto">
              {isVi
                ? 'Bấm "Thêm địa điểm" để lưu lại quán ăn, điểm check-in yêu thích.'
                : 'Click "Add Place" to bookmark recommendations you want to visit later!'}
            </p>
            <button
              type="button"
              onClick={handleOpenAdd}
              className="px-4 py-2 tm-btn-primary font-semibold text-xs rounded-2xl transition-colors cursor-pointer"
            >
              {isVi ? 'Thêm địa điểm' : 'Add Place'}
            </button>
          </div>
        )}

      {/* 1. Modal Add / Edit Place - Responsive Mobile & Desktop */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="relative w-full max-w-lg tm-card rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[88vh] my-auto overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 tm-modal-header shrink-0">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <span>📍</span>
                <span>{editingPlace ? (isVi ? 'Sửa địa điểm' : 'Edit Place') : (isVi ? 'Thêm địa điểm' : 'Add Place')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1.5 text-white/85 hover:text-white rounded-xl hover:bg-white/15 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body Form */}
            <form noValidate onSubmit={handleSavePlace} className="flex flex-col flex-1 overflow-hidden min-h-0">
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3.5 overscroll-contain">
                {/* Name */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isVi ? 'Tên địa điểm *' : 'Place Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={isVi ? 'VD: Tiệm bánh Cối Xay Gió' : 'e.g. Windmill Bakery'}
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      if (placeFormError) setPlaceFormError(null);
                    }}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500 bg-white"
                  />
                </div>

                {/* City Selection */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isVi ? 'Thành phố' : 'City'}
                    </label>
                    <select
                      value={formCity}
                      onChange={(e) => {
                        setFormCity(e.target.value);
                        if (e.target.value !== '__new__') setFormNewCity('');
                      }}
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-teal-500 cursor-pointer"
                    >
                      {cityList.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                      <option value="__new__">{isVi ? '+ Nhập thành phố khác...' : '+ Other city...'}</option>
                    </select>
                  </div>

                  {formCity === '__new__' ? (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {isVi ? 'Tên thành phố mới *' : 'New City Name *'}
                      </label>
                      <input
                        type="text"
                        required
                        placeholder={isVi ? 'VD: Phú Quốc, Sa Pa...' : 'e.g. Kyoto, Bali...'}
                        value={formNewCity}
                        onChange={(e) => setFormNewCity(e.target.value)}
                        className="w-full text-xs p-2.5 rounded-xl border border-teal-400 bg-teal-50/30 focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {isVi ? 'Thể loại' : 'Category'}
                      </label>
                      <select
                        value={formCategory}
                        onChange={(e) => setFormCategory(e.target.value as CategoryType)}
                        className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-teal-500 cursor-pointer"
                      >
                        <option value="sightseeing">{t('cat.sightseeing')}</option>
                        <option value="food">{t('cat.food')}</option>
                        <option value="activity">{t('cat.activity')}</option>
                        <option value="stay">{t('cat.stay')}</option>
                        <option value="shopping">{t('cat.shopping')}</option>
                        <option value="transport">{t('cat.transport')}</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Address */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isVi ? 'Địa chỉ' : 'Address'}
                  </label>
                  <input
                    type="text"
                    placeholder={isVi ? 'Số nhà, tên đường, phường/xã...' : 'Street address...'}
                    value={formAddress}
                    onChange={(e) => {
                      setFormAddress(e.target.value);
                      if (placeFormError) setPlaceFormError(null);
                    }}
                    className={`w-full text-xs p-2.5 rounded-xl border focus:outline-hidden focus:ring-2 bg-white ${
                      placeFormError
                        ? 'border-rose-300 focus:ring-rose-500'
                        : 'border-slate-200 focus:ring-teal-500'
                    }`}
                  />
                </div>

                {/* Cost, Rating & Opening Hours */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isVi ? 'Chi phí' : 'Cost'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={formCost}
                      onChange={(e) => setFormCost(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500 bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isVi ? 'Đánh giá' : 'Rating'}
                    </label>
                    <select
                      value={formRating}
                      onChange={(e) => setFormRating(parseInt(e.target.value, 10))}
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-teal-500 cursor-pointer"
                    >
                      <option value="5">⭐⭐⭐⭐⭐ 5 sao</option>
                      <option value="4">⭐⭐⭐⭐ 4 sao</option>
                      <option value="3">⭐⭐⭐ 3 sao</option>
                      <option value="2">⭐⭐ 2 sao</option>
                      <option value="1">⭐ 1 sao</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isVi ? 'Giờ mở cửa' : 'Hours'}
                    </label>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <input
                        type="time"
                        value={formOpenTime}
                        onChange={(e) => setFormOpenTime(e.target.value)}
                        className="w-full min-w-0 text-xs p-2 rounded-lg border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500 bg-white"
                      />
                      <span className="text-xs text-slate-400 shrink-0">-</span>
                      <input
                        type="time"
                        value={formCloseTime}
                        onChange={(e) => setFormCloseTime(e.target.value)}
                        className="w-full min-w-0 text-xs p-2 rounded-lg border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500 bg-white"
                      />
                    </div>
                  </div>
                </div>

                {/* Link */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Link
                  </label>
                  <input
                    type="url"
                    inputMode="url"
                    placeholder={isVi ? 'VD: https://tiktok.com/... hoặc link bài viết' : 'e.g. https://...'}
                    value={formSource}
                    onChange={(e) => setFormSource(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500 bg-white"
                  />
                </div>

                {/* Notes */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isVi ? 'Ghi chú' : 'Notes'}
                  </label>
                  <textarea
                    rows={2}
                    placeholder={isVi ? 'Món nên thử, góc chụp đẹp, lưu ý...' : 'Must-try dishes, tips...'}
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500 bg-white"
                  />
                </div>
              </div>

              {/* Validation Error Banner (pinned directly above action footer so always visible) */}
              {placeFormError && (
                <div
                  role="alert"
                  data-testid="place-form-error"
                  className="mx-4 sm:mx-6 mb-2 p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs flex items-start gap-2 shrink-0"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span className="font-medium leading-relaxed">{placeFormError}</span>
                </div>
              )}

              {/* Form buttons */}
              <div className="flex items-center justify-end gap-2 px-4 sm:px-6 py-3 border-t border-slate-100 shrink-0 bg-slate-50/80">
                <button
                  type="button"
                  disabled={isSavingPlace}
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {t('itinerary.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSavingPlace}
                  className="px-5 py-2 rounded-xl text-xs font-bold tm-btn-primary transition-colors cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
                >
                  {isSavingPlace && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {isSavingPlace
                      ? isVi
                        ? 'Đang kiểm tra...'
                        : 'Checking...'
                      : editingPlace
                      ? isVi
                        ? 'Cập nhật'
                        : 'Update'
                      : isVi
                      ? 'Lưu'
                      : 'Save'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2. Modal Schedule to Trip */}
      {schedulingPlace && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md my-auto max-h-[92dvh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between px-5 py-4 tm-modal-header shrink-0">
              <h3 className="text-base font-extrabold flex items-center gap-2">
                <CalendarPlus className="w-5 h-5" />
                <span>{isVi ? 'Thêm vào lịch trình' : 'Schedule into Trip'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setSchedulingPlace(null)}
                className="p-1.5 opacity-85 hover:opacity-100 rounded-xl hover:bg-white/15 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">

            {scheduleSuccessMsg ? (
              <div className="py-6 text-center space-y-2">
                <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                  <Check className="w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-emerald-800">{scheduleSuccessMsg}</p>
              </div>
            ) : (
              <form onSubmit={handleConfirmSchedule} className="space-y-3.5">
                <div className="p-3 bg-teal-50/60 rounded-xl border border-teal-200 text-xs text-teal-900 space-y-1">
                  <div className="font-bold text-sm text-slate-900">{schedulingPlace.name}</div>
                  <div className="text-slate-500 flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-teal-600" />
                    <span>{schedulingPlace.cityName} {schedulingPlace.address ? `• ${schedulingPlace.address}` : ''}</span>
                  </div>
                </div>

                {/* Trip selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isVi ? 'Chọn chuyến đi' : 'Select Trip'}
                  </label>
                  <select
                    value={scheduleTripId}
                    onChange={(e) => {
                      setScheduleTripId(e.target.value);
                      setScheduleDayNumber(1);
                    }}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-teal-500 cursor-pointer"
                  >
                    {trips.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.title} ({tr.destination})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Day selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isVi ? 'Chọn ngày trong chuyến đi' : 'Select Day'}
                  </label>
                  <select
                    value={scheduleDayNumber}
                    onChange={(e) => setScheduleDayNumber(parseInt(e.target.value, 10))}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-teal-500 cursor-pointer"
                  >
                    {targetTripObj.days.map((d) => {
                      const cleanTitle = (d.title || '').replace(/^(ngày|day)\s*\d+[\s:–-]*/i, '').trim();
                      return (
                        <option key={d.dayNumber} value={d.dayNumber}>
                          {isVi
                            ? `Ngày ${d.dayNumber}${cleanTitle ? ` (${cleanTitle})` : ''}`
                            : `Day ${d.dayNumber}${cleanTitle ? ` (${cleanTitle})` : ''}`}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Time */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isVi ? 'Thời gian dự kiến' : 'Scheduled Time'}
                  </label>
                  <input
                    type="text"
                    placeholder="09:00 AM"
                    value={scheduleTime}
                    onChange={(e) => setScheduleTime(e.target.value)}
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:outline-hidden focus:ring-2 focus:ring-teal-500"
                  />
                </div>

                {/* Submit */}
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setSchedulingPlace(null)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    {t('itinerary.cancel')}
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl text-xs font-bold tm-btn-primary transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isVi ? 'Xác nhận thêm' : 'Confirm Schedule'}</span>
                  </button>
                </div>
              </form>
            )}
            </div>
          </div>
        </div>
      )}
      {/* In-app Delete Saved Place Confirmation Modal */}
      {placeToDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setPlaceToDelete(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative bg-white w-full max-w-sm rounded-2xl border border-slate-200 shadow-2xl p-5 space-y-4 animate-in zoom-in-95 duration-150"
          >
            <button
              type="button"
              onClick={() => setPlaceToDelete(null)}
              aria-label={isVi ? 'Đóng' : 'Close'}
              className="absolute top-3.5 right-3.5 p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-start gap-3 pr-7">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-display font-bold text-slate-900 text-sm sm:text-base">
                  {isVi ? 'Xóa địa điểm đã lưu?' : 'Delete Saved Place?'}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {isVi
                    ? `Bạn có chắc muốn xóa địa điểm "${placeToDelete.name}" khỏi danh sách lưu?`
                    : `Are you sure you want to delete "${placeToDelete.name}"?`}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPlaceToDelete(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer transition-colors"
              >
                {isVi ? 'Hủy' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeletePlace(placeToDelete.id);
                  setPlaceToDelete(null);
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs cursor-pointer transition-colors"
              >
                {isVi ? 'Xác nhận xóa' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Pastel High-Density A4 PDF Preview & Export Modal */}
      <SavedPlacesPdfModal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        places={filteredPlaces}
        totalSavedCount={savedPlaces.length}
        trip={activeTrip}
        filterInfo={{
          searchQuery,
          selectedCity,
          selectedCategory,
          selectedRating,
        }}
      />
    </div>
  );
};
