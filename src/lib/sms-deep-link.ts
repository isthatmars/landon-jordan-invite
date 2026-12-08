import type { MessageLog, RsvpRecord, SiteContent } from "@/lib/types";

export type SmsAudienceSegment = "selected" | "attending" | "all" | "incomplete";

/** Some iOS builds struggle above ~10; group MMS also gets unwieldy. */
export const SMS_RECIPIENT_CAUTION_COUNT = 10;
/** Reported failures on some devices beyond ~25 addresses in one `sms:` link. */
export const SMS_RECIPIENT_SOFT_LIMIT = 25;

export type SmsClientPlatform = "ios" | "android" | "unknown";

function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

/** Normalize to E.164-ish `+1…` for US 10-digit numbers; keeps other lengths as `+digits`. */
export function normalizePhoneForSms(phone: string): string | null {
  const d = phoneDigits(phone);
  if (d.length < 7) return null;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return `+${d}`;
}

export function pickPhoneRecipients(
  rsvps: RsvpRecord[],
  segment: SmsAudienceSegment | MessageLog["segment"],
  ids?: string[],
): RsvpRecord[] {
  if (segment === "one" || segment === "selected") {
    const set = new Set(ids || []);
    return rsvps.filter((r) => set.has(r.id) && normalizePhoneForSms(r.phone));
  }
  if (segment === "attending") {
    return rsvps.filter(
      (r) =>
        (r.status === "confirmed" || r.attend === "yes") &&
        Boolean(normalizePhoneForSms(r.phone)),
    );
  }
  if (segment === "incomplete") {
    return rsvps.filter(
      (r) =>
        (r.abandoned || r.status === "incomplete") &&
        Boolean(normalizePhoneForSms(r.phone)),
    );
  }
  return rsvps.filter((r) => Boolean(normalizePhoneForSms(r.phone)));
}

export function uniqueSmsPhones(rsvps: RsvpRecord[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rsvps) {
    const n = normalizePhoneForSms(r.phone);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

export function detectSmsClientPlatform(): SmsClientPlatform {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  // macOS Messages understands the iOS multi-recipient scheme.
  if (/Macintosh|Mac OS X/i.test(ua)) return "ios";
  return "unknown";
}

/**
 * Build a device-specific `sms:` URL that opens the native composer (no server send).
 *
 * iOS / macOS multi-recipient: `sms://open?addresses=a,b;?&body=…` (undocumented but widely used).
 * Android multi-recipient: `sms:num1,num2;?&body=…`
 */
export function dedupeNormalizedPhones(phones: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of phones) {
    const n = normalizePhoneForSms(raw);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

export function buildGroupSmsUrl(opts: {
  phones: string[];
  body?: string;
  platform?: SmsClientPlatform;
}): string | null {
  const phones = dedupeNormalizedPhones(opts.phones);
  if (phones.length === 0) return null;

  const addresses = phones.join(",");
  const trimmedBody = opts.body?.trim();
  const encodedBody = trimmedBody ? encodeURIComponent(trimmedBody) : "";
  const platform = opts.platform ?? detectSmsClientPlatform();

  if (platform === "android") {
    if (encodedBody) return `sms:${addresses};?&body=${encodedBody}`;
    return `sms:${addresses}`;
  }

  if (encodedBody) return `sms://open?addresses=${addresses};?&body=${encodedBody}`;
  return `sms://open?addresses=${addresses}`;
}

export function formatPhonesForClipboard(phones: string[]): string {
  return phones.join("\n");
}

export function defaultPartySmsBody(content: SiteContent | null): string {
  const date = content?.eventDate?.trim() || "soon";
  const venue = content?.eventVenue?.trim();
  const where = venue ? ` at ${venue}` : "";
  const url = "https://www.landonandjordan.com";
  return `Hey! Quick note from Landon & Jordan's crew — ${date}${where}. Details & RSVP: ${url}`;
}

export function smsRecipientWarnings(count: number): string[] {
  const warnings: string[] = [];
  if (count === 0) {
    warnings.push("No phone numbers in this group — pick another audience or finish RSVPs.");
  }
  if (count > SMS_RECIPIENT_CAUTION_COUNT) {
    warnings.push(
      `${count} numbers may be heavy for one group thread on iPhone — Apple does not document limits; some phones fail above ~10–25. You can send in batches from RSVPs.`,
    );
  }
  if (count > SMS_RECIPIENT_SOFT_LIMIT) {
    warnings.push(
      `This exceeds our soft limit (${SMS_RECIPIENT_SOFT_LIMIT}+). Strongly consider splitting into two texts.`,
    );
  }
  warnings.push(
    "Opens Messages on this device — texts send from Kathy’s number after you tap Send. This is not automated SMS.",
  );
  return warnings;
}