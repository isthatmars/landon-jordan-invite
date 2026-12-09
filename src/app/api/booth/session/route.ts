import { NextResponse } from "next/server";
import { attachAnonCookie, resolveAnonIdentity } from "@/lib/booth/anon";
import { runBoothStorageCleanup } from "@/lib/booth/cleanup";
import { getRateLimitStatus, listPhotosForEmail } from "@/lib/booth/db";
import {
  enrichPhotosForClient,
  pickLatestReadyDraft,
} from "@/lib/booth/enrichPhotos";
import { hashIp } from "@/lib/booth/crypto";
import { boothAiStatus } from "@/lib/booth/ai";
import { BOOTH_COOKIE, clientIp, readBoothSessionFromRequest } from "@/lib/booth/session";

export async function GET(request: Request) {
  void runBoothStorageCleanup().catch(() => undefined);

  const ai = { configured: boothAiStatus().configured };
  const auth = await readBoothSessionFromRequest(request);
  const anon = auth ? null : resolveAnonIdentity(request);
  const guestEmail = auth?.guest.email || anon?.email || null;
  const ip = hashIp(clientIp(request));

  if (!guestEmail) {
    const rate = await getRateLimitStatus(null, ip);
    return NextResponse.json({
      authenticated: false,
      guest: null,
      photos: [],
      latestDraft: null,
      rate,
      ai,
    });
  }

  if (!auth) {
    const photosRaw = await listPhotosForEmail(guestEmail);
    const photos = await enrichPhotosForClient(photosRaw);
    const latestDraft = pickLatestReadyDraft(photosRaw);
    const rate = await getRateLimitStatus(guestEmail, ip);
    const res = NextResponse.json({
      authenticated: false,
      anonymous: true,
      guest: null,
      photos,
      latestDraft,
      rate,
      ai,
    });
    if (anon?.created) attachAnonCookie(res, anon.token);
    return res;
  }

  const photosRaw = await listPhotosForEmail(auth.guest.email);
  const photos = await enrichPhotosForClient(photosRaw);
  const latestDraft = pickLatestReadyDraft(photosRaw);
  const rate = await getRateLimitStatus(auth.guest.email, ip);

  return NextResponse.json({
    authenticated: true,
    guest: auth.guest,
    photos,
    latestDraft,
    rate,
    ai,
  });
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(BOOTH_COOKIE, "", {
    httpOnly: true,
    path: "/",
    maxAge: 0,
  });
  return res;
}