import {
  ALBUM_NOT_FOUND,
  DEFAULT_COPY_HAS_SIBLINGS,
  ESTIMATE_IN_FUTURE,
  RECORD_COPY_NOT_FOUND,
} from "@/server/services/recordCareService";

// The HTTP status for an error thrown by recordCareService — shared by the
// record-copies and record-actions routes.
export function getRecordCareErrorStatus(message: string): number {
  if (message === ALBUM_NOT_FOUND || message === RECORD_COPY_NOT_FOUND) return 404;
  if (message === DEFAULT_COPY_HAS_SIBLINGS) return 409;
  if (message === ESTIMATE_IN_FUTURE) return 400;
  return 500;
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
