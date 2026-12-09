import { deletePhoto, listExpiredDraftPhotos, listExpiredTemps, markTempDeleted } from "./db";
import { deleteObject, parseStoredRef } from "./storage";

/** Purge unpublished booth drafts past draft_expires_at (default ~24h). */
export async function cleanupExpiredDraftPhotos(): Promise<{ purged: number }> {
  const expired = await listExpiredDraftPhotos();
  let purged = 0;
  for (const photo of expired) {
    for (const refPath of [photo.rawPath, photo.brandedPath, photo.sourcePath]) {
      const ref = parseStoredRef(refPath);
      if (!ref) continue;
      try {
        await deleteObject(ref.bucket, ref.path);
      } catch (err) {
        console.warn("[booth:draft-cleanup:storage]", photo.id, err);
      }
    }
    try {
      await deletePhoto(photo.id);
    } catch (err) {
      console.warn("[booth:draft-cleanup:row]", photo.id, err);
      continue;
    }
    purged += 1;
  }
  return { purged };
}

/** Delete expired temp uploads from booth-temp (TTL set per purpose). */
export async function cleanupExpiredTempUploads(): Promise<{ deleted: number }> {
  const expired = await listExpiredTemps();
  let deleted = 0;
  for (const temp of expired) {
    const ref = parseStoredRef(temp.path) || {
      bucket: "booth-temp" as const,
      path: temp.path.replace(/^booth-temp:/, ""),
    };
    try {
      await deleteObject(ref.bucket, ref.path);
    } catch (err) {
      console.warn("[booth:cleanup]", temp.id, err);
    }
    await markTempDeleted(temp.id);
    deleted += 1;
  }
  return { deleted };
}

/** Temp uploads + expired guest drafts (~24h unpublished). */
export async function runBoothStorageCleanup(): Promise<{
  tempsDeleted: number;
  draftsPurged: number;
}> {
  const temps = await cleanupExpiredTempUploads();
  const drafts = await cleanupExpiredDraftPhotos();
  return { tempsDeleted: temps.deleted, draftsPurged: drafts.purged };
}