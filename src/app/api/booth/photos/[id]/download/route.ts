import { NextResponse } from "next/server";
import { anonOwnsEmail } from "@/lib/booth/anon";
import { requireAdminFromRequest } from "@/lib/auth";
import { isDraftExpired } from "@/lib/booth/draft";
import { getPhoto } from "@/lib/booth/db";
import { readBoothSessionFromRequest } from "@/lib/booth/session";
import { getObject, parseStoredRef } from "@/lib/booth/storage";

export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const photo = await getPhoto(id);
  if (!photo) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isAdmin = requireAdminFromRequest(request);
  const auth = await readBoothSessionFromRequest(request);
  const isOwner = Boolean(auth && auth.guest.email === photo.guestEmail);
  const isAnonOwner = anonOwnsEmail(request, photo.guestEmail);
  const isPublicApproved = photo.status === "approved";
  if (!isAdmin && !isOwner && !isAnonOwner && !isPublicApproved) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }
  if (!isAdmin && !isPublicApproved && isDraftExpired(photo)) {
    return NextResponse.json(
      { error: "This draft expired. Create a new photo in the booth." },
      { status: 410 },
    );
  }

  const ref = parseStoredRef(photo.rawPath) || parseStoredRef(photo.brandedPath);
  if (!ref) return NextResponse.json({ error: "File missing" }, { status: 404 });

  const bytes = await getObject(ref.bucket, ref.path);
  const filename = `landon-jordan-80s-${photo.kind}-${photo.id}.jpg`;
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, max-age=60",
    },
  });
}
