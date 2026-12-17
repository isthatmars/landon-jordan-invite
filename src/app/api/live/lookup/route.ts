import { NextResponse } from "next/server";
import { normalizeEmail } from "@/lib/booth/crypto";
import { findRsvpByEmail } from "@/lib/booth/db";
import { assertLiveWindowOpen } from "@/lib/live-window";

export const runtime = "nodejs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Email-first greet for /live. Known completed RSVPs get a first name;
 * unknown emails can still upload (optional first name collected client-side).
 */
export async function POST(request: Request) {
  const closed = assertLiveWindowOpen();
  if (closed) {
    return NextResponse.json(
      { ok: false, error: closed.message, window: closed },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Invalid body" }, { status: 400 });
  }

  const email = normalizeEmail(String((body as { email?: unknown }).email || ""));
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ ok: false, error: "Enter a valid email." }, { status: 400 });
  }

  const rsvp = await findRsvpByEmail(email).catch(() => null);
  const firstName = (rsvp?.firstName || "").trim();

  return NextResponse.json({
    ok: true,
    email,
    known: Boolean(rsvp),
    firstName: firstName || null,
    greet: firstName ? `Hey ${firstName}!` : null,
  });
}
