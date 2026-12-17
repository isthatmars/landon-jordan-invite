import { NextResponse } from "next/server";
import { getLiveWindowState, liveUploadPublicUrl } from "@/lib/live-window";

export const runtime = "nodejs";

export async function GET() {
  const window = getLiveWindowState();
  return NextResponse.json({
    ok: true,
    ...window,
    url: liveUploadPublicUrl(),
  });
}
