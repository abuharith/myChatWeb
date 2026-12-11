import { z } from 'zod';
import type { UserSummaryDTO } from './events';
import { storyVisibilitySchema, type StoryVisibility } from './settings';

/** A story is visible for twenty-four hours, then the sweep reclaims it. */
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;
/** How long a still image or a text card stays on screen before it advances. */
export const STORY_DEFAULT_DURATION_MS = 5000;

export const storyKindSchema = z.enum(['IMAGE', 'VIDEO', 'TEXT']);
export type StoryKind = z.infer<typeof storyKindSchema>;

export const createStorySchema = z
  .object({
    kind: storyKindSchema,
    /** The completed upload behind a photo or video story. */
    uploadId: z.string().min(1).optional(),
    caption: z.string().trim().max(500).optional(),
    visibility: storyVisibilitySchema.optional(),
    durationMs: z.number().int().min(1000).max(60_000).optional(),
    /** A gradient token for a text story. */
    background: z.string().trim().max(64).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'TEXT') {
      if (!value.caption) {
        ctx.addIssue({
          code: 'custom',
          path: ['caption'],
          message: 'A text story needs words',
        });
      }
    } else if (!value.uploadId) {
      ctx.addIssue({
        code: 'custom',
        path: ['uploadId'],
        message: 'Upload a photo or a video first',
      });
    }
  });

export type CreateStoryInput = z.infer<typeof createStorySchema>;

export interface StoryDTO {
  id: string;
  author: UserSummaryDTO;
  kind: StoryKind;
  caption: string | null;
  background: string | null;
  durationMs: number | null;
  visibility: StoryVisibility;
  createdAt: string;
  expiresAt: string;
  /** Short-lived signed URLs; the author can always read them. */
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  blurhash: string | null;
  /** The viewer has seen it, or it is the viewer's own story. */
  viewed: boolean;
  /** Only the author learns how many people saw it; everyone else gets 0. */
  viewCount: number;
}

/** One author's unexpired stories, oldest first. */
export interface StoryGroupDTO {
  author: UserSummaryDTO;
  stories: StoryDTO[];
  allViewed: boolean;
}

export interface StoryFeedDTO {
  groups: StoryGroupDTO[];
}

export interface StoryViewDTO {
  user: UserSummaryDTO;
  viewedAt: string;
  reactedWith: string | null;
}

export interface StoryViewsDTO {
  views: StoryViewDTO[];
  viewCount: number;
}

export interface StoryExpiredEvent {
  storyId: string;
  authorId: string;
}

/** What the sweep reports after a pass. */
export interface StorySweepResult {
  storiesExpired: number;
  objectsRemoved: number;
  failures: number;
}
