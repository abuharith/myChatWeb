import { z } from 'zod';
import { LIMITS } from './constants';

export const callPermissionSchema = z.enum(['EVERYONE', 'CONTACTS', 'NOBODY']);
export const storyVisibilitySchema = z.enum(['CONTACTS', 'CLOSE_CIRCLE', 'ONLY_ME']);
export const soundPackSchema = z.enum(['titan', 'monolith', 'silent']);

export type CallPermission = z.infer<typeof callPermissionSchema>;
export type StoryVisibility = z.infer<typeof storyVisibilitySchema>;
export type SoundPack = z.infer<typeof soundPackSchema>;

/** The appearance slider runs from dulled to blazing; the CSS uses it as a multiplier. */
export const THEME_INTENSITY = { min: 0.6, max: 1.4 } as const;

/** Quiet hours use a 24-hour clock without seconds, read in the account's zone. */
export const quietHoursTimeSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Use 24-hour time, for example 22:00');

/** True when the runtime knows this IANA zone name, e.g. `Europe/Berlin`. */
export function isKnownTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isKnownTimeZone, 'Unknown time zone');

/** Everything the Settings screen can change, one optional field at a time. */
export const updateSettingsSchema = z.object({
  readReceipts: z.boolean().optional(),
  lastSeenVisible: z.boolean().optional(),
  whoCanCall: callPermissionSchema.optional(),
  whoCanMessage: callPermissionSchema.optional(),
  storyVisibility: storyVisibilitySchema.optional(),

  themeIntensity: z.number().min(THEME_INTENSITY.min).max(THEME_INTENSITY.max).optional(),
  reducedMotion: z.boolean().optional(),
  lowPowerMode: z.boolean().optional(),
  highContrast: z.boolean().optional(),
  largerText: z.boolean().optional(),
  ambientHum: z.boolean().optional(),
  grainEnabled: z.boolean().optional(),

  masterVolume: z.number().min(0).max(1).optional(),
  soundPack: soundPackSchema.optional(),
  soundOnMessage: z.boolean().optional(),
  soundOnCall: z.boolean().optional(),
  soundOnSend: z.boolean().optional(),

  pushEnabled: z.boolean().optional(),
  desktopEnabled: z.boolean().optional(),
  dndStartsAt: quietHoursTimeSchema.nullable().optional(),
  dndEndsAt: quietHoursTimeSchema.nullable().optional(),
  /** The IANA zone the two quiet-hours times are read in. */
  timeZone: timeZoneSchema.nullable().optional(),
});

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

export const updateProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(LIMITS.displayNameMax).optional(),
    avatarUrl: z.string().trim().url().max(2048).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export interface UserSettingsDTO {
  readReceipts: boolean;
  lastSeenVisible: boolean;
  whoCanCall: CallPermission;
  whoCanMessage: CallPermission;
  storyVisibility: StoryVisibility;

  themeIntensity: number;
  reducedMotion: boolean;
  lowPowerMode: boolean;
  highContrast: boolean;
  largerText: boolean;
  ambientHum: boolean;
  grainEnabled: boolean;

  masterVolume: number;
  soundPack: SoundPack;
  soundOnMessage: boolean;
  soundOnCall: boolean;
  soundOnSend: boolean;

  pushEnabled: boolean;
  desktopEnabled: boolean;
  /** `HH:MM` on the account's time zone; both ends unset means no quiet hours. */
  dndStartsAt: string | null;
  dndEndsAt: string | null;
  /** IANA zone for the quiet hours, null when the account never set them. */
  timeZone: string | null;
}

export interface SessionDTO {
  id: string;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  /** The session that made this request. */
  current: boolean;
}
