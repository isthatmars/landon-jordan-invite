import { NextResponse } from "next/server";
import { anonOwnsEmail, isAnonBoothEmail } from "@/lib/booth/anon";
import { isDraftExpired } from "@/lib/booth/draft";
import { claimPhotoToGuest, getPhoto, upsertPhoto } from "@/lib/booth/db";
import {
  PARTY_SLIDESHOW_CLOSED,
  PARTY_SLIDESHOW_CLOSED_MESSAGE,
} from "@/lib/booth/galleryClosed";
import { readBoothSessionFromRequest } from "@/lib/booth/session";
import {
  boothDbEnabled,
  boothRequiresRemoteDb,
  supabaseProjectRef,
} from "@/lib/booth/supabase";

/**
 * Gallery save does not require email OTP.
 * Verified sessions can claim anon drafts; otherwise the browser anon cookie
 * that owns the draft is enough to submit for moderation.
 * On Vercel preview/prod this MUST persist to Supabase (same project as RSVPs).
 *
 * When PARTY_SLIDESHOW_CLOSED, refuse every new gallery add (including already-
 * pending/approved idempotent replies) so direct API calls cannot enqueue photos.
 */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  if (PARTY_SLIDESHOW_CLOSED) {
    return NextResponse.json(
      {
        ok: false,
        closed: true,
        error: PARTY_SLIDESHOW_CLOSED_MESSAGE,
        message: PARTY_SLIDESHOW_CLOSED_MESSAGE,
      },
      { status: 403 },
    );
  }

  const auth = await readBoothSessionFromRequest(request);

  if (boothRequiresRemoteDb() && !boothDbEnabled()) {
    return NextResponse.json(
      {
        error:
          "Photo Booth gallery save is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on this deployment (same project as RSVPs).",
        persistBackend: "unconfigured",
      },
      { status: 503 },
    );
  }

  const { id } = await ctx.params;
  let photo = await getPhoto(id);
  if (!photo) {
    return NextResponse.json({ error: "Photo not found." }, { status: 404 });
  }

  const ownsVerified = Boolean(auth && photo.guestEmail === auth.guest.email);
  const ownsAnonDraft =
    isAnonBoothEmail(photo.guestEmail) && anonOwnsEmail(request, photo.guestEmail);

  if (!ownsVerified && !ownsAnonDraft) {
    return NextResponse.json({ error: "Photo not found." }, { status: 404 });
  }

  if (auth && ownsAnonDraft && !ownsVerified) {
    photo = await claimPhotoToGuest(photo, {
      email: auth.guest.email,
      firstName: auth.guest.firstName,
      rsvpId: auth.guest.rsvpId,
    });
  }

  if (isDraftExpired(photo)) {
    return NextResponse.json(
      { error: "This draft expired. Create a new photo in the booth." },
      { status: 410 },
    );
  }
  if (photo.status === "failed" || (!photo.rawPath && !photo.brandedPath)) {
    return NextResponse.json({ error: "This photo isn’t ready to submit." }, { status: 400 });
  }
  if (photo.status === "approved" || photo.status === "pending") {
    return NextResponse.json({
      ok: true,
      status: photo.status,
      message:
        photo.status === "approved"
          ? "Already in the party gallery."
          : "Added to the Party Gallery! It’s awaiting a quick host check, then it joins the slideshow.",
    });
  }

  const now = new Date().toISOString();
  await upsertPhoto({
    ...photo,
    status: "pending",
    submittedToGalleryAt: now,
    draftExpiresAt: null,
    updatedAt: now,
  });

  const projectRef = supabaseProjectRef();
  return NextResponse.json({
    ok: true,
    status: "pending",
    persistBackend: boothDbEnabled() ? "supabase" : "local",
    supabaseProjectRef: projectRef,
    message:
      "Added to the Party Gallery! It’s awaiting a quick host check, then it joins the slideshow.",
  });
}
