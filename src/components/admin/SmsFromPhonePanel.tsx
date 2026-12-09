"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildGroupSmsUrl,
  buildSingleSmsUrl,
  defaultPartySmsBody,
  detectSmsClientPlatform,
  formatPhonesForClipboard,
  IOS_GROUP_SMS_SOFT_LIMIT,
  normalizePhoneForSms,
  pickPhoneRecipients,
  pickSegmentRsvps,
  type SmsAudienceSegment,
  type SmsSendMode,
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
  const [sendMode, setSendMode] = useState<SmsSendMode>(() =>
    detectSmsClientPlatform() === "android" ? "one-by-one" : "group",
  );
  const [oneByOneIndex, setOneByOneIndex] = useState(0);
  const [oneByOneStarted, setOneByOneStarted] = useState(false);
  const [oneByOneFinished, setOneByOneFinished] = useState(false);
  const awaitingMessagesReturn = useRef(false);
  const lastReturnHandledAt = useRef(0);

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

  const segmentRsvps = useMemo(
    () =>
      pickSegmentRsvps(
        rsvps,
        segment,
        segment === "selected" ? selectedIds : undefined,
      ),
    [rsvps, segment, selectedIds],
  );

  const missingPhoneCount = segmentRsvps.length - recipients.length;

  const phoneLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of recipients) {
      const n = normalizePhoneForSms(r.phone);
      if (!n || map.has(n)) continue;
      const name = r.fullName?.trim() || [r.firstName, r.lastName].filter(Boolean).join(" ").trim();
      map.set(n, name || r.phone);
    }
    return map;
  }, [recipients]);

  const labelForPhone = useCallback(
    (phone: string) => phoneLabels.get(phone) ?? phone,
    [phoneLabels],
  );

  const smsUrl = useMemo(
    () => buildGroupSmsUrl({ phones, body, platform }),
    [phones, body, platform],
  );

  const currentPhone = phones[oneByOneIndex] ?? null;
  const singleSmsUrl = useMemo(
    () =>
      currentPhone
        ? buildSingleSmsUrl({ phone: currentPhone, body, platform })
        : null,
    [currentPhone, body, platform],
  );

  useEffect(() => {
    setOneByOneIndex(0);
    setOneByOneStarted(false);
    setOneByOneFinished(false);
    awaitingMessagesReturn.current = false;
  }, [phones, segment, sendMode]);

  const copy = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onFlash(okMsg);
    } catch {
      onFlash("Couldn’t copy — select and copy manually", "warn");
    }
  };

  const openSmsUrl = useCallback((url: string) => {
    awaitingMessagesReturn.current = true;
    window.location.href = url;
  }, []);

  const openGroupMessages = () => {
    if (!smsUrl) {
      onFlash("No phone numbers in this group", "warn");
      return;
    }
    openSmsUrl(smsUrl);
  };

  const openOneByOneAt = useCallback(
    (index: number) => {
      const phone = phones[index];
      if (!phone) {
        onFlash("No more numbers in this list", "warn");
        awaitingMessagesReturn.current = false;
        return;
      }
      const url = buildSingleSmsUrl({ phone, body, platform });
      if (!url) {
        onFlash("Invalid number", "warn");
        return;
      }
      setOneByOneIndex(index);
      setOneByOneStarted(true);
      openSmsUrl(url);
    },
    [phones, body, platform, openSmsUrl, onFlash],
  );

  const advanceOneByOne = useCallback(
    (openMessages: boolean) => {
      const next = oneByOneIndex + 1;
      if (next >= phones.length) {
        awaitingMessagesReturn.current = false;
        setOneByOneFinished(true);
        onFlash("All guests texted — you’re done!", "ok");
        return;
      }
      if (openMessages) openOneByOneAt(next);
      else setOneByOneIndex(next);
    },
    [oneByOneIndex, phones.length, openOneByOneAt, onFlash],
  );

  const skipOneByOne = useCallback(() => {
    const next = oneByOneIndex + 1;
    awaitingMessagesReturn.current = false;
    if (next >= phones.length) {
      setOneByOneIndex(Math.max(0, phones.length - 1));
      onFlash("Skipped to the end of the list", "ok");
      return;
    }
    setOneByOneIndex(next);
    onFlash(`Skipped to ${next + 1} of ${phones.length}`, "ok");
  }, [oneByOneIndex, phones.length, onFlash]);

  useEffect(() => {
    if (sendMode !== "one-by-one") return;

    const onReturnToPage = () => {
      if (document.visibilityState === "hidden") return;
      if (!awaitingMessagesReturn.current) return;
      const now = Date.now();
      if (now - lastReturnHandledAt.current < 900) return;
      lastReturnHandledAt.current = now;
      awaitingMessagesReturn.current = false;
      advanceOneByOne(true);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") onReturnToPage();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onReturnToPage);
    window.addEventListener("focus", onReturnToPage);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onReturnToPage);
      window.removeEventListener("focus", onReturnToPage);
    };
  }, [sendMode, advanceOneByOne]);

  const atLastGuest = phones.length > 0 && oneByOneIndex >= phones.length - 1;

  const messageFieldLabel =
    sendMode === "one-by-one"
      ? "Message for every guest (edit here first — same text in each chat)"
      : "Message (optional — edit before sending in Messages)";

  return (
    <section className="admin-panel border border-neon-teal/35 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-bold tracking-wide">Text from this phone</h2>
        <p className="mt-1 text-sm text-violet-200 leading-relaxed">
          Mass email goes through the site; texts don’t. This opens{" "}
          <strong className="text-white font-semibold">Messages</strong> on the phone Kathy is
          holding — guests pre-filled when the OS allows it. Nothing is sent until she taps Send.
          Guest phones (Android vs iPhone) don’t change the link; only Kathy’s phone and browser
          matter.
        </p>
        {detected === "unknown" && (
          <p className="mt-2 text-xs text-neon-gold leading-relaxed">
            On a computer? Use <strong className="text-white font-semibold">Copy SMS link</strong>{" "}
            and open it in <strong className="text-white font-semibold">Safari on Kathy’s iPhone</strong>
            , or open Admin on her phone directly.
          </p>
        )}
        {detected === "android" && (
          <p className="mt-2 text-xs text-neon-gold leading-relaxed">
            Android can’t reliably fill a big group thread from a web link — use{" "}
            <strong className="text-white font-semibold">One by one</strong> (default here) or copy
            numbers and paste into Messages.
          </p>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className="label-muted">How should Messages open?</legend>
        <label className="flex items-start gap-2 text-sm text-violet-200 cursor-pointer">
          <input
            type="radio"
            name="sms-send-mode"
            className="mt-1"
            checked={sendMode === "group"}
            onChange={() => setSendMode("group")}
          />
          <span>
            <strong className="text-white font-semibold">Group chat</strong> — one thread with every
            number filled in (works best on{" "}
            <strong className="text-white font-semibold">iPhone Safari</strong>; Android often
            opens only one person).
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-violet-200 cursor-pointer">
          <input
            type="radio"
            name="sms-send-mode"
            className="mt-1"
            checked={sendMode === "one-by-one"}
            onChange={() => setSendMode("one-by-one")}
          />
          <span>
            <strong className="text-white font-semibold">One by one</strong> — same message to each
            guest, one chat at a time. After Send, coming back to Safari opens the next guest
            automatically.
          </span>
        </label>
      </fieldset>

      <label className="block">
        <span className="label-muted">{messageFieldLabel}</span>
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
        <p className="mt-2 text-xs text-violet-400 leading-relaxed">
          We don’t know if a guest uses iPhone or Android — RSVPs only store phone numbers, and
          both can receive the same text. To send in two smaller waves, check the guests for batch A
          on the RSVP list, pick <strong className="text-violet-200">Only RSVPs I checked</strong>,
          text them, then repeat with batch B.
        </p>
      </label>

      <p className="text-sm text-neon-teal">
        <strong className="text-white">{phones.length}</strong> unique number
        {phones.length === 1 ? "" : "s"} in this group
        {recipients.length !== phones.length && recipients.length > 0
          ? ` (${recipients.length} RSVPs — duplicates merged)`
          : ""}
      </p>
      {missingPhoneCount > 0 && (
        <p className="text-xs text-violet-400 leading-relaxed">
          {missingPhoneCount} RSVPs in this audience have no usable phone number (too short or blank)
          — they’re not in the list above.
        </p>
      )}
      {sendMode === "group" && platform === "android" && phones.length > 1 && (
        <p className="text-xs text-neon-gold leading-relaxed">
          Group links on Android usually won’t pre-fill every guest. Switch to One by one, or check
          “Use iPhone/Mac link” and open the copied link on Kathy’s iPhone.
        </p>
      )}
      {sendMode === "group" &&
        platform === "ios" &&
        phones.length > IOS_GROUP_SMS_SOFT_LIMIT && (
          <p className="text-xs text-neon-gold leading-relaxed">
            {phones.length} numbers may be too many for one Messages link. Try One by one, or send in
            a few smaller batches from checked RSVPs.
          </p>
        )}

      {sendMode === "group" ? (
        <p className="text-sm text-violet-200 leading-relaxed">
          Tap <strong className="text-white font-semibold">Text guests from this phone</strong> to open
          Messages with this group filled in. Give it about{" "}
          <strong className="text-white font-semibold">10 seconds</strong> for every contact to load,
          adjust the message if you want, then tap Send.
        </p>
      ) : (
        <div className="text-sm text-violet-200 leading-relaxed space-y-2">
          <p>
            Customize the message above, then tap{" "}
            <strong className="text-white font-semibold">Send mass text</strong>. Messages opens for
            guest 1 with that text pre-filled. Tap Send there, then switch back to Safari — the next
            guest’s compose opens on its own with the same message.
          </p>
          <p className="text-xs text-violet-400 leading-relaxed">
            iOS can’t tell when you hit Send; auto-advance runs when you return to this page in the
            browser. Use Next or Skip if the next chat doesn’t open.
          </p>
          {oneByOneStarted && phones.length > 0 && (
            <p className="text-neon-teal">
              <strong className="text-white">
                {oneByOneFinished
                  ? `Finished — ${phones.length} of ${phones.length}`
                  : `${oneByOneIndex + 1} of ${phones.length}`}
              </strong>
              {currentPhone && !oneByOneFinished ? (
                <>
                  {" "}
                  — <span className="text-white">{labelForPhone(currentPhone)}</span>{" "}
                  <span className="text-violet-400 text-xs">({currentPhone})</span>
                </>
              ) : null}
            </p>
          )}
        </div>
      )}

      {detected === "android" && (
        <label className="inline-flex items-center gap-2 text-xs text-violet-300">
          <input
            type="checkbox"
            checked={forceIosLink}
            onChange={(e) => setForceIosLink(e.target.checked)}
          />
          Use iPhone/Mac link (copy and open on Kathy’s iPhone — not for sending from this Android)
        </label>
      )}

      <div className="flex flex-wrap gap-2">
        {sendMode === "group" ? (
          <button
            type="button"
            className="btn-green-solid disabled:opacity-50"
            disabled={!smsUrl}
            onClick={openGroupMessages}
          >
            Text guests from this phone
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn-green-solid disabled:opacity-50"
              disabled={!singleSmsUrl || phones.length === 0}
              onClick={() => openOneByOneAt(oneByOneIndex)}
            >
              {oneByOneStarted ? "Open Messages for this guest" : "Send mass text"}
            </button>
            {oneByOneStarted && (
              <>
                <button
                  type="button"
                  className="btn-pink-outline text-xs disabled:opacity-50"
                  disabled={phones.length === 0 || atLastGuest}
                  onClick={() => advanceOneByOne(true)}
                >
                  Next guest
                </button>
                <button
                  type="button"
                  className="btn-pink-outline text-xs disabled:opacity-50"
                  disabled={phones.length === 0 || atLastGuest}
                  onClick={skipOneByOne}
                >
                  Skip
                </button>
              </>
            )}
          </>
        )}
        <button
          type="button"
          className="btn-pink-outline text-xs disabled:opacity-50"
          disabled={phones.length === 0}
          onClick={() => void copy(formatPhonesForClipboard(phones), "Phone numbers copied")}
        >
          Copy numbers
        </button>
        {sendMode === "group" && (
          <button
            type="button"
            className="btn-pink-outline text-xs disabled:opacity-50"
            disabled={!smsUrl}
            onClick={() => void copy(smsUrl!, "SMS link copied — paste into Safari on Kathy’s phone")}
          >
            Copy SMS link
          </button>
        )}
      </div>

      {sendMode === "group" && phones.length > 0 && phones.length <= 8 && (
        <p className="text-[10px] text-violet-400 break-all">Preview link: {smsUrl}</p>
      )}
      {sendMode === "one-by-one" && singleSmsUrl && phones.length <= 8 && (
        <p className="text-[10px] text-violet-400 break-all">Preview link: {singleSmsUrl}</p>
      )}
    </section>
  );
}