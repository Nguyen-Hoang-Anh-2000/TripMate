import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloudSun, ExternalLink, Droplets, Wind, Thermometer, RefreshCw, X, Radio } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface RealtimeWeatherData {
  destination: string;
  accuWeatherUrl: string;
  tempC: number;
  feelsLikeC: number;
  humidity: number;
  windSpeedKmh: number;
  rainChancePct: number;
  tempMaxC: number;
  tempMinC: number;
  condition: string;
  icon: string;
  isDay: boolean;
  updatedAt: string;
}

interface RealtimeWeatherBadgeProps {
  destination: string;
}

export const RealtimeWeatherBadge: React.FC<RealtimeWeatherBadgeProps> = ({ destination }) => {
  const { lang } = useLanguage();
  const isVi = lang === 'vi';
  const [data, setData] = useState<RealtimeWeatherData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const fetchWeather = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/weather/live?destination=${encodeURIComponent(destination)}&lang=${lang}`);
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch (err) {
      console.warn('Failed to load realtime weather:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchWeather();
  }, [destination, lang]);

  const accuUrl = data?.accuWeatherUrl || `https://www.accuweather.com/en/search-locations?query=${encodeURIComponent(destination)}`;

  return (
    <>
      {/* Clickable Live Weather Pill */}
      <button
        type="button"
        onClick={() => setIsModalOpen(true)}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100/80 transition-all cursor-pointer shadow-2xs group"
        title={isVi ? 'Xem dự báo thời tiết thực tế' : 'View Real-time Forecast'}
      >
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
        </span>
        <span className="text-sm">{data?.icon || '⛅'}</span>
        <span className="font-bold text-slate-800">
          {data ? `${data.tempC}°C` : (isVi ? 'Thời tiết' : 'Weather')}
        </span>
        {data && (
          <span className="hidden sm:inline text-slate-500 font-normal">
            • {data.condition}
          </span>
        )}
      </button>

      {/* Weather Detail Modal via Portal (unclipped by banner overflow:hidden) */}
      {isModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] bg-sky-950/35 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
            onClick={() => setIsModalOpen(false)}
          >
            <div
              className="tm-card rounded-t-3xl sm:rounded-3xl shadow-2xl w-full sm:max-w-md max-h-[90vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="px-5 py-4 tm-modal-header flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-white/25">
                    <CloudSun className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold flex items-center gap-1.5">
                      <span>{isVi ? 'Thời tiết Thực tế (Realtime)' : 'Realtime Weather'}</span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-white/25 border border-white/35 px-1.5 py-0.5 rounded-full">
                        <Radio className="w-2.5 h-2.5 animate-pulse" />
                        LIVE
                      </span>
                    </h3>
                    <p className="text-xs opacity-90">
                      {data?.destination || destination}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  aria-label={isVi ? 'Đóng' : 'Close'}
                  className="p-1.5 opacity-85 hover:opacity-100 rounded-xl hover:bg-white/20 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Main Weather Card */}
              <div className="p-5 sm:p-6 overflow-y-auto flex-1">
              {data ? (
                <div className="space-y-4">
                  <div className="bg-gradient-to-br from-sky-500/12 via-cyan-400/10 to-orange-400/12 p-4 rounded-2xl border border-[var(--tm-border)] flex items-center justify-between">
                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-4xl font-extrabold tm-text-ink">{data.tempC}°C</span>
                        <span className="text-xs font-semibold tm-text-muted">
                          ({isVi ? 'Cảm giác như' : 'Feels like'} {data.feelsLikeC}°C)
                        </span>
                      </div>
                      <div className="text-sm font-bold tm-text-ink mt-1 flex items-center gap-1.5">
                        <span className="text-lg">{data.icon}</span>
                        <span>{data.condition}</span>
                      </div>
                      <div className="text-xs tm-text-muted mt-1">
                        {isVi ? 'Cao nhất' : 'High'}: <span className="font-semibold tm-text-ink">{data.tempMaxC}°C</span> • {isVi ? 'Thấp nhất' : 'Low'}: <span className="font-semibold tm-text-ink">{data.tempMinC}°C</span>
                      </div>
                    </div>
                    <div className="text-5xl select-none">
                      {data.icon}
                    </div>
                  </div>

                  {/* Weather Metrics Grid */}
                  <div className="grid grid-cols-3 gap-2.5 text-center">
                    <div className="tm-card-soft rounded-xl p-2.5">
                      <Droplets className="w-4 h-4 text-sky-500 mx-auto mb-1" />
                      <div className="text-[11px] tm-text-muted font-medium">{isVi ? 'Độ ẩm' : 'Humidity'}</div>
                      <div className="text-xs font-bold tm-text-ink">{data.humidity}%</div>
                    </div>
                    <div className="tm-card-soft rounded-xl p-2.5">
                      <Wind className="w-4 h-4 tm-text-primary mx-auto mb-1" />
                      <div className="text-[11px] tm-text-muted font-medium">{isVi ? 'Gió' : 'Wind'}</div>
                      <div className="text-xs font-bold tm-text-ink">{data.windSpeedKmh} km/h</div>
                    </div>
                    <div className="tm-card-soft rounded-xl p-2.5">
                      <Thermometer className="w-4 h-4 text-orange-500 mx-auto mb-1" />
                      <div className="text-[11px] tm-text-muted font-medium">{isVi ? 'Khả năng mưa' : 'Rain'}</div>
                      <div className="text-xs font-bold tm-text-ink">{data.rainChancePct}%</div>
                    </div>
                  </div>

                  {/* Detailed Forecast Link Action */}
                  <a
                    href={accuUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-3 px-4 tm-btn-primary font-bold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer text-center"
                  >
                    <span>{isVi ? 'Xem dự báo chi tiết' : 'Open Detailed Forecast'}</span>
                    <ExternalLink className="w-4 h-4" />
                  </a>

                  {/* Refresh and Timestamp */}
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                    <span>
                      {isVi ? 'Cập nhật:' : 'Updated:'} {new Date(data.updatedAt).toLocaleTimeString()}
                    </span>
                    <button
                      type="button"
                      onClick={fetchWeather}
                      disabled={isLoading}
                      className="flex items-center gap-1 text-teal-600 hover:text-teal-700 font-medium cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
                      <span>{isVi ? 'Làm mới' : 'Refresh'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center text-slate-400 space-y-3">
                  <RefreshCw className="w-6 h-6 animate-spin mx-auto text-teal-600" />
                  <p className="text-xs">{isVi ? 'Đang lấy dữ liệu thời tiết thực tế...' : 'Fetching realtime weather...'}</p>
                </div>
              )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
