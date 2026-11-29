import React, { useEffect, useState } from 'react';
import { Link2, Copy, Check, RefreshCw, X, Users, ShieldCheck } from 'lucide-react';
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

  useEffect(() => {
    if (isOpen && trip?.id && !trip.shareCode) {
      onUpdateTrip(trip.id, { shareCode: generateTripShareCode() });
    }
  }, [isOpen, trip?.id, trip?.shareCode]);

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
    setTimeout(() => setCopied(false), 2500);
  };

  const handleRotateLink = () => {
    const nextCode = generateTripShareCode();
    onUpdateTrip(trip.id, { shareCode: nextCode });
    setCopied(false);
    setRegeneratedNotice(true);
    setTimeout(() => setRegeneratedNotice(false), 3000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-teal-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm sm:text-base text-white truncate">
                {isVi ? 'Mời bạn qua Link chia sẻ' : 'Invite via Share Link'}
              </h3>
              <p className="text-[11px] text-teal-50/90 truncate">{trip.title}</p>
            </div>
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
          <div className="p-3 bg-teal-50/70 border border-teal-200 rounded-xl text-xs text-teal-950 space-y-1">
            <div className="font-bold flex items-center gap-1.5 text-teal-800">
              <Users className="w-3.5 h-3.5" />
              <span>
                {isVi ? 'Tham gia chỉ với 1 lần nhấn link' : 'Join with a single link click'}
              </span>
            </div>
            <p className="text-[11px] text-teal-900/90 leading-relaxed">
              {isVi
                ? 'Gửi đường dẫn này qua Zalo, Messenger hoặc SMS. Bạn bè mở link và đăng nhập là tham gia ngay, với tiền góp quỹ ban đầu mặc định là 0đ.'
                : 'Send this link via chat or SMS. Friends who open and sign in can join right away with an initial fund contribution of 0.'}
            </p>
          </div>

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
                className="px-3.5 py-2.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center gap-1.5 shrink-0 shadow-xs cursor-pointer"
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
