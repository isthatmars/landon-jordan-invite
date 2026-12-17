import { NextResponse } from "next/server";
import { uid } from "@/lib/id";
import { storageKeyForEmail } from "@/lib/booth/anon";
import { normalizeEmail } from "@/lib/booth/crypto";
import { findRsvpByEmail, upsertPhoto } from "@/lib/booth/db";
import { sanitizeImage } from "@/lib/booth/image";
import {
  boothDbEnabled,
  boothRequiresRemoteDb,
  supabaseProjectRef,
} from "@/lib/booth/supabase";
import { makeStoredRef, putObject } from "@/lib/booth/storage";
import { assertLiveWindowOpen } from "@/lib/live-window";

export const runtime = "nodejs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIVE_MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const LIVE_MAX_VIDEO_BYTES = 80 * 1024 * 1024;

const IMAGE_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/gif",
]);

const VIDEO_MIME = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/3gpp",
  "video/x-m4v",
]);

function extForMime(mime: string, name: string): string {
  const fromName = name.split(".").pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  if (mime === "image/heic" || mime === "image/heif") return "heic";
  if (mime === "video/webm") return "webm";
  if (mime === "video/quicktime") return "mov";
  if (mime.startsWith("video/")) return "mp4";
  return "jpg";
}

/**
 * Party weekend live upload — one file per request (client loops for multi).
 * Persists as booth_photos kind=live, status=pending for Admin Photos.
 */
export async function POST(request: Request) {
  const closed = assertLiveWindowOpen();
  if (closed) {
    return NextResponse.json(
      { ok: false, error: closed.message, window: closed },
      { status: 403 },
    );
  }

  if (boothRequiresRemoteDb() && !boothDbEnabled()) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Live uploads are not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
        persistBackend: "unconfigured",
      },
      { status: 503 },
    );
  }

  try {
    const form = await request.formData().catch(() => null);
    if (!form) {
      return NextResponse.json({ ok: false, error: "Expected multipart form data." }, { status: 400 });
    }

    const email = normalizeEmail(String(form.get("email") || ""));
    let firstName = String(form.get("firstName") || "").trim();
    const file = form.get("file");

    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ ok: false, error: "Enter a valid email." }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: "Choose a photo or video." }, { status: 400 });
    }

    const mime = (file.type || "application/octet-stream").toLowerCase();
    const isImage = IMAGE_MIME.has(mime) || mime.startsWith("image/");
    const isVideo = VIDEO_MIME.has(mime) || mime.startsWith("video/");
    if (!isImage && !isVideo) {
      return NextResponse.json(
        { ok: false, error: "Use a photo (JPG/PNG/HEIC) or video (MP4/MOV/WEBM)." },
        { status: 400 },
      );
    }

    const maxBytes = isVideo ? LIVE_MAX_VIDEO_BYTES : LIVE_MAX_IMAGE_BYTES;
    if (file.size > maxBytes) {
      return NextResponse.json(
        {
          ok: false,
          error: isVideo
            ? "Videos must be 80MB or smaller."
            : "Photos must be 12MB or smaller.",
        },
        { status: 400 },
      );
    }

    const rsvp = await findRsvpByEmail(email).catch(() => null);
    if (rsvp?.firstName) firstName = rsvp.firstName.trim() || firstName;

    const raw = Buffer.from(await file.arrayBuffer());
    const photoId = uid("live");
    const emailKey = storageKeyForEmail(email);
    const now = new Date().toISOString();

    let storeMime = mime;
    let storeBuf: Buffer = raw;
    let width: number | null = null;
    let height: number | null = null;
    let ext = extForMime(mime, file.name || "");

    if (isImage) {
      try {
        const cleaned = await sanitizeImage(raw);
        storeBuf = Buffer.from(cleaned.buffer);
        storeMime = "image/jpeg";
        width = cleaned.width || null;
        height = cleaned.height || null;
        ext = "jpg";
      } catch {
        // Keep original bytes if sharp can't decode (e.g. some HEIC); still store.
        storeBuf = raw;
        storeMime = mime.startsWith("image/") ? mime : "application/octet-stream";
      }
    }

    const objectPath = `${emailKey}/${photoId}-live.${ext}`;
    try {
      await putObject("booth-throwbacks", objectPath, storeBuf, storeMime);
    } catch (err) {
      console.error("[live:upload:storage]", err);
      return NextResponse.json(
        { ok: false, error: "Could not store that file. Please try again." },
        { status: 500 },
      );
    }

    const record = {
      id: photoId,
      kind: "live" as const,
      guestEmail: email,
      guestFirstName: firstName,
      rsvpId: rsvp?.id || null,
      status: "pending" as const,
      consentAt: now,
      sourcePath: null,
      rawPath: makeStoredRef("booth-throwbacks", objectPath),
      brandedPath: null,
      mime: storeMime,
      width,
      height,
      errorMessage: null,
      submittedToGalleryAt: now,
      moderatedAt: null,
      moderatedBy: null,
      generationId: null,
      draftExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await upsertPhoto(record);
    } catch (err) {
      console.error("[live:upload:db]", err);
      return NextResponse.json(
        { ok: false, error: "Could not save that upload. Please try again." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      ok: true,
      photoId,
      kind: "live",
      status: "pending",
      mime: storeMime,
      bytes: storeBuf.length,
      persistBackend: boothDbEnabled() ? "supabase" : "local",
      supabaseProjectRef: supabaseProjectRef(),
      message: "Got it — added for the party gallery.",
    });
  } catch (err) {
    console.error("[live:upload]", err);
    return NextResponse.json(
      { ok: false, error: "Upload failed. Please try again." },
      { status: 500 },
    );
  }
}
