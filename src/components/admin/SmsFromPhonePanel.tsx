"use client";

import { useMemo, useState } from "react";
import {
  buildGroupSmsUrl,
  defaultPartySmsBody,
  detectSmsClientPlatform,
  formatPhonesForClipboard,
  pickPhoneRecipients,
  smsRecipientWarnings,
  type SmsAudienceSegment,
  uniqueSmsPhones,
} from "@/lib/sms-deep-link";
import type { RsvpRecord, SiteContent } from "@/lib/types";

type Flash = (msg: string, tone?: "ok" | "warn") => void;

export function SmsFromPhonePanel({
  rsvps,
  selectedIds,
  content,
  onFlash,
}: {
  rsvps: RsvpRecord[];
  selectedIds: string[];
  content: SiteContent | null;
  onFlash: Flash;
}) {
  const [segment, setSegment] = useState<SmsAudienceSegment>("attending");
  const [body, setBody] = useState(() => defaultPartySmsBody(content));
  const [forceIosLink, setForceIosLink] = useState(false);

  const detected = useMemo(() => detectSmsClientPlatform(), []);
  const platform =
    forceIosLink || detected !== "android"
      ? "ios"
      : "android";

  const recipients = useMemo(
    () =>
      pickPhoneRecipients(
        rsvps,
        segment,
        segment === "selected" ? selectedIds : undefined,
      ),
    [rsvps, segment, selectedIds],
  );

  const phones = useMemo(() => uniqueSmsPhones(recipients), [recipients]);
  const smsUrl = useMemo(
    () => buildGroupSmsUrl({ phones, body, platform }),
    [phones, body, platform],
  );
  const warnings = useMemo(() => smsRecipientWarnings(phones.length), [phones.length]);

  const copy = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onFlash(okMsg);
    } catch {
      onFlash("Couldn’t copy — select and copy manually", "warn");
    }
  };

  const openMessages = () => {
    if (!smsUrl) {
      onFlash("No phone numbers in this group", "warn");
      return;
    }
    window.location.href = smsUrl;
  };

  return (
    <section className="admin-panel border border-neon-teal/35 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-bold tracking-wide">Text from this phone</h2>
        <p className="mt-1 text-sm text-violet-200 leading-relaxed">
          Mass email goes through the site; texts don’t. This opens{" "}
          <strong className="text-white font-semibold">Messages</strong> on Kathy’s iPhone (or Mac)
          with guests pre-filled — you review and tap Send. Nothing is sent automatically.
        </p>
      </div>

      <label className="block">
        <span className="label-muted">Message (optional — edit before sending in Messages)</span>
        <textarea
          className="input-dark min-h-[100px]"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>

      <label className="block">
        <span className="label-muted">Who should be on the text?</span>
        <select
          className="input-dark"
          value={segment}
          onChange={(e) => setSegment(e.target.value as SmsAudienceSegment)}
        >
          <option value="selected">
            Only RSVPs I checked ({selectedIds.length} selected ·{" "}
            {pickPhoneRecipients(rsvps, "selected", selectedIds).length} with phone)
          </option>
          <option value="attending">Everyone who’s coming (with a phone)</option>
          <option value="all">Everyone with a phone on file</option>
          <option value="incomplete">Started RSVP but didn’t finish (with phone)</option>
        </select>
      </label>

      <p className="text-sm text-neon-teal">
        <strong className="text-white">{phones.length}</strong> unique number
        {phones.length === 1 ? "" : "s"} in this group
        {recipients.length !== phones.length && recipients.length > 0
          ? ` (${recipients.length} RSVPs — duplicates merged)`
          : ""}
      </p>

      <ul className="text-xs text-amber-200/95 space-y-1 list-disc pl-4">
        {warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
        <li>
          iPhone uses a <strong className="text-amber-100">group MMS thread</strong> when there are
          multiple recipients — guests may see each other’s numbers.
        </li>
        <li>
          Link format on this device:{" "}
          <span className="text-violet-300">
            {platform === "android" ? "Android multi-recipient" : "iOS / Mac `open?addresses=`"}
          </span>
          {(detected === "unknown" || detected === "android") && (
            <label className="ml-2 inline-flex items-center gap-1 text-violet-200">
              <input
                type="checkbox"
                checked={forceIosLink || detected !== "android"}
                onChange={(e) => setForceIosLink(e.target.checked)}
              />
              Use iPhone/Mac link (for Kathy)
            </label>
          )}
        </li>
      </ul>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-green-solid disabled:opacity-50"
          disabled={!smsUrl}
          onClick={openMessages}
        >
          Text guests from this phone
        </button>
        <button
          type="button"
          className="btn-pink-outline text-xs disabled:opacity-50"
          disabled={phones.length === 0}
          onClick={() => void copy(formatPhonesForClipboard(phones), "Phone numbers copied")}
        >
          Copy numbers
        </button>
        <button
          type="button"
          className="btn-pink-outline text-xs disabled:opacity-50"
          disabled={!smsUrl}
          onClick={() => void copy(smsUrl!, "SMS link copied — paste into Safari on Kathy’s phone")}
        >
          Copy SMS link
        </button>
      </div>

      {phones.length > 0 && phones.length <= 8 && (
        <p className="text-[10px] text-violet-400 break-all">Preview link: {smsUrl}</p>
      )}
    </section>
  );
}