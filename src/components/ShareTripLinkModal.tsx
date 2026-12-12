import React, { useEffect, useState } from 'react';
import { Link2, Copy, Check, RefreshCw, X, ShieldCheck } from 'lucide-react';
import { Trip } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { buildTripShareUrl, generateTripShareCode } from '../utils/tripAccessUtils';

interface ShareTripLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  trip: Trip;
  onUpdateTrip: (tripId: string, updatedFields: Partial<Trip>) => void;
}

export const ShareTripLinkModal: React.FC<ShareTripLinkModalProps> = ({
  isOpen,
  onClose,
  trip,
  onUpdateTrip,
}) => {
  const { isVi } = useLanguage();
  const [copied, setCopied] = useState(false);
  const [regeneratedNotice, setRegeneratedNotice] = useState(false);

  const shareCode = trip.shareCode || '';
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const rotatedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isOpen && trip?.id && !trip.shareCode) {
      onUpdateTrip(trip.id, { shareCode: generateTripShareCode() });
    }
  }, [isOpen, trip?.id, trip?.shareCode]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      if (rotatedTimerRef.current) clearTimeout(rotatedTimerRef.current);
    };
  }, []);

  if (!isOpen) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://tripmate.app';
  const effectiveCode = shareCode || generateTripShareCode();
  const shareUrl = buildTripShareUrl(origin, trip.id, effectiveCode);

  const handleCopy = async () => {
    if (!trip.shareCode) {
      onUpdateTrip(trip.id, { shareCode: effectiveCode });
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Fallback ignored if clipboard blocked
    }
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopied(false), 2500);
  };

  const handleRotateLink = () => {
    const nextCode = generateTripShareCode();
    onUpdateTrip(trip.id, { shareCode: nextCode });
    setCopied(false);
    setRegeneratedNotice(true);
    if (rotatedTimerRef.current) clearTimeout(rotatedTimerRef.current);
    rotatedTimerRef.current = setTimeout(() => setRegeneratedNotice(false), 3000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 tm-modal-header flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm sm:text-base truncate">
                {isVi ? 'Mời bạn qua Link chia sẻ' : 'Invite via Share Link'}
              </h3>
              <p className="text-[11px] opacity-85 truncate">{trip.title}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-white/15 opacity-85 hover:opacity-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              {isVi ? 'Đường dẫn mời tham gia chuyến đi' : 'Trip Invite Link'}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.target.select()}
                className="flex-1 text-xs p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 font-mono truncate focus:outline-hidden"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="px-3.5 py-2.5 tm-btn-primary text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? (isVi ? 'Đã chép' : 'Copied') : (isVi ? 'Sao chép' : 'Copy')}</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
            <span className="text-slate-500 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              <span>
                {isVi ? 'Mã mời: ' : 'Code: '}
                <strong className="font-mono text-slate-700">{effectiveCode}</strong>
              </span>
            </span>

            <button
              type="button"
              onClick={handleRotateLink}
              className="text-teal-700 hover:text-teal-900 font-semibold flex items-center gap-1 cursor-pointer hover:underline"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{isVi ? 'Đổi link mới' : 'Rotate Link'}</span>
            </button>
          </div>

          {regeneratedNotice && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium">
              {isVi
                ? '✓ Đã tạo mã chia sẻ mới. Các đường link cũ đã hết hiệu lực.'
                : '✓ Generated a new invite link. Previous links are now invalid.'}
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
            >
              {isVi ? 'Đóng' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
