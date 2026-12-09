import type { BoothPhotoRecord } from "./types";
import { BOOTH_DRAFT_RETENTION_MS } from "./types";

/** ISO timestamp when an unpublished booth draft should be eligible for purge. */
export function boothDraftExpiresAt(fromIso?: string): string {
  const base = fromIso ? new Date(fromIso).getTime() : Date.now();
  return new Date(base + BOOTH_DRAFT_RETENTION_MS).toISOString();
}

/** Gallery-submitted or moderated photos are never treated as expiring drafts. */
export function isProtectedBoothPhoto(photo: BoothPhotoRecord): boolean {
  if (photo.submittedToGalleryAt) return true;
  if (photo.status === "pending" || photo.status === "approved") return true;
  return false;
}

export function draftExpiryIso(photo: BoothPhotoRecord): string {
  return photo.draftExpiresAt || boothDraftExpiresAt(photo.createdAt);
}

export function isDraftExpired(photo: BoothPhotoRecord, nowMs = Date.now()): boolean {
  if (isProtectedBoothPhoto(photo)) return false;
  if (!photo.rawPath && photo.status !== "private" && photo.status !== "failed") {
    return false;
  }
  return new Date(draftExpiryIso(photo)).getTime() < nowMs;
}

export function filterActiveGuestPhotos(photos: BoothPhotoRecord[]): BoothPhotoRecord[] {
  const now = Date.now();
  return photos.filter((p) => !isDraftExpired(p, now));
}