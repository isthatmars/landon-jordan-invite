import { isSampleRsvp } from "@/lib/rsvp";
import type { PartyPerson, RsvpRecord } from "@/lib/types";

export type RsvpExportAudience = "coming" | "not_coming" | "everyone";

export type RsvpCsvColumnId =
  | "rowNumber"
  | "personName"
  | "age"
  | "role"
  | "primaryGuest"
  | "status"
  | "guestCount"
  | "email"
  | "phone"
  | "dietary"
  | "notes"
  | "submitted"
  | "updated";

export const RSVP_CSV_COLUMNS: {
  id: RsvpCsvColumnId;
  label: string;
  defaultOn: boolean;
}[] = [
  { id: "rowNumber", label: "Row #", defaultOn: true },
  { id: "personName", label: "Person name", defaultOn: true },
  { id: "age", label: "Age", defaultOn: true },
  { id: "role", label: "Role (primary / guest)", defaultOn: true },
  { id: "primaryGuest", label: "Primary guest (party)", defaultOn: true },
  { id: "status", label: "Attendance / status", defaultOn: true },
  { id: "guestCount", label: "Party guest count", defaultOn: false },
  { id: "email", label: "Email (primary only)", defaultOn: true },
  { id: "phone", label: "Phone (primary only)", defaultOn: true },
  { id: "dietary", label: "Food allergies / dietary (primary only)", defaultOn: false },
  { id: "notes", label: "Notes / message (primary only)", defaultOn: false },
  { id: "submitted", label: "Submitted (primary only)", defaultOn: false },
  { id: "updated", label: "Last updated (primary only)", defaultOn: false },
];

const COLUMN_SET = new Set<RsvpCsvColumnId>(RSVP_CSV_COLUMNS.map((c) => c.id));

/** Older export URLs used party-level column ids — map them forward. */
const LEGACY_COLUMN_ALIASES: Record<string, RsvpCsvColumnId | "drop"> = {
  primaryName: "personName",
  guests: "drop",
};

export const DEFAULT_RSVP_CSV_COLUMNS: RsvpCsvColumnId[] = RSVP_CSV_COLUMNS.filter(
  (c) => c.defaultOn,
).map((c) => c.id);

/** Started but not submitted — exclude from coming / not-coming exports. */
export function isIncompleteRsvpStub(r: RsvpRecord): boolean {
  if (r.abandoned) return true;
  if (r.status === "incomplete") return true;
  if (!r.formCompletedAt) return true;
  return false;
}

export function isRsvpComing(r: RsvpRecord): boolean {
  if (isSampleRsvp(r.id)) return false;
  if (isIncompleteRsvpStub(r)) return false;
  if (r.attend === "no" || r.status === "declined") return false;
  return r.attend === "yes" || r.attend === "maybe" || r.status === "confirmed";
}

export function isRsvpNotComing(r: RsvpRecord): boolean {
  if (isSampleRsvp(r.id)) return false;
  if (isIncompleteRsvpStub(r)) return false;
  return r.attend === "no" || r.status === "declined";
}

export function filterRsvpsForExport(
  rsvps: RsvpRecord[],
  audience: RsvpExportAudience,
): RsvpRecord[] {
  const base = rsvps.filter((r) => !isSampleRsvp(r.id));
  if (audience === "everyone") return base;
  if (audience === "coming") return base.filter(isRsvpComing);
  return base.filter(isRsvpNotComing);
}

function normalizeColumnId(raw: string): RsvpCsvColumnId | "drop" | null {
  const id = raw.trim();
  if (!id) return null;
  const legacy = LEGACY_COLUMN_ALIASES[id];
  if (legacy === "drop") return "drop";
  if (legacy) return legacy;
  if (COLUMN_SET.has(id as RsvpCsvColumnId)) return id as RsvpCsvColumnId;
  return null;
}

export function parseRsvpCsvColumns(raw: string | null): RsvpCsvColumnId[] {
  if (!raw?.trim()) return [...DEFAULT_RSVP_CSV_COLUMNS];
  const seen = new Set<RsvpCsvColumnId>();
  const ids: RsvpCsvColumnId[] = [];
  for (const part of raw.split(",")) {
    const normalized = normalizeColumnId(part);
    if (!normalized || normalized === "drop" || seen.has(normalized)) continue;
    seen.add(normalized);
    ids.push(normalized);
  }
  return ids.length > 0 ? ids : [...DEFAULT_RSVP_CSV_COLUMNS];
}

export function parseRsvpExportAudience(raw: string | null): RsvpExportAudience {
  if (raw === "not_coming" || raw === "not-coming" || raw === "declined") return "not_coming";
  if (raw === "everyone" || raw === "all") return "everyone";
  return "coming";
}

export function primaryGuestDisplayName(r: RsvpRecord): string {
  return r.fullName || `${r.firstName} ${r.lastName}`.trim();
}

function companionDisplayName(person: PartyPerson): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

function companionLabel(person: PartyPerson): string {
  const name = companionDisplayName(person);
  if (!name) return "";
  const age = person.age?.trim();
  return age ? `${name} (age ${age})` : name;
}

/** Semicolon-separated list — still useful in admin copy/paste flows. */
export function formatAdditionalGuests(r: RsvpRecord): string {
  return (r.companions || [])
    .map(companionLabel)
    .filter(Boolean)
    .join("; ");
}

function formatStatus(r: RsvpRecord): string {
  const attend =
    r.attend === "yes"
      ? "Attending"
      : r.attend === "maybe"
        ? "Maybe"
        : r.attend === "no"
          ? "Not attending"
          : r.attend || "";
  const status = r.status ? r.status.replace(/_/g, " ") : "";
  if (attend && status) return `${attend} (${status})`;
  return attend || status || "";
}

function formatDietary(r: RsvpRecord): string {
  if (r.dietary === "yes") {
    return r.dietaryNotes?.trim() ? `Yes — ${r.dietaryNotes.trim()}` : "Yes";
  }
  if (r.dietary === "no") return "None reported";
  return r.dietaryNotes?.trim() || "";
}

function formatNotes(r: RsvpRecord): string {
  if (r.anythingElse === "yes" && r.specialRequests?.trim()) {
    return r.specialRequests.trim();
  }
  if (r.anythingElse === "no") return "";
  return r.specialRequests?.trim() || "";
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString();
}

type CsvGuestLine = { isPrimary: boolean; companion?: PartyPerson };

function guestLinesForRsvp(r: RsvpRecord): CsvGuestLine[] {
  const lines: CsvGuestLine[] = [{ isPrimary: true }];
  for (const companion of r.companions || []) {
    if (!companionDisplayName(companion)) continue;
    lines.push({ isPrimary: false, companion });
  }
  return lines;
}

function guestCellValue(
  r: RsvpRecord,
  line: CsvGuestLine,
  rowNumber: number,
  column: RsvpCsvColumnId,
): string {
  const primaryOnly = line.isPrimary;

  switch (column) {
    case "rowNumber":
      return String(rowNumber);
    case "personName":
      return line.isPrimary
        ? primaryGuestDisplayName(r)
        : companionDisplayName(line.companion!);
    case "age":
      return line.isPrimary ? "" : line.companion?.age?.trim() || "";
    case "role":
      return line.isPrimary ? "Primary" : "Guest";
    case "primaryGuest":
      return line.isPrimary ? "" : primaryGuestDisplayName(r);
    case "status":
      return formatStatus(r);
    case "guestCount":
      return primaryOnly ? String(r.guestCount ?? "") : "";
    case "email":
      return primaryOnly ? r.email || "" : "";
    case "phone":
      return primaryOnly ? r.phone || "" : "";
    case "dietary":
      return primaryOnly ? formatDietary(r) : "";
    case "notes":
      return primaryOnly ? formatNotes(r) : "";
    case "submitted":
      return primaryOnly ? formatTimestamp(r.formCompletedAt || r.createdAt) : "";
    case "updated":
      return primaryOnly ? formatTimestamp(r.updatedAt) : "";
    default:
      return "";
  }
}

export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildRsvpCsv(
  rsvps: RsvpRecord[],
  columns: RsvpCsvColumnId[],
): string {
  const headerLabels = columns.map(
    (id) => RSVP_CSV_COLUMNS.find((c) => c.id === id)?.label || id,
  );
  const lines = [headerLabels.map(escapeCsvCell).join(",")];
  let rowNumber = 0;
  for (const r of rsvps) {
    for (const line of guestLinesForRsvp(r)) {
      rowNumber += 1;
      lines.push(
        columns
          .map((col) => escapeCsvCell(guestCellValue(r, line, rowNumber, col)))
          .join(","),
      );
    }
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function rsvpExportFilename(audience: RsvpExportAudience): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const slug =
    audience === "coming" ? "coming" : audience === "not_coming" ? "not-coming" : "everyone";
  return `rsvp-guest-list-${slug}-${stamp}.csv`;
}