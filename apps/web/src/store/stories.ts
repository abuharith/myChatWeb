import { create } from 'zustand';
import type {
  CreateStoryInput,
  StoryDTO,
  StoryExpiredEvent,
  StoryFeedDTO,
  StoryGroupDTO,
  StoryViewsDTO,
} from '@voidlink/shared';
import { api, ApiError } from '../lib/api';

interface StoriesState {
  groups: StoryGroupDTO[];
  loading: boolean;
  posting: boolean;
  error: string | null;
  load: () => Promise<void>;
  post: (input: CreateStoryInput) => Promise<boolean>;
  markViewed: (storyId: string) => Promise<void>;
  loadViews: (storyId: string) => Promise<StoryViewsDTO | null>;
  applyNew: (story: StoryDTO) => void;
  applyExpired: (event: StoryExpiredEvent) => void;
  reset: () => void;
}

function groupOf(stories: StoryDTO[]): StoryGroupDTO {
  return {
    author: stories[0]!.author,
    stories,
    allViewed: stories.every((story) => story.viewed),
  };
}

export const useStoriesStore = create<StoriesState>((set, get) => ({
  groups: [],
  loading: false,
  posting: false,
  error: null,

  load: async () => {
    set({ loading: true, error: null });
    try {
      const feed = await api.get<StoryFeedDTO>('/v1/stories');
      set({ groups: feed.groups, loading: false });
    } catch (error) {
      set({
        loading: false,
        error: error instanceof ApiError ? error.message : 'Could not load stories',
      });
    }
  },

  post: async (input) => {
    set({ posting: true, error: null });
    try {
      const story = await api.post<StoryDTO>('/v1/stories', input);
      get().applyNew(story);
      set({ posting: false });
      return true;
    } catch (error) {
      set({
        posting: false,
        error: error instanceof ApiError ? error.message : 'Could not post that story',
      });
      return false;
    }
  },

  markViewed: async (storyId) => {
    // Optimistic: the ring clears as soon as the viewer closes.
    set((state) => ({
      groups: state.groups.map((group) => {
        if (!group.stories.some((story) => story.id === storyId)) return group;
        const stories = group.stories.map((story) =>
          story.id === storyId ? { ...story, viewed: true } : story,
        );
        return { ...group, stories, allViewed: stories.every((story) => story.viewed) };
      }),
    }));
    try {
      const { viewCount } = await api.post<{ viewCount: number }>(
        `/v1/stories/${storyId}/view`,
        {},
      );
      set((state) => ({
        groups: state.groups.map((group) => ({
          ...group,
          stories: group.stories.map((story) =>
            story.id === storyId ? { ...story, viewCount } : story,
          ),
        })),
      }));
    } catch {
      // The ring already cleared; a failed count is not worth a toast.
    }
  },

  loadViews: async (storyId) => {
    try {
      return await api.get<StoryViewsDTO>(`/v1/stories/${storyId}/views`);
    } catch (error) {
      set({
        error: error instanceof ApiError ? error.message : 'Could not load the view list',
      });
      return null;
    }
  },

  applyNew: (story) => {
    set((state) => {
      const existing = state.groups.find((group) => group.author.id === story.author.id);
      const stories = existing
        ? [...existing.stories.filter((item) => item.id !== story.id), story]
        : [story];
      const group = groupOf(stories);
      return {
        groups: existing
          ? state.groups.map((item) => (item.author.id === story.author.id ? group : item))
          : [...state.groups, group],
      };
    });
  },

  applyExpired: ({ storyId }) => {
    set((state) => ({
      groups: state.groups
        .map((group) => {
          const stories = group.stories.filter((story) => story.id !== storyId);
          return stories.length > 0 ? groupOf(stories) : null;
        })
        .filter((group): group is StoryGroupDTO => group !== null),
    }));
  },

  reset: () => set({ groups: [], loading: false, posting: false, error: null }),
}));
