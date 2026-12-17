import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hashStringSHA256 } from '../src/utils/cryptoUtils';
import { formatMoney } from '../src/utils/formatCurrency';
import { getLocalDateString, parseLocalDateInput } from '../src/utils/dateUtils';
import {
  calculateDistanceKm,
  formatDistance,
  buildDistanceComparisonSummary,
} from '../src/utils/mapDistanceUtils';
import {
  mergeSavedAndGeneratedIntoDays,
  normalizeAndEnforceAiDays,
  buildFullDayCandidatePool,
  classifyDayPeriod,
  rankSavedPlacesForTrip,
  areSimilarPlaceNames,
  RankedPlaceCandidate,
} from '../src/utils/itineraryPlannerUtils';
import { stripUndefinedDeep } from '../src/utils/firestoreSanitizer';
import {
  computeExpenseFundSettlements,
  computeTripDeletionSummary,
  buildTripDeletionNotifications,
} from '../src/utils/tripSettlementUtils';
import {
  formatTripNotificationI18n,
  formatUserTripNotificationI18n,
} from '../src/utils/notificationI18n';
import {
  buildDefaultAvatar,
  isMemberMatchingUser,
  resolveMemberAvatar,
  syncUserAvatarIntoTrips,
} from '../src/utils/avatarSyncUtils';
import {
  canUserAccessTrip,
  filterTripsForUser,
  isMemberParticipatingForUser,
  getUserTripsCacheKey,
  applyAcceptedInvitationToMembers,
  applyDeclinedInvitationToTripData,
  generateTripShareCode,
  buildTripShareUrl,
  parseTripShareParams,
  canJoinTripWithShareCode,
} from '../src/utils/tripAccessUtils';
import {
  detectInstallPlatform,
  getInstallGuideContent,
} from '../src/utils/pwaInstallUtils';
import { normalizePhoneNumber, validateOptionalPhoneNumber } from '../src/utils/phoneUtils';
import { validateImageUploadFile, validateAgentDocumentUploadFile } from '../src/utils/fileValidationUtils';
import { normalizeChatCacheKey, generateSmartFallbackChatReply } from '../src/utils/chatFallbackUtils';
import { sanitizePackingItemName, sanitizeTripLegacyTypos } from '../src/utils/packingSanitizerUtils';
import { detectAgentActionIntent, parseAgentActionsFallback } from '../src/utils/aiAgentParser';
import {
  buildSavedPlacesFilterSummary,
  buildSavedPlacesPdfFilename,
  getCategoryPastelStyle,
  paginateSavedPlacesForPdf,
} from '../src/utils/savedPlacesPdfUtils';
import {
  getReferenceRate,
  convertCurrencyWithRate,
  formatExchangeRateText,
} from '../src/utils/currencyExchangeUtils';
import {
  getUserSavedPlacesCacheKey,
  sanitizeSavedPlaceForFirestore,
  mergeSavedPlacesWithRemote,
  mergeSavedPlaceSources,
  mergeAccessibleTripSavedPlaces,
} from '../src/utils/savedPlacesPersistence';
import {
  getActiveTripStorageKey,
  getActiveTabStorageKey,
  stripHeavyImagesForLocalStorageFallback,
  mergeTripListsPreservingOrder,
} from '../src/utils/persistentCache';
import { spawn } from 'node:child_process';
import net from 'node:net';
import type { SavedPlace, Trip, TripInvitation, TripNotification } from '../src/types';

const ROOT_DIR = process.cwd();
const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

// ============================================================================
// Pure Domain Helpers matching production logic in ExpenseSplitterView / ItineraryView / App
// ============================================================================
function calculateEvenSplits(totalAmount: number, memberIds: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  if (!memberIds || memberIds.length === 0) return result;
  if (totalAmount <= 0 || Number.isNaN(totalAmount)) {
    memberIds.forEach((id) => (result[id] = '0'));
    return result;
  }
  const count = memberIds.length;
  if (Math.floor(totalAmount) === totalAmount) {
    const baseShare = Math.floor(totalAmount / count);
    const remainder = totalAmount - baseShare * count;
    memberIds.forEach((id, idx) => {
      result[id] = String(idx === 0 ? baseShare + remainder : baseShare);
    });
  } else {
    const baseShare = Math.floor((totalAmount / count) * 100) / 100;
    const remainder = Math.round((totalAmount - baseShare * count) * 100) / 100;
    memberIds.forEach((id, idx) => {
      result[id] = String(idx === 0 ? Math.round((baseShare + remainder) * 100) / 100 : baseShare);
    });
  }
  return result;
}

function computeMemberBalancesAndSettlements(trip: Trip) {
  const memberStats = trip.members.map((member) => {
    const contributed = member.contributedAmount || 0;
    const paidExtra = trip.expenses
      .filter((e) => e.paidBy === member.id)
      .reduce((sum, e) => sum + e.amount, 0);

    let used = 0;
    trip.expenses.forEach((exp) => {
      if (exp.memberSplits && exp.memberSplits.length > 0) {
        const ms = exp.memberSplits.find((s) => s.memberId === member.id);
        if (ms) used += ms.amount;
      } else {
        const beneficiaries = exp.splitWith.length > 0 ? exp.splitWith : trip.members.map((m) => m.id);
        if (beneficiaries.includes(member.id)) {
          used += exp.amount / beneficiaries.length;
        }
      }
    });

    const remainingBalance = Math.round((contributed + paidExtra - used) * 100) / 100;
    return { member, contributed, paidExtra, used, remainingBalance };
  });

  // Greedy Splitwise debt simplification
  const debtors = memberStats
    .filter((s) => Math.round(s.remainingBalance * 100) / 100 < -0.01)
    .map((s) => ({ id: s.member.id, amount: Math.abs(Math.round(s.remainingBalance * 100) / 100) }));
  const creditors = memberStats
    .filter((s) => Math.round(s.remainingBalance * 100) / 100 > 0.01)
    .map((s) => ({ id: s.member.id, amount: Math.round(s.remainingBalance * 100) / 100 }));

  const simplified: { from: string; to: string; amount: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    debtors.sort((a, b) => b.amount - a.amount);
    creditors.sort((a, b) => b.amount - a.amount);
    const d = debtors[i];
    const c = creditors[j];
    const settleAmt = Math.min(d.amount, c.amount);
    if (settleAmt > 0.01) {
      simplified.push({ from: d.id, to: c.id, amount: Math.round(settleAmt * 100) / 100 });
      d.amount = Math.round((d.amount - settleAmt) * 100) / 100;
      c.amount = Math.round((c.amount - settleAmt) * 100) / 100;
    }
    if (d.amount <= 0.01) i++;
    if (c.amount <= 0.01) j++;
  }

  return { memberStats, simplified };
}

// ============================================================================
// 1. 5-MEMBER DOMAIN SIMULATION & UNIT AUTOMATION SUITE
// ============================================================================
describe('TripMate Core Domain & 5-Member Simulation', () => {
  const fiveMemberTrip: Trip = {
    id: 'trip_sim_5members',
    title: 'Đà Lạt 4N3Đ - Team 5 Người',
    destination: 'Đà Lạt',
    country: 'Việt Nam',
    startDate: '2026-12-20',
    endDate: '2026-12-23',
    coverImage: '',
    budgetTotal: 15000000,
    currency: 'VND',
    creatorId: 'u_minhanh',
    creatorName: 'Minh Anh',
    fundHolderId: 'u_minhanh',
    members: [
      { id: 'u_minhanh', name: 'Minh Anh', avatar: '', email: 'minhanh@tripmate.app', contributedAmount: 2000000 },
      { id: 'u_hoangnam', name: 'Hoàng Nam', avatar: '', email: 'hoangnam@tripmate.app', contributedAmount: 2000000 },
      { id: 'u_thuha', name: 'Thu Hà', avatar: '', email: 'thuha@tripmate.app', contributedAmount: 1000000 },
      { id: 'u_quocbao', name: 'Quốc Bảo', avatar: '', email: 'quocbao@tripmate.app', contributedAmount: 0 },
      { id: 'u_linhchi', name: 'Linh Chi', avatar: '', email: 'linhchi@tripmate.app', contributedAmount: 1000000 },
    ],
    days: [
      {
        dayNumber: 1,
        date: '2026-12-20',
        title: 'Ngày 1',
        summary: 'Di chuyển & nhận phòng',
        activities: [
          {
            id: 'act_1',
            time: '14:00',
            title: 'Check-in Villa Đồi Thông',
            locationName: 'Đà Lạt',
            category: 'stay',
            estimatedCost: 2500000,
            isCompleted: true,
          },
        ],
      },
    ],
    expenses: [
      {
        id: 'exp_1',
        title: 'Tiền Villa 3 đêm',
        amount: 2500000,
        currency: 'VND',
        category: 'stay',
        paidBy: 'u_minhanh',
        splitWith: ['u_minhanh', 'u_hoangnam', 'u_thuha', 'u_quocbao', 'u_linhchi'],
        date: '2026-12-20',
      },
      {
        id: 'exp_2',
        title: 'Lẩu gà lá é Tao Ngộ',
        amount: 1000000,
        currency: 'VND',
        category: 'food',
        paidBy: 'u_thuha',
        splitWith: ['u_minhanh', 'u_hoangnam', 'u_thuha', 'u_quocbao', 'u_linhchi'],
        date: '2026-12-20',
      },
      {
        id: 'exp_3',
        title: 'Thuê xe máy 5 chiếc',
        amount: 750000,
        currency: 'VND',
        category: 'transport',
        paidBy: 'u_hoangnam',
        splitWith: ['u_minhanh', 'u_hoangnam', 'u_thuha', 'u_quocbao', 'u_linhchi'],
        date: '2026-12-21',
      },
    ],
    packingList: [],
    documents: [],
  };

  test('TC-AUTO-01: Chia đều số lẻ VND giữ tổng chính xác 100% (không thất thoát 1đ)', () => {
    const ids = fiveMemberTrip.members.map((m) => m.id);
    const splits = calculateEvenSplits(100000, ids); // 100,000 / 5 = 20,000 each
    const oddSplits = calculateEvenSplits(100003, ids); // remainder 3 -> 20003, 20000*4
    assert.equal(
      Object.values(splits).reduce((a, b) => a + Number(b), 0),
      100000
    );
    assert.equal(
      Object.values(oddSplits).reduce((a, b) => a + Number(b), 0),
      100003
    );
    assert.equal(oddSplits['u_minhanh'], '20003');
  });

  test('TC-AUTO-02: Công thức Quỹ nhóm + Trả thêm - Đã dùng & Quyết toán Splitwise 5 thành viên', () => {
    const { memberStats, simplified } = computeMemberBalancesAndSettlements(fiveMemberTrip);
    // Total expense = 4,250,000 -> 850,000 per person
    // Minh Anh: +2,000,000 + 2,500,000 - 850,000 = +3,650,000
    // Hoàng Nam: +2,000,000 + 750,000 - 850,000 = +1,900,000
    // Thu Hà: +1,000,000 + 1,000,000 - 850,000 = +1,150,000
    // Quốc Bảo: 0 + 0 - 850,000 = -850,000 (debtor)
    // Linh Chi: +1,000,000 + 0 - 850,000 = +150,000
    const quocBao = memberStats.find((s) => s.member.id === 'u_quocbao')!;
    const minhAnh = memberStats.find((s) => s.member.id === 'u_minhanh')!;
    assert.equal(quocBao.remainingBalance, -850000);
    assert.equal(minhAnh.remainingBalance, 3650000);
    // Simplified settlement assigns Quốc Bảo (850k) -> Minh Anh (highest creditor)
    assert.equal(simplified.length, 1);
    assert.deepEqual(simplified[0], { from: 'u_quocbao', to: 'u_minhanh', amount: 850000 });
  });

  test('TC-AUTO-03: Invariant INV-05 khóa xóa chuyến đi khi đã có hoạt động hoàn thành', () => {
    const hasCompleted = fiveMemberTrip.days.some((d) => d.activities.some((a) => a.isCompleted));
    assert.equal(hasCompleted, true);
    const uncompletedTrip: Trip = {
      ...fiveMemberTrip,
      days: [{ ...fiveMemberTrip.days[0], activities: [{ ...fiveMemberTrip.days[0].activities[0], isCompleted: false }] }],
    };
    const hasCompletedAfterReset = uncompletedTrip.days.some((d) => d.activities.some((a) => a.isCompleted));
    assert.equal(hasCompletedAfterReset, false);
  });

  test('TC-AUTO-04: Mã hóa mật khẩu & PIN Két vé bằng SHA-256 nhất quán', async () => {
    const pwdHash1 = await hashStringSHA256('MatKhauMoi2026', 'tripmate_auth_pwd');
    const pwdHash2 = await hashStringSHA256('MatKhauMoi2026', 'tripmate_auth_pwd');
    const wrongHash = await hashStringSHA256('SaiMatKhau', 'tripmate_auth_pwd');
    assert.equal(pwdHash1.length, 64);
    assert.equal(pwdHash1, pwdHash2);
    assert.notEqual(pwdHash1, wrongHash);

    const pinHash = await hashStringSHA256('2468', 'tripmate_vault_pin');
    assert.equal(pinHash.length, 64);
    assert.notEqual(pinHash, '2468');
  });

  test('TC-AUTO-05: Định dạng tiền tệ VND/USD/EUR/JPY & ngày local YYYY-MM-DD', () => {
    assert.match(formatMoney(1500000, 'VND', 'vi'), /1\.500\.000\s₫/);
    assert.equal(formatMoney(250.5, 'USD', 'en'), '$250.50');
    assert.equal(formatMoney(12000, 'JPY', 'en'), '¥12,000');
    const d = getLocalDateString('2026-12-20T12:00:00');
    assert.equal(d, '2026-12-20');
  });

  test('TC-AUTO-06: Phân loại Thông báo Chưa đọc / Đã đọc và không đếm lỗi trạng thái Đã đọc', () => {
    const invitations: TripInvitation[] = [
      {
        id: 'inv_1',
        tripId: 't1',
        tripTitle: 'Đà Lạt',
        tripDestination: 'Đà Lạt',
        tripDates: '20/12 - 23/12',
        inviterId: 'u_minhanh',
        inviterName: 'Minh Anh',
        status: 'pending',
        createdAt: '2026-11-13T01:00:00Z',
      },
      {
        id: 'inv_2',
        tripId: 't2',
        tripTitle: 'Phú Quốc',
        tripDestination: 'Phú Quốc',
        tripDates: '01/01 - 04/01',
        inviterId: 'u_minhanh',
        inviterName: 'Minh Anh',
        status: 'accepted',
        createdAt: '2026-11-12T01:00:00Z',
      },
    ];
    const notifs: TripNotification[] = [
      {
        id: 'n_1',
        type: 'pin_changed',
        title: 'Thiết lập PIN két vé',
        message: 'Minh Anh đã thiết lập mã PIN',
        actorId: 'u_minhanh',
        actorName: 'Minh Anh',
        createdAt: '2026-11-13T01:10:00Z',
        status: 'approved',
      },
    ];
    const readKeys = ['notif_n_1'];
    const unreadInvs = invitations.filter((i) => i.status === 'pending' && !readKeys.includes(`inv_${i.id}`));
    const unreadNotifs = notifs.filter((n) => n.status === 'pending' || !readKeys.includes(`notif_${n.id}`));
    assert.equal(unreadInvs.length, 1);
    assert.equal(unreadNotifs.length, 0);
  });

  test('TC-AUTO-07: Xếp hạng địa điểm từ sao lớn nhất/khen nhiều nhất, ưu tiên SavedPlaces & tự sinh bù hợp ngân sách', () => {
    const savedPlaces: SavedPlace[] = [
      {
        id: 'sp_low',
        name: 'Quán Cafe Tầm Trung',
        cityName: 'Đà Lạt',
        address: 'Phường 2, Đà Lạt',
        category: 'food',
        rating: 4.3,
        estimatedCost: 100000,
        currency: 'VND',
        notes: 'Không gian ổn',
      },
      {
        id: 'sp_high',
        name: 'Hồ Tuyền Lâm',
        cityName: 'Đà Lạt',
        address: 'Phường 4, Đà Lạt',
        category: 'sightseeing',
        rating: 5.0,
        estimatedCost: 0,
        currency: 'VND',
        notes: 'Cảnh tuyệt vời, nổi tiếng đẹp nhất Đà Lạt không thể bỏ qua',
      },
      {
        id: 'sp_other_city',
        name: 'Bà Nà Hills',
        cityName: 'Đà Nẵng',
        category: 'sightseeing',
        rating: 4.9,
      },
    ];

    const rankedSaved = rankSavedPlacesForTrip(savedPlaces, {
      destination: 'Đà Lạt',
      currency: 'VND',
      budgetAmount: 1500000,
      durationDays: 2,
      interests: ['Food', 'Photo'],
    });
    assert.equal(rankedSaved.length, 2); // Lọc đúng điểm đến Đà Lạt
    assert.equal(rankedSaved[0].name, 'Hồ Tuyền Lâm'); // 5.0★ đứng đầu

    const extras: RankedPlaceCandidate[] = [
      {
        name: 'Hồ Tuyền Lâm', // Trùng tên saved -> phải bị loại trùng
        locationName: 'Đà Lạt',
        category: 'sightseeing',
        estimatedCost: 0,
        currency: 'VND',
        rating: 5.0,
        notes: 'Trùng lặp',
        praiseScore: 60,
        isFromSavedPlaces: false,
      },
      {
        name: 'Lẩu Gà Lá É Tao Ngộ',
        locationName: 'Đà Lạt',
        category: 'food',
        estimatedCost: 250000,
        currency: 'VND',
        rating: 4.9,
        notes: 'Món đặc sản nức nở huyền thoại rất ngon phải thử',
        praiseScore: 62,
        isFromSavedPlaces: false,
      },
      {
        name: 'Tiệm Bánh Cối Xay Gió',
        locationName: 'Đà Lạt',
        category: 'food',
        estimatedCost: 80000,
        currency: 'VND',
        rating: 4.8,
        notes: 'Chụp ảnh check-in nổi tiếng',
        praiseScore: 54,
        isFromSavedPlaces: false,
      },
      {
        name: 'Đỉnh Langbiang',
        locationName: 'Đà Lạt',
        category: 'activity',
        estimatedCost: 120000,
        currency: 'VND',
        rating: 4.9,
        notes: 'Ngắm cảnh ngoạn mục hàng đầu Đà Lạt',
        praiseScore: 58,
        isFromSavedPlaces: false,
      },
      {
        name: 'Quảng trường Lâm Viên',
        locationName: 'Đà Lạt',
        category: 'sightseeing',
        estimatedCost: 0,
        currency: 'VND',
        rating: 4.8,
        notes: 'Biểu tượng nổi tiếng',
        praiseScore: 51,
        isFromSavedPlaces: false,
      },
      {
        name: 'Chợ Đêm Đà Lạt',
        locationName: 'Đà Lạt',
        category: 'shopping',
        estimatedCost: 150000,
        currency: 'VND',
        rating: 4.7,
        notes: 'Ẩm thực đường phố đặc sản',
        praiseScore: 50,
        isFromSavedPlaces: false,
      },
      {
        name: 'Buffet Siêu Sang Đắt Đỏ',
        locationName: 'Đà Lạt',
        category: 'food',
        estimatedCost: 5000000,
        currency: 'VND',
        rating: 4.6,
        notes: 'Giá rất cao',
        praiseScore: 46,
        isFromSavedPlaces: false,
      },
    ];

    const result = mergeSavedAndGeneratedIntoDays({
      destination: 'Đà Lạt',
      durationDays: 2,
      currency: 'VND',
      budgetAmount: 1500000,
      interests: ['Food', 'Photo'],
      language: 'vi',
      savedPlaces,
      extraCandidates: extras,
    });

    assert.equal(result.days.length, 2);
    assert.equal(result.usedSavedCount, 2);
    assert.ok(result.autoGeneratedCount >= 4);
    assert.ok(result.totalEstimatedCost <= 1500000 * 1.05);

    const allActivities = result.days.flatMap((d) => d.activities);
    const hoTuyenLamCount = allActivities.filter((a) => areSimilarPlaceNames(a.title, 'Hồ Tuyền Lâm')).length;
    assert.equal(hoTuyenLamCount, 1); // Không trùng lặp giữa SavedPlaces và Auto-generated
    assert.ok(allActivities.some((a) => a.isFromSavedPlaces === true));
    assert.ok(allActivities.some((a) => a.isFromSavedPlaces === false));
    assert.ok(allActivities.some((a) => a.title.includes('Lẩu Gà Lá É Tao Ngộ')));
  });

  test('TC-AUTO-08: Xóa chuyến đi có chi tiêu tính đúng A thiếu B 200.000₫ & gửi thông báo cho cả A, B và thành viên khác', () => {
    const tripWithDebt: Trip = {
      id: 'trip_debt_demo',
      title: 'Vũng Tàu Cuối Tuần',
      destination: 'Vũng Tàu',
      country: 'Việt Nam',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      coverImage: '',
      budgetTotal: 2000000,
      currency: 'VND',
      creatorId: 'uid_c',
      creatorName: 'C',
      members: [
        { id: 'm_a', uid: 'uid_a', name: 'A', email: 'a@tripmate.app', avatar: '', contributedAmount: 0 },
        { id: 'm_b', uid: 'uid_b', name: 'B', email: 'b@tripmate.app', avatar: '', contributedAmount: 0 },
        { id: 'm_c', uid: 'uid_c', name: 'C', email: 'c@tripmate.app', avatar: '', contributedAmount: 0 },
      ],
      days: [],
      expenses: [
        {
          id: 'exp_ab',
          title: 'Ăn tối hải sản',
          amount: 400000,
          currency: 'VND',
          category: 'food',
          paidBy: 'm_b',
          splitWith: ['m_a', 'm_b'],
          date: '2026-12-01',
        },
      ],
      packingList: [],
      documents: [],
    };

    const actorC = { id: 'uid_c', displayName: 'C', email: 'c@tripmate.app' };
    const summary = computeTripDeletionSummary(tripWithDebt, actorC);
    assert.equal(summary.hasRecordedExpenses, true);
    assert.equal(summary.hasOtherMembers, true);
    assert.equal(summary.settlements.length, 1);
    assert.equal(summary.settlements[0].fromName, 'A');
    assert.equal(summary.settlements[0].toName, 'B');
    assert.equal(summary.settlements[0].amount, 200000);

    const notifs = buildTripDeletionNotifications({
      trip: tripWithDebt,
      actor: actorC,
      summary,
      language: 'vi',
    });

    const notifForA = notifs.find((n) => n.targetEmail === 'a@tripmate.app');
    const notifForB = notifs.find((n) => n.targetEmail === 'b@tripmate.app');
    assert.ok(notifForA, 'A must receive settlement notification');
    assert.ok(notifForB, 'B must receive settlement notification');
    assert.equal(notifForA!.type, 'trip_deleted_settlement');
    assert.equal(notifForB!.type, 'trip_deleted_settlement');
    assert.ok(notifForA!.message.includes('A thiếu B') && notifForA!.message.includes('200.000'));
    assert.ok(notifForB!.message.includes('A thiếu B') && notifForB!.message.includes('200.000'));
  });
});

// ============================================================================
// 2. LIVE SERVER API & SECURITY ENDPOINT AUTOMATION TESTS
// ============================================================================
describe('TripMate Express Server API Integration Tests', () => {
  test('TC-API-01: GET /api/health trả về status ok', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.ok(body.time);
  });

  test('TC-API-02: GET /api/weather/live trả về thời tiết thực hoặc fallback hợp lệ cho Đà Lạt', async () => {
    const res = await fetch(`${BASE_URL}/api/weather/live?destination=${encodeURIComponent('Da Lat')}&lang=vi`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(typeof body.tempC, 'number');
    assert.ok(body.accuWeatherUrl.includes('accuweather.com'));
  });

  test('TC-API-03: GET /api/weather/live trả về 404 khi thành phố không tồn tại', async () => {
    const res = await fetch(`${BASE_URL}/api/weather/live?destination=NonExistentCityXYZ99999&lang=vi`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.success, false);
  });

  test('TC-API-04: POST /api/gemini/chat trả về câu trả lời du lịch hợp lệ', async () => {
    const res = await fetch(`${BASE_URL}/api/gemini/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'Món ăn nổi tiếng ở Đà Lạt?',
        tripContext: { destination: 'Đà Lạt', startDate: '2026-12-20', endDate: '2026-12-23' },
        language: 'vi',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(typeof body.reply, 'string');
    assert.ok(body.reply.length > 10);
  });

  test('TC-API-05: POST /api/gemini/generate-itinerary sinh lịch trình đúng cấu trúc JSON', async () => {
    const res = await fetch(`${BASE_URL}/api/gemini/generate-itinerary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: 'Đà Lạt',
        durationDays: 2,
        travelStyle: 'Balanced Explorer',
        groupType: 'Friends',
        language: 'vi',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.days));
    assert.ok(body.days.length >= 1);
  });

  test('TC-API-05c: POST /api/gemini/generate-itinerary ưu tiên SavedPlaces thiếu thì tự sinh từ sao lớn nhất & hợp ngân sách', async () => {
    const res = await fetch(`${BASE_URL}/api/gemini/generate-itinerary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: 'Đà Lạt',
        durationDays: 2,
        travelStyle: 'Balanced Explorer',
        groupType: 'Friends',
        currency: 'VND',
        budgetAmount: 1800000,
        interests: ['Food', 'Nature'],
        language: 'vi',
        savedPlaces: [
          {
            id: 'sp_test_1',
            name: 'Vườn Hoa Thành Phố Đà Lạt',
            cityName: 'Đà Lạt',
            category: 'sightseeing',
            rating: 5.0,
            estimatedCost: 100000,
            currency: 'VND',
            notes: 'Điểm ngắm hoa tuyệt vời nổi tiếng nhất',
          },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.days));
    assert.equal(body.days.length, 2);

    const activities = body.days.flatMap((d: any) => d.activities || []);
    assert.ok(activities.length >= 6);
    assert.ok(
      activities.some(
        (a: any) =>
          typeof a.title === 'string' &&
          a.title.toLowerCase().includes('vườn hoa') &&
          a.isFromSavedPlaces === true
      )
    );
    assert.ok(activities.some((a: any) => a.isFromSavedPlaces === false && Number(a.rating) >= 4.5));
    const totalCost = activities.reduce((sum: number, a: any) => sum + (Number(a.estimatedCost) || 0), 0);
    assert.ok(totalCost <= 1800000 * 1.15);
  });

  test('TC-API-05d: POST /api/gemini/generate-itinerary với allowAutoGenerate=false không tự sinh thêm địa điểm ngoài danh sách lưu', async () => {
    const res = await fetch(`${BASE_URL}/api/gemini/generate-itinerary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: 'Đà Lạt',
        durationDays: 2,
        currency: 'VND',
        budgetAmount: 1800000,
        allowAutoGenerate: false,
        language: 'vi',
        savedPlaces: [
          {
            id: 'sp_only_1',
            name: 'Vườn Hoa Thành Phố Đà Lạt',
            cityName: 'Đà Lạt',
            category: 'sightseeing',
            rating: 5.0,
            estimatedCost: 100000,
            currency: 'VND',
          },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.usedSavedCount, 1);
    assert.equal(body.autoGeneratedCount, 0);
    const activities = body.days.flatMap((d: any) => d.activities || []);
    assert.equal(activities.length, 1);
    assert.equal(activities[0].isFromSavedPlaces, true);
  });

  test('TC-API-05b: POST /api/gemini/recommendations gợi ý địa điểm theo thành phố', async () => {
    const res = await fetch(`${BASE_URL}/api/gemini/recommendations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: 'Đà Lạt',
        category: 'food',
        language: 'vi',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.recommendations));
    assert.ok(body.recommendations.length > 0);
  });

  test('TC-API-06: POST /api/gemini/packing-list sinh danh sách hành lý', async () => {
    const res = await fetch(`${BASE_URL}/api/gemini/packing-list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: 'Đà Lạt',
        durationDays: 3,
        language: 'vi',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.packingItems));
    assert.ok(body.packingItems.length > 0);
  });

  test('TC-API-07: POST /api/gemini/scan-receipt kiểm tra thiếu ảnh trả 400 & JSON lỗi trả 400', async () => {
    const missingImgRes = await fetch(`${BASE_URL}/api/gemini/scan-receipt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'vi' }),
    });
    assert.equal(missingImgRes.status, 400);

    const badJsonRes = await fetch(`${BASE_URL}/api/gemini/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);
  });
});

// ============================================================================
// 3. UI COPY & FIRESTORE SECURITY RULES REGRESSION CHECKS
// ============================================================================
describe('UI Regression & Security Rules Verification', () => {
  test('TC-UI-01: AuthScreen bỏ các dòng copy thừa & tiêu đề rút gọn "Đăng nhập"', () => {
    const content = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    assert.ok(!content.includes('Chưa có tài khoản? Nhấn để Đăng ký ngay'));
    assert.ok(!content.includes('hoặc dùng Email / Số điện thoại'));
    assert.ok(!content.includes('Bảo mật bởi Firebase Firestore & Google Cloud'));
    assert.ok(!content.includes('Đăng nhập vào TripMate'));
    assert.ok(!content.includes('(Demo: 123456)'));
    const authModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    assert.ok(!authModal.includes('(Demo: 123456)'));
  });

  test('TC-UI-02: Cover Banner chỉ giữ 1 Primary CTA và menu ⋯, bỏ subtitle popup', () => {
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(appContent.includes('<MoreHorizontal'));
    assert.ok(!appContent.includes('Tải file PDF hoàn chỉnh kèm vé & lịch trình'));
    assert.ok(!appContent.includes('Đổi tên, ngày, điểm đến, ngân sách hoặc ảnh bìa'));
  });

  test('TC-UI-03: Navbar Avatar sheet hiển thị Tài khoản TripMate, Đổi mật khẩu, Tiếng Việt/English & Đăng xuất', () => {
    const navbar = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');
    assert.ok(navbar.includes('Tài khoản TripMate'));
    assert.ok(navbar.includes('Tiếng Việt'));
    assert.ok(navbar.includes('English'));
    assert.ok(!navbar.includes('Thoát phiên đăng nhập hiện tại'));
    assert.ok(!navbar.includes('Đăng xuất tài khoản'));
  });

  test('TC-UI-04: Trợ lý TripMate dùng đúng tên VI/EN, bỏ aiChat.context & placeholder gợi ý rõ ràng', () => {
    const chat = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIAssistantChat.tsx'), 'utf8');
    const langCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/LanguageContext.tsx'), 'utf8');
    assert.ok(!chat.includes("aiChat.context"));
    assert.ok(langCtx.includes("'aiChat.title': 'TripMate Assistant'"));
    assert.ok(langCtx.includes("'aiChat.title': 'Trợ lý TripMate'"));
    assert.ok(langCtx.includes("'aiChat.inputPlaceholder': 'Ask about food, routes, tips...'"));
  });

  test('TC-UI-05: NotificationsModal đổi tên Thông báo, lọc Chưa đọc/Đã đọc và Đã đọc không đếm số', () => {
    const notif = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NotificationsModal.tsx'), 'utf8');
    assert.ok(notif.includes("'Thông báo'"));
    assert.ok(notif.includes("'Chưa đọc'"));
    assert.ok(notif.includes("'Đã đọc'"));
    assert.ok(!notif.includes('Trung Tâm Thông Báo'));
    assert.ok(!notif.includes('Lời mời chuyến đi và bảo mật két vé'));
    assert.ok(!notif.includes('Khi người tạo chuyến đi thêm bạn bằng email hoặc số điện thoại'));
    assert.ok(!notif.includes('{readItems.length}'));
    assert.ok(notif.includes("isVi ? 'Đồng ý' : 'Accept'"));
    assert.ok(!notif.includes('Đồng ý tham gia'));
    const invModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/InvitationsModal.tsx'), 'utf8');
    assert.ok(!invModal.includes('Đồng ý tham gia'));
  });

  test('TC-SEC-01: Firestore Rules giữ Default Deny, bất biến email/creatorId, chặn delete user và tách allow get/list cho trips & invitations', () => {
    const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    assert.ok(rules.includes('allow read, write: if false;'));
    assert.ok(rules.includes('incoming().email == existing().email'));
    assert.ok(rules.includes('incoming().creatorId == existing().creatorId'));
    assert.ok(rules.includes('allow delete: if false;'));
    assert.ok(rules.includes('allow get: if isValidId(tripId);'));
    assert.ok(rules.includes('allow get: if isValidId(invitationId);'));
    assert.ok(!rules.includes('allow read: if isValidId(tripId);'));
    assert.ok(!rules.includes('allow read: if isValidId(invitationId);'));
    const sampleTripsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/data/sampleTrips.ts'), 'utf8');
    assert.ok(sampleTripsSrc.includes('SAMPLE_TRIPS: Trip[] = []'));
  });

  test('TC-UI-06: Không sử dụng native window.alert hoặc window.confirm trong toàn bộ thư mục src/', () => {
    const srcFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) srcFiles.push(full);
      }
    };
    walk(path.join(ROOT_DIR, 'src'));
    const offenders: string[] = [];
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\b(?:window\.)?(alert|confirm)\s*\(/.test(content)) {
        offenders.push(path.relative(ROOT_DIR, file));
      }
    }
    assert.deepEqual(offenders, []);
  });

  test('TC-UI-07: Đồng bộ badge chuông thông báo, đa ngôn ngữ Vietnamese/English & cảnh báo mất mạng Chat', () => {
    const navbar = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');
    const authScreen = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    const authCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const notifModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NotificationsModal.tsx'), 'utf8');
    const chat = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIAssistantChat.tsx'), 'utf8');

    const authModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    assert.ok(navbar.includes('totalUnreadNotificationsCount'));
    assert.ok(navbar.includes('tripmate_notifs_read_updated'));
    assert.ok(notifModal.includes('tripmate_notifs_read_updated'));
    assert.ok(navbar.includes('Tiếng Việt') && navbar.includes('English'));
    assert.ok(authModal.includes('Tiếng Việt') && authModal.includes('English'));
    assert.ok(authScreen.includes("isVi ? 'Tiếng Việt' : 'English'"));
    assert.ok(authCtx.includes('isViLang'));
    assert.ok(chat.includes('navigator.onLine') || chat.includes('isOnline'));
  });

  test('TC-UI-08: Đăng nhập không bật global isLoading làm unmount AuthScreen & báo lỗi rõ khi tài khoản không tồn tại', () => {
    const authCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const setIsLoadingMatches = authCtx.match(/setIsLoading\(/g) || [];
    // Chỉ được gọi setIsLoading(false) duy nhất ở onAuthStateChanged khi khởi tạo app
    assert.equal(setIsLoadingMatches.length, 1);
    assert.ok(authCtx.includes('Tài khoản không tồn tại trong hệ thống.'));
  });

  test('TC-UI-09: Confirm người dùng bằng modal nội bộ trước khi tự sinh thêm địa điểm khi SavedPlaces chưa đủ', () => {
    const modal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    assert.ok(modal.includes('isSavedPlacesInsufficient'));
    assert.ok(modal.includes('showAutoFillConfirm'));
    assert.ok(modal.includes('handleConfirmAutoFill'));
    assert.ok(modal.includes('handleUseSavedOnly'));
    assert.ok(modal.includes('Địa điểm lưu chưa đủ cho lịch trình'));
    assert.ok(modal.includes('Đồng ý, tự sinh & tạo lịch trình'));
    assert.ok(modal.includes('Chưa có điểm lưu cho ${destination} (${durationDays} ngày). Đồng ý tự sinh các điểm sao cao & khen nhiều nhất hợp ngân sách, sở thích nhé?'));
    assert.ok(modal.includes('Mới có ${rankedMatchingSaved.length} điểm lưu tại ${destination} (${durationDays} ngày). Đồng ý tự bổ sung các điểm sao cao & khen nhiều nhất hợp ngân sách, sở thích nhé?'));
  });

  test('TC-SEC-02: Làm sạch undefined trước khi ghi Firestore (khắc phục lỗi fundHolderId undefined)', () => {
    const dirtyTrip = {
      id: 'trip-1',
      title: 'Test Trip',
      fundHolderId: undefined,
      days: [
        {
          dayNumber: 1,
          activities: [{ id: 'a1', title: 'Hồ Xuân Hương', lat: undefined, notes: 'OK' }],
        },
      ],
      documents: [{ id: 'd1', title: 'Ticket', urlOrFilename: undefined }],
    };
    const cleaned = stripUndefinedDeep(dirtyTrip) as any;
    assert.equal('fundHolderId' in cleaned, false);
    assert.equal('lat' in cleaned.days[0].activities[0], false);
    assert.equal('urlOrFilename' in cleaned.documents[0], false);

    const newTripModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    assert.ok(!newTripModal.includes('fundHolderId: wantSuggestedItinerary ? \'m1\' : undefined'));
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(appContent.includes('stripUndefinedDeep'));
  });

  test('TC-UI-10: Xóa chuyến đi đợi Firestore deleteDoc hoàn tất mới báo thành công, chống tái tạo tombstone và đồng bộ activeTripId', () => {
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(appContent.includes('deletedTripIdsRef'));
    assert.ok(appContent.includes('tripmate_deleted_trip_ids'));
    assert.ok(!appContent.includes('SAMPLE_TRIPS'));
    assert.ok(appContent.includes('tripPendingDelete'));
    assert.ok(appContent.includes('isDeletingTrip'));
    assert.ok(appContent.includes('deletedTripIdsRef.current.has(tripData.id)'));
    assert.ok(appContent.includes('await deleteDoc(doc(db, \'trips\', targetId))'));
    assert.ok(appContent.includes('Đã xóa chuyến đi'));
    const deleteIdx = appContent.indexOf('await deleteDoc(doc(db, \'trips\', targetId))');
    const noticeIdx = appContent.indexOf('Đã xóa chuyến đi "${targetTrip.title}"');
    assert.ok(deleteIdx > 0 && noticeIdx > deleteIdx);
  });

  test('TC-DEPLOY-01: server.ts dùng import .ts và type-only để chạy trực tiếp bằng node server.ts (Cloud Run)', () => {
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    const viteSrc = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');
    const plannerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/utils/itineraryPlannerUtils.ts'), 'utf8');
    assert.ok(serverSrc.includes("from './src/utils/itineraryPlannerUtils.ts'"));
    assert.ok(serverSrc.includes('type RankedPlaceCandidate'));
    assert.ok(plannerSrc.includes("import type { SavedPlace } from '../types.ts'"));
    assert.ok(serverSrc.includes('hmr: false'));
    assert.ok(serverSrc.includes('ws: false'));
    assert.ok(viteSrc.includes('hmr: false'));
    assert.ok(viteSrc.includes('ws: false'));
    assert.ok(viteSrc.includes('disable-hmr-websocket'));
    assert.ok(viteSrc.includes('send was called before connect'));
  });

  test('TC-UI-11: Đổi toàn bộ nhãn "Kiến trúc sư Lịch trình AI" / "Kiến trúc sư AI" sang "Lịch trình AI"', () => {
    const filesToCheck = [
      'src/App.tsx',
      'src/components/AIItineraryModal.tsx',
      'src/components/NewTripModal.tsx',
      'src/context/LanguageContext.tsx',
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.ok(!/kiến trúc sư/i.test(content), `${rel} still contains Kiến trúc sư`);
    }
    const modal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    assert.ok(modal.includes('Lịch trình AI'));
  });

  test('TC-UI-12: Xóa chuyến đi yêu cầu confirm khi có chi tiêu ghi nhận & gửi thông báo user_notifications qua Firestore', () => {
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    const notifModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NotificationsModal.tsx'), 'utf8');
    const authCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');

    assert.ok(appContent.includes('confirmExpenseSettlementAck'));
    assert.ok(appContent.includes('buildTripDeletionNotifications'));
    assert.ok(appContent.includes("doc(db, 'user_notifications'"));
    assert.ok(rules.includes('match /user_notifications/{notificationId}'));
    assert.ok(rules.includes('isValidUserNotification'));
    assert.ok(authCtx.includes("collection(db, 'user_notifications')"));
    assert.ok(notifModal.includes('trip_deleted_settlement'));
  });

  test('TC-API-08: server.ts có fallback model gemini-3.1-flash-lite, cooldown 429 và cache phản hồi không spam log lỗi 429', () => {
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    assert.ok(serverSrc.includes("'gemini-4-hydrogen', 'gemini-3.1-flash-lite'"));
    assert.ok(serverSrc.includes('modelCooldownUntil'));
    assert.ok(serverSrc.includes('generateWithModelFallback'));
    assert.ok(serverSrc.includes('geminiResponseCache'));
    assert.ok(!serverSrc.includes('[Gemini Itinerary Notice] Upstream model unavailable'));
  });

  test('TC-AUTO-09: avatarSyncUtils đồng bộ avatar người dùng sang đúng thành viên trong chuyến đi', () => {
    const user = {
      id: 'u-perry',
      email: 'perrynguyen10@gmail.com',
      phone: '0901234567',
      displayName: 'Perry Nguyễn',
      avatar: 'data:image/jpeg;base64,NEW_AVATAR_DATA',
    };

    const sampleTrip: Trip = {
      id: 'trip-sync-1',
      title: 'Da Lat Trip',
      destination: 'Đà Lạt',
      country: 'Việt Nam',
      startDate: '2026-06-01',
      endDate: '2026-06-03',
      budgetTotal: 5000000,
      currency: 'VND',
      creatorId: 'u-perry',
      members: [
        { id: 'm1', name: 'Bạn (Trưởng nhóm)', avatar: 'https://example.com/old.jpg' },
        { id: 'm2', uid: 'u-linh', email: 'linhchi@tripmate.app', name: 'Linh Chi', avatar: 'https://example.com/linh.jpg' },
      ],
      days: [],
      expenses: [],
      packingList: [],
      documents: [],
    };

    assert.equal(isMemberMatchingUser(sampleTrip.members[0], user, sampleTrip.creatorId), true);
    assert.equal(isMemberMatchingUser(sampleTrip.members[1], user, sampleTrip.creatorId), false);
    assert.equal(resolveMemberAvatar(sampleTrip.members[0], user, sampleTrip.creatorId), 'data:image/jpeg;base64,NEW_AVATAR_DATA');
    assert.equal(resolveMemberAvatar(sampleTrip.members[1], user, sampleTrip.creatorId), 'https://example.com/linh.jpg');
    assert.ok(buildDefaultAvatar('Test User').includes('Test%20User'));

    const { nextTrips, changedTripIds } = syncUserAvatarIntoTrips([sampleTrip], user);
    assert.deepEqual(changedTripIds, ['trip-sync-1']);
    assert.equal(nextTrips[0].members[0].avatar, 'data:image/jpeg;base64,NEW_AVATAR_DATA');
    assert.equal(nextTrips[0].members[0].uid, 'u-perry');
    assert.equal(nextTrips[0].members[1].avatar, 'https://example.com/linh.jpg');
  });

  test('TC-UI-13: Cho phép thêm/đổi avatar ở Profile, Đăng ký, Thành viên Chi tiêu, đồng bộ Firestore & không hiện avatar trên ảnh bìa', () => {
    const authCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const authModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    const authScreen = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    const navbar = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const expenseView = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const newTripModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    const blueprint = fs.readFileSync(path.join(ROOT_DIR, 'firebase-blueprint.json'), 'utf8');

    assert.ok(authCtx.includes('updateUserAvatar'));
    assert.ok(authCtx.includes('tripmate_user_avatar_updated'));
    assert.ok(authModal.includes('compressAvatarImage'));
    assert.ok(authModal.includes('Thêm / Đổi ảnh đại diện'));
    assert.ok(!authModal.includes('<span>{isUploadingAvatar ? (isVi ? \'Đang lưu...\' : \'Saving...\') : (isVi ? \'Đổi ảnh đại diện\' : \'Change avatar\')}</span>'));
    assert.ok(authScreen.includes('compressAvatarImage'));
    assert.ok(authScreen.includes('registerAvatar'));
    assert.ok(navbar.includes('compressAvatarImage'));
    assert.ok(navbar.includes('updateUserAvatar'));
    assert.ok(!navbar.includes('<span>{isUploadingAvatar ? (isVi ? \'Đang lưu...\' : \'Saving...\') : (isVi ? \'Đổi ảnh\' : \'Change photo\')}</span>'));

    assert.ok(appContent.includes('syncUserAvatarIntoTrips'));
    assert.ok(!appContent.includes('Banner Synced Member Avatar Stack'));
    assert.ok(newTripModal.includes('userProfile?.avatar'));

    assert.ok(expenseView.includes('handleMemberAvatarUpload'));
    assert.ok(expenseView.includes('newMemberAvatar'));
    assert.ok(expenseView.includes('resolveMemberAvatar'));
    assert.ok(expenseView.includes('updateUserAvatar'));

    assert.ok(rules.includes('data.avatar.size() <= 60000'));
    assert.ok(blueprint.includes('"maxLength": 60000'));
  });

  test('TC-AUTO-10: tripAccessUtils cô lập chuyến đi theo tài khoản (Linh không xem được chuyến đi không tham gia hoặc lời mời pending/declined)', () => {
    const linhUser = {
      id: 'u-linh',
      email: 'linhchi@tripmate.app',
      phone: '0909888777',
    };
    const perryUser = {
      id: 'u-perry',
      email: 'perrynguyen10@gmail.com',
      phone: '0901234567',
    };

    const makeTrip = (overrides: Partial<Trip>): Trip => ({
      id: 'trip-x',
      title: 'Test Trip',
      destination: 'Đà Lạt',
      country: 'Việt Nam',
      startDate: '2026-07-01',
      endDate: '2026-07-03',
      budgetTotal: 5000000,
      currency: 'VND',
      creatorId: 'u-perry',
      members: [{ id: 'm1', uid: 'u-perry', email: 'perrynguyen10@gmail.com', name: 'Perry', avatar: '' }],
      memberUids: ['u-perry'],
      days: [],
      expenses: [],
      packingList: [],
      documents: [],
      ...overrides,
    });

    const perryOnlyTrip = makeTrip({ id: 'trip-perry-only' });
    const sampleStyleTrip = makeTrip({ id: 'trip-sample', creatorId: 'm1', memberUids: undefined });
    const linhCreatedTrip = makeTrip({
      id: 'trip-linh-created',
      creatorId: 'u-linh',
      members: [{ id: 'm1', uid: 'u-linh', email: 'linhchi@tripmate.app', name: 'Linh Chi', avatar: '' }],
      memberUids: ['u-linh'],
    });
    const linhAcceptedTrip = makeTrip({
      id: 'trip-linh-accepted',
      members: [
        { id: 'm1', uid: 'u-perry', name: 'Perry', avatar: '' },
        { id: 'm2', uid: 'u-linh', email: 'linhchi@tripmate.app', name: 'Linh Chi', avatar: '', invitationStatus: 'accepted' },
      ],
      memberUids: ['u-perry', 'u-linh'],
    });
    const linhOfflineEmailTrip = makeTrip({
      id: 'trip-linh-email',
      members: [
        { id: 'm1', uid: 'u-perry', name: 'Perry', avatar: '' },
        { id: 'm2', email: 'LINHCHI@tripmate.app', name: 'Linh Chi', avatar: '' },
      ],
    });
    const linhOfflinePhoneTrip = makeTrip({
      id: 'trip-linh-phone',
      members: [
        { id: 'm1', uid: 'u-perry', name: 'Perry', avatar: '' },
        { id: 'm2', phone: '0909 888 777', name: 'Linh Chi', avatar: '' },
      ],
    });
    const linhPendingTrip = makeTrip({
      id: 'trip-linh-pending',
      members: [
        { id: 'm1', uid: 'u-perry', name: 'Perry', avatar: '' },
        { id: 'm2', uid: 'u-linh', email: 'linhchi@tripmate.app', name: 'Linh Chi', avatar: '', invitationStatus: 'pending' },
      ],
      memberUids: ['u-perry', 'u-linh'],
    });
    const linhDeclinedTrip = makeTrip({
      id: 'trip-linh-declined',
      members: [
        { id: 'm1', uid: 'u-perry', name: 'Perry', avatar: '' },
        { id: 'm2', uid: 'u-linh', email: 'linhchi@tripmate.app', name: 'Linh Chi', avatar: '', invitationStatus: 'declined' },
      ],
      memberUids: ['u-perry', 'u-linh'],
    });

    assert.equal(canUserAccessTrip(perryOnlyTrip, linhUser), false);
    assert.equal(canUserAccessTrip(sampleStyleTrip, linhUser), false);
    assert.equal(canUserAccessTrip(linhPendingTrip, linhUser), false);
    assert.equal(canUserAccessTrip(linhDeclinedTrip, linhUser), false);
    assert.equal(canUserAccessTrip(perryOnlyTrip, null), false);

    assert.equal(canUserAccessTrip(linhCreatedTrip, linhUser), true);
    assert.equal(canUserAccessTrip(linhAcceptedTrip, linhUser), true);
    assert.equal(canUserAccessTrip(linhOfflineEmailTrip, linhUser), true);
    assert.equal(canUserAccessTrip(linhOfflinePhoneTrip, linhUser), true);

    assert.equal(isMemberParticipatingForUser(linhPendingTrip.members[1], linhUser), false);
    assert.equal(isMemberParticipatingForUser(linhAcceptedTrip.members[1], linhUser), true);

    const allTrips = [
      perryOnlyTrip,
      sampleStyleTrip,
      linhCreatedTrip,
      linhAcceptedTrip,
      linhOfflineEmailTrip,
      linhOfflinePhoneTrip,
      linhPendingTrip,
      linhDeclinedTrip,
    ];
    const linhVisible = filterTripsForUser(allTrips, linhUser);
    assert.deepEqual(
      linhVisible.map((t) => t.id),
      ['trip-linh-created', 'trip-linh-accepted', 'trip-linh-email', 'trip-linh-phone']
    );

    const perryVisible = filterTripsForUser(allTrips, perryUser);
    assert.ok(perryVisible.some((t) => t.id === 'trip-perry-only'));
    assert.equal(perryVisible.some((t) => t.id === 'trip-linh-created'), false);

    assert.equal(getUserTripsCacheKey('u-linh'), 'tripmate_trips_u-linh');
    assert.equal(getUserTripsCacheKey(null), null);
  });

  test('TC-UI-14: App, Navbar & AuthContext lọc chuyến đi theo userProfile, dùng cache riêng từng user và hiện empty state khi chưa có chuyến đi', () => {
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const authCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const navbar = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');

    assert.ok(appContent.includes('filterTripsForUser'));
    assert.ok(appContent.includes('getUserTripsCacheKey'));
    assert.ok(appContent.includes("localStorage.removeItem('tripmate_trips')"));
    assert.ok(appContent.includes('Chưa có chuyến đi nào'));
    assert.ok(appContent.includes('nextMemberUids'));
    assert.ok(appContent.includes('remoteAcceptedTrip'));

    assert.ok(authCtx.includes("localStorage.removeItem('tripmate_trips')"));
    assert.ok(authCtx.includes('updatedTrip: acceptedTripSnapshot'));

    assert.ok(navbar.includes('trips.length > 0 && activeTrip'));
    assert.ok(navbar.includes('disabled={!activeTrip}'));
  });

  test('TC-AUTO-11: pwaInstallUtils nhận diện đúng iOS, Android, Laptop Windows & cung cấp hướng dẫn Thêm vào màn hình chính', () => {
    const iphoneUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const ipadDesktopUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
    const androidUA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    const windowsUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

    assert.equal(detectInstallPlatform(iphoneUA, 5), 'ios');
    assert.equal(detectInstallPlatform(ipadDesktopUA, 5), 'ios');
    assert.equal(detectInstallPlatform(androidUA, 5), 'android');
    assert.equal(detectInstallPlatform(windowsUA, 0), 'windows');

    const iosGuide = getInstallGuideContent('ios', true);
    const androidGuide = getInstallGuideContent('android', true);
    const windowsGuide = getInstallGuideContent('windows', true);

    assert.ok(iosGuide.title.includes('iOS') || iosGuide.title.includes('iPhone'));
    assert.ok(iosGuide.steps.some((s) => s.includes('Safari') && s.includes('Chia sẻ') || s.includes('Thêm vào Màn hình chính')));
    assert.ok(androidGuide.title.includes('Android'));
    assert.ok(androidGuide.steps.some((s) => s.includes('Chrome') || s.includes('Cài đặt ứng dụng')));
    assert.ok(windowsGuide.title.includes('Windows'));
    assert.ok(windowsGuide.steps.some((s) => s.includes('Chrome') && s.includes('Edge')));
  });

  test('TC-UI-15: PWA manifest, icons, service worker & nút Thêm vào màn hình chính trong Thông tin tài khoản', () => {
    const viteConfig = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    const mainTsx = fs.readFileSync(path.join(ROOT_DIR, 'src/main.tsx'), 'utf8');
    const authModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    const navbar = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');
    const pwaBtn = fs.readFileSync(path.join(ROOT_DIR, 'src/components/PWAInstallButton.tsx'), 'utf8');

    assert.ok(viteConfig.includes('VitePWA('));
    assert.ok(viteConfig.includes("display: 'standalone'"));
    assert.ok(viteConfig.includes("start_url: '/'"));
    assert.ok(viteConfig.includes('/pwa-192x192.png'));
    assert.ok(viteConfig.includes('/pwa-512x512.png'));
    assert.ok(viteConfig.includes('/pwa-maskable-512x512.png'));
    assert.ok(viteConfig.includes("purpose: 'maskable'"));

    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'public/pwa-192x192.png')));
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'public/pwa-512x512.png')));
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'public/pwa-maskable-512x512.png')));
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'public/apple-touch-icon.png')));
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'public/icon.svg')));

    assert.ok(indexHtml.includes('rel="apple-touch-icon" href="/apple-touch-icon.png"'));
    assert.ok(indexHtml.includes('apple-mobile-web-app-capable'));
    assert.ok(mainTsx.includes('virtual:pwa-register'));
    assert.ok(mainTsx.includes('initPwaInstallCapture'));

    assert.ok(authModal.includes('<PWAInstallButton'));
    assert.ok(navbar.includes('<PWAInstallButton'));

    // Verify exact order in Navbar mobile sheet:
    // 1. Account Info -> 2. Tạo chuyến đi mới -> 3. Trợ lý du lịch AI -> 4. Thêm vào màn hình chính -> 5. Ngôn ngữ -> 6. Đổi mật khẩu -> 7. Đăng xuất
    const sheetStart = navbar.indexOf("mobileSheetView === 'main'");
    const sheetSlice = navbar.slice(sheetStart);
    const pwdIdx = sheetSlice.indexOf('Đổi mật khẩu');
    const newTripIdx = sheetSlice.indexOf('Tạo chuyến đi mới');
    const aiChatIdx = sheetSlice.indexOf('Trợ lý du lịch AI');
    const pwaIdx = sheetSlice.indexOf('<PWAInstallButton');
    const langIdx = sheetSlice.indexOf('Ngôn ngữ hiển thị');
    const logoutIdx = sheetSlice.indexOf('Đăng xuất');
    assert.ok(
      newTripIdx >= 0 &&
        newTripIdx < aiChatIdx &&
        aiChatIdx < pwaIdx &&
        pwaIdx < langIdx &&
        langIdx < pwdIdx &&
        pwdIdx < logoutIdx,
      'Navbar mobile sheet buttons must follow exact requested order with Đổi mật khẩu right above Đăng xuất'
    );

    assert.ok(pwaBtn.includes('Thêm vào màn hình chính'));
    assert.ok(pwaBtn.includes('Add to Home Screen'));
    assert.ok(pwaBtn.includes('triggerDeviceInstall'));
    assert.ok(pwaBtn.includes('isInstalled'));
    assert.ok(!pwaBtn.includes('showGuideModal'));
    assert.ok(!pwaBtn.includes('createPortal'));
  });

  test('TC-UI-16: Popup tạo chuyến đi có Sở thích (combo selectbox), Chọn thành viên mời tham gia, gửi lời mời Firestore và đồng bộ AIItineraryModal', () => {
    const newTripModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    const interestsCombo = fs.readFileSync(path.join(ROOT_DIR, 'src/components/InterestsComboSelect.tsx'), 'utf8');
    const interestOptions = fs.readFileSync(path.join(ROOT_DIR, 'src/data/interestOptions.ts'), 'utf8');
    const aiModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const typesContent = fs.readFileSync(path.join(ROOT_DIR, 'src/types.ts'), 'utf8');

    assert.ok(typesContent.includes('interests?: string[]'));
    assert.ok(interestOptions.includes('TRIP_INTEREST_OPTIONS'));

    // Combo selectbox semantics for Interests (no external tags strip outside trigger)
    assert.ok(interestsCombo.includes('role="combobox"'));
    assert.ok(interestsCombo.includes('role="listbox"'));
    assert.ok(interestsCombo.includes('role="option"'));
    assert.ok(interestsCombo.includes('TRIP_INTEREST_OPTIONS'));
    assert.ok(!interestsCombo.includes('Selected Tags Strip'));
    assert.ok(!interestsCombo.includes("'Xóa chọn'"));

    // NewTripModal has Interests combo selectbox + direct email/phone invite input with checkable suggestions (no external list outside combobox)
    assert.ok(newTripModal.includes('<InterestsComboSelect'));
    assert.ok(newTripModal.includes("isVi ? 'Thành viên' : 'Members'"));
    assert.ok(!newTripModal.includes('Chọn thành viên mời tham gia'));
    assert.ok(newTripModal.includes('new-trip-invite-member-input'));
    assert.ok(newTripModal.includes('Tên, email hoặc SĐT bạn đồng hành'));
    assert.ok(newTripModal.includes("placeholder={t('newTrip.titlePlaceholder')}"));
    assert.ok(newTripModal.includes("placeholder={t('newTrip.destPlaceholder')}"));
    assert.ok(newTripModal.includes("placeholder={isVi ? 'dd/mm/yyyy' : 'mm/dd/yyyy'}"));
    assert.ok(!newTripModal.includes("'Thêm vào danh sách'"));
    assert.ok(!newTripModal.includes("isVi ? 'Xong' : 'Done'"));
    assert.ok(!newTripModal.includes("'Xóa chọn'"));
    assert.ok(newTripModal.includes('Tài khoản TripMate sẽ nhận lời mời tự động.'));
    assert.ok(newTripModal.includes('isMemberDropdownOpen'));
    assert.ok(!newTripModal.includes('Selected Leader + Invited Members List'));

    // Inline suggested AI itinerary checkbox (only opens AI itinerary if checked)
    assert.ok(newTripModal.includes('new-trip-suggest-ai-checkbox'));
    assert.ok(newTripModal.includes('wantSuggestedItinerary'));
    assert.ok(newTripModal.includes("isVi ? 'Tạo lịch trình gợi ý' : 'Generate suggested itinerary'"));
    assert.ok(newTripModal.includes('handleConfirmCreate(wantSuggestedItinerary)'));
    assert.ok(!newTripModal.includes('isPromptingItinerary'));
    assert.ok(!newTripModal.includes('Mở Lịch trình AI ngay sau khi tạo'));

    const navbarContent = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');
    assert.ok(!navbarContent.includes('Khởi tạo hành trình du lịch mới'));
    assert.ok(newTripModal.includes("collection(db, 'users')"));
    assert.ok(newTripModal.includes('searchRegisteredUser'));
    assert.ok(newTripModal.includes('pendingRegisteredInvites'));
    assert.ok(newTripModal.includes('memberUids: [userProfile.id]'));

    // AIItineraryModal uses InterestsComboSelect and reads targetTrip?.interests
    assert.ok(aiModal.includes('<InterestsComboSelect'));
    assert.ok(aiModal.includes('targetTrip?.interests'));

    // App.tsx creates Firestore invitations docs for pending invitees on create
    assert.ok(appContent.includes('allInviteesToSend'));
    assert.ok(appContent.includes("doc(db, 'invitations', invId)"));

    // Pending invited user cannot access trip until accepted
    const invitedMember: Trip = {
      id: 'trip-new-invite',
      title: 'Da Nang',
      destination: 'Đà Nẵng',
      country: 'Việt Nam',
      startDate: '2026-08-01',
      endDate: '2026-08-03',
      coverImage: '',
      budgetTotal: 500,
      currency: 'USD',
      interests: ['food', 'nature'],
      creatorId: 'u-perry',
      memberUids: ['u-perry'],
      members: [
        { id: 'm1', uid: 'u-perry', name: 'Perry', avatar: '', invitationStatus: 'accepted' },
        { id: 'm-1', uid: 'u-linh', email: 'linh@tripmate.app', name: 'Linh', avatar: '', invitationStatus: 'pending', invitationId: 'inv-1' },
      ],
      days: [],
      expenses: [],
      packingList: [],
      documents: [],
    };
    assert.equal(canUserAccessTrip(invitedMember, { id: 'u-perry', email: 'perry@tripmate.app' }), true);
    assert.equal(canUserAccessTrip(invitedMember, { id: 'u-linh', email: 'linh@tripmate.app' }), false);
  });

  test('TC-AUTO-12: computeExpenseFundSettlements xem Quỹ là 1 đối tượng độc lập ở cả Detailed và Splitwise', () => {
    // Case A (TC-19): 2 contributors x 1,000,000 = 2,000,000; 1 member 0; spend 800,000 from fund
    const tripCaseA: Trip = {
      id: 'trip-fund-a',
      title: 'Da Lat Fund',
      destination: 'Đà Lạt',
      country: 'Việt Nam',
      startDate: '2026-08-01',
      endDate: '2026-08-03',
      budgetTotal: 5000000,
      currency: 'VND',
      creatorId: 'm1',
      fundHolderId: 'm1',
      members: [
        { id: 'm1', name: 'QA', avatar: '', contributedAmount: 1000000 },
        { id: 'm2', name: 'Lan', avatar: '', contributedAmount: 1000000 },
        { id: 'm3', name: 'Minh', avatar: '', contributedAmount: 0 },
      ],
      days: [],
      expenses: [
        {
          id: 'e1',
          title: 'Hotel Deposit',
          amount: 800000,
          category: 'stay',
          paidBy: 'fund',
          splitWith: ['m1', 'm2', 'm3'],
          date: '2026-08-01',
        },
      ],
      packingList: [],
      documents: [],
    };
    const compA = computeExpenseFundSettlements(tripCaseA);
    assert.equal(compA.totalContributed, 2000000);
    assert.equal(compA.contributorsCount, 2);
    assert.equal(compA.paidByFundTotal, 800000);
    assert.equal(compA.fundRemaining, 1200000);
    assert.equal(compA.fundSettlementBalance, -1200000);
    assert.ok(compA.simplifiedSettlements.every((t) => t.fromId !== 'm1'), 'Treasurer m1 must not appear as debtor');
    assert.ok(compA.simplifiedSettlements.some((t) => t.fromId === 'fund' && t.fromName === 'Quỹ'));

    // Case B (TC-23): Fund + personal extra pay + member owe (Quỹ owes members, not Treasurer m1)
    const tripCaseB: Trip = {
      ...tripCaseA,
      id: 'trip-fund-b',
      expenses: [
        {
          id: 'e1',
          title: 'Hotel Fund',
          amount: 600000,
          category: 'stay',
          paidBy: 'fund',
          splitWith: ['m1', 'm2', 'm3'],
          date: '2026-08-01',
        },
        {
          id: 'e2',
          title: 'Dinner Paid By Lan',
          amount: 300000,
          category: 'food',
          paidBy: 'm2',
          splitWith: ['m1', 'm2', 'm3'],
          date: '2026-08-01',
        },
      ],
    };
    const compB = computeExpenseFundSettlements(tripCaseB);
    assert.equal(compB.fundRemaining, 1400000);
    assert.equal(compB.fundSettlementBalance, -1400000);

    const netSum = compB.memberStats.reduce((s, m) => s + m.netSettlementBalance, 0) + compB.fundSettlementBalance;
    assert.ok(Math.abs(netSum) < 0.01, `Expected zero-sum net balances including fund, got ${netSum}`);

    const m1Stat = compB.memberStats.find((s) => s.member.id === 'm1')!;
    const m2Stat = compB.memberStats.find((s) => s.member.id === 'm2')!;
    const m3Stat = compB.memberStats.find((s) => s.member.id === 'm3')!;
    assert.equal(m1Stat.netSettlementBalance, 700000);
    assert.equal(m2Stat.netSettlementBalance, 1000000);
    assert.equal(m3Stat.netSettlementBalance, -300000);

    // Both Detailed and Splitwise must settle full 1,000,000 owed to Lan & 700,000 owed to QA, with 'fund' paying 1,400,000
    const sumDetailedToM2 = compB.detailedSettlements
      .filter((t) => t.toId === 'm2')
      .reduce((s, t) => s + t.amount, 0);
    const sumSimplifiedToM2 = compB.simplifiedSettlements
      .filter((t) => t.toId === 'm2')
      .reduce((s, t) => s + t.amount, 0);
    const sumSimplifiedFromFund = compB.simplifiedSettlements
      .filter((t) => t.fromId === 'fund')
      .reduce((s, t) => s + t.amount, 0);
    assert.equal(sumDetailedToM2, 1000000);
    assert.equal(sumSimplifiedToM2, 1000000);
    assert.equal(sumSimplifiedFromFund, 1400000);
    assert.ok(compB.simplifiedSettlements.every((t) => t.fromId !== 'm1'), 'Treasurer m1 must NOT owe anyone');
    assert.ok(compB.detailedSettlements.some((t) => t.fromId === 'fund' && t.toId === 'm2' && t.amount === 900000));
    assert.ok(compB.simplifiedSettlements.some((t) => t.fromId === 'fund' && t.toId === 'm2' && t.amount === 1000000));
    assert.ok(compB.simplifiedSettlements.some((t) => t.fromId === 'm3' && t.toId === 'm1' && t.amount === 300000));
  });

  test('TC-AUTO-13: notificationI18n dịch sạch thông báo PIN/Vault & xóa chuyến đi sang tiếng Anh khi lang="en"', () => {
    const legacyPinNotif: TripNotification = {
      id: 'n-pin-1',
      type: 'pin_reset_requested',
      title: 'Yêu cầu phê duyệt đặt lại mã PIN',
      message: 'Perry đã xác thực OTP và đề nghị đặt lại mã PIN mới cho Két vé.',
      actorId: 'u1',
      actorName: 'Perry',
      createdAt: '2026-08-01T10:00:00Z',
      readBy: [],
      actionType: 'reset_pin',
    };
    const enPin = formatTripNotificationI18n(legacyPinNotif, 'en');
    assert.equal(enPin.title, 'PIN Reset Approval Request');
    assert.ok(!/[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(enPin.title + enPin.message));

    const legacyRemoveNotif: TripNotification = {
      ...legacyPinNotif,
      id: 'n-pin-2',
      type: 'pin_removed',
      title: 'Đã duyệt gỡ bỏ mã PIN',
      message: 'Lan đã duyệt gỡ bỏ mã PIN.',
      actorName: 'Lan',
    };
    const enRemove = formatTripNotificationI18n(legacyRemoveNotif, 'en');
    assert.equal(enRemove.title, 'PIN Removal Request Approved');
    assert.ok(enRemove.message.includes('Lan removed the Travel Vault PIN lock.'));

    const userSettlementNotif = formatUserTripNotificationI18n(
      {
        id: 'un1',
        type: 'trip_deleted_settlement',
        tripId: 't1',
        tripTitle: 'Tokyo Spring',
        title: 'Giải quyết tiền',
        message: 'Legacy VI msg',
        actorId: 'u1',
        actorName: 'Perry',
        targetUid: 'u2',
        targetMemberName: 'Minh',
        fromMemberId: 'm3',
        fromMemberName: 'Minh',
        toMemberId: 'm2',
        toMemberName: 'Lan',
        amount: 300000,
        currency: 'VND',
        status: 'unread',
        createdAt: '2026-08-01T10:00:00Z',
      },
      'en'
    );
    assert.ok(userSettlementNotif.title.includes('Settlement notice:'));
    assert.ok(userSettlementNotif.message.includes('You still owe'));
    assert.ok(userSettlementNotif.message.includes('to Lan.'));
  });

  test('TC-UI-17: Kiểm tra bảo mật OTP, False-Offline probe, Bottom Nav, Inline Offline Member & % Split / VietQR', () => {
    const vaultView = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelVaultView.tsx'), 'utf8');
    const forgotFlow = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ForgotPasswordFlow.tsx'), 'utf8');
    const packingView = fs.readFileSync(path.join(ROOT_DIR, 'src/components/PackingListView.tsx'), 'utf8');
    const newTripModal = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    const appContent = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const tabBar = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SwipeableTabBar.tsx'), 'utf8');
    const expenseView = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');

    // Vault & ForgotPassword: No hardcoded '123456' OTP backdoor & DEV-only simulated banner
    assert.ok(!vaultView.includes("=== '123456'"));
    assert.ok(!vaultView.includes("== '123456'"));
    assert.ok(vaultView.includes('import.meta.env.DEV'));
    assert.ok(vaultView.includes('animate-vault-shake'));
    assert.ok(forgotFlow.includes('import.meta.env.DEV'));

    // Packing filter allows unchecking all categories down to []
    assert.ok(!packingView.includes('if (prev.includes(cat) && prev.length === 1) return prev;'));

    // NewTripModal inline offline member & VND default for VI
    assert.ok(newTripModal.includes('handleAddOfflineInvitee'));
    assert.ok(newTripModal.includes('inferCountryFromDestination'));
    assert.ok(newTripModal.includes("isVi ? 'VND' : 'USD'"));

    // App /api/health probe, Mobile Quick-Add FAB, Bottom Nav, Expense % & VietQR
    assert.ok(appContent.includes('/api/health'));
    assert.ok(appContent.includes('RealtimeWeatherBadge'));
    assert.ok(appContent.includes('isQuickAddFabOpen'));
    assert.ok(tabBar.includes('fixed bottom-0'));
    assert.ok(expenseView.includes('computeExpenseFundSettlements'));
    assert.ok(expenseView.includes("'percent'"));
    assert.ok(expenseView.includes('img.vietqr.io'));
    assert.ok(!expenseView.includes('max-w-[140px] text-[11px] font-semibold text-slate-700'));
    assert.ok(expenseView.includes('Người giữ quỹ:'));
    const addExpBtnIdx = expenseView.indexOf("<span>{isVi ? 'Thêm' : 'Add'}</span>");
    const scanRecBtnIdx = expenseView.indexOf("<span>{isVi ? 'Quét' : 'Scan'}</span>");
    const fxBtnIdx = expenseView.indexOf("<span>{isVi ? 'Tỷ giá' : 'FX'}</span>");
    assert.ok(addExpBtnIdx !== -1 && scanRecBtnIdx !== -1 && fxBtnIdx !== -1 && addExpBtnIdx < scanRecBtnIdx && scanRecBtnIdx < fxBtnIdx);
  });
});

// ============================================================================
// 4. MASTER QA REPORT v2 & RELEASE SIGN-OFF VERIFICATION SUITE (REM-01..REM-09)
// ============================================================================
describe('QA v2 Release Sign-off & Security Boundary Verification', () => {
  test('TC-REL-01 (BVA / TC-18 / REM-07): Packing quantity clamp 1..999 & Expense split tolerance ±0.05 vs ±0.06', () => {
    const clampQty = (raw: number) => Math.min(999, Math.max(1, Math.floor(raw || 1)));
    assert.equal(clampQty(0), 1);
    assert.equal(clampQty(-5), 1);
    assert.equal(clampQty(1), 1);
    assert.equal(clampQty(999), 999);
    assert.equal(clampQty(1000), 999);
    assert.equal(clampQty(9999), 999);

    const packingSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/PackingListView.tsx'), 'utf8');
    assert.ok(packingSrc.includes('min={1}') && packingSrc.includes('max={999}'));
    assert.ok(packingSrc.includes('Math.min(999, Math.max(1,'));

    // Expense split tolerance check matches ExpenseSplitterView (rounded diff > 0.05 rejected, <= 0.05 accepted)
    const isSplitValid = (splits: number[], total: number) =>
      Math.round(Math.abs(splits.reduce((a, b) => a + b, 0) - total) * 100) / 100 <= 0.05;
    assert.equal(isSplitValid([50.02, 50.03], 100), true); // diff 0.05 -> PASS
    assert.equal(isSplitValid([50.03, 50.03], 100), false); // diff 0.06 -> FAIL

    const expenseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    assert.ok(expenseSrc.includes('splitDiff > 0.05'));
    assert.ok(expenseSrc.includes('diff > 0.05'));
  });

  test('TC-REL-02 (TC-11 / REM-09): Chuẩn hóa SĐT loại bỏ dấu gạch/khoảng trắng & chặn trùng SĐT đăng ký', () => {
    assert.equal(normalizePhoneNumber('0901-234-568'), '0901234568');
    assert.equal(normalizePhoneNumber('(090) 123.4568 '), '0901234568');
    assert.equal(normalizePhoneNumber('0901 234 567'), '0901234567');

    const authCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    assert.ok(authCtx.includes('normalizePhoneNumber'));
    assert.ok(authCtx.includes('ERR-AUTH-02') || authCtx.includes('Số điện thoại này đã được đăng ký'));
  });

  test('TC-REL-03 (TC-12): validateImageUploadFile chặn .pdf, .txt, .exe, .svg (ERR-FILE-01) và cho phép .png/.jpg/.webp', () => {
    const rejectCases = [
      { name: 'doc.pdf', type: 'application/pdf', size: 1024 },
      { name: 'note.txt', type: 'text/plain', size: 256 },
      { name: 'malware.exe', type: 'application/x-msdownload', size: 4096 },
      { name: 'vector.svg', type: 'image/svg+xml', size: 512 },
      { name: 'fake.pdf', type: 'image/png', size: 512 },
    ];
    for (const f of rejectCases) {
      const res = validateImageUploadFile(f);
      assert.equal(res.valid, false, `Expected ${f.name} to be rejected`);
      assert.ok(res.errorVi?.includes('ERR-FILE-01'));
      assert.ok(res.errorEn?.includes('ERR-FILE-01'));
    }

    const allowCases = [
      { name: 'photo.jpg', type: 'image/jpeg', size: 50000 },
      { name: 'avatar.png', type: 'image/png', size: 50000 },
      { name: 'receipt.webp', type: 'image/webp', size: 50000 },
    ];
    for (const f of allowCases) {
      const res = validateImageUploadFile(f);
      assert.equal(res.valid, true, `Expected ${f.name} to be allowed`);
    }

    // Verify wired into every image upload component
    const uploadComponents = [
      'src/components/AuthScreen.tsx',
      'src/components/AuthModal.tsx',
      'src/components/Navbar.tsx',
      'src/components/EditTripModal.tsx',
      'src/components/NewTripModal.tsx',
      'src/components/ExpenseSplitterView.tsx',
      'src/components/ReceiptScannerModal.tsx',
      'src/components/ItineraryView.tsx',
    ];
    for (const rel of uploadComponents) {
      const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.ok(src.includes('validateImageUploadFile'), `${rel} missing validateImageUploadFile`);
    }
  });

  test('TC-REL-04 (TC-19 / TC-26 / REM-06): Vault PIN chỉ nhận 4 chữ số & Creator tự reset PIN không nhắc phê duyệt', () => {
    const vaultSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelVaultView.tsx'), 'utf8');
    assert.ok(vaultSrc.includes("replace(/\\D/g, '').slice(0, 4)"));
    assert.ok(vaultSrc.includes('!/^\\d{4}$/.test(newPin)'));
    assert.ok(vaultSrc.includes('isCurrentUserCreator'));
    assert.ok(vaultSrc.includes('Xác thực OTP để đặt lại PIN ngay.'));
    assert.ok(vaultSrc.includes('Cần OTP và phê duyệt từ chủ PIN.'));
    assert.ok(vaultSrc.includes('Đã xác thực OTP tài khoản! Vui lòng nhập mã PIN 4 số mới.'));
  });

  test('TC-REL-05 (TC-21 / REM-02): RealtimeWeatherBadge dùng ReactDOM.createPortal ra document.body với z-[90]', () => {
    const weatherSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/RealtimeWeatherBadge.tsx'), 'utf8');
    assert.ok(weatherSrc.includes("from 'react-dom'"));
    assert.ok(weatherSrc.includes('createPortal('));
    assert.ok(weatherSrc.includes('document.body'));
    assert.ok(weatherSrc.includes('z-[90]'));
    assert.ok(weatherSrc.includes('items-end sm:items-center'));
  });

  test('TC-REL-06 (TC-30): TravelHandbookModal chống XSS khi render & xuất HTML có thẻ <script>', () => {
    const handbookSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelHandbookModal.tsx'), 'utf8');
    assert.ok(!handbookSrc.includes('dangerouslySetInnerHTML'));
    assert.ok(handbookSrc.includes(".replace(/</g, '&lt;')"));
    assert.ok(handbookSrc.includes(".replace(/>/g, '&gt;')"));

    const maliciousTitle = `<script>alert('xss')</script>`;
    const escaped = String(maliciousTitle)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    assert.equal(escaped, `&lt;script&gt;alert('xss')&lt;/script&gt;`);
    assert.ok(!escaped.includes('<script>'));
  });

  test('TC-REL-07 (TC-31): Excel/CSV Formula Injection bị vô hiệu hóa với tiền tố nháy đơn', () => {
    const sanitizeCellFormula = (val: unknown): unknown => {
      if (typeof val === 'string' && /^[=+\-@\t\r]/.test(val.trim())) {
        return `'` + val;
      }
      return val;
    };
    const payloads = ['=CMD|"/C calc"!A0', '=1+1', '+SUM(A1:A2)', '-100', '@IMPORTXML', '\t=1+1', '\r=1+1'];
    for (const p of payloads) {
      const sanitized = String(sanitizeCellFormula(p));
      assert.ok(sanitized.startsWith(`'`), `Payload ${p} must be neutralized with leading quote`);
    }
    const expenseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    assert.ok(expenseSrc.includes('sanitizeCellFormula'));
    assert.ok(expenseSrc.includes('/^[=+\\-@\\t\\r]/'));
  });

  test('TC-REL-08 (TC-32 / TC-49): Firestore Rules chặn xóa user, bất biến creatorId/email & giới hạn VAL-BIZ-04 / VAL-BIZ-06', () => {
    const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    assert.ok(rules.includes('allow read, write: if false;'));
    assert.ok(rules.includes('allow delete: if false;'));
    assert.ok(rules.includes('incoming().id == existing().id'));
    assert.ok(rules.includes('incoming().email == existing().email'));
    assert.ok(rules.includes('incoming().creatorId == existing().creatorId'));
    assert.ok(rules.includes("affectedKeys().hasOnly(['status', 'respondedAt'])"));
    assert.ok(rules.includes("affectedKeys().hasOnly(['status', 'readAt'])"));
  });

  test('TC-REL-09 (TC-37 / REM-01): AIItineraryModal & server.ts có deadline cứng không treo loading > 16.5s', async () => {
    const modalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    assert.ok(modalSrc.includes('isGeneratingRef'));
    assert.ok(modalSrc.includes('Promise.race'));
    assert.ok(modalSrc.includes('AbortController'));
    assert.ok(modalSrc.includes('disabled={loading}'));
    assert.ok(serverSrc.includes('totalBudgetMs'));
    assert.ok(serverSrc.includes('thinkingLevel: ThinkingLevel.LOW'));
    assert.ok(serverSrc.includes('timeoutMs: 14000'));

    const t0 = Date.now();
    const res = await fetch(`${BASE_URL}/api/gemini/generate-itinerary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: 'Đà Lạt',
        durationDays: 2,
        travelStyle: 'Balanced Explorer',
        groupType: 'Friends',
        language: 'vi',
      }),
    });
    const elapsed = Date.now() - t0;
    assert.equal(res.status, 200);
    assert.ok(elapsed < 16500, `Expected itinerary generation under 16.5s, got ${elapsed}ms`);
  });

  test('TC-REL-10 (TC-40 & TC-41): ERR-API-413 >4MB trên live server & ERR-API-429 rate limit 60 req/phút trên server.ts', async () => {
    // 1. Live 413 Payload Too Large (> 4MB) check
    const bigString = 'A'.repeat(4_500_000);
    const res413 = await fetch(`${BASE_URL}/api/gemini/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: bigString }),
    });
    assert.equal(res413.status, 413);
    const body413 = await res413.json();
    assert.equal(body413.success, false);

    // 2. Real server.ts rate limiter test on a guaranteed-free ephemeral port so live port 3000 preview isn't throttled
    const childPort = await new Promise<number>((resolve, reject) => {
      const probe = net.createServer();
      probe.unref();
      probe.on('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const addr = probe.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3199;
        probe.close(() => resolve(port));
      });
    });

    const child = spawn('npx', ['tsx', 'server.ts'], {
      cwd: ROOT_DIR,
      env: { ...process.env, NODE_ENV: 'production', PORT: String(childPort) },
      stdio: 'ignore',
    });

    try {
      // Wait for isolated server to listen
      let ready = false;
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          const ping = await fetch(`http://127.0.0.1:${childPort}/api/health`);
          if (ping.status === 200) {
            ready = true;
            break;
          }
        } catch {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      assert.ok(ready, 'Isolated rate-limit test server failed to start');

      // Already sent 1 request above; send 60 more to exceed 60 req/min
      let hit429 = false;
      let errMsg = '';
      let errCode = '';
      for (let k = 0; k < 61; k++) {
        const r = await fetch(`http://127.0.0.1:${childPort}/api/health`);
        if (r.status === 429) {
          hit429 = true;
          const b = await r.json();
          errMsg = b.error || '';
          errCode = b.code || '';
          break;
        }
      }
      assert.equal(hit429, true, 'Expected 429 rate-limit response after 60 requests in 1 minute');
      assert.equal(errCode, 'ERR-API-429');
      assert.ok(errMsg.includes('ERR-API-429'));
      assert.ok(errMsg.includes('Quá nhiều yêu cầu'));
    } finally {
      child.kill('SIGKILL');
    }
  });

  test('TC-REL-11 (TC-43 / REM-06 / REM-08): Chat Fallback đặc sản Đà Lạt, thời tiết tháng 11 & Cache TTL 5 phút (hit < 200ms)', async () => {
    assert.equal(
      normalizeChatCacheKey('  Thời tiết Đà Lạt   tháng 11 thế nào? ', 'Đà Lạt', 'vi'),
      'chat:thời tiết đà lạt tháng 11 thế nào?:đà lạt:vi'
    );

    const foodReply = generateSmartFallbackChatReply(
      'Gợi ý món ăn đặc sản ngon ở Đà Lạt?',
      { destination: 'Đà Lạt' },
      'vi'
    );
    assert.ok(foodReply.includes('Lẩu gà lá é Tao Ngộ'));
    assert.ok(foodReply.includes('Bánh mì xíu mại Hoàng Diệu'));

    const weatherReply = generateSmartFallbackChatReply(
      'Thời tiết Đà Lạt tháng 11 thế nào?',
      { destination: 'Đà Lạt' },
      'vi'
    );
    assert.ok(weatherReply.includes('Tháng 11') && weatherReply.includes('mùa khô'));

    const query = `Thời tiết Đà Lạt tháng 11 thế nào?`;
    const r1 = await fetch(`${BASE_URL}/api/gemini/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: query, tripContext: { destination: 'Đà Lạt' }, language: 'vi' }),
    });
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.ok(typeof b1.reply === 'string' && b1.reply.length > 20);

    const tCache0 = Date.now();
    const r2 = await fetch(`${BASE_URL}/api/gemini/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: query, tripContext: { destination: 'Đà Lạt' }, language: 'vi' }),
    });
    const cacheElapsed = Date.now() - tCache0;
    assert.equal(r2.status, 200);
    const b2 = await r2.json();
    assert.equal(b2.cached, true);
    assert.equal(b2.reply, b1.reply);
    assert.ok(cacheElapsed < 200, `Expected cached reply in <200ms, got ${cacheElapsed}ms`);

    const chatUiSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIAssistantChat.tsx'), 'utf8');
    assert.ok(chatUiSrc.includes('clientChatCacheRef'));
  });

  test('TC-REL-12 (TC-45 / REM-04): VAL-BIZ-03 chặn cứng xóa thành viên đã thanh toán hoặc đã góp quỹ', () => {
    const expenseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(expenseSrc.includes('getMemberDeletionBlockInfo'));
    assert.ok(expenseSrc.includes('disabled={isBlockedByLedger}'));
    assert.ok(expenseSrc.includes('VAL-BIZ-03'));
    assert.ok(appSrc.includes('if (hasPaidExpense || hasPaidActivity || hasContribution)'));
  });

  test('TC-REL-13 (TC-47): Quỹ hoàn tiền dư phân bổ chính xác cho nhiều người nhận (Perry, Linh Chi, Minh Quân) đưa số dư về 0', () => {
    const multiCreditorTrip: Trip = {
      id: 'trip-refund-2creditors',
      title: 'Refund Multi Creditor',
      destination: 'Phú Quốc',
      country: 'Việt Nam',
      startDate: '2026-09-01',
      endDate: '2026-09-03',
      coverImage: '',
      budgetTotal: 3000000,
      currency: 'VND',
      creatorId: 'm1',
      fundHolderId: 'm1', // Perry is treasurer, but Fund ('fund') is its own entity holding 3,000,000 pool
      members: [
        { id: 'm1', name: 'Perry', avatar: '', contributedAmount: 1000000 },
        { id: 'm2', name: 'Linh Chi', avatar: '', contributedAmount: 1000000 },
        { id: 'm3', name: 'Minh Quân', avatar: '', contributedAmount: 1000000 },
      ],
      days: [],
      expenses: [
        {
          id: 'e_fund',
          title: 'Hotel Deposit',
          amount: 900000,
          category: 'stay',
          paidBy: 'fund',
          splitWith: ['m1', 'm2', 'm3'],
          date: '2026-09-01',
        },
        {
          id: 'e_linh',
          title: 'Dinner',
          amount: 300000,
          category: 'food',
          paidBy: 'm2', // Linh Chi paid 300k out of pocket
          splitWith: ['m1', 'm2', 'm3'],
          date: '2026-09-01',
        },
        {
          id: 'e_quan',
          title: 'Scooters',
          amount: 300000,
          category: 'transport',
          paidBy: 'm3', // Minh Quân paid 300k out of pocket
          splitWith: ['m1', 'm2', 'm3'],
          date: '2026-09-02',
        },
      ],
      packingList: [],
      documents: [],
    };
    // Total spent = 1,500,000 -> 500,000 each.
    // Remaining fund = 3,000,000 - 900,000 = 2,100,000 => fundSettlementBalance = -2,100,000
    // Perry net = 1,000,000 - 500,000 = +500,000 (Perry must receive +500k, NOT owe others!)
    // Linh Chi net = 1,000,000 + 300,000 - 500,000 = +800,000
    // Minh Quân net = 1,000,000 + 300,000 - 500,000 = +800,000
    const settled = computeExpenseFundSettlements(multiCreditorTrip);
    assert.equal(settled.fundRemaining, 2100000);
    assert.equal(settled.fundSettlementBalance, -2100000);
    const totalTransfers = settled.simplifiedSettlements.reduce((s, t) => s + t.amount, 0);
    assert.equal(totalTransfers, 2100000);
    assert.ok(settled.simplifiedSettlements.every((t) => t.fromId === 'fund'));

    // Apply simplified settlements to balances (members + 'fund') -> every entity reaches 0
    const postBalances = new Map<string, number>([
      ...settled.memberStats.map((s) => [s.member.id, s.netSettlementBalance] as [string, number]),
      ['fund', settled.fundSettlementBalance],
    ]);
    for (const tr of settled.simplifiedSettlements) {
      postBalances.set(tr.fromId, (postBalances.get(tr.fromId) || 0) + tr.amount);
      postBalances.set(tr.toId, (postBalances.get(tr.toId) || 0) - tr.amount);
    }
    for (const [, bal] of postBalances) {
      assert.ok(Math.abs(bal) < 0.01, `Post-settlement balance must be 0, got ${bal}`);
    }
  });

  test('TC-REL-14 (TC-51 / REM-03 & TC-54 / REM-05): NewTripModal luôn hiện nút thêm ngoại tuyến & sạch lỗi chính tả Sạc nhanh thoại / Mền Đông', () => {
    const newTripSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    assert.ok(newTripSrc.includes('new-trip-invite-member-input'));
    assert.ok(newTripSrc.includes('làm thành viên ngoại tuyến'));
    assert.ok(newTripSrc.includes('handleAddOfflineInvitee(memberSearchTerm'));

    // Global scan for typos 'Sạc nhanh thoại' and 'Mền Đông'
    const filesToScan = [path.join(ROOT_DIR, 'server.ts')];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) filesToScan.push(full);
      }
    };
    walk(path.join(ROOT_DIR, 'src'));
    for (const file of filesToScan) {
      const content = fs.readFileSync(file, 'utf8');
      assert.ok(!content.includes('Sạc nhanh thoại'), `${file} still contains typo Sạc nhanh thoại`);
      assert.ok(!content.includes('Mền Đông'), `${file} still contains typo Mền Đông`);
    }
  });

  test('TC-REL-15 (TC-38): Multi-user workflow từ lời mời -> chờ duyệt (chặn xem) -> chấp nhận -> thành viên ngoại tuyến & hoàn quỹ', () => {
    const u1 = { id: 'u_leader', email: 'leader@tripmate.app', phone: '0901112222' };
    const u2 = { id: 'u_guest', email: 'guest@tripmate.app', phone: '0903334444' };

    const tripStep1: Trip = {
      id: 'trip-multi-workflow',
      title: 'Multi-user Đà Lạt',
      destination: 'Đà Lạt',
      country: 'Việt Nam',
      startDate: '2026-10-01',
      endDate: '2026-10-03',
      budgetTotal: 6000000,
      currency: 'VND',
      creatorId: u1.id,
      fundHolderId: 'm1',
      memberUids: [u1.id],
      members: [
        { id: 'm1', uid: u1.id, email: u1.email, name: 'Leader', avatar: '', invitationStatus: 'accepted', contributedAmount: 1000000 },
        { id: 'm2', uid: u2.id, email: u2.email, name: 'Guest', avatar: '', invitationStatus: 'pending', invitationId: 'inv_g1', contributedAmount: 0 },
        { id: 'm3', name: 'Thành viên Offline', avatar: '', isRegistered: false, invitationStatus: 'offline', contributedAmount: 500000 },
      ],
      days: [],
      expenses: [
        { id: 'exp_m1', title: 'Hotel', amount: 1200000, category: 'stay', paidBy: 'fund', splitWith: ['m1', 'm2', 'm3'], date: '2026-10-01' },
      ],
      packingList: [],
      documents: [],
    };

    // While u2 is pending: leader can view, guest cannot view
    assert.equal(canUserAccessTrip(tripStep1, u1), true);
    assert.equal(canUserAccessTrip(tripStep1, u2), false);

    // After u2 accepts invitation:
    const tripStep2: Trip = {
      ...tripStep1,
      memberUids: [u1.id, u2.id],
      members: tripStep1.members.map((m) => (m.id === 'm2' ? { ...m, invitationStatus: 'accepted' } : m)),
    };
    assert.equal(canUserAccessTrip(tripStep2, u2), true);

    // Verify 3-way fund settlement includes Leader + Accepted Guest + Offline Member + 'fund' accurately
    const res = computeExpenseFundSettlements(tripStep2);
    assert.equal(res.fundRemaining, 300000); // 1,500,000 - 1,200,000
    assert.equal(res.fundSettlementBalance, -300000);
    assert.equal(res.simplifiedSettlements.length, 3); // m2 -> m1 (400k), fund -> m1 (200k), fund -> m3 (100k)
    assert.ok(res.simplifiedSettlements.every((t) => t.fromId !== 'm1'), 'Leader must not owe anyone');
    const netZeroSum = res.memberStats.reduce((s, m) => s + m.netSettlementBalance, 0) + res.fundSettlementBalance;
    assert.ok(Math.abs(netZeroSum) < 0.01);
  });

  test('TC-UX-MINIMAL-01: Kiểm toán tối giản 10/10 màn hình & chuẩn Microcopy VI/EN', () => {
    const tabBar = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SwipeableTabBar.tsx'), 'utf8');
    const expSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const receiptSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ReceiptScannerModal.tsx'), 'utf8');
    const vaultSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelVaultView.tsx'), 'utf8');
    const aiModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIAssistantChat.tsx'), 'utf8');
    const handbookSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelHandbookModal.tsx'), 'utf8');
    const packingSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/PackingListView.tsx'), 'utf8');
    const placesSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');
    const newTripSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    const editTripSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/EditTripModal.tsx'), 'utf8');
    const mapSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/InteractiveMapView.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');

    // 1. Mobile 5-tab bottom bar + More sheet
    assert.ok(tabBar.includes('grid-cols-5'));
    assert.ok(tabBar.includes("isVi ? 'Thêm' : 'More'"));

    // 2. Expense segmented control + OCR simplified labels
    assert.ok(expSrc.includes("isVi ? 'Khoản chi' : 'Expenses'"));
    assert.ok(expSrc.includes("isVi ? 'Quỹ & Chia tiền' : 'Pool & Split'"));
    assert.ok(receiptSrc.includes("isVi ? 'Chụp hóa đơn' : 'Take Photo'"));
    assert.ok(receiptSrc.includes("isVi ? 'Chụp rõ tên quán và tổng tiền' : 'Keep merchant & total clear'"));

    // 3. Vault lock simplified copy
    assert.ok(vaultSrc.includes("isVi ? 'Nhập mã PIN' : 'Enter PIN'"));
    assert.ok(vaultSrc.includes('Mở khóa vé & mã đặt chỗ của chuyến đi.'));
    assert.ok(vaultSrc.includes('Unlock trip tickets & booking codes.'));

    // 4. AI modal 2 steps & Chat 2x2 quick prompts & Handbook short labels
    assert.ok(aiModalSrc.includes('Bước 1:'));
    assert.ok(aiModalSrc.includes('Bước 2:'));
    assert.ok(chatSrc.includes('grid-cols-2'));
    assert.ok(chatSrc.includes('🍜 Quán ngon'));
    assert.ok(chatSrc.includes('✨ Top spots'));
    assert.ok(handbookSrc.includes("isVi ? 'Chi tiêu' : 'Expenses'"));
    assert.ok(handbookSrc.includes("isVi ? 'Vé & Đặt chỗ' : 'Tickets'"));
    assert.ok(handbookSrc.includes("isVi ? 'Hành lý' : 'Packing'"));

    // 5. Packing gear icon, SavedPlaces filter drawer, NewTrip More options, EditTrip concise header, Map drawer, Empty/Delete copy
    assert.ok(packingSrc.includes('<Settings2'));
    assert.ok(placesSrc.includes('isFilterPanelOpen'));
    assert.ok(newTripSrc.includes('showMoreOptions'));
    assert.ok(newTripSrc.includes("isVi ? 'Tùy chọn thêm' : 'More options'"));
    assert.ok(!editTripSrc.includes('<p className="text-[11px] text-slate-400 mt-0.5">\n              {trip.title}'));
    assert.ok(mapSrc.includes('isMobileStopsOpen'));
    assert.ok(appSrc.includes('Tạo chuyến đi đầu tiên hoặc kiểm tra lời mời của bạn.'));
    assert.ok(appSrc.includes('Xác nhận xóa và gửi thông báo công nợ cho nhóm.'));

    // 6. Banner "AI" label, Weather badge without "AccuWeather", and Mobile Bottom Nav swapping places <-> vault
    assert.ok(appSrc.includes("mobileMoreTabIds={['vault', 'packing']}"));
    assert.ok(appSrc.includes("mobileLabel: isVi ? 'Địa điểm' : 'Places'"));
    const expensesTabIdx = appSrc.indexOf("{ id: 'expenses', label: t('tab.expenses')");
    const itineraryTabIdx = appSrc.indexOf("{ id: 'itinerary', label: t('tab.itinerary')");
    assert.ok(expensesTabIdx !== -1 && itineraryTabIdx !== -1 && expensesTabIdx < itineraryTabIdx);
    assert.ok(appSrc.includes('<span className="text-[11px] font-bold tracking-wide whitespace-nowrap">\n                  AI\n                </span>'));
    const weatherSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/RealtimeWeatherBadge.tsx'), 'utf8');
    assert.ok(!weatherSrc.includes('AccuWeather'));
  });

  test('TC-FIX-RETEST-01: Khắc phục cắt dropdown ⋯ Banner, Cache Chat AI vĩnh viễn qua đóng/mở, SĐT trùng (+84/gạch nối) & làm sạch Sạc nhanh thoại trên chuyến cũ', () => {
    // 1. Cover Banner outer container must NOT apply overflow-hidden so desktop ⋯ dropdown Delete item never clips
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('relative z-30 w-full rounded-2xl sm:rounded-3xl border tm-border-theme'));
    assert.ok(appSrc.includes('absolute inset-0 rounded-2xl sm:rounded-3xl overflow-hidden pointer-events-none'));
    assert.ok(appSrc.includes('tm-card rounded-2xl py-1.5 z-50'));

    // 2. Chat AI persistent module + localStorage 5-min TTL cache checked before setLoading(true)
    const chatSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIAssistantChat.tsx'), 'utf8');
    assert.ok(chatSrc.includes('tripmate_ai_chat_cache_v1'));
    assert.ok(chatSrc.includes('readPersistentChatCache'));
    assert.ok(chatSrc.includes('writePersistentChatCache'));
    assert.ok(chatSrc.includes('buildCandidateCacheKeys'));
    const cacheCheckIdx = chatSrc.indexOf('readPersistentChatCache(candidateKeys)');
    const loadingStartIdx = chatSrc.indexOf('setLoading(true)');
    assert.ok(cacheCheckIdx >= 0 && loadingStartIdx > cacheCheckIdx);

    // 3. Phone normalization (+84, 84, unicode dashes) & AuthContext demo/known phones + fresh registration UID
    assert.equal(normalizePhoneNumber('+84901234568'), '0901234568');
    assert.equal(normalizePhoneNumber('84901234568'), '0901234568');
    assert.equal(normalizePhoneNumber('0901–234–568'), '0901234568');
    const authCtx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    assert.ok(!authCtx.includes('DEMO_ACCOUNT_PHONES'));
    assert.ok(authCtx.includes('getKnownRegisteredPhones'));
    assert.ok(authCtx.includes('tripmate_known_phones'));
    assert.ok(authCtx.includes('const targetUid = isRegister ? generatedUid'));

    // 4. Legacy persisted trips auto-sanitization for "Sạc nhanh thoại" and "Mền Đông" + deduplication
    assert.equal(sanitizePackingItemName('Sạc nhanh thoại'), 'Sạc dự phòng & Cáp sạc');
    assert.equal(sanitizePackingItemName('Mền Đông'), 'Đồ giữ ấm');
    const legacyTrip: Trip = {
      id: 'trip-legacy-typo',
      title: 'Old Saved Trip',
      destination: 'Đà Lạt',
      country: 'Việt Nam',
      startDate: '2026-06-01',
      endDate: '2026-06-03',
      coverImage: '',
      budgetTotal: 1000000,
      currency: 'VND',
      members: [],
      days: [],
      expenses: [],
      documents: [],
      packingList: [
        { id: 'p1', category: 'Electronics', name: 'Sạc nhanh thoại', quantity: 1, isPacked: false },
        { id: 'p2', category: 'Electronics', name: 'Sạc nhanh thoại (cũ)', quantity: 1, isPacked: true },
        { id: 'p3', category: 'Clothing', name: 'Mền Đông', quantity: 1, isPacked: false },
        { id: 'p4', category: 'Electronics', name: 'Sạc dự phòng & Cáp sạc', quantity: 1, isPacked: false },
      ],
    };
    const sanitized = sanitizeTripLegacyTypos(legacyTrip);
    assert.equal(sanitized.changed, true);
    const serialized = JSON.stringify(sanitized.trip.packingList);
    assert.ok(!serialized.includes('Sạc nhanh thoại'));
    assert.ok(!serialized.includes('Mền Đông'));
    // Deduplicated Electronics "Sạc dự phòng & Cáp sạc" count = 1
    assert.equal(
      sanitized.trip.packingList.filter((i) => i.name === 'Sạc dự phòng & Cáp sạc').length,
      1
    );
    assert.ok(appSrc.includes('sanitizeTripLegacyTypos'));

    // 5. Large image upload (8-12MB+) memory-safe createImageBitmap + ObjectURL compression & error rendering
    const imgUtilsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/utils/imageUtils.ts'), 'utf8');
    assert.ok(imgUtilsSrc.includes('createImageBitmap'));
    assert.ok(imgUtilsSrc.includes('renderScaledToJpeg'));
    assert.ok(imgUtilsSrc.includes('URL.createObjectURL'));
    assert.ok(imgUtilsSrc.includes('URL.revokeObjectURL'));
    assert.ok(imgUtilsSrc.includes('MAX_COMPRESSED_DATAURL_CHARS'));

    const receiptSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ReceiptScannerModal.tsx'), 'utf8');
    const errIdx = receiptSrc.indexOf('{errorMessage && (');
    const previewBranchIdx = receiptSrc.indexOf('{!imagePreview ? (');
    assert.ok(errIdx >= 0 && previewBranchIdx > errIdx, 'ReceiptScannerModal must render errorMessage even before imagePreview exists');
    assert.ok(receiptSrc.includes('ERR-FILE-02'));

    const newTripSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    const coverInputIdx = newTripSrc.indexOf('id="new-trip-cover-upload"');
    const coverUploadErrIdx = newTripSrc.indexOf('{uploadError && (', coverInputIdx);
    assert.ok(coverUploadErrIdx > coverInputIdx, 'NewTripModal must render uploadError inline under Cover Photo upload');
    assert.ok(newTripSrc.includes('ERR-FILE-02'));

    // 6. AuthScreen register submit button must never be disabled by initial isLoading or share identical tab text
    const authScreenSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    assert.ok(authScreenSrc.includes('data-testid="register-submit-btn"'));
    assert.ok(!authScreenSrc.includes('disabled={isSubmitting || isLoading}'));
    assert.ok(authScreenSrc.includes("{isVi ? 'Đăng ký' : 'Sign Up'}"));

    // 7. Firestore Rules VAL-BIZ-04 update validation
    const rulesSrc = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    assert.ok(rulesSrc.includes('&& isValidInvitation(incoming())'));
    assert.ok(rulesSrc.includes("&& (!('respondedAt' in incoming())"));
    assert.ok(rulesSrc.includes("&& (!('readAt' in incoming())"));
  });

  test('TC-UX-MINIMAL-02: AIItineraryModal Bước 2 Preview chuẩn Tối giản Mobile (1 dòng tóm tắt, Underline Tabs, Day Chips, thẻ 2 dòng 24h không badge Tự sinh)', () => {
    const aiModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');

    // 1. No top green summary box or duplicate "Đổi gợi ý khác" button in Step 2 (keep single bottom button)
    assert.ok(!aiModalSrc.includes('Từ danh sách lưu:'));
    assert.ok(!aiModalSrc.includes('Tự sinh ★ cao:'));
    const regenButtonMatches = aiModalSrc.match(/onClick=\{handleRegenerate\}/g) || [];
    assert.equal(regenButtonMatches.length, 1, 'Should render only one "Đổi gợi ý khác" button at the modal footer');

    // 2. Single-line summary format helper + 24h time helper
    assert.ok(aiModalSrc.includes('formatCompactBudgetRatio'));
    assert.ok(aiModalSrc.includes('formatTime24h'));
    assert.ok(aiModalSrc.includes("isVi ? 'điểm' : 'spots'"));
    assert.ok(aiModalSrc.includes("isVi ? 'Dự toán' : 'Est.'"));

    const tabBarSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SwipeableTabBar.tsx'), 'utf8');

    // 3. Underline tabs with concise labels (Lịch trình / Hành lý / Địa điểm / Vé)
    assert.ok(tabBarSrc.includes('border-b-2'));
    assert.ok(aiModalSrc.includes('variant="underline"'));
    assert.ok(aiModalSrc.includes("previewLabelVi: 'Địa điểm'"));
    assert.ok(aiModalSrc.includes("previewLabelVi: 'Vé'"));
    assert.ok(aiModalSrc.includes('${shortLabel} (${countBadge})'));

    // 4. Day selector chips showing 1 day at a time by default
    assert.ok(aiModalSrc.includes('activePreviewDayNumber'));
    assert.ok(aiModalSrc.includes('setActivePreviewDayNumber(dayNum)'));
    assert.ok(aiModalSrc.includes('selectedDay && ('));
    assert.ok(!aiModalSrc.includes("previewResult.days?.map((d: any) => {\n                      const displayTitle"));

    // 5. Clean 2-row activity card: NO "Tự sinh" / "Auto-pick" badge, subtle Saved label, tap-to-expand notes
    const step2Section = aiModalSrc.slice(aiModalSrc.indexOf('/* STEP 2: MINIMAL MOBILE-FIRST PREVIEW */'));
    assert.ok(!step2Section.includes('Tự sinh'));
    assert.ok(!step2Section.includes('Auto-pick'));
    assert.ok(step2Section.includes('expandedActivityIds'));
    assert.ok(step2Section.includes('toggleActivityExpand'));
    assert.ok(step2Section.includes('isExpanded && a.notes'));

    // 6. SwipeableTabBar mobile touch events, overflow handling & day selector chips
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/index.css'), 'utf8');
    const itinSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ItineraryView.tsx'), 'utf8');
    assert.ok(cssSrc.includes('.touch-scroll-x'));
    assert.ok(tabBarSrc.includes('touch-scroll-x'));
    assert.ok(tabBarSrc.includes('onTouchStart={handleTouchStart}'));
    assert.ok(tabBarSrc.includes('onTouchMove={handleTouchMove}'));
    assert.ok(tabBarSrc.includes('onTouchEnd={handleTouchEndOrCancel}'));
    assert.ok(tabBarSrc.includes('ResizeObserver'));
    assert.ok(tabBarSrc.includes('canScrollLeft'));
    assert.ok(tabBarSrc.includes('canScrollRight'));
    assert.ok(tabBarSrc.includes("variant = 'navigation'"));
    assert.ok(tabBarSrc.includes("variant === 'chips'"));
    assert.ok(aiModalSrc.includes('<SwipeableTabBar'));
    assert.ok(aiModalSrc.includes('swipeTouchStartRef'));
    assert.ok(itinSrc.includes('<SwipeableTabBar'));
  });

  test('TC-UX-THEME-01: Popup headers and primary action buttons match Add Activity bg-teal-600 color', () => {
    const filesToCheck = [
      'src/components/NewTripModal.tsx',
      'src/components/EditTripModal.tsx',
      'src/components/CategorySettingsModal.tsx',
      'src/components/PackingCategorySettingsModal.tsx',
      'src/components/SpentBreakdownModal.tsx',
      'src/components/InvitationsModal.tsx',
      'src/components/NotificationsModal.tsx',
      'src/components/CompleteActivityModal.tsx',
      'src/components/AIItineraryModal.tsx',
      'src/components/AuthModal.tsx',
      'src/components/AIAssistantChat.tsx',
      'src/components/TravelHandbookModal.tsx',
      'src/components/RealtimeWeatherBadge.tsx',
      'src/components/ReceiptScannerModal.tsx',
      'src/components/ItineraryView.tsx',
      'src/components/ExpenseSplitterView.tsx',
      'src/components/PackingListView.tsx',
      'src/components/SavedPlacesView.tsx',
      'src/components/TravelVaultView.tsx',
      'src/components/ShareTripLinkModal.tsx',
      'src/components/JoinTripByLinkModal.tsx',
    ];
    for (const relPath of filesToCheck) {
      const src = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.ok(
        src.includes('tm-modal-header') || src.includes('bg-teal-600 text-white'),
        `${relPath} should use tm-modal-header or bg-teal-600 text-white for popup title header`
      );
    }
    const itinSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ItineraryView.tsx'), 'utf8');
    assert.ok(!itinSrc.includes('bg-blue-700 text-white'), 'ItineraryView Edit modal header should not stay blue-700');
    assert.ok(!itinSrc.includes('bg-blue-600 hover:bg-blue-700'), 'ItineraryView Edit Save button should not stay blue-600');
  });

  test('TC-HOOKS-01: Modal components do not call React hooks after if (!isOpen) return null', () => {
    const componentsDir = path.join(process.cwd(), 'src/components');
    const tsxFiles = fs.readdirSync(componentsDir).filter((f) => f.endsWith('.tsx'));
    for (const file of tsxFiles) {
      const src = fs.readFileSync(path.join(componentsDir, file), 'utf8');
      const earlyIdx = src.search(/\bif\s*\(\s*!isOpen\s*\)\s*return\s+null\s*;/);
      if (earlyIdx !== -1) {
        const tail = src.slice(earlyIdx);
        assert.ok(
          !/\buse(State|Effect|Memo|Callback|Ref|Context)\s*\(/.test(tail),
          `${file} calls a React hook after "if (!isOpen) return null;"`
        );
      }
    }
  });

  test('TC-AUTH-FIXES-01 (TC-018/020/032/035/043/048/069/083/090): Validate SĐT 8–15 số không chữ cái, chuẩn hóa +84/0084/84, lưu normalizedPhone, tách tab Đăng ký và bỏ UI lag nút VI/EN', () => {
    // 1. Phone normalization (+84, 0084, 84, punctuation)
    assert.equal(normalizePhoneNumber('0901-234-568'), '0901234568');
    assert.equal(normalizePhoneNumber('+84 901-234-568'), '0901234568');
    assert.equal(normalizePhoneNumber('0084 (901) 234.568'), '0901234568');
    assert.equal(normalizePhoneNumber('84901234568'), '0901234568');

    // 2. Client-side optional phone validation (8-15 digits, no letters)
    assert.equal(validateOptionalPhoneNumber('').valid, true);
    assert.equal(validateOptionalPhoneNumber('0901234').valid, false); // 7 digits
    assert.equal(validateOptionalPhoneNumber('0901234567890123').valid, false); // 16 digits
    assert.equal(validateOptionalPhoneNumber('09012abc45').valid, false); // letters
    assert.equal(validateOptionalPhoneNumber('abcdefgh').valid, false); // letters only
    assert.equal(validateOptionalPhoneNumber('09012345').valid, true); // 8 digits boundary
    assert.equal(validateOptionalPhoneNumber('123456789012345').valid, true); // 15 digits boundary
    const validFormatted = validateOptionalPhoneNumber('0084 901-234-568');
    assert.equal(validFormatted.valid, true);
    assert.equal(validFormatted.normalized, '0901234568');

    const authScreenSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    const authModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    const authCtxSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const navbarSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');
    const rulesSrc = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    const blueprintSrc = fs.readFileSync(path.join(ROOT_DIR, 'firebase-blueprint.json'), 'utf8');

    // Client validation wired into AuthScreen, AuthModal, AuthContext before Firestore queries
    assert.ok(authScreenSrc.includes('validateOptionalPhoneNumber'));
    assert.ok(authScreenSrc.includes('register-phone-error'));
    assert.ok(authModalSrc.includes('validateOptionalPhoneNumber'));
    assert.ok(authModalSrc.includes('modal-register-phone-error'));
    assert.ok(authCtxSrc.includes('validateOptionalPhoneNumber(rawPhone)'));

    // 3. Separate tab "Đăng ký" vs submit button "Đăng ký tài khoản"
    assert.ok(authScreenSrc.includes("{isVi ? 'Đăng ký' : 'Sign Up'}"));
    assert.ok(authScreenSrc.includes("(isVi ? 'Đăng ký tài khoản' : 'Create Account')"));
    assert.ok(authModalSrc.includes("{isVi ? 'Đăng ký' : 'Sign Up'}"));
    assert.ok(authModalSrc.includes("'Đăng ký tài khoản'"));
    assert.ok(!authModalSrc.includes("'Đăng ký tài khoản mới'"));
    assert.ok(!authCtxSrc.includes('tab Đăng ký tài khoản mới'));

    // 4. normalizedPhone persisted & queried concurrently in Firestore + Blueprint + Rules
    assert.ok(authCtxSrc.includes('normalizedPhone: normalizedCleanPhone'));
    assert.ok(authCtxSrc.includes("where('normalizedPhone', '==', normalizedCleanPhone)"));
    assert.ok(rulesSrc.includes("'normalizedPhone' in data"));
    assert.ok(blueprintSrc.includes('"normalizedPhone"'));

    // 5. Instant zero-lag language switcher pill bound directly to lang === 'vi' / 'en'
    assert.ok(authModalSrc.includes("data-testid=\"modal-lang-vi\""));
    assert.ok(authModalSrc.includes("lang === 'vi' ? 'bg-white text-teal-800 shadow-2xs'"));
    assert.ok(authModalSrc.includes('transition-none'));
    assert.ok(navbarSrc.includes("aria-pressed={lang === 'vi'}"));
    assert.ok(navbarSrc.includes('transition-none'));
  });

  test('TC-HOOKS-02: NotificationsModal does not dispatch events inside setReadKeys state updater', () => {
    const notifSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NotificationsModal.tsx'), 'utf8');
    assert.ok(!/setReadKeys\s*\(\s*\(?prev/.test(notifSrc), 'setReadKeys must not run side-effects inside a functional updater');
    assert.ok(notifSrc.includes('const next = Array.from(new Set([...readKeys, ...keysToMark]));'));
  });

  test('TC-INVITE-01: User vừa đồng ý tham gia chuyến đi luôn có tiền đã góp = 0đ (kể cả khi slot pending/mời trước đó có 200.000đ)', () => {
    const joiningUser = {
      id: 'u-guest-200k',
      displayName: 'Linh Chi',
      avatar: 'https://example.com/linh.jpg',
      email: 'linhchi@tripmate.app',
      phone: '+84 909-888-777',
    };

    // Case 1: Pending member slot mistakenly stored 200000 -> on acceptance, contributedAmount MUST reset to 0
    const updatedFromPending = applyAcceptedInvitationToMembers(
      [
        {
          id: 'm1',
          uid: 'u-leader',
          name: 'Perry',
          avatar: '',
          invitationStatus: 'accepted',
          contributedAmount: 1000000,
        },
        {
          id: 'm2',
          uid: 'u-guest-200k',
          email: 'linhchi@tripmate.app',
          phone: '0909888777',
          name: 'Linh Chi',
          avatar: '',
          invitationStatus: 'pending',
          invitationId: 'inv-200k',
          contributedAmount: 200000,
        },
      ],
      joiningUser,
      'inv-200k'
    );
    assert.equal(updatedFromPending.length, 2);
    assert.equal(updatedFromPending[0].contributedAmount, 1000000);
    assert.equal(updatedFromPending[1].invitationStatus, 'accepted');
    assert.equal(updatedFromPending[1].contributedAmount, 0);

    // Case 2: Matched via normalized phone with no prior pending uid -> contributedAmount MUST be 0
    const updatedFromPhone = applyAcceptedInvitationToMembers(
      [
        {
          id: 'm-phone',
          phone: '0909 888 777',
          name: 'Chị Chi',
          avatar: '',
          invitationStatus: 'offline',
          contributedAmount: 200000,
        },
      ],
      joiningUser
    );
    assert.equal(updatedFromPhone[0].invitationStatus, 'accepted');
    assert.equal(updatedFromPhone[0].contributedAmount, 0);

    // Case 3: User not in members array yet -> added with contributedAmount: 0
    const updatedNewJoiner = applyAcceptedInvitationToMembers([], joiningUser);
    assert.equal(updatedNewJoiner.length, 1);
    assert.equal(updatedNewJoiner[0].invitationStatus, 'accepted');
    assert.equal(updatedNewJoiner[0].contributedAmount, 0);

    // Case 4: Already-accepted member preserves subsequent contributions
    const updatedAlreadyAccepted = applyAcceptedInvitationToMembers(
      [
        {
          id: 'm2',
          uid: 'u-guest-200k',
          name: 'Linh Chi',
          avatar: '',
          invitationStatus: 'accepted',
          contributedAmount: 500000,
        },
      ],
      joiningUser
    );
    assert.equal(updatedAlreadyAccepted[0].contributedAmount, 500000);

    // Verify wiring across AuthContext, App, and ExpenseSplitterView
    const authCtxSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const expenseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');

    assert.ok(authCtxSrc.includes('applyAcceptedInvitationToMembers('));
    assert.ok(appSrc.includes('applyAcceptedInvitationToMembers('));
    assert.ok(appSrc.includes('isPendingOrDeclined ? 0'));
    assert.ok(!expenseSrc.includes('invitationStatus: \'pending\',\n            contributedAmount: contributed'));
  });

  test('TC-AGENT-01: AI Agent nhận diện lệnh ngôn ngữ tự nhiên & tệp ảnh/PDF vé để đề xuất hành động có xác nhận', () => {
    // 1. Intent detection
    assert.equal(detectAgentActionIntent('Thêm quán Lẩu gà lá é vào tối Ngày 1', false), true);
    assert.equal(detectAgentActionIntent('Add Highland Coffee to Day 2 morning', false), true);
    assert.equal(detectAgentActionIntent('Thời tiết Đà Lạt tháng 11 thế nào?', false), false);
    assert.equal(detectAgentActionIntent('Kiểm tra vé này giúp mình', true), true);

    // 2. Natural-language parsing fallback
    const cmdResult = parseAgentActionsFallback({
      message: 'Thêm quán Lẩu gà lá é vào tối Ngày 1',
      tripContext: { destination: 'Đà Lạt', days: [{ dayNumber: 1 }, { dayNumber: 2 }] },
      language: 'vi',
    });
    assert.equal(cmdResult.proposedActions.length, 1);
    const cmdAct = cmdResult.proposedActions[0];
    assert.equal(cmdAct.type, 'add_activity');
    assert.equal(cmdAct.activity?.dayNumber, 1);
    assert.equal(cmdAct.activity?.time, '07:00 PM');
    assert.equal(cmdAct.activity?.category, 'food');
    assert.ok(cmdAct.activity?.title.includes('Lẩu gà lá é'));

    // 3. Attachment fallback (PDF flight ticket -> both add_document & add_activity)
    const docResult = parseAgentActionsFallback({
      message: 'Vé máy bay VJ123 ngày 1',
      tripContext: { destination: 'Phú Quốc', startDate: '2026-08-10', days: [{ dayNumber: 1, date: '2026-08-10' }] },
      attachment: { fileName: 'boarding-pass-VJ123.pdf', mimeType: 'application/pdf' },
      language: 'vi',
    });
    assert.equal(docResult.proposedActions.length, 2);
    assert.equal(docResult.proposedActions[0].type, 'add_document');
    assert.equal(docResult.proposedActions[0].document?.docType, 'Flight Ticket');
    assert.equal(docResult.proposedActions[1].type, 'add_activity');
    assert.equal(docResult.proposedActions[1].activity?.category, 'transport');

    // 4. File upload validation (accept JPG/PNG/WEBP/PDF <=2.5MB, reject SVG/EXE/oversize)
    assert.equal(validateAgentDocumentUploadFile({ name: 'ticket.pdf', type: 'application/pdf', size: 100_000 }).valid, true);
    assert.equal(validateAgentDocumentUploadFile({ name: 'voucher.jpg', type: 'image/jpeg', size: 500_000 }).valid, true);
    assert.equal(validateAgentDocumentUploadFile({ name: 'bad.svg', type: 'image/svg+xml', size: 1000 }).valid, false);
    assert.equal(validateAgentDocumentUploadFile({ name: 'malware.exe', type: 'application/x-msdownload', size: 1000 }).valid, false);
    const tooLarge = validateAgentDocumentUploadFile({ name: 'huge.pdf', type: 'application/pdf', size: 3 * 1024 * 1024 });
    assert.equal(tooLarge.valid, false);
    assert.ok(tooLarge.errorVi?.includes('ERR-FILE-02'));

    // 5. Verify confirmation UI & server endpoint wiring
    const chatSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIAssistantChat.tsx'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(chatSrc.includes('/api/gemini/agent'));
    assert.ok(chatSrc.includes('validateAgentDocumentUploadFile'));
    assert.ok(chatSrc.includes('Xác nhận thêm'));
    assert.ok(chatSrc.includes("actionStatus: 'confirmed'"));
    assert.ok(chatSrc.includes('handleConfirmProposedActions'));
    assert.ok(appSrc.includes('onAddActivity={handleAddActivity}'));
    assert.ok(appSrc.includes('onAddDocument={handleAddDocument}'));
    assert.ok(serverSrc.includes("app.post('/api/gemini/agent'"));
  });

  test('TC-SHARE-01: Tạo Share Link, parse query an toàn, xác thực shareCode & tham gia với quỹ góp 0đ', () => {
    const code = generateTripShareCode();
    assert.equal(code.length, 10);
    assert.ok(/^[A-Z0-9]+$/.test(code));

    const url = buildTripShareUrl('https://tripmate.app/', 'trip-dl-1', code);
    assert.equal(url, `https://tripmate.app/?joinTrip=trip-dl-1&code=${code}`);

    const parsed = parseTripShareParams(`?joinTrip=trip-dl-1&code=${code}`);
    assert.deepEqual(parsed, { tripId: 'trip-dl-1', code });

    // Reject malformed IDs / XSS params
    assert.equal(parseTripShareParams('?joinTrip=../evil&code=ABCD1234'), null);
    assert.equal(parseTripShareParams('?joinTrip=trip-1&code=12'), null);

    // Verify code matching (and rejection after code rotation)
    assert.equal(canJoinTripWithShareCode({ id: 'trip-dl-1', shareCode: code }, code), true);
    assert.equal(canJoinTripWithShareCode({ id: 'trip-dl-1', shareCode: code }, 'WRONG12345'), false);
    const rotated = generateTripShareCode();
    assert.equal(canJoinTripWithShareCode({ id: 'trip-dl-1', shareCode: rotated }, code), false);

    // Join via share link adds user with contributedAmount: 0
    const joinedMembers = applyAcceptedInvitationToMembers(
      [{ id: 'm1', uid: 'u-leader', name: 'Perry', avatar: '', invitationStatus: 'accepted', contributedAmount: 500000 }],
      { id: 'u-friend', displayName: 'Minh Quân', avatar: '', email: 'quan@tripmate.app', phone: '0908111222' }
    );
    assert.equal(joinedMembers.length, 2);
    assert.equal(joinedMembers[1].invitationStatus, 'accepted');
    assert.equal(joinedMembers[1].contributedAmount, 0);

    // Verify Share/Join modals, AuthScreen banner, Firestore Rules, and App wiring
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const authSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    const shareModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ShareTripLinkModal.tsx'), 'utf8');
    const joinModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/JoinTripByLinkModal.tsx'), 'utf8');
    const rulesSrc = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    const blueprintSrc = fs.readFileSync(path.join(ROOT_DIR, 'firebase-blueprint.json'), 'utf8');

    assert.ok(appSrc.includes('parseTripShareParams'));
    assert.ok(appSrc.includes('canJoinTripWithShareCode'));
    assert.ok(appSrc.includes('ShareTripLinkModal'));
    assert.ok(appSrc.includes('JoinTripByLinkModal'));
    assert.ok(authSrc.includes('tripmate_pending_share_join'));
    assert.ok(shareModalSrc.includes('buildTripShareUrl'));
    assert.ok(!shareModalSrc.includes('Tham gia chỉ với 1 lần nhấn link'));
    assert.ok(joinModalSrc.includes('Tham gia chuyến đi'));
    assert.ok(rulesSrc.includes("'shareCode' in data"));
    assert.ok(blueprintSrc.includes('"shareCode"'));
  });

  test('TC-FX-01: Chia tiền đa tiền tệ tự quy đổi tỷ giá về tiền tệ chuyến đi & giữ nguyên dữ liệu gốc', () => {
    // 1. JPY -> VND conversion and rounding
    const jpyToVndRate = getReferenceRate('JPY', 'VND');
    assert.ok(jpyToVndRate > 150 && jpyToVndRate < 200, `Unexpected JPY->VND rate: ${jpyToVndRate}`);
    const convertedVnd = convertCurrencyWithRate(1000, jpyToVndRate, 'VND');
    assert.equal(convertedVnd, Math.round(1000 * jpyToVndRate));

    // 2. USD -> VND and VND -> USD decimals
    const usdToVndRate = getReferenceRate('USD', 'VND');
    assert.equal(convertCurrencyWithRate(10, usdToVndRate, 'VND'), Math.round(10 * usdToVndRate));
    const vndToUsdRate = getReferenceRate('VND', 'USD');
    const convertedUsd = convertCurrencyWithRate(509000, vndToUsdRate, 'USD');
    assert.ok(convertedUsd > 19 && convertedUsd < 21);

    // 3. Display format helper
    assert.equal(formatExchangeRateText('USD', 'VND', 25450, 'vi'), '1 USD = 25.450 VND');
    assert.equal(formatExchangeRateText('USD', 'VND', 25450, 'en'), '1 USD = 25,450 VND');

    // 4. Settlement remains 100% accurate using converted trip.currency amount
    const fxTrip: Trip = {
      id: 'trip-fx-tokyo',
      title: 'Tokyo Foodie',
      destination: 'Tokyo',
      country: 'Nhật Bản',
      startDate: '2026-11-01',
      endDate: '2026-11-05',
      budgetTotal: 30000000,
      currency: 'VND',
      creatorId: 'm1',
      fundHolderId: 'm1',
      members: [
        { id: 'm1', name: 'Perry', avatar: '', contributedAmount: 0 },
        { id: 'm2', name: 'Linh', avatar: '', contributedAmount: 0 },
      ],
      days: [],
      expenses: [
        {
          id: 'exp-ramen',
          title: 'Ichiran Ramen',
          amount: 500000, // ~3,000 JPY converted to VND
          originalAmount: 3000,
          originalCurrency: 'JPY',
          exchangeRate: 166.67,
          category: 'food',
          paidBy: 'm1',
          splitWith: ['m1', 'm2'],
          memberSplits: { m1: 250000, m2: 250000 },
          date: '2026-11-02',
        },
      ],
      packingList: [],
      documents: [],
    };
    const settlement = computeExpenseFundSettlements(fxTrip);
    assert.equal(settlement.totalSpent, 500000);
    assert.equal(settlement.simplifiedSettlements.length, 1);
    assert.equal(settlement.simplifiedSettlements[0].fromId, 'm2');
    assert.equal(settlement.simplifiedSettlements[0].toId, 'm1');
    assert.equal(settlement.simplifiedSettlements[0].amount, 250000);

    // 5. Verify UI & API endpoint wiring
    const expenseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(serverSrc.includes("app.get('/api/exchange-rates'"));
    assert.ok(expenseSrc.includes('fetchLatestExchangeRates'));
    assert.ok(expenseSrc.includes('SUPPORTED_CURRENCIES'));
    assert.ok(expenseSrc.includes('originalCurrency'));
    assert.ok(expenseSrc.includes('exchangeRate'));
    assert.ok(expenseSrc.includes('showQuickFxConverter'));
    assert.ok(appSrc.includes('originalAmount: item.originalAmount'));
  });

  test('TC-UX-MOBILE-01: Mobile bottom nav sát đáy màn hình, khóa zoom khi nhập liệu & giữ phông/cỡ chữ textbox và checkbox đồng bộ', () => {
    const htmlSrc = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/index.css'), 'utf8');
    const tabBarSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SwipeableTabBar.tsx'), 'utf8');

    assert.ok(htmlSrc.includes('viewport-fit=cover'));
    assert.ok(htmlSrc.includes('maximum-scale=1.0'));
    assert.ok(htmlSrc.includes('user-scalable=no'));
    assert.ok(htmlSrc.includes('interactive-widget=resizes-content'));

    assert.ok(!cssSrc.includes('font-size: 16px !important'));
    assert.ok(cssSrc.includes('font-family: inherit'));
    assert.ok(cssSrc.includes('accent-color: var(--tm-primary)'));
    assert.ok(cssSrc.includes('touch-action: manipulation'));
    assert.ok(cssSrc.includes('overflow-x: clip'));

    assert.ok(tabBarSrc.includes('createPortal(\n            <nav'));
    assert.ok(tabBarSrc.includes('fixed bottom-0 left-0 right-0'));
  });

  test('TC-AI-PREVIEW-SELECT-01: AIItineraryModal Bước 2 cho phép tick/untick từng hoạt động, đồ đạc, địa điểm & vé trước khi áp dụng và bỏ icon xóa', () => {
    const aiModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    assert.ok(aiModalSrc.includes('excludedActivityIds'));
    assert.ok(aiModalSrc.includes('excludedPackingIds'));
    assert.ok(aiModalSrc.includes('excludedPlaceIds'));
    assert.ok(aiModalSrc.includes('excludedDocumentIds'));
    assert.ok(!aiModalSrc.includes('Trash2'));
    assert.ok(!aiModalSrc.includes('handleRemoveActivity'));
    assert.ok(!aiModalSrc.includes('handleRemovePackingItem'));
    assert.ok(!aiModalSrc.includes('handleRemoveSavedPlace'));
    assert.ok(!aiModalSrc.includes('handleRemoveDocument'));
    assert.ok(aiModalSrc.includes('handleToggleAllDayActivities'));
    assert.ok(aiModalSrc.includes('handleToggleAllPacking'));
    assert.ok(aiModalSrc.includes('filteredDays'));
    assert.ok(aiModalSrc.includes('filteredPacking'));
    assert.ok(aiModalSrc.includes('totalSelectedAcrossTabs'));
  });

  test('TC-UX-RESTORE-PLACEHOLDER-01: Khôi phục đầy đủ placeholder ở các ô nhập liệu, tìm kiếm và giữ nguyên placeholder ngày bắt đầu/kết thúc', () => {
    const componentsDir = path.join(ROOT_DIR, 'src/components');
    const requiredPlaceholderFiles = [
      'NewTripModal.tsx',
      'EditTripModal.tsx',
      'AIAssistantChat.tsx',
      'AIItineraryModal.tsx',
      'AuthScreen.tsx',
      'AuthModal.tsx',
      'ForgotPasswordFlow.tsx',
      'ItineraryView.tsx',
      'SavedPlacesView.tsx',
      'ExpenseSplitterView.tsx',
      'TravelVaultView.tsx',
      'PackingListView.tsx',
      'CompleteActivityModal.tsx',
      'CategorySettingsModal.tsx',
      'PackingCategorySettingsModal.tsx',
      'InterestsComboSelect.tsx',
      'Navbar.tsx',
    ];

    for (const file of requiredPlaceholderFiles) {
      const content = fs.readFileSync(path.join(componentsDir, file), 'utf8');
      const matches = content.match(/\bplaceholder\s*=/g) || [];
      assert.ok(matches.length >= 1, `${file} should have restored placeholder= attributes`);
    }

    const newTripSrc = fs.readFileSync(path.join(componentsDir, 'NewTripModal.tsx'), 'utf8');
    const editTripSrc = fs.readFileSync(path.join(componentsDir, 'EditTripModal.tsx'), 'utf8');
    assert.ok(newTripSrc.includes("placeholder={t('newTrip.titlePlaceholder')}"));
    assert.ok(newTripSrc.includes("placeholder={t('newTrip.destPlaceholder')}"));
    assert.ok(newTripSrc.includes("placeholder={isVi ? 'dd/mm/yyyy' : 'mm/dd/yyyy'}"));
    assert.ok(editTripSrc.includes("placeholder={t('newTrip.titlePlaceholder')}"));
    assert.ok(editTripSrc.includes("placeholder={isVi ? 'dd/mm/yyyy' : 'mm/dd/yyyy'}"));

    const chatSrc = fs.readFileSync(path.join(componentsDir, 'AIAssistantChat.tsx'), 'utf8');
    assert.ok(chatSrc.includes("placeholder={t('aiChat.inputPlaceholder')}"));

    const comboSrc = fs.readFileSync(path.join(componentsDir, 'InterestsComboSelect.tsx'), 'utf8');
    assert.ok(comboSrc.includes('Chọn sở thích cho chuyến đi...'));
  });

  test('TC-AI-SMART-FULLDAY-01: AI sinh lịch trình thông minh với ít nhất 3 hoạt động/ngày phủ đủ Sáng - Trưa/Chiều - Tối', () => {
    // 1. Sparse AI response (Day 2 has only 1 morning activity, Day 3 empty) -> normalizeAndEnforceAiDays backfills to >=3 full-day activities/day
    const sparseAiDays = [
      {
        dayNumber: 1,
        title: 'Ngày 1: Trung tâm & Hồ Xuân Hương',
        summary: 'Khám phá trung tâm',
        activities: [
          { time: '08:30 AM', title: 'Hồ Xuân Hương', locationName: 'Đà Lạt', category: 'sightseeing', estimatedCost: 0, rating: 4.9, notes: 'Dạo hồ buổi sáng' },
          { time: '12:00 PM', title: 'Bánh ướt lòng gà Trang', locationName: 'Đà Lạt', category: 'food', estimatedCost: 80000, rating: 4.8, notes: 'Đặc sản trưa' },
          { time: '07:00 PM', title: 'Chợ Đêm Đà Lạt', locationName: 'Đà Lạt', category: 'shopping', estimatedCost: 150000, rating: 4.7, notes: 'Ăn vặt tối' },
        ],
      },
      {
        dayNumber: 2,
        title: 'Ngày 2: Đồi chè Cầu Đất & Thung lũng',
        summary: 'Săn mây',
        activities: [
          { time: '07:30 AM', title: 'Đồi Chè Cầu Đất', locationName: 'Xuân Trường, Đà Lạt', category: 'sightseeing', estimatedCost: 50000, rating: 5.0, notes: 'Săn mây bình minh' },
        ],
      },
      {
        dayNumber: 3,
        title: 'Ngày 3: Thư giãn & Tạm biệt',
        summary: '',
        activities: [],
      },
    ];

    const normalized = normalizeAndEnforceAiDays({
      aiDays: sparseAiDays,
      destination: 'Đà Lạt',
      durationDays: 3,
      currency: 'VND',
      budgetAmount: 3000000,
      language: 'vi',
      savedPlaces: [
        {
          id: 'sp_saved_dalat',
          cityName: 'Đà Lạt',
          name: 'Quán Lẩu gà lá é Tao Ngộ',
          category: 'food',
          rating: 4.9,
          estimatedCost: 250000,
          currency: 'VND',
          notes: 'Lẩu gà lá é ngon nức tiếng',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });

    assert.equal(normalized.days.length, 3);
    assert.equal(normalized.days[0].title, 'Ngày 1: Trung tâm & Hồ Xuân Hương');
    assert.equal(normalized.days[1].title, 'Ngày 2: Đồi chè Cầu Đất & Thung lũng');
    for (const day of normalized.days) {
      assert.ok(day.activities.length >= 3, `Day ${day.dayNumber} must have at least 3 activities, got ${day.activities.length}`);
      const periods = new Set(day.activities.map((a) => classifyDayPeriod(a.time)));
      assert.ok(periods.has('morning'), `Day ${day.dayNumber} missing morning activity`);
      assert.ok(periods.has('midday') || periods.has('afternoon'), `Day ${day.dayNumber} missing midday/afternoon activity`);
      assert.ok(periods.has('evening'), `Day ${day.dayNumber} missing evening activity`);
    }
    const allTitles = normalized.days.flatMap((d) => d.activities.map((a) => a.title));
    assert.ok(allTitles.some((t) => t.includes('Lẩu gà lá é')));

    // 2. Multi-day (5-day) fallback merge still guarantees >= 3 activities/day with full-day coverage
    const pool = buildFullDayCandidatePool({
      destination: 'Nha Trang',
      durationDays: 5,
      currency: 'VND',
      language: 'vi',
    });
    const merged5Days = mergeSavedAndGeneratedIntoDays({
      destination: 'Nha Trang',
      durationDays: 5,
      currency: 'VND',
      budgetAmount: 8000000,
      language: 'vi',
      savedPlaces: [],
      extraCandidates: pool,
    });
    assert.equal(merged5Days.days.length, 5);
    for (const day of merged5Days.days) {
      assert.ok(day.activities.length >= 3, `5-day fallback Day ${day.dayNumber} should have >= 3 activities, got ${day.activities.length}`);
      const periods = new Set(day.activities.map((a) => classifyDayPeriod(a.time)));
      assert.ok(periods.has('morning'));
      assert.ok(periods.has('midday') || periods.has('afternoon'));
      assert.ok(periods.has('evening'));
    }

    // 3. Server & Modal wiring checks
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    assert.ok(serverSrc.includes('normalizeAndEnforceAiDays'));
    assert.ok(serverSrc.includes('ThinkingLevel.LOW'));
    assert.ok(modalSrc.includes('buildFullDayCandidatePool'));
  });

  test('TC-REL-16: Quỹ là 1 đối tượng độc lập cả khi quỹ còn dư (Quỹ nợ mọi người) lẫn khi quỹ chi vượt (mọi người nợ Quỹ)', () => {
    // 1. Fund remaining > 0 -> 'fund' owes members; treasurer never marked as debtor
    const fundSurplusTrip: Trip = {
      id: 'trip-fund-entity-1',
      title: 'Da Lat Entity',
      destination: 'Đà Lạt',
      country: 'Việt Nam',
      startDate: '2026-10-01',
      endDate: '2026-10-03',
      coverImage: '',
      budgetTotal: 4000000,
      currency: 'VND',
      creatorId: 'm1',
      fundHolderId: 'm1',
      members: [
        { id: 'm1', name: 'An', avatar: '', contributedAmount: 1000000 },
        { id: 'm2', name: 'Bình', avatar: '', contributedAmount: 1000000 },
      ],
      days: [],
      expenses: [
        { id: 'e1', title: 'Hotel', amount: 800000, category: 'stay', paidBy: 'fund', splitWith: ['m1', 'm2'], date: '2026-10-01' },
      ],
      packingList: [],
      documents: [],
    };
    const resVi = computeExpenseFundSettlements(fundSurplusTrip, 'vi');
    assert.equal(resVi.fundRemaining, 1200000);
    assert.equal(resVi.simplifiedSettlements.length, 2);
    assert.ok(resVi.simplifiedSettlements.every((t) => t.fromId === 'fund' && t.fromName === 'Quỹ'));
    assert.ok(resVi.simplifiedSettlements.some((t) => t.toId === 'm1' && t.amount === 600000));
    assert.ok(resVi.simplifiedSettlements.some((t) => t.toId === 'm2' && t.amount === 600000));

    const resEn = computeExpenseFundSettlements(fundSurplusTrip, 'en');
    assert.ok(resEn.simplifiedSettlements.every((t) => t.fromId === 'fund' && t.fromName === 'Group Fund'));

    // 2. Fund overdrawn (fundRemaining < 0) -> members owe 'fund'
    const fundOverdrawnTrip: Trip = {
      ...fundSurplusTrip,
      id: 'trip-fund-entity-2',
      expenses: [
        { id: 'e1', title: 'Resort', amount: 2600000, category: 'stay', paidBy: 'fund', splitWith: ['m1', 'm2'], date: '2026-10-01' },
      ],
    };
    const resOver = computeExpenseFundSettlements(fundOverdrawnTrip, 'vi');
    assert.equal(resOver.fundRemaining, -600000);
    assert.equal(resOver.fundSettlementBalance, 600000);
    assert.equal(resOver.simplifiedSettlements.length, 2);
    assert.equal(resOver.detailedSettlements.length, 2);
    assert.ok(resOver.simplifiedSettlements.every((t) => t.toId === 'fund' && t.toName === 'Quỹ' && t.amount === 300000));
    assert.ok(resOver.detailedSettlements.every((t) => t.toId === 'fund' && t.toName === 'Quỹ' && t.amount === 300000));

    // 3. UI & notification localization support for 'fund' entity
    const expenseViewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const notifI18nSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/utils/notificationI18n.ts'), 'utf8');
    assert.ok(expenseViewSrc.includes("s.from === 'fund'"));
    assert.ok(expenseViewSrc.includes("s.to === 'fund'"));
    assert.ok(notifI18nSrc.includes("notif.fromMemberId === 'fund'"));
  });

  test('TC-UX-ITIN-NO-TOTALS-01: Tab Lịch trình không hiển thị Tổng dự kiến và Đã chi ở thanh tổng quan', () => {
    const itinSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ItineraryView.tsx'), 'utf8');
    assert.ok(!itinSrc.includes('Tổng dự kiến:'));
    assert.ok(!itinSrc.includes('totalTripCost'));
    assert.ok(!itinSrc.includes('formatMoney(totalSpent'));
  });

  test('TC-FIX-LEAFLET-01: InteractiveMapView bảo vệ lifecycle _mapPane và tắt zoomAnimation để tránh lỗi _leaflet_pos', () => {
    const mapSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/InteractiveMapView.tsx'), 'utf8');
    assert.ok(mapSrc.includes('isMapAlive'));
    assert.ok(mapSrc.includes('_mapPane'));
    assert.ok(mapSrc.includes('zoomAnimation: false'));
    assert.ok(mapSrc.includes('fadeAnimation: false'));
    assert.ok(mapSrc.includes('markerZoomAnimation: false'));
    assert.ok(mapSrc.includes('clearTimeout'));
    assert.ok(mapSrc.includes('mapToRemove.stop()'));
  });

  test('TC-REL-17: Chỉ thêm người được mời vào tab Chi tiêu khi đồng ý & thông báo cho các thành viên đang tham gia nếu từ chối', () => {
    // 1. Decline helper builds localized notice & cleans any legacy pending member without touching participants
    const leader = { id: 'm1', uid: 'u1', name: 'An', avatar: '', invitationStatus: 'accepted' as const, contributedAmount: 500000 };
    const legacyPending = { id: 'm2', uid: 'u2', email: 'binh@tripmate.app', name: 'Bình', avatar: '', invitationStatus: 'pending' as const, invitationId: 'inv-99', contributedAmount: 0 };
    const offlineFriend = { id: 'm3', name: 'Chi', avatar: '', invitationStatus: 'offline' as const, contributedAmount: 200000 };

    const result = applyDeclinedInvitationToTripData(
      { members: [leader, legacyPending, offlineFriend], notifications: [] },
      { id: 'u2', displayName: 'Bình Nguyễn', email: 'binh@tripmate.app', phone: '0909123456' },
      'inv-99'
    );

    assert.equal(result.members.length, 2);
    assert.ok(result.members.every((m) => m.uid !== 'u2'));
    assert.equal(result.notifications.length, 1);
    assert.equal(result.declineNotification.actionType, 'invitation_declined');

    const viMsg = formatTripNotificationI18n(result.declineNotification, 'vi');
    const enMsg = formatTripNotificationI18n(result.declineNotification, 'en');
    assert.equal(viMsg.title, 'Thành viên từ chối lời mời tham gia');
    assert.ok(viMsg.message.includes('Bình Nguyễn'));
    assert.equal(enMsg.title, 'Trip Invitation Declined');
    assert.ok(enMsg.message.includes('Bình Nguyễn'));

    // 2. Source checks: NewTripModal, App, ExpenseSplitterView, AuthContext, NotificationsModal
    const newTripSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NewTripModal.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const expSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const authSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const notifModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NotificationsModal.tsx'), 'utf8');

    assert.ok(newTripSrc.includes('pendingRegisteredInvites'));
    assert.ok(appSrc.includes('cleanedInitialMembers'));
    assert.ok(!expSrc.includes("invitationStatus: 'pending'"));
    assert.ok(authSrc.includes('applyDeclinedInvitationToTripData'));
    assert.ok(notifModalSrc.includes('isInviteDeclined'));
  });

  test('TC-UX-EXPENSE-TITLE-01: Lịch sử chi tiêu cho phép tên chi tiêu hiển thị dài gần sát mép ô mới rút gọn dấu ...', () => {
    const expSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    assert.ok(expSrc.includes('min-w-0 w-full'));
    assert.ok(expSrc.includes('min-w-0 flex-1 text-xs sm:text-sm font-semibold tm-text-ink group-hover:tm-text-primary transition-colors truncate'));
  });

  test('TC-UI-THEME-SWITCH-01: Bộ chọn giao diện/background nằm gọn trong Tài khoản (nhấn mới mở chi tiết), đủ 25 màu và không nằm trên Header hay Banner', () => {
    const themeCtxSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/ThemeContext.tsx'), 'utf8');
    const switcherSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ThemeQuickSwitcher.tsx'), 'utf8');
    const navSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Navbar.tsx'), 'utf8');
    const authModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/index.css'), 'utf8');

    assert.ok(themeCtxSrc.includes("DEFAULT_THEME_ID: ThemeId = '13'"));
    assert.ok(themeCtxSrc.includes("STORAGE_KEY = 'tripmate_ui_theme'"));
    assert.ok(themeCtxSrc.includes('ALL_MANAGED_CSS_VARS'));

    // All 25 individual colors from the travel palette guide must exist as selectable themes
    const expected25ColorIds = [
      'color-0077b6', 'color-00b4d8', 'color-ff6b6b', 'color-f8f9fa', 'color-1d3557',
      'color-1a3c40', 'color-d4af37', 'color-c85a32', 'color-faf7f2', 'color-2c2c2c',
      'color-2d6a4f', 'color-74c69d', 'color-e9c46a', 'color-f4f6f0', 'color-1b4332',
      'color-00a896', 'color-6c63ff', 'color-ffd166', 'color-ffffff', 'color-2b2d42',
      'color-0096c7', 'color-90e0ef', 'color-f77f00', 'color-fdfdfd', 'color-03045e',
    ];
    assert.equal(expected25ColorIds.length, 25);
    expected25ColorIds.forEach((cid) => {
      assert.ok(themeCtxSrc.includes(`'${cid}'`), `Missing color theme ${cid} in ThemeContext`);
    });

    // Collapsed by default, reveals scenic themes + 25 individual color buttons only on click
    assert.ok(switcherSrc.includes('useState(false)'));
    assert.ok(switcherSrc.includes('data-testid="account-theme-toggle"'));
    assert.ok(switcherSrc.includes('data-testid="account-theme-details"'));
    assert.ok(switcherSrc.includes("t.group === 'color'"));
    assert.ok(switcherSrc.includes('theme-color-'));
    assert.ok(!switcherSrc.includes('navbar-popover'));
    assert.ok(!switcherSrc.includes('hero-strip'));

    // Removed from <header> and trip banner, placed inside Account (AuthModal & Mobile Account Sheet)
    const headerOnlyMatch = navSrc.match(/<header[\s\S]*?<\/header>/);
    const navHeaderBar = navSrc.split('{/* Mobile Avatar Sheet')[0];
    assert.ok(headerOnlyMatch && !navHeaderBar.includes('<ThemeQuickSwitcher'), 'Header bar must not contain ThemeQuickSwitcher');
    assert.ok(navSrc.includes('<ThemeQuickSwitcher variant="account-accordion" />'));
    assert.ok(authModalSrc.includes('<ThemeQuickSwitcher variant="account-accordion" />'));
    assert.ok(
      authModalSrc.indexOf('<ThemeQuickSwitcher variant="account-accordion" />') <
        authModalSrc.indexOf('modal-lang-vi'),
      'ThemeQuickSwitcher must appear above Language switcher in AuthModal'
    );
    assert.ok(
      navSrc.indexOf('<ThemeQuickSwitcher variant="account-accordion" />') <
        navSrc.indexOf('Ngôn ngữ hiển thị'),
      'ThemeQuickSwitcher must appear above Language switcher in Navbar sheet'
    );
    assert.ok(appSrc.includes('ThemeProvider'));
    assert.ok(!appSrc.includes('ThemeQuickSwitcher'));

    assert.ok(cssSrc.includes(':root[data-theme="13"]') || cssSrc.includes(':root,'));
    assert.ok(cssSrc.includes(':root[data-theme="14"]'));
    assert.ok(cssSrc.includes(':root[data-theme="3"]'));
    assert.ok(cssSrc.includes(':root[data-theme="4"]'));
    assert.ok(cssSrc.includes(':root[data-theme="galaxy"]'));
    assert.ok(cssSrc.includes(':root[data-theme="classic"]'));
    assert.ok(cssSrc.includes('var(--tm-btn-text, #ffffff)'));
    assert.ok(cssSrc.includes('var(--tm-modal-header-text, #ffffff)'));
  });

  test('TC-UX-EXPENSE-NO-SHARELINK-01: Bỏ hoàn toàn Link mời / ShareTripLinkModal trong tab Chi tiêu', () => {
    const expSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    assert.ok(!expSrc.includes('ShareTripLinkModal'));
    assert.ok(!expSrc.includes('showShareLinkModal'));
    assert.ok(!expSrc.includes('Link mời'));
    assert.ok(!expSrc.includes('Mời nhanh bằng đường link chia sẻ'));
  });

  test('TC-UX-VAULT-NO-BANNER-01: Bỏ banner thông báo PIN (Lịch sử bảo mật) khỏi TravelVaultView', () => {
    const vaultSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelVaultView.tsx'), 'utf8');
    assert.ok(!vaultSrc.includes('recentPinNotification'));
    assert.ok(!vaultSrc.includes('Latest PIN Announcement Banner'));
  });

  test('TC-UX-VAULT-IMAGE-01: Mục Vé & Giấy tờ hỗ trợ tải lên, nén an toàn, xem trước và phóng to ảnh vé', () => {
    const typesSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/types.ts'), 'utf8');
    const vaultSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelVaultView.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');

    assert.ok(typesSrc.includes('imageUrl?: string'));
    assert.ok(vaultSrc.includes('vault-ticket-image-input'));
    assert.ok(vaultSrc.includes('handleTicketImageUpload'));
    assert.ok(vaultSrc.includes('compressImage'));
    assert.ok(vaultSrc.includes('validateImageUploadFile'));
    assert.ok(vaultSrc.includes('viewingTicketDoc'));
    assert.ok(appSrc.includes('newDoc.imageUrl'));
  });

  test('TC-CLEAN-NO-DEMO-01: Loại bỏ hoàn toàn tài khoản mẫu sẵn trên giao diện đăng nhập, AuthContext và dữ liệu test/mẫu tự động seed', () => {
    const authScreenSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    const authModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    const authCtxSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const sampleTripsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/data/sampleTrips.ts'), 'utf8');
    const savedPlacesSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/data/savedPlacesData.ts'), 'utf8');

    assert.ok(!authScreenSrc.includes('DEMO_ACCOUNTS'));
    assert.ok(!authScreenSrc.includes('Dùng thử nhanh không cần đăng ký'));
    assert.ok(!authScreenSrc.includes('linhchi@tripmate.app'));
    assert.ok(!authModalSrc.includes('DEMO_USERS'));
    assert.ok(!authModalSrc.includes('Dùng thử nhanh không cần đăng ký'));
    assert.ok(!authModalSrc.includes('linhchi@tripmate.app'));
    assert.ok(!authCtxSrc.includes('DEMO_EMAILS'));
    assert.ok(!authCtxSrc.includes('DEMO_PHONES_BY_EMAIL'));
    assert.ok(!authCtxSrc.includes('mặc định: 123456'));
    assert.ok(authCtxSrc.includes('isLegacyTestOrDemoUserDoc'));
    assert.ok(!appSrc.includes('SAMPLE_TRIPS'));
    assert.ok(!appSrc.includes('INITIAL_SAVED_PLACES'));
    assert.ok(sampleTripsSrc.includes('SAMPLE_TRIPS: Trip[] = []'));
    assert.ok(savedPlacesSrc.includes('initialSavedPlaces: SavedPlace[] = []'));
  });

  test('TC-AUTH-GOOGLE-01: Google Sign-In pre-warm popup desktop, xử lý đầy đủ mã lỗi Firebase, redirect fallback & PWA SW cache', () => {
    const firebaseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/firebase.ts'), 'utf8');
    const authCtxSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const authScreenSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    const authModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');
    const viteSrc = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');

    assert.ok(firebaseSrc.includes('prewarmGoogleAuthPopup'));
    assert.ok(firebaseSrc.includes("prompt: 'select_account'"));
    assert.ok(authCtxSrc.includes('prewarmGoogleAuthPopup()'));
    assert.ok(authCtxSrc.includes('signInWithRedirect'));
    assert.ok(authCtxSrc.includes('getRedirectResult'));
    assert.ok(authCtxSrc.includes('googleAuthError'));
    assert.ok(authCtxSrc.includes('GOOGLE_REDIRECT_PENDING_KEY'));
    assert.ok(authCtxSrc.includes("code === 'auth/unauthorized-domain'"));
    assert.ok(authCtxSrc.includes("code === 'auth/web-storage-unsupported'"));
    assert.ok(authCtxSrc.includes("code === 'auth/operation-not-allowed'"));
    assert.ok(authCtxSrc.includes("code === 'auth/internal-error'"));
    assert.ok(authCtxSrc.includes("code === 'auth/popup-blocked'"));
    assert.ok(authCtxSrc.includes("code === 'auth/popup-closed-by-user'"));
    assert.ok(authScreenSrc.includes('googleAuthError'));
    assert.ok(authScreenSrc.includes('setIsSubmitting(true)'));
    assert.ok(authModalSrc.includes('googleAuthError'));
    assert.ok(authModalSrc.includes('setIsSubmitting(true)'));
    assert.ok(viteSrc.includes('cleanupOutdatedCaches: true'));
    assert.ok(viteSrc.includes('navigateFallbackDenylist'));
  });

  test('TC-PERSIST-PLACES-01: Địa điểm thêm thủ công và bằng AI được lưu bền vững vào localStorage + Firestore saved_places qua các lần reload', () => {
    assert.equal(getUserSavedPlacesCacheKey('u123'), 'tripmate_saved_places_u123');
    assert.equal(getUserSavedPlacesCacheKey(''), null);

    // 1. Sanitization clamps long fields within firestore.rules / firebase-blueprint.json bounds & strips undefined
    const oversizedPlace: SavedPlace = {
      id: 'place-gen-123',
      cityName: 'Đà Lạt '.repeat(40),
      name: 'Quán Cà Phê '.repeat(40),
      category: 'food',
      address: undefined,
      notes: 'Ghi chú '.repeat(500),
      rating: 4.9,
      createdAt: '2026-12-02T00:00:00.000Z',
    };
    const sanitized = sanitizeSavedPlaceForFirestore(oversizedPlace, 'usr_abc');
    assert.equal(sanitized.ownerId, 'usr_abc');
    assert.ok(sanitized.cityName.length <= 150);
    assert.ok(sanitized.name.length <= 200);
    assert.ok((sanitized.notes || '').length <= 2000);
    assert.equal('address' in sanitized, false);

    // 2. Merge preserves pending local places (e.g. reload before server flush) & filters deleted tombstones
    const localPending: SavedPlace = {
      id: 'place-gen-pending',
      ownerId: 'usr_abc',
      cityName: 'Đà Lạt',
      name: 'Tiệm Bánh AI',
      category: 'food',
      rating: 4.9,
      createdAt: '2026-12-02T10:00:00.000Z',
    };
    const remoteDeleted: SavedPlace = {
      id: 'place-deleted-1',
      ownerId: 'usr_abc',
      cityName: 'Đà Lạt',
      name: 'Quán Đã Xóa',
      category: 'food',
      createdAt: '2026-12-01T10:00:00.000Z',
    };
    const remoteKept: SavedPlace = {
      id: 'place-remote-1',
      ownerId: 'usr_abc',
      cityName: 'Nha Trang',
      name: 'Tháp Bà Ponagar',
      category: 'sightseeing',
      createdAt: '2026-12-01T08:00:00.000Z',
    };

    const merged = mergeSavedPlacesWithRemote({
      prevPlaces: [localPending],
      remotePlaces: [remoteDeleted, remoteKept],
      deletedPlaceIds: new Set(['place-deleted-1']),
      pendingSyncIds: new Set(['place-gen-pending']),
    });
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, 'place-gen-pending');
    assert.equal(merged[1].id, 'place-remote-1');

    // 3. App.tsx, firebase-blueprint.json & firestore.rules wiring checks
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const blueprintSrc = fs.readFileSync(path.join(ROOT_DIR, 'firebase-blueprint.json'), 'utf8');
    const rulesSrc = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');

    assert.ok(appSrc.includes('loadCachedSavedPlacesForUser'));
    assert.ok(appSrc.includes('saveCachedSavedPlacesForUser'));
    assert.ok(appSrc.includes('persistSavedPlaceToFirestore'));
    assert.ok(appSrc.includes("collection(db, 'saved_places')"));
    assert.ok(appSrc.includes('pendingTripSyncIdsRef'));
    assert.ok(blueprintSrc.includes('"/saved_places/{placeId}"'));
    assert.ok(rulesSrc.includes('match /saved_places/{placeId}'));
    assert.ok(rulesSrc.includes('isValidSavedPlace'));
  });

  test('TC-AUTH-WEBVIEW-01: Phát hiện trình duyệt nội bộ Facebook Messenger / Zalo / WebView và hướng dẫn mở trình duyệt ngoài', () => {
    const authCtxSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const authScreenSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthScreen.tsx'), 'utf8');
    const authModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AuthModal.tsx'), 'utf8');

    assert.ok(authCtxSrc.includes('detectInAppBrowser'));
    assert.ok(authCtxSrc.includes('FBAN\\/Messenger'));
    assert.ok(authCtxSrc.includes('disallowed_useragent'));
    assert.ok(authScreenSrc.includes('inAppBrowserInfo.isInApp'));
    assert.ok(authScreenSrc.includes('Mở bằng trình duyệt'));
    assert.ok(authModalSrc.includes('inAppBrowserInfo.isInApp'));
  });

  test('TC-PERSIST-RELOAD-01: Giữ nguyên chuyến đi đang mở, tab đang xem và toàn bộ dữ liệu thêm/sửa (địa điểm, lịch trình, chi tiêu, vé) khi reload trang', () => {
    assert.equal(getActiveTripStorageKey('u-99'), 'tripmate_active_trip_u-99');
    assert.equal(getActiveTabStorageKey('u-99'), 'tripmate_active_tab_u-99');
    assert.equal(getActiveTripStorageKey(''), null);

    // 1. Editing a saved place updates timestamp & wins over stale remote snapshot
    const editedLocalPlace: SavedPlace = {
      id: 'place-edit-1',
      ownerId: 'u-99',
      cityName: 'Đà Lạt',
      name: 'Cà Phê Túi Mơ To (Đã sửa)',
      category: 'food',
      rating: 5,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-02T12:00:00.000Z',
    };
    const staleRemotePlace: SavedPlace = {
      id: 'place-edit-1',
      ownerId: 'u-99',
      cityName: 'Đà Lạt',
      name: 'Cà Phê Túi Mơ To (Cũ)',
      category: 'food',
      rating: 4,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-02T09:00:00.000Z',
    };
    const mergedPlaces = mergeSavedPlacesWithRemote({
      prevPlaces: [editedLocalPlace],
      remotePlaces: [staleRemotePlace],
      deletedPlaceIds: new Set(),
      pendingSyncIds: new Set(),
    });
    assert.equal(mergedPlaces.length, 1);
    assert.equal(mergedPlaces[0].name, 'Cà Phê Túi Mơ To (Đã sửa)');

    // 2. Multi-source recovery merges user doc backup + IndexedDB + localStorage cleanly
    const fromUserBackup: SavedPlace = {
      id: 'place-backup-1',
      ownerId: 'u-99',
      cityName: 'Nha Trang',
      name: 'Bãi Dài',
      category: 'sightseeing',
      createdAt: '2026-12-02T08:00:00.000Z',
      updatedAt: '2026-12-02T08:00:00.000Z',
    };
    const recovered = mergeSavedPlaceSources([[editedLocalPlace], [fromUserBackup]], new Set());
    assert.equal(recovered.length, 2);

    // 3. Preserving trip order & keeping newer local trip edits over older remote snapshot
    const localTripA: Trip = {
      id: 'trip-a',
      title: 'Hà Nội',
      destination: 'Hà Nội',
      country: 'Vietnam',
      startDate: '2026-12-10',
      endDate: '2026-12-12',
      coverImage: '',
      budgetTotal: 5000000,
      currency: 'VND',
      members: [],
      days: [],
      expenses: [],
      packingList: [],
      documents: [],
      updatedAt: '2026-12-02T10:00:00.000Z',
    };
    const localTripB: Trip = {
      ...localTripA,
      id: 'trip-b',
      title: 'Đà Lạt (Đã sửa tên)',
      destination: 'Đà Lạt',
      updatedAt: '2026-12-02T14:00:00.000Z',
    };
    const remoteTripB: Trip = {
      ...localTripB,
      title: 'Đà Lạt (Bản cũ)',
      updatedAt: '2026-12-02T11:00:00.000Z',
    };
    const mergedTrips = mergeTripListsPreservingOrder({
      prevTrips: [localTripA, localTripB],
      incomingTrips: [remoteTripB, localTripA],
      deletedTripIds: new Set(),
      pendingTripSyncIds: new Set(),
    });
    assert.deepEqual(
      mergedTrips.map((t) => t.id),
      ['trip-a', 'trip-b']
    );
    assert.equal(mergedTrips[1].title, 'Đà Lạt (Đã sửa tên)');

    // 4. Heavy base64 fallback strips oversized images while keeping trip edits intact
    const bigBase64 = 'data:image/jpeg;base64,' + 'A'.repeat(50000);
    const stripped = stripHeavyImagesForLocalStorageFallback([
      {
        ...localTripB,
        coverImage: bigBase64,
        documents: [
          {
            id: 'doc-1',
            title: 'Vé máy bay',
            docType: 'Flight Ticket',
            codeOrNumber: 'VN123',
            urlOrFilename: bigBase64,
            imageUrl: bigBase64,
          },
        ],
      },
    ]);
    assert.equal(stripped[0].title, 'Đà Lạt (Đã sửa tên)');
    assert.equal(stripped[0].coverImage, '');
    assert.equal(stripped[0].documents[0].codeOrNumber, 'VN123');
    assert.equal(stripped[0].documents[0].imageUrl, '');

    // 5. Verify App.tsx, AuthContext.tsx, and SavedPlacesView.tsx integration
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const authCtxSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const placesViewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');

    assert.ok(appSrc.includes('selectActiveTrip'));
    assert.ok(appSrc.includes('selectActiveTab'));
    assert.ok(appSrc.includes('mirrorSavedPlacesToUserDoc'));
    assert.ok(appSrc.includes('idbGet'));
    assert.ok(appSrc.includes('idbSet'));
    assert.ok(appSrc.includes('mergeTripListsPreservingOrder'));
    assert.ok(authCtxSrc.includes("localStorage.getItem('tripmate_user_profile')"));
    assert.ok(placesViewSrc.includes('prevActiveTripIdRef'));
    assert.ok(!placesViewSrc.includes('Edit3'));
    assert.ok(placesViewSrc.includes('onClick={() => handleOpenEdit(place)}'));
    assert.ok(placesViewSrc.includes('e.stopPropagation()'));
  });

  test('TC-SHARED-PLACES-01: Địa điểm thêm/sửa/xóa bởi 1 thành viên đồng bộ real-time cho các thành viên khác cùng chuyến đi nhưng cách ly với người ngoài', () => {
    const memberA = {
      id: 'user-a',
      displayName: 'Minh Anh',
      email: 'a@example.com',
      avatar: '',
      createdAt: '2026-12-01T00:00:00Z',
    };
    const memberB = {
      id: 'user-b',
      displayName: 'Hoàng Nam',
      email: 'b@example.com',
      avatar: '',
      createdAt: '2026-12-01T00:00:00Z',
    };
    const outsider = {
      id: 'user-c',
      displayName: 'Người ngoài',
      email: 'c@example.com',
      avatar: '',
      createdAt: '2026-12-01T00:00:00Z',
    };

    const placeAddedByA: SavedPlace = sanitizeSavedPlaceForFirestore(
      {
        id: 'place-shared-1',
        ownerId: memberA.id,
        ownerName: memberA.displayName,
        tripId: 'trip-shared-dalat',
        cityName: 'Đà Lạt',
        name: 'Tiệm Cà Phê Hoàng Hôn',
        category: 'food',
        rating: 5,
        createdAt: '2026-12-02T10:00:00.000Z',
        updatedAt: '2026-12-02T10:00:00.000Z',
      },
      memberA.id
    );
    assert.equal(placeAddedByA.tripId, 'trip-shared-dalat');
    assert.equal(placeAddedByA.ownerName, 'Minh Anh');

    const sharedTrip: Trip = {
      id: 'trip-shared-dalat',
      title: 'Đà Lạt Nhóm Bạn',
      destination: 'Đà Lạt',
      country: 'Vietnam',
      startDate: '2026-12-20',
      endDate: '2026-12-23',
      coverImage: '',
      budgetTotal: 8000000,
      currency: 'VND',
      creatorId: memberA.id,
      memberUids: [memberA.id, memberB.id],
      members: [
        { id: 'm1', uid: memberA.id, name: memberA.displayName, avatar: '', invitationStatus: 'accepted' },
        { id: 'm2', uid: memberB.id, name: memberB.displayName, avatar: '', invitationStatus: 'accepted' },
      ],
      days: [],
      expenses: [],
      packingList: [],
      documents: [],
      savedPlaces: [placeAddedByA],
      updatedAt: '2026-12-02T10:00:00.000Z',
    };

    // 1. Member B (who has empty personal savedPlaces) sees Member A's shared place via accessible trips
    const memberBTrips = filterTripsForUser([sharedTrip], memberB);
    assert.equal(memberBTrips.length, 1);
    const memberBPlaces = mergeAccessibleTripSavedPlaces({
      userPlaces: [],
      trips: memberBTrips,
      localDeletedPlaceIds: new Set(),
    });
    assert.equal(memberBPlaces.length, 1);
    assert.equal(memberBPlaces[0].name, 'Tiệm Cà Phê Hoàng Hôn');
    assert.equal(memberBPlaces[0].ownerName, 'Minh Anh');

    // 2. Outsider cannot access sharedTrip, so outsider does NOT see Member A's place
    const outsiderTrips = filterTripsForUser([sharedTrip], outsider);
    assert.equal(outsiderTrips.length, 0);
    const outsiderPlaces = mergeAccessibleTripSavedPlaces({
      userPlaces: [],
      trips: outsiderTrips,
      localDeletedPlaceIds: new Set(),
    });
    assert.equal(outsiderPlaces.length, 0);

    // 3. Member B edits the shared place -> newer updatedAt wins for Member A while preserving creator ownerId
    const editedByB: SavedPlace = {
      ...placeAddedByA,
      name: 'Tiệm Cà Phê Hoàng Hôn (Đã chốt 16h)',
      updatedAt: '2026-12-02T11:30:00.000Z',
    };
    const tripAfterBEdit: Trip = {
      ...sharedTrip,
      savedPlaces: [editedByB],
      updatedAt: '2026-12-02T11:30:00.000Z',
    };
    const memberAPlacesAfterBEdit = mergeAccessibleTripSavedPlaces({
      userPlaces: [placeAddedByA],
      trips: [tripAfterBEdit],
      localDeletedPlaceIds: new Set(),
    });
    assert.equal(memberAPlacesAfterBEdit.length, 1);
    assert.equal(memberAPlacesAfterBEdit[0].name, 'Tiệm Cà Phê Hoàng Hôn (Đã chốt 16h)');
    assert.equal(memberAPlacesAfterBEdit[0].ownerId, memberA.id);

    // 4. Member B deletes the shared place -> trip.deletedPlaceIds hides it even from Member A's local userPlaces
    const tripAfterBDelete: Trip = {
      ...tripAfterBEdit,
      savedPlaces: [],
      deletedPlaceIds: [placeAddedByA.id],
      updatedAt: '2026-12-02T12:00:00.000Z',
    };
    const memberAPlacesAfterBDelete = mergeAccessibleTripSavedPlaces({
      userPlaces: [placeAddedByA],
      trips: [tripAfterBDelete],
      localDeletedPlaceIds: new Set(),
    });
    assert.equal(memberAPlacesAfterBDelete.length, 0);

    // 5. Verify wiring in App.tsx, SavedPlacesView.tsx, firebase-blueprint.json & firestore.rules
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const placesViewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');
    const blueprintSrc = fs.readFileSync(path.join(ROOT_DIR, 'firebase-blueprint.json'), 'utf8');
    const rulesSrc = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');

    assert.ok(appSrc.includes('mergeAccessibleTripSavedPlaces'));
    assert.ok(appSrc.includes('effectiveSavedPlaces'));
    assert.ok(appSrc.includes('deletedPlaceIds: nextDeleted'));
    assert.ok(placesViewSrc.includes('place.ownerName'));
    assert.ok(placesViewSrc.includes('Link'));
    assert.ok(!placesViewSrc.includes('Nguồn giới thiệu'));
    assert.ok(blueprintSrc.includes('"savedPlaces": { "type": "array" }'));
    assert.ok(blueprintSrc.includes('"deletedPlaceIds": { "type": "array" }'));
    assert.ok(rulesSrc.includes("('tripId' in data)"));
    assert.ok(rulesSrc.includes("('ownerName' in data)"));
  });

  test('TC-AI-PLACE-CREATOR-01: Địa điểm do AI tạo lưu và hiển thị người tạo là AI nhưng vẫn giữ nguyên ownerId người dùng', () => {
    const aiPlace = sanitizeSavedPlaceForFirestore(
      {
        id: 'place-gen-1700000-0',
        ownerId: 'user-a',
        ownerName: 'AI',
        tripId: 'trip-ai-dalat',
        cityName: 'Đà Lạt',
        name: 'Đồi Chè Cầu Đất & Tuabin gió',
        category: 'sightseeing',
        rating: 4.8,
        source: 'AI đề xuất sao cao',
        createdAt: '2026-12-03T10:00:00.000Z',
        updatedAt: '2026-12-03T10:00:00.000Z',
      },
      'user-a'
    );
    assert.equal(aiPlace.ownerId, 'user-a');
    assert.equal(aiPlace.ownerName, 'AI');

    const manualPlace = sanitizeSavedPlaceForFirestore(
      {
        id: 'place-1700001',
        ownerId: 'user-a',
        ownerName: 'Minh Anh',
        tripId: 'trip-ai-dalat',
        cityName: 'Đà Lạt',
        name: 'Quán Quen Thủ Công',
        category: 'food',
        rating: 5,
        createdAt: '2026-12-03T10:05:00.000Z',
        updatedAt: '2026-12-03T10:05:00.000Z',
      },
      'user-a'
    );
    assert.equal(manualPlace.ownerName, 'Minh Anh');

    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const aiModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    const placesViewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');

    const applyMatch = appSrc.match(/id:\s*`place-gen-\$\{baseTs\}-\$\{idx\}`[\s\S]{0,220}ownerName:\s*'AI'/);
    assert.ok(applyMatch, 'handleApplyGeneratedItinerary must assign ownerName: AI');
    assert.ok(aiModalSrc.includes("ownerName: 'AI'"));
    assert.ok(placesViewSrc.includes("place.ownerName === 'AI'"));
    assert.ok(placesViewSrc.includes("^(place-gen|p-auto|p-saved)-"));
  });

  test('TC-BUGFIX-AUDIT-01: Sửa lỗi timezone YYYY-MM-DD, XSS bản đồ Leaflet, rules users ESLint, dọn timer/StrictMode và đồng bộ theme modal', () => {
    // 1. Date parsing of bare YYYY-MM-DD strings must stay on exact calendar date even in UTC-08:00
    const parsed = parseLocalDateInput('2026-12-20');
    assert.equal(parsed.getFullYear(), 2026);
    assert.equal(parsed.getMonth(), 11);
    assert.equal(parsed.getDate(), 20);
    assert.equal(getLocalDateString('2026-12-20'), '2026-12-20');
    assert.equal(getLocalDateString('2026-01-01'), '2026-01-01');

    // Verify all trip date callers use parseLocalDateInput
    ['src/components/NewTripModal.tsx', 'src/components/EditTripModal.tsx', 'src/components/ItineraryView.tsx', 'src/App.tsx'].forEach((rel) => {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.ok(content.includes('parseLocalDateInput('), `${rel} must use parseLocalDateInput`);
    });

    // 2. Leaflet InteractiveMapView HTML escaping against XSS in marker icons and popups
    const mapSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/InteractiveMapView.tsx'), 'utf8');
    assert.ok(mapSrc.includes('function escapeHtml('));
    assert.ok(mapSrc.includes('${escapeHtml(act.title)}'));
    assert.ok(mapSrc.includes('${escapeHtml(act.locationName)}'));
    assert.ok(mapSrc.includes('${escapeHtml(userLocation.label)}'));
    assert.ok(mapSrc.includes('${escapeHtml(gmapsDirectFromMeLink)}'));

    // 3. Firestore rules users collection avoids open read warning and handles legacy missing id
    const rulesSrc = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
    assert.ok(!rulesSrc.includes('allow read: if true;'), 'users collection must not use open allow read: if true;');
    assert.ok(rulesSrc.includes('allow get: if isValidId(userId);'));
    assert.ok(rulesSrc.includes('allow list: if resource.data.email is string || request.auth != null;'));
    assert.ok(rulesSrc.includes("(!('id' in existing()) || incoming().id == existing().id)"));

    // 4. App.tsx & AIItineraryModal timer cleanup & StrictMode purity
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('appNoticeTimerRef'));
    assert.ok(appSrc.includes('invitationToastTimerRef'));
    assert.ok(appSrc.includes('onlineToastTimerRef'));
    assert.ok(!appSrc.includes('setTrips((prevTrips) => {'), 'App.tsx must not perform Firestore/cache side effects inside setTrips updaters');

    const aiModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    assert.ok(aiModalSrc.includes('if (deadlineTimeoutId !== null) clearTimeout(deadlineTimeoutId);'));

    // 5. All remaining modals use theme tokens instead of hardcoded bg-teal-600 text-white headers
    const themedModalFiles = [
      'src/components/ReceiptScannerModal.tsx',
      'src/components/InvitationsModal.tsx',
      'src/components/JoinTripByLinkModal.tsx',
      'src/components/ShareTripLinkModal.tsx',
      'src/components/SpentBreakdownModal.tsx',
      'src/components/CategorySettingsModal.tsx',
      'src/components/PackingCategorySettingsModal.tsx',
      'src/components/SavedPlacesView.tsx',
      'src/components/TravelVaultView.tsx',
      'src/components/ExpenseSplitterView.tsx',
    ];
    themedModalFiles.forEach((rel) => {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.ok(content.includes('tm-modal-header'), `${rel} should use tm-modal-header`);
      assert.ok(!content.includes('bg-teal-600 text-white flex items-center justify-between'), `${rel} should not keep hardcoded bg-teal-600 header`);
    });
  });

  test('TC-PLACES-DUPLICATE-ADDRESS-01: Kiểm tra trùng địa chỉ trong hệ thống khi thêm/sửa địa điểm và chặn lưu với thông báo lỗi', async () => {
    const persistenceMod = await import('../src/utils/savedPlacesPersistence.ts');
    const { normalizeAddressForDuplicateCheck, findDuplicatePlaceByAddress } = persistenceMod;

    // 1. Address normalization (Vietnamese diacritics, street prefixes, ward abbreviations, punctuation)
    assert.equal(
      normalizeAddressForDuplicateCheck('Số 12 Đường Trần Hưng Đạo, P. 3, TP. Đà Lạt'),
      normalizeAddressForDuplicateCheck('12 Tran Hung Dao, Phuong 3, Da Lat')
    );
    assert.equal(normalizeAddressForDuplicateCheck('   '), '');

    const existingPlaces = [
      {
        id: 'sp-1',
        ownerId: 'user-1',
        cityName: 'Đà Lạt',
        name: 'Tiệm bánh Cối Xay Gió',
        category: 'food' as const,
        address: '1A Hòa Bình, P.1, Đà Lạt',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'sp-2',
        ownerId: 'user-2',
        cityName: 'Huế',
        name: 'Cà phê Muối',
        category: 'food' as const,
        address: '10 Nguyễn Lương Bằng',
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ];

    // 2. Same address in different casing/punctuation/no accents -> blocked as duplicate
    const dup1 = findDuplicatePlaceByAddress(
      { address: '1a hoa binh, phuong 1, da lat', cityName: 'Đà Lạt' },
      existingPlaces
    );
    assert.equal(dup1?.id, 'sp-1');

    // 3. Same address without repeating cityName when cityName matches -> blocked as duplicate
    const dup2 = findDuplicatePlaceByAddress(
      { address: '1A Hòa Bình, P.1', cityName: 'Đà Lạt' },
      existingPlaces
    );
    assert.equal(dup2?.id, 'sp-1');

    // 4. Same street number+name in a different city -> allowed (no cross-city false positive)
    const crossCity = findDuplicatePlaceByAddress(
      { address: '10 Nguyễn Lương Bằng', cityName: 'Đà Nẵng' },
      existingPlaces
    );
    assert.equal(crossCity, null);

    // 5. Editing the same place ID does not self-collide, while colliding with another place is blocked
    assert.equal(
      findDuplicatePlaceByAddress(
        { address: '1A Hòa Bình, P.1, Đà Lạt', cityName: 'Đà Lạt' },
        existingPlaces,
        'sp-1'
      ),
      null
    );
    assert.equal(
      findDuplicatePlaceByAddress(
        { address: '1A Hòa Bình, P.1, Đà Lạt', cityName: 'Đà Lạt' },
        existingPlaces,
        'sp-2'
      )?.id,
      'sp-1'
    );

    // 6. Empty address does not false-trigger duplicate address check
    assert.equal(
      findDuplicatePlaceByAddress({ address: '', cityName: 'Đà Lạt' }, existingPlaces),
      null
    );

    // 7. Verify SavedPlacesView.tsx & App.tsx check Firestore saved_places + local places and block saving
    const placesViewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');

    assert.ok(placesViewSrc.includes('findDuplicatePlaceByAddress'));
    assert.ok(placesViewSrc.includes("collection(db, 'saved_places')"));
    assert.ok(placesViewSrc.includes('data-testid="place-form-error"'));
    assert.ok(placesViewSrc.includes('isSavingPlace'));
    assert.ok(appSrc.includes('findDuplicatePlaceByAddress('));
  });

  test('TC-UX-MOBILE-BOTTOM-NAV-OPAQUE-01: Mobile bottom menu nền đặc không lộ link/nội dung phía dưới trên mobile', () => {
    const tabBarSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SwipeableTabBar.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/index.css'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const expSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const placesSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');

    // Bottom nav must be edge-to-edge solid opaque without rounded corner cutouts or translucent blur bleed-through
    assert.ok(tabBarSrc.includes('fixed bottom-0 left-0 right-0 z-40 tm-bottom-nav pb-[env(safe-area-inset-bottom)]'));
    assert.ok(!tabBarSrc.includes('rounded-t-[26px]'));
    assert.ok(!tabBarSrc.includes('tm-bottom-nav backdrop-blur-md'));
    assert.ok(cssSrc.includes('.tm-bottom-nav {\n  background-color: var(--tm-surface);'));

    // Main content, filter popover, and toasts maintain clear vertical/z-index separation above bottom nav on mobile
    assert.ok(appSrc.includes('pb-[calc(5.25rem+env(safe-area-inset-bottom))]'));
    assert.ok(!expSrc.includes('fixed bottom-6 left-1/2'));
    assert.ok(expSrc.includes('fixed bottom-24 sm:bottom-6 left-1/2'));
    assert.ok(placesSrc.includes('fixed inset-x-3 bottom-24 sm:inset-x-auto sm:bottom-auto sm:absolute sm:right-0 sm:top-full sm:mt-1.5 sm:w-80 tm-card rounded-2xl shadow-2xl z-50'));
  });

  test('TC-AI-NO-EXISTING-PLACES-01: Khi AI tạo địa điểm không được sinh trùng các địa điểm đã có sẵn trong hệ thống', async () => {
    const persistenceMod = await import('../src/utils/savedPlacesPersistence.ts');
    const {
      isDuplicateSystemPlace,
      filterOutExistingSystemPlaces,
      hasSpecificStreetAddress,
    } = persistenceMod;

    const systemPlaces = [
      {
        id: 'sys-1',
        name: 'Quán Lẩu gà lá é Tao Ngộ',
        cityName: 'Đà Lạt',
        address: 'Số 5 Đường 3 Tháng 4, Phường 3, Đà Lạt',
      },
      {
        id: 'sys-2',
        name: 'Đồi Chè Cầu Đất & Tuabin gió',
        cityName: 'Đà Lạt',
        address: 'Thôn Cầu Đất, Xã Xuân Trường, Đà Lạt',
      },
      {
        id: 'sys-3',
        name: 'Cà phê view đẹp ngắm hoàng hôn tại Đà Lạt',
        cityName: 'Đà Lạt',
        address: 'Đà Lạt',
      },
    ];

    // 1. Generic city-only address must NOT count as a specific street address collision for unrelated places
    assert.equal(hasSpecificStreetAddress('Đà Lạt', 'Đà Lạt'), false);
    assert.equal(hasSpecificStreetAddress('Số 5 Đường 3 Tháng 4, Phường 3, Đà Lạt', 'Đà Lạt'), true);
    assert.equal(
      isDuplicateSystemPlace(
        { name: 'Quảng trường Lâm Viên', address: 'Đà Lạt', cityName: 'Đà Lạt' },
        systemPlaces
      ),
      false
    );

    // 2. Same address with different wording / accents / name -> blocked
    assert.equal(
      isDuplicateSystemPlace(
        { name: 'Nhà hàng Lẩu Gà Đặc Sản', address: '5 Duong 3 Thang 4, P.3, Da Lat', cityName: 'Đà Lạt' },
        systemPlaces
      ),
      true
    );

    // 3. Same or similar name in compatible city -> blocked
    assert.equal(
      isDuplicateSystemPlace(
        { name: 'Lẩu gà lá é Tao Ngộ', address: 'Đà Lạt', cityName: 'Đà Lạt' },
        systemPlaces
      ),
      true
    );

    // 4. Batch filtering removes existing system places & internal duplicates while keeping brand-new places
    const filteredGenerated = filterOutExistingSystemPlaces(
      [
        { name: 'Quán Lẩu gà lá é Tao Ngộ', address: '5 Đường 3 Tháng 4, P.3, Đà Lạt', cityName: 'Đà Lạt' },
        { name: 'Cà phê Túi Mơ To', address: 'Hẻm 31 Sào Nam, Phường 11, Đà Lạt', cityName: 'Đà Lạt' },
        { name: 'Tiệm cà phê Túi Mơ To', address: '31 Sào Nam, P.11, Đà Lạt', cityName: 'Đà Lạt' },
        { name: 'Hồ Tuyền Lâm & Thiền Viện Trúc Lâm', address: 'Phường 3, Đà Lạt', cityName: 'Đà Lạt' },
      ],
      systemPlaces
    );
    assert.equal(filteredGenerated.length, 2);
    assert.equal(filteredGenerated[0].name, 'Cà phê Túi Mơ To');
    assert.equal(filteredGenerated[1].name, 'Hồ Tuyền Lâm & Thiền Viện Trúc Lâm');

    // 5. normalizeAndEnforceAiDays excludes system-existing places from auto-generated AI activities
    const aiDaysWithSystemDupes = [
      {
        dayNumber: 1,
        title: 'Ngày 1: Trung tâm',
        summary: '',
        activities: [
          {
            time: '08:30 AM',
            title: 'Quán Lẩu gà lá é Tao Ngộ',
            locationName: '5 Đường 3 Tháng 4, P.3, Đà Lạt',
            category: 'food',
            estimatedCost: 250000,
            rating: 4.8,
            notes: 'Trùng địa điểm hệ thống',
          },
          {
            time: '12:00 PM',
            title: 'Quán ăn địa phương mới',
            locationName: 'Số 5 Đường 3 Tháng 4, Phường 3, Đà Lạt',
            category: 'food',
            estimatedCost: 150000,
            rating: 4.8,
            notes: 'Trùng địa chỉ hệ thống',
          },
          {
            time: '03:00 PM',
            title: 'Hồ Tuyền Lâm & Rừng Thông',
            locationName: 'Khu du lịch Hồ Tuyền Lâm, Đà Lạt',
            category: 'sightseeing',
            estimatedCost: 50000,
            rating: 4.9,
            notes: 'Địa điểm mới hoàn toàn',
          },
        ],
      },
    ];
    const normalized = normalizeAndEnforceAiDays({
      aiDays: aiDaysWithSystemDupes,
      destination: 'Đà Lạt',
      durationDays: 1,
      currency: 'VND',
      budgetAmount: 2000000,
      language: 'vi',
      savedPlaces: [],
      excludedSystemPlaces: systemPlaces,
    });
    assert.equal(normalized.days.length, 1);
    assert.ok(normalized.days[0].activities.length >= 3);
    for (const act of normalized.days[0].activities) {
      assert.equal(
        isDuplicateSystemPlace(
          { name: act.title, address: act.locationName, cityName: 'Đà Lạt' },
          systemPlaces
        ),
        false,
        `AI generated activity "${act.title}" (${act.locationName}) must not match existing system place`
      );
    }

    // 6. mergeSavedAndGeneratedIntoDays fallback excludes system places from extraCandidates & reserve
    const pool = buildFullDayCandidatePool({
      destination: 'Đà Lạt',
      durationDays: 2,
      currency: 'VND',
      language: 'vi',
    });
    const mergedFallback = mergeSavedAndGeneratedIntoDays({
      destination: 'Đà Lạt',
      durationDays: 2,
      currency: 'VND',
      budgetAmount: 3000000,
      language: 'vi',
      savedPlaces: [],
      extraCandidates: pool,
      excludedSystemPlaces: systemPlaces,
    });
    for (const day of mergedFallback.days) {
      assert.ok(day.activities.length >= 3);
      for (const act of day.activities) {
        assert.equal(
          isDuplicateSystemPlace(
            { name: act.title, address: act.locationName, cityName: 'Đà Lạt' },
            systemPlaces
          ),
          false,
          `Fallback activity "${act.title}" must not match existing system place`
        );
      }
    }

    // 7. Wire-up verification across AIItineraryModal.tsx, server.ts, and App.tsx
    const aiModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/AIItineraryModal.tsx'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');

    assert.ok(aiModalSrc.includes("query(collection(db, 'saved_places'), limit(500))"));
    assert.ok(aiModalSrc.includes('excludedSystemPlaces: combinedSystemPlaces'));
    assert.ok(aiModalSrc.includes('filterOutExistingSystemPlaces'));
    assert.ok(serverSrc.includes('MANDATORY SYSTEM EXCLUSION LIST'));
    assert.ok(serverSrc.includes('excludedSystemPlaces: combinedSystemPlaces'));
    assert.ok(appSrc.includes('isDuplicateSystemPlace(candidateCheck, effectiveSavedPlacesRef.current)'));
  });

  test('TC-DB-HARD-DELETE-01: Dữ liệu bị xóa được xóa thẳng trên Firestore (không dùng merge: true giữ field cũ, dọn invitations/places mồ côi & xóa thông báo)', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const authSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AuthContext.tsx'), 'utf8');
    const notifSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/NotificationsModal.tsx'), 'utf8');

    // 1. No stale `{ merge: true }` on full-document trip / saved_place overwrites in App.tsx
    assert.equal(appSrc.includes('{ merge: true }'), false);

    // 2. mirrorSavedPlacesToUserDoc deletes field from users/{uid} when list is empty
    assert.ok(appSrc.includes('sanitizedList.length > 0 ? sanitizedList : deleteField()'));

    // 3. confirmDeleteActiveTrip deletes orphaned invitations & trip-generated saved_places
    assert.ok(appSrc.includes("query(collection(db, 'invitations'), where('tripId', '==', targetId), limit(200))"));
    assert.ok(appSrc.includes("query(collection(db, 'saved_places'), where('tripId', '==', targetId), limit(500))"));
    assert.ok(appSrc.includes("placeDoc.id.startsWith('place-gen-')"));
    assert.ok(appSrc.includes('updateDoc(placeDoc.ref, { tripId: deleteField() })'));

    // 4. handleDeleteSavedPlace awaits direct deleteDoc & avoids tombstone bloat on solo trips
    assert.ok(appSrc.includes("await deleteDoc(doc(db, 'saved_places', id))"));
    assert.ok(appSrc.includes('deletedPlaceIds: isSharedTrip ? nextDeleted : undefined'));

    // 5. AuthContext & NotificationsModal delete declined invitations, user_notifications, and trip notifications from Firestore
    assert.ok(authSrc.includes('deleteUserNotifications'));
    assert.ok(authSrc.includes('deleteInvitations'));
    assert.ok(authSrc.includes("deleteDoc(doc(db, 'user_notifications', nid))"));
    assert.ok(authSrc.includes("deleteDoc(doc(db, 'invitations', invId))"));
    assert.ok(authSrc.includes('await deleteDoc(invRef);'));
    assert.ok(authSrc.includes('invitationsBySource'));
    assert.ok(authSrc.includes('notifBySource'));
    assert.ok(notifSrc.includes('handleDeleteSingleItem'));
    assert.ok(notifSrc.includes('handleClearReadItems'));
    assert.ok(notifSrc.includes('deleteUserNotifications'));
    assert.ok(notifSrc.includes('deleteInvitations'));
  });

  test('TC-PLACES-PDF-01: Xuất PDF Nhật ký Pastel cô đọng (14-24 địa điểm/trang) đúng danh sách sau filter & xem trước A4', () => {
    const samplePlaces = Array.from({ length: 24 }, (_, idx) => ({
      id: idx % 3 === 0 ? `place-gen-${idx + 1}` : `sp-user-${idx + 1}`,
      ownerId: 'u1',
      ownerName: idx % 3 === 0 ? 'AI' : 'Minh Anh',
      cityName: idx % 2 === 0 ? 'Đà Lạt' : 'Nha Trang',
      name: `Địa điểm du lịch số ${idx + 1}`,
      category: idx % 2 === 0 ? 'food' : 'sightseeing',
      address: `${idx + 1} Đường Trần Phú`,
      estimatedCost: 120000,
      currency: 'VND',
      rating: 5,
      notes: 'Không gian dễ thương, đồ ăn ngon.',
      createdAt: '2026-12-17T00:00:00.000Z',
    }));

    // 1. High-density compact mode packs 14-18 items on page 1 (for 24 items -> 2 pages, never 4/page)
    const compactPages = paginateSavedPlacesForPdf(samplePlaces, {
      density: 'compact',
      showNotes: true,
      showLinks: true,
    });
    assert.ok(compactPages.length === 2, `Expected 2 pages for 24 items in compact mode, got ${compactPages.length}`);
    assert.ok(compactPages[0].length >= 12 && compactPages[0].length <= 16);
    assert.equal(compactPages.flat().length, 24);

    // 2. Ultra-compact packs >= 20 items on page 1 (for 24 items -> 2 pages, page 1 >= 20)
    const ultraPages = paginateSavedPlacesForPdf(samplePlaces, {
      density: 'ultra-compact',
      showNotes: false,
      showLinks: false,
    });
    assert.ok(ultraPages[0].length >= 20, `Expected >=20 items on page 1 in ultra-compact, got ${ultraPages[0].length}`);
    assert.equal(ultraPages.flat().length, 24);

    // 3. Filter summary reflects ALL vs filtered state accurately
    const allSummary = buildSavedPlacesFilterSummary(
      { searchQuery: '', selectedCity: 'all', selectedCategory: 'all', selectedRating: 'all' },
      24,
      24,
      true
    );
    assert.equal(allSummary, 'Tất cả địa điểm (24)');

    const filteredSummary = buildSavedPlacesFilterSummary(
      { searchQuery: 'lẩu', selectedCity: 'Đà Lạt', selectedCategory: 'food', selectedRating: 5 },
      3,
      24,
      true
    );
    assert.ok(filteredSummary.includes('Tìm: "lẩu"'));
    assert.ok(filteredSummary.includes('Thành phố: Đà Lạt'));
    assert.ok(filteredSummary.includes('Danh mục: Ăn uống'));
    assert.ok(filteredSummary.includes('Đánh giá: 5 sao'));
    assert.ok(filteredSummary.includes('(3/24 địa điểm)'));

    // 4. Soft modern anime pastel styles & clean PDF filename
    assert.equal(getCategoryPastelStyle('food').bgClass, 'bg-[#FFF3EE]');
    assert.equal(getCategoryPastelStyle('sightseeing').bgClass, 'bg-[#EDF5FE]');
    assert.equal(
      buildSavedPlacesPdfFilename('Đà Lạt', {
        searchQuery: '',
        selectedCity: 'Đà Lạt',
        selectedCategory: 'food',
        selectedRating: 'all',
      }),
      'Nhat_Ky_Dia_Diem_Da_Lat_food.pdf'
    );

    // 5. SavedPlacesView & SavedPlacesPdfModal wiring (strictly exports filteredPlaces)
    const placesViewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');
    const pdfModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesPdfModal.tsx'), 'utf8');

    assert.ok(placesViewSrc.includes('places={filteredPlaces}'));
    assert.ok(placesViewSrc.includes('disabled={filteredPlaces.length === 0}'));
    assert.ok(placesViewSrc.includes("<span>{isVi ? 'Xuất PDF' : 'Export PDF'}</span>"));
    assert.equal(placesViewSrc.includes("<span>{isVi ? 'Bộ lọc' : 'Filters'}</span>"), false);
    assert.ok(pdfModalSrc.includes("import('jspdf')"));
    assert.ok(pdfModalSrc.includes("import('html2canvas-pro')"));
    assert.ok(pdfModalSrc.includes('`Xuất file "${tabTitle}"`'));
    assert.ok(pdfModalSrc.includes("density: 'ultra-compact'"));
    assert.equal(pdfModalSrc.includes('Mật độ trang:'), false);
    assert.equal(pdfModalSrc.includes('In trang A4'), false);
    assert.ok(pdfModalSrc.includes("<span>{isVi ? 'Tải PDF' : 'Download PDF'}</span>"));
    assert.equal(pdfModalSrc.includes('Tải PDF ngay'), false);
    assert.ok(pdfModalSrc.includes('var(--tm-canvas)'));
    assert.ok(pdfModalSrc.includes('var(--tm-primary-soft)'));
  });

  test('TC-RECEIPT-RETRY-01: Quét hóa đơn lỗi hiển thị Chụp lại (nếu chụp ảnh) hoặc Upfile lại (nếu chọn file)', () => {
    const receiptSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ReceiptScannerModal.tsx'), 'utf8');
    const itinSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ItineraryView.tsx'), 'utf8');

    assert.ok(receiptSrc.includes("useState<'camera' | 'file' | null>(null)"));
    assert.ok(receiptSrc.includes("handleFileChange(e, 'file')"));
    assert.ok(receiptSrc.includes("handleFileChange(e, 'camera')"));
    assert.ok(receiptSrc.includes('handleRetrySameSource'));
    assert.ok(receiptSrc.includes("isVi ? 'Chụp lại' : 'Retake photo'"));
    assert.ok(receiptSrc.includes("isVi ? 'Upfile lại' : 'Re-upload file'"));

    assert.ok(itinSrc.includes('activityScanError'));
    assert.ok(itinSrc.includes('activityReceiptSource'));
    assert.ok(itinSrc.includes("handleItineraryReceiptUpload(file, 'camera')"));
    assert.ok(itinSrc.includes("handleItineraryReceiptUpload(file, 'file')"));
    assert.ok(itinSrc.includes("isVi ? 'Chụp lại' : 'Retake photo'"));
    assert.ok(itinSrc.includes("isVi ? 'Upfile lại' : 'Re-upload file'"));
  });

  test('TC-POPUP-CLOSE-TOP-RIGHT-01: Tất cả popup đều có nút X đóng nằm trên cùng bên phải', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    const pdfSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesPdfModal.tsx'), 'utf8');
    const handbookSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelHandbookModal.tsx'), 'utf8');
    const expenseSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ExpenseSplitterView.tsx'), 'utf8');
    const itinSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/ItineraryView.tsx'), 'utf8');
    const placesSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/SavedPlacesView.tsx'), 'utf8');
    const packingSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/PackingListView.tsx'), 'utf8');
    const vaultSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/TravelVaultView.tsx'), 'utf8');

    // Top-right non-wrapping headers on printable/export modals
    assert.ok(pdfSrc.includes('tm-modal-header flex items-center justify-between gap-2.5 shrink-0'));
    assert.equal(pdfSrc.includes('tm-modal-header flex flex-wrap'), false);
    assert.ok(handbookSrc.includes('tm-modal-header text-white flex items-start sm:items-center justify-between gap-2.5 shrink-0'));
    assert.ok(expenseSrc.includes('tm-modal-header flex items-start sm:items-center justify-between gap-2.5 shrink-0 print:hidden'));

    // Every confirmation popup includes top-right absolute close button
    assert.ok(appSrc.includes('onClick={() => {\n                setIsDeleteTripConfirmOpen(false);'));
    assert.ok(placesSrc.includes('onClick={() => setPlaceToDelete(null)}\n              aria-label={isVi ? \'Đóng\' : \'Close\'}\n              className="absolute top-3.5 right-3.5'));
    assert.ok(packingSrc.includes('onClick={() => setItemToDelete(null)}\n              aria-label={isVi ? \'Đóng\' : \'Close\'}\n              className="absolute top-3 right-3'));
    assert.ok(vaultSrc.includes('onClick={() => setDocToDelete(null)}\n              aria-label={isVi ? \'Đóng\' : \'Close\'}\n              className="absolute top-3 right-3'));
    assert.ok(expenseSrc.includes('onClick={() => setMemberToDelete(null)}\n              aria-label={isVi ? \'Đóng\' : \'Close\'}\n              className="absolute top-3.5 right-3.5'));
    assert.ok(expenseSrc.includes('onClick={() => setExpenseToDelete(null)}\n              aria-label={isVi ? \'Đóng\' : \'Close\'}\n              className="absolute top-3.5 right-3.5'));
    assert.ok(itinSrc.includes('onClick={() => setActivityToDelete(null)}\n              aria-label={isVi ? \'Đóng\' : \'Close\'}\n              className="absolute top-3.5 right-3.5'));
    assert.ok(itinSrc.includes('onClick={() => setUncompleteTarget(null)}\n              aria-label={isVi ? \'Đóng\' : \'Close\'}\n              className="absolute top-3.5 right-3.5'));
  });

  test('TC-MAP-COMPARE-01: Tab Bản đồ cho chọn bất kỳ số lượng địa điểm, xếp hạng gần → xa từ vị trí hiện tại và chỉ rõ điểm gần nhất (không gán chữ A/B/C)', () => {
    const origin = { lat: 11.9404, lng: 108.4583 }; // Trung tâm Đà Lạt
    const selected = [
      { id: 'p1', title: 'Chợ Đà Lạt', lat: 11.9424, lng: 108.4383 },
      { id: 'p2', title: 'Quảng trường Lâm Viên', lat: 11.9406, lng: 108.4488 }, // #2 (~1.26km)
      { id: 'p3', title: 'Hồ Tuyền Lâm', lat: 11.8942, lng: 108.4301 }, // #5 Farthest
      { id: 'p4', title: 'Ga Đà Lạt', lat: 11.9421, lng: 108.4535 }, // #1 Nearest (~0.68km)
      { id: 'p5', title: 'Thiền Viện Trúc Lâm', lat: 11.9035, lng: 108.4352 }, // #4
    ];

    const summary = buildDistanceComparisonSummary(origin, selected);
    assert.equal(summary.items.length, 5);
    assert.equal(summary.itemsSortedByNearest.length, 5);
    assert.deepEqual(
      summary.itemsSortedByNearest.map((i) => i.title),
      ['Ga Đà Lạt', 'Quảng trường Lâm Viên', 'Chợ Đà Lạt', 'Thiền Viện Trúc Lâm', 'Hồ Tuyền Lâm']
    );
    assert.deepEqual(
      summary.itemsSortedByNearest.map((i) => i.rankNearest),
      [1, 2, 3, 4, 5]
    );
    assert.equal(summary.nearestItem?.title, 'Ga Đà Lạt');
    assert.equal(summary.nearestItem?.rankNearest, 1);
    assert.equal(summary.nearestItem?.deltaFromNearestKm, 0);
    assert.equal(summary.secondNearestItem?.title, 'Quảng trường Lâm Viên');
    assert.ok((summary.secondNearestItem?.deltaFromNearestKm ?? 0) > 0);
    assert.equal(summary.farthestItem?.title, 'Hồ Tuyền Lâm');
    assert.equal(summary.farthestItem?.percentOfMax, 100);
    assert.equal(summary.legs.length, 4);
    assert.equal(summary.legs[0].fromTitle, 'Ga Đà Lạt');
    assert.equal(summary.legs[0].toTitle, 'Quảng trường Lâm Viên');
    assert.equal(summary.legs[0].fromRank, 1);
    assert.equal(summary.legs[0].toRank, 2);
    assert.ok(summary.legsChainKm > 0);
    assert.ok(formatDistance(calculateDistanceKm(origin.lat, origin.lng, selected[3].lat, selected[3].lng)).endsWith('m'));

    const mapSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/InteractiveMapView.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
    assert.ok(mapSrc.includes("sortMode === 'compare'"));
    assert.ok(mapSrc.includes('buildDistanceComparisonSummary'));
    assert.ok(mapSrc.includes('comparableCatalog'));
    assert.ok(mapSrc.includes('filteredCompareCatalog'));
    assert.ok(mapSrc.includes('compareSearchQuery'));
    assert.ok(mapSrc.includes('isComparePickerOpen'));
    assert.ok(mapSrc.includes('Vị trí hiện tại của thiết bị (GPS)'));
    assert.ok(mapSrc.includes('Gần vị trí bạn nhất'));
    assert.ok(mapSrc.includes("isVi ? 'So sánh' : 'Compare'"));
    assert.ok(mapSrc.includes('toggleComparePlace'));
    assert.equal(mapSrc.includes('getComparisonLetter'), false);
    assert.equal(mapSrc.includes('So sánh A·B·C'), false);
    assert.equal(
      mapSrc.includes('Tích chọn các địa điểm bên dưới (hoặc chạm ghim trên bản đồ) để so sánh khoảng cách và tìm điểm gần vị trí của bạn nhất.'),
      false
    );
    assert.ok(appSrc.includes('<InteractiveMapView trip={activeTrip} savedPlaces={effectiveSavedPlaces} />'));
  });
});






