import { z } from 'zod';
import type { Presence } from './events';

/** The reasons the report sheet offers, matching the database enum. */
export const reportCategorySchema = z.enum([
  'SPAM',
  'HARASSMENT',
  'NUDITY',
  'VIOLENCE',
  'IMPERSONATION',
  'SCAM',
  'OTHER',
]);

export type ReportCategory = z.infer<typeof reportCategorySchema>;
export type ReportStatus = 'OPEN' | 'REVIEWING' | 'RESOLVED' | 'DISMISSED';

export const addContactSchema = z.object({
  userId: z.string().min(1),
});

export type AddContactInput = z.infer<typeof addContactSchema>;

export const updateContactSchema = z
  .object({
    alias: z.string().trim().max(64).nullable().optional(),
    favorite: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');

export type UpdateContactInput = z.infer<typeof updateContactSchema>;

export const blockUserSchema = z.object({
  userId: z.string().min(1),
  reason: z.string().trim().max(280).nullable().optional(),
});

export type BlockUserInput = z.infer<typeof blockUserSchema>;

export const reportUserSchema = z.object({
  userId: z.string().min(1),
  category: reportCategorySchema,
  details: z.string().trim().max(2000).nullable().optional(),
});

export type ReportUserInput = z.infer<typeof reportUserSchema>;

export interface ContactDTO {
  user: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
    presence: Presence;
    lastSeenAt: string | null;
  };
  alias: string | null;
  /** A favourite is a member of the close circle. */
  favorite: boolean;
  createdAt: string;
}

export interface BlockedUserDTO {
  user: ContactDTO['user'];
  reason: string | null;
  createdAt: string;
}

export interface ReportDTO {
  id: string;
  reportedUser: ContactDTO['user'] | null;
  category: ReportCategory;
  details: string | null;
  status: ReportStatus;
  createdAt: string;
}
