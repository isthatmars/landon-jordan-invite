import { isSampleRsvp } from "@/lib/rsvp";
import type { PartyPerson, RsvpRecord } from "@/lib/types";

export type RsvpExportAudience = "coming" | "not_coming" | "everyone";

export type RsvpCsvColumnId =
  | "primaryName"
  | "status"
  | "guestCount"
  | "guests"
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
  { id: "primaryName", label: "Primary guest name", defaultOn: true },
  { id: "status", label: "Attendance / status", defaultOn: true },
  { id: "guestCount", label: "Guest count", defaultOn: true },
  { id: "guests", label: "Additional guests", defaultOn: true },
  { id: "email", label: "Email", defaultOn: true },
  { id: "phone", label: "Phone", defaultOn: true },
  { id: "dietary", label: "Food allergies / dietary", defaultOn: true },
  { id: "notes", label: "Notes / message", defaultOn: true },
  { id: "submitted", label: "Submitted", defaultOn: true },
  { id: "updated", label: "Last updated", defaultOn: true },
];

const COLUMN_SET = new Set<RsvpCsvColumnId>(RSVP_CSV_COLUMNS.map((c) => c.id));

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

export function parseRsvpCsvColumns(raw: string | null): RsvpCsvColumnId[] {
  if (!raw?.trim()) return [...DEFAULT_RSVP_CSV_COLUMNS];
  const ids = raw
    .split(",")
    .map((part) => part.trim())
    .filter((id): id is RsvpCsvColumnId => COLUMN_SET.has(id as RsvpCsvColumnId));
  return ids.length > 0 ? ids : [...DEFAULT_RSVP_CSV_COLUMNS];
}

export function parseRsvpExportAudience(raw: string | null): RsvpExportAudience {
  if (raw === "not_coming" || raw === "not-coming" || raw === "declined") return "not_coming";
  if (raw === "everyone" || raw === "all") return "everyone";
  return "coming";
}

function companionLabel(person: PartyPerson): string {
  const name = `${person.firstName} ${person.lastName}`.trim();
  if (!name) return "";
  const age = person.age?.trim();
  return age ? `${name} (age ${age})` : name;
}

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

function cellValue(r: RsvpRecord, column: RsvpCsvColumnId): string {
  switch (column) {
    case "primaryName":
      return r.fullName || `${r.firstName} ${r.lastName}`.trim();
    case "status":
      return formatStatus(r);
    case "guestCount":
      return String(r.guestCount ?? "");
    case "guests":
      return formatAdditionalGuests(r);
    case "email":
      return r.email || "";
    case "phone":
      return r.phone || "";
    case "dietary":
      return formatDietary(r);
    case "notes":
      return formatNotes(r);
    case "submitted":
      return formatTimestamp(r.formCompletedAt || r.createdAt);
    case "updated":
      return formatTimestamp(r.updatedAt);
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
  for (const r of rsvps) {
    lines.push(columns.map((col) => escapeCsvCell(cellValue(r, col))).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function rsvpExportFilename(audience: RsvpExportAudience): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const slug =
    audience === "coming" ? "coming" : audience === "not_coming" ? "not-coming" : "everyone";
  return `rsvp-guest-list-${slug}-${stamp}.csv`;
}