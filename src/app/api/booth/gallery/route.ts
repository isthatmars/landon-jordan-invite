import { NextResponse } from "next/server";
import { listApprovedGallery } from "@/lib/booth/db";
import { objectUrl, parseStoredRef } from "@/lib/booth/storage";

/** Public slideshow /live gallery — approved photos & videos only. */
export async function GET() {
  const photos = await listApprovedGallery();
  const items = await Promise.all(
    photos.map(async (p) => {
      const ref = parseStoredRef(p.rawPath) || parseStoredRef(p.brandedPath);
      let url: string | null = null;
      if (ref) {
        try {
          url = await objectUrl(ref.bucket, ref.path, 1800);
          if (!url.startsWith("http")) {
            url = `${url}${url.includes("?") ? "&" : "?"}photoId=${encodeURIComponent(p.id)}`;
          }
        } catch {
          url = null;
        }
      }
      const mime = p.mime || "image/jpeg";
      return {
        id: p.id,
        kind: p.kind,
        firstName: p.guestFirstName || "Guest",
        mime,
        isVideo: mime.startsWith("video/"),
        url,
        downloadUrl: `/api/booth/photos/${encodeURIComponent(p.id)}/download`,
        createdAt: p.createdAt,
      };
    }),
  );
  return NextResponse.json({ photos: items.filter((p) => p.url) });
}
