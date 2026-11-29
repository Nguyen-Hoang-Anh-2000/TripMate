import React from 'react';
import { Users, MapPin, Calendar, CheckCircle2, AlertCircle, X, Loader2, Link2 } from 'lucide-react';
import { Trip } from '../types';
import { useLanguage } from '../context/LanguageContext';

interface JoinTripByLinkModalProps {
  isOpen: boolean;
  trip: Trip | null;
  error: string | null;
  isJoining: boolean;
  onConfirmJoin: () => void;
  onClose: () => void;
}

export const JoinTripByLinkModal: React.FC<JoinTripByLinkModalProps> = ({
  isOpen,
  trip,
  error,
  isJoining,
  onConfirmJoin,
  onClose,
}) => {
  const { isVi } = useLanguage();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-teal-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4 text-white" />
            </div>
            <h3 className="font-display font-bold text-sm sm:text-base text-white">
              {isVi ? 'Lời mời tham gia chuyến đi' : 'Trip Share Link Invitation'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-white/15 text-white/85 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error ? (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : trip ? (
            <>
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-teal-700">
                  {trip.country}
                </div>
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  {trip.title}
                </h4>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-teal-600" />
                    <span>{trip.destination}</span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-teal-600" />
                    <span>
                      {trip.startDate} → {trip.endDate}
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-teal-600" />
                    <span>
                      {trip.members.length} {isVi ? 'thành viên' : 'members'}
                    </span>
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 text-xs text-teal-900">
                {isVi
                  ? 'Khi xác nhận tham gia, bạn sẽ xem được toàn bộ lịch trình, két vé và chia tiền nhóm (tiền đóng quỹ ban đầu của bạn là 0đ).'
                  : 'Once you join, you will get full access to the itinerary, travel vault, and expense splitting (initial contribution starts at 0).'}
              </div>
            </>
          ) : (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
              <span>{isVi ? 'Đang kiểm tra liên kết chuyến đi...' : 'Verifying trip invite link...'}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
            >
              {isVi ? 'Đóng' : 'Close'}
            </button>
            {!error && trip && (
              <button
                type="button"
                disabled={isJoining}
                onClick={onConfirmJoin}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white shadow-xs cursor-pointer transition-colors flex items-center gap-1.5"
              >
                {isJoining ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>{isVi ? 'Tham gia chuyến đi' : 'Join Trip'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
