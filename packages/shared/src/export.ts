/** Data export (WP-F F6): the download link stays valid for one hour. */
export const DATA_EXPORT_TTL_SECONDS = 3600;

/** One request at a time per account, and at most this many per hour. */
export const DATA_EXPORT_MAX_PER_HOUR = 5;

export interface DataExportDTO {
  /** Signed link on this API, valid until `expiresAt`. */
  url: string;
  fileName: string;
  sizeBytes: number;
  expiresAt: string;
}
