import type { Trip, TripMember, TripNotification, UserProfile } from '../types';
import { normalizePhoneNumber } from './phoneUtils';

export function isIdentityMatchingMember(
  member: Pick<TripMember, 'uid' | 'email' | 'phone'>,
  user?: Pick<UserProfile, 'id' | 'email' | 'phone'> | null
): boolean {
  if (!member || !user || !user.id) return false;
  if (member.uid && member.uid === user.id) return true;

  const memberEmail = (member.email || '').trim().toLowerCase();
  const userEmail = (user.email || '').trim().toLowerCase();
  if (memberEmail && userEmail && memberEmail === userEmail) return true;

  const memberPhone = normalizePhoneNumber(member.phone || '');
  const userPhone = normalizePhoneNumber(user.phone || '');
  if (memberPhone && userPhone && memberPhone === userPhone) return true;

  return false;
}

export function applyAcceptedInvitationToMembers(
  existingMembers: TripMember[],
  userProfile: Pick<UserProfile, 'id' | 'displayName' | 'avatar' | 'email' | 'phone'>,
  invitationId?: string
): TripMember[] {
  const members = Array.isArray(existingMembers) ? existingMembers : [];
  const normalizedUserEmail = (userProfile.email || '').trim().toLowerCase();
  const normalizedUserPhone = normalizePhoneNumber(userProfile.phone || '');

  const idx = members.findIndex((m) => {
    if (invitationId && m.invitationId === invitationId) return true;
    if (m.uid && m.uid === userProfile.id) return true;
    const memberEmail = (m.email || '').trim().toLowerCase();
    if (memberEmail && normalizedUserEmail && memberEmail === normalizedUserEmail) return true;
    const memberPhone = normalizePhoneNumber(m.phone || '');
    if (memberPhone && normalizedUserPhone && memberPhone === normalizedUserPhone) return true;
    return false;
  });

  const updatedMembers = [...members];
  if (idx >= 0) {
    const existing = updatedMembers[idx];
    const wasAlreadyAccepted = existing.invitationStatus === 'accepted';
    updatedMembers[idx] = {
      ...existing,
      uid: userProfile.id,
      name: userProfile.displayName,
      avatar: userProfile.avatar || existing.avatar,
      email: userProfile.email,
      phone: userProfile.phone,
      isRegistered: true,
      invitationStatus: 'accepted',
      // Newly joined users must always start with 0 contribution on acceptance
      contributedAmount: wasAlreadyAccepted ? Number(existing.contributedAmount) || 0 : 0,
    };
  } else {
    updatedMembers.push({
      id: `m-${userProfile.id}`,
      name: userProfile.displayName,
      avatar: userProfile.avatar || '',
      email: userProfile.email,
      phone: userProfile.phone,
      uid: userProfile.id,
      isRegistered: true,
      invitationStatus: 'accepted',
      contributedAmount: 0,
    });
  }
  return updatedMembers;
}

export function isMemberParticipatingForUser(
  member: Pick<TripMember, 'uid' | 'email' | 'phone' | 'invitationStatus'>,
  user?: Pick<UserProfile, 'id' | 'email' | 'phone'> | null
): boolean {
  if (!isIdentityMatchingMember(member, user)) return false;
  if (member.invitationStatus === 'pending' || member.invitationStatus === 'declined') {
    return false;
  }
  return true;
}

export function canUserAccessTrip(
  trip: Pick<Trip, 'creatorId' | 'memberUids' | 'members'>,
  user?: Pick<UserProfile, 'id' | 'email' | 'phone'> | null
): boolean {
  if (!trip || !user || !user.id) return false;

  // 1. Creator always has access
  if (trip.creatorId && trip.creatorId === user.id) {
    return true;
  }

  // 2. Check explicit member list first so pending/declined status is honored
  const members = Array.isArray(trip.members) ? trip.members : [];
  const matchingMembers = members.filter((m) => isIdentityMatchingMember(m, user));
  if (matchingMembers.length > 0) {
    return matchingMembers.some(
      (m) => m.invitationStatus !== 'pending' && m.invitationStatus !== 'declined'
    );
  }

  // 3. Fallback to explicit participating UIDs list (if user was recorded there)
  if (Array.isArray(trip.memberUids) && trip.memberUids.includes(user.id)) {
    return true;
  }

  return false;
}

export function filterTripsForUser<T extends Pick<Trip, 'creatorId' | 'memberUids' | 'members'>>(
  trips: T[],
  user?: Pick<UserProfile, 'id' | 'email' | 'phone'> | null
): T[] {
  if (!user || !user.id) return [];
  return trips.filter((t) => canUserAccessTrip(t, user));
}

export function getUserTripsCacheKey(userId?: string | null): string | null {
  return userId ? `tripmate_trips_${userId}` : null;
}

export function generateTripShareCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  try {
    const bytes = new Uint8Array(10);
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
      for (let i = 0; i < bytes.length; i += 1) {
        result += alphabet[bytes[i] % alphabet.length];
      }
      return result;
    }
  } catch {
    // Fallback if crypto unavailable
  }
  for (let i = 0; i < 10; i += 1) {
    result += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return result;
}

export function buildTripShareUrl(origin: string, tripId: string, shareCode: string): string {
  const cleanOrigin = (origin || '').replace(/\/+$/, '');
  return `${cleanOrigin}/?joinTrip=${encodeURIComponent(tripId)}&code=${encodeURIComponent(shareCode)}`;
}

export function parseTripShareParams(search: string): { tripId: string; code: string } | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
    const tripId = (params.get('joinTrip') || '').trim();
    const code = (params.get('code') || '').trim();
    if (!tripId || !code) return null;
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(tripId)) return null;
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(code)) return null;
    return { tripId, code };
  } catch {
    return null;
  }
}

export function canJoinTripWithShareCode(
  trip: Pick<Trip, 'id' | 'shareCode'> | null | undefined,
  code: string
): boolean {
  if (!trip || !trip.shareCode || !code) return false;
  return String(trip.shareCode).trim() === String(code).trim();
}

export function buildInvitationDeclinedNotification(params: {
  invitationId: string;
  declinerId?: string;
  declinerName: string;
  createdAt?: string;
}): TripNotification {
  const actorName = (params.declinerName || '').trim() || 'Thành viên';
  return {
    id: `notif-decline-${params.invitationId}`,
    type: 'info',
    actionType: 'invitation_declined',
    title: 'Thành viên từ chối lời mời tham gia',
    message: `${actorName} đã từ chối lời mời tham gia chuyến đi.`,
    actorId: params.declinerId || 'invitee',
    actorName,
    createdAt: params.createdAt || new Date().toISOString(),
    status: 'rejected',
  };
}

export function applyDeclinedInvitationToTripData(
  tripData: Pick<Trip, 'members' | 'notifications'>,
  declinerProfile: Pick<UserProfile, 'id' | 'displayName' | 'email' | 'phone'> | null | undefined,
  invitationId: string,
  fallbackInviteeName?: string
): {
  members: TripMember[];
  notifications: TripNotification[];
  declineNotification: TripNotification;
} {
  const existingMembers = Array.isArray(tripData.members) ? tripData.members : [];
  const cleanedMembers = existingMembers.filter((m) => {
    if (m.invitationStatus !== 'pending') return true;
    if (invitationId && m.invitationId === invitationId) return false;
    if (declinerProfile && isIdentityMatchingMember(m, declinerProfile)) return false;
    return true;
  });

  const declinerName =
    declinerProfile?.displayName ||
    fallbackInviteeName ||
    declinerProfile?.email ||
    'Thành viên';

  const declineNotification = buildInvitationDeclinedNotification({
    invitationId,
    declinerId: declinerProfile?.id,
    declinerName,
  });

  const existingNotifications = Array.isArray(tripData.notifications) ? tripData.notifications : [];
  const dedupedNotifications = existingNotifications.filter(
    (n) => n.id !== declineNotification.id
  );

  return {
    members: cleanedMembers,
    notifications: [declineNotification, ...dedupedNotifications],
    declineNotification,
  };
}


