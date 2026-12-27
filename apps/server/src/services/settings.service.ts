import type {
  SessionDTO,
  SoundPack,
  UpdateProfileInput,
  UpdateSettingsInput,
  UserSettingsDTO,
} from '@voidlink/shared';
import { notFound } from '../lib/errors';
import { disconnectUserSockets } from '../lib/realtime';
import { hashToken } from '../lib/tokens';
import * as repo from '../repositories/settings.repo';
import { currentUser, type PublicUser } from './auth.service';

const SOUND_PACKS: SoundPack[] = ['titan', 'monolith', 'silent'];

function toDto(row: Awaited<ReturnType<typeof repo.ensure>>): UserSettingsDTO {
  return {
    readReceipts: row.readReceipts,
    lastSeenVisible: row.lastSeenVisible,
    whoCanCall: row.whoCanCall,
    whoCanMessage: row.whoCanMessage,
    storyVisibility: row.storyVisibility,
    themeIntensity: row.themeIntensity,
    reducedMotion: row.reducedMotion,
    lowPowerMode: row.lowPowerMode,
    highContrast: row.highContrast,
    largerText: row.largerText,
    ambientHum: row.ambientHum,
    grainEnabled: row.grainEnabled,
    masterVolume: row.masterVolume,
    soundPack: SOUND_PACKS.includes(row.soundPack as SoundPack)
      ? (row.soundPack as SoundPack)
      : 'titan',
    soundOnMessage: row.soundOnMessage,
    soundOnCall: row.soundOnCall,
    soundOnSend: row.soundOnSend,
    pushEnabled: row.pushEnabled,
    desktopEnabled: row.desktopEnabled,
    dndStartsAt: row.dndStartsAt,
    dndEndsAt: row.dndEndsAt,
    timeZone: row.timeZone,
  };
}

export async function get(userId: string): Promise<UserSettingsDTO> {
  return toDto(await repo.ensure(userId));
}

export async function update(
  userId: string,
  input: UpdateSettingsInput,
): Promise<UserSettingsDTO> {
  return toDto(await repo.update(userId, input));
}

export async function updateProfile(
  userId: string,
  input: UpdateProfileInput,
): Promise<PublicUser> {
  await repo.updateProfile(userId, input);
  return currentUser(userId);
}

/**
 * `refreshToken` is the cookie of the request that asked, so the list can mark
 * the session the reader is using right now.
 */
export async function sessions(
  userId: string,
  refreshToken?: string,
): Promise<SessionDTO[]> {
  const rows = await repo.listSessions(userId);
  const currentDigest = refreshToken ? hashToken(refreshToken) : null;
  return rows.map((row) => ({
    id: row.id,
    userAgent: row.userAgent,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    current: currentDigest !== null && row.refreshTokenHash === currentDigest,
  }));
}

export async function revokeSession(userId: string, sessionId: string): Promise<void> {
  const count = await repo.revokeSession(userId, sessionId);
  if (count === 0) throw notFound('Session not found');
}

/** Signs the account out everywhere, including the device that asked. */
export async function revokeAllSessions(userId: string): Promise<number> {
  const count = await repo.revokeAllSessions(userId);
  await disconnectUserSockets(userId, 'signed_out_all');
  return count;
}

export const readReceiptsEnabled = repo.readReceiptsEnabled;
export const hiddenLastSeen = repo.hiddenLastSeen;
