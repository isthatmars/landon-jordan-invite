"use client";

import { useCallback, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { LiveWindowState } from "@/lib/live-window";

type Guest = {
  email: string;
  firstName: string;
  known: boolean;
};

type Props = {
  window: LiveWindowState;
  siteUrl: string;
};

type Toast = { kind: "ok" | "warn"; text: string } | null;

const ACCEPT = "image/*,video/*,.heic,.heif,.mov,.mp4,.webm";

export function LiveUpload({ window: liveWindow, siteUrl }: Props) {
  const [guest, setGuest] = useState<Guest | null>(null);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [needName, setNeedName] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const flash = useCallback((text: string, kind: "ok" | "warn" = "ok") => {
    setToast({ text, kind });
    window.setTimeout(() => setToast(null), 4200);
  }, []);

  const onLookup = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/live/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        email?: string;
        known?: boolean;
        firstName?: string | null;
        greet?: string | null;
      } | null;
      if (!res.ok || !data?.ok) {
        flash(data?.error || "Could not check that email.", "warn");
        return;
      }
      const knownName = (data.firstName || "").trim();
      if (data.known && knownName) {
        setGuest({ email: data.email || email, firstName: knownName, known: true });
        setNeedName(false);
        flash(data.greet || `Hey ${knownName}!`);
      } else {
        setNeedName(true);
        setGuest(null);
      }
    } catch {
      flash("Network error — try again.", "warn");
    } finally {
      setBusy(false);
    }
  };

  const continueAsGuest = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!cleaned.includes("@")) {
      flash("Enter a valid email.", "warn");
      return;
    }
    setGuest({
      email: cleaned,
      firstName: firstName.trim(),
      known: false,
    });
  };

  const uploadFiles = async (files: FileList | File[]) => {
    if (!guest || busy) return;
    const list = Array.from(files).filter((f) => f.size > 0);
    if (!list.length) return;

    setBusy(true);
    setProgress({ done: 0, total: list.length });
    let okCount = 0;
    let failCount = 0;
    let lastError = "";

    for (let i = 0; i < list.length; i++) {
      const file = list[i]!;
      const form = new FormData();
      form.set("email", guest.email);
      if (guest.firstName) form.set("firstName", guest.firstName);
      form.set("file", file, file.name);
      try {
        const res = await fetch("/api/live/upload", { method: "POST", body: form });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (res.ok && data?.ok) okCount += 1;
        else {
          failCount += 1;
          lastError = data?.error || "Upload failed.";
        }
      } catch {
        failCount += 1;
        lastError = "Network error.";
      }
      setProgress({ done: i + 1, total: list.length });
    }

    setBusy(false);
    setProgress(null);
    if (inputRef.current) inputRef.current.value = "";

    if (okCount && !failCount) {
      flash(okCount === 1 ? "Got it — photo/video uploaded!" : `${okCount} uploads received!`);
    } else if (okCount && failCount) {
      flash(`${okCount} uploaded, ${failCount} failed. ${lastError}`, "warn");
    } else {
      flash(lastError || "Upload failed.", "warn");
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    if (event.dataTransfer.files?.length) void uploadFiles(event.dataTransfer.files);
  };

  if (!liveWindow.open) {
    const before = liveWindow.phase === "before";
    return (
      <section className="live-panel live-panel--closed">
        <p className="live-kicker">Live Event Gallery</p>
        <h1 className="live-title">{before ? "Almost time" : "Uploads closed"}</h1>
        <p className="live-lead">{liveWindow.message}</p>
        <p className="live-meta">
          Window: Sat Dec 20 – Mon Dec 22, 2026 · America/New_York
        </p>
        <p className="live-note">
          After the weekend, scroll the gallery above to see everyone’s approved uploads.
        </p>
        <a className="live-link" href={siteUrl}>
          Back to the invite
        </a>
      </section>
    );
  }

  if (!guest) {
    return (
      <section className="live-panel">
        <p className="live-kicker">Live Event Gallery</p>
        <h1 className="live-title">Share the night</h1>
        <p className="live-lead">
          Drop photos & videos from your camera roll. Start with the email on your RSVP.
        </p>

        {!needName ? (
          <form className="live-form" onSubmit={onLookup}>
            <label className="live-label" htmlFor="live-email">
              Email
            </label>
            <input
              id="live-email"
              className="live-input"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@email.com"
            />
            <button className="live-btn" type="submit" disabled={busy}>
              {busy ? "Checking…" : "Continue"}
            </button>
          </form>
        ) : (
          <form className="live-form" onSubmit={continueAsGuest}>
            <p className="live-note">We don’t have an RSVP on that email — you can still upload.</p>
            <label className="live-label" htmlFor="live-email-2">
              Email
            </label>
            <input
              id="live-email-2"
              className="live-input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <label className="live-label" htmlFor="live-name">
              First name <span className="live-optional">(optional)</span>
            </label>
            <input
              id="live-name"
              className="live-input"
              type="text"
              autoComplete="given-name"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="Your name"
            />
            <button className="live-btn" type="submit">
              Continue to upload
            </button>
            <button
              className="live-btn live-btn--ghost"
              type="button"
              onClick={() => {
                setNeedName(false);
                setFirstName("");
              }}
            >
              Use a different email
            </button>
          </form>
        )}

        {toast ? <p className={`live-toast live-toast--${toast.kind}`}>{toast.text}</p> : null}
      </section>
    );
  }

  return (
    <section className="live-panel">
      <p className="live-kicker">Live Event Gallery</p>
      <h1 className="live-title">
        {guest.firstName ? `Hey ${guest.firstName}!` : "You’re in"}
      </h1>
      <p className="live-lead">
        Add as many photos and videos as you want — from your camera roll or desktop.
      </p>
      <p className="live-meta">{guest.email}</p>

      <div
        className={`live-drop${dragOver ? " is-over" : ""}${busy ? " is-busy" : ""}`}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <input
          ref={inputRef}
          id="live-files"
          className="live-file-input"
          type="file"
          accept={ACCEPT}
          multiple
          disabled={busy}
          onChange={(e) => {
            if (e.target.files?.length) void uploadFiles(e.target.files);
          }}
        />
        <label htmlFor="live-files" className="live-drop-label">
          <span className="live-drop-cta">{busy ? "Uploading…" : "Choose photos & videos"}</span>
          <span className="live-drop-hint">or drag & drop · multiple OK</span>
        </label>
      </div>

      {progress ? (
        <div className="live-progress" role="status" aria-live="polite">
          <div
            className="live-progress-bar"
            style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
          />
          <p className="live-progress-text">
            {progress.done} / {progress.total}
          </p>
        </div>
      ) : null}

      <button
        type="button"
        className="live-btn live-btn--ghost"
        disabled={busy}
        onClick={() => {
          setGuest(null);
          setNeedName(false);
          setFirstName("");
        }}
      >
        Switch email
      </button>

      {toast ? <p className={`live-toast live-toast--${toast.kind}`}>{toast.text}</p> : null}
    </section>
  );
}
