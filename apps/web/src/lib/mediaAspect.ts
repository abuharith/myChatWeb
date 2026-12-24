/**
 * Photo and video bubbles keep one fixed shape while the media loads, so a
 * late image cannot move the thread under the reader. The stored width and
 * height give the real ratio; it is clamped so one bubble never grows taller
 * than 1.25× its width or flatter than 1.78:1 (the rest is cropped).
 */
export const MIN_MEDIA_ASPECT = 0.8;
export const MAX_MEDIA_ASPECT = 1.78;

export function mediaAspect(
  width: number | null | undefined,
  height: number | null | undefined,
  fallback: number,
): number {
  if (!width || !height || width <= 0 || height <= 0) return fallback;
  return Math.min(MAX_MEDIA_ASPECT, Math.max(MIN_MEDIA_ASPECT, width / height));
}
