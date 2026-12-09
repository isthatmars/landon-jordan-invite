import { filterActiveGuestPhotos, draftExpiryIso } from "./draft";
import type { BoothPhotoRecord } from "./types";
import { objectUrl, parseStoredRef } from "./storage";

export type BoothPhotoClientItem = {
  id: string;
  kind: BoothPhotoRecord["kind"];
  status: string;
  createdAt: string;
  submittedToGalleryAt: string | null;
  errorMessage: null;
  url: string | null;
  draftExpiresAt: string | null;
};

export async function enrichPhotosForClient(
  photos: BoothPhotoRecord[],
): Promise<BoothPhotoClientItem[]> {
  const active = filterActiveGuestPhotos(photos);
  return Promise.all(
    active.map(async (p) => {
      const branded = parseStoredRef(p.brandedPath);
      const raw = parseStoredRef(p.rawPath);
      const thumbRef = raw || branded;
      let url: string | null = null;
      if (thumbRef) {
        try {
          url = await objectUrl(thumbRef.bucket, thumbRef.path, 1800);
        } catch {
          url = null;
        }
      }
      if (!url && raw) {
        url = `/api/booth/file?bucket=${encodeURIComponent(raw.bucket)}&path=${encodeURIComponent(raw.path)}&photoId=${encodeURIComponent(p.id)}`;
      }
      return {
        id: p.id,
        kind: p.kind,
        status: p.status,
        createdAt: p.createdAt,
        submittedToGalleryAt: p.submittedToGalleryAt,
        errorMessage: null,
        url,
        draftExpiresAt: draftExpiryIso(p),
      };
    }),
  );
}

export type BoothLatestDraft = {
  photoId: string;
  rawUrl: string;
  draftExpiresAt: string;
  kind: BoothPhotoRecord["kind"];
};

export function pickLatestReadyDraft(
  photos: BoothPhotoRecord[],
): BoothLatestDraft | null {
  const active = filterActiveGuestPhotos(photos);
  const candidate = active.find(
    (p) =>
      p.status === "private" &&
      !p.submittedToGalleryAt &&
      Boolean(parseStoredRef(p.rawPath)),
  );
  if (!candidate) return null;
  const raw = parseStoredRef(candidate.rawPath)!;
  const rawPath = raw.path;
  return {
    photoId: candidate.id,
    rawUrl: `/api/booth/file?bucket=${encodeURIComponent(raw.bucket)}&path=${encodeURIComponent(rawPath)}&photoId=${encodeURIComponent(candidate.id)}`,
    draftExpiresAt: draftExpiryIso(candidate),
    kind: candidate.kind,
  };
}