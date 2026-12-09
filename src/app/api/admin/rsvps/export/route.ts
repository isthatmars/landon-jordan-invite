import { NextResponse } from "next/server";
import { requireAdminFromRequest } from "@/lib/auth";
import {
  buildRsvpCsv,
  filterRsvpsForExport,
  parseRsvpCsvColumns,
  parseRsvpExportAudience,
  rsvpExportFilename,
} from "@/lib/rsvp-csv";
import { readRsvps } from "@/lib/rsvp-db";
import { getStore } from "@/lib/store";

export async function GET(request: Request) {
  if (!requireAdminFromRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const audience = parseRsvpExportAudience(searchParams.get("audience"));
  const columns = parseRsvpCsvColumns(searchParams.get("columns"));

  const store = await getStore();
  const all = await readRsvps(store.rsvps);
  const filtered = filterRsvpsForExport(all, audience);
  const csv = buildRsvpCsv(filtered, columns);
  const filename = rsvpExportFilename(audience);

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}