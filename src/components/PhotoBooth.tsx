"use client";

/**
 * 80s Photo Booth — LOCKS (see PHOTO_BOOTH.md):
 * 1. Fixed OpenArt environment plate (`/images/booth/environment.jpg`) for every step.
 * 2. Entry = large two-column panel: left Polaroid + camera prop (~45%), right path choice
 *    (current → AI transform, or already-80s → throwback slideshow). Dropzone lives on Upload.
 *    On-screen Polaroid frame has no logo; downloads are raw AI photos only.
 * 3. AI via OpenAI → OpenArt → Gemini (`/api/booth/generate` → `src/lib/booth/ai.ts`).
 */

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BOOTH_GUEST_MESSAGES,
  guestVisibleBoothError,
} from "@/lib/booth/guestMessages";
import {
  PARTY_SLIDESHOW_CLOSED,
  PARTY_SLIDESHOW_CLOSED_MESSAGE,
} from "@/lib/booth/galleryClosed";
import { readBoothJson } from "@/lib/booth/http";
import {
  clearBoothFlowSnapshot,
  readBoothFlowSnapshot,
  writeBoothFlowSnapshot,
} from "@/lib/booth/draftClient";
import { emitBoothRsvpHandoff } from "@/lib/booth/rsvpBridge";
import { scrollToSection } from "@/lib/scrollToSection";

type Step =
  | "entry"
  | "auth"
  | "myphotos"
  | "upload"
  | "confirm"
  | "generate"
  | "ready"
  | "submitted"
  | "throwback";

type Guest = {
  email: string;
  firstName: string;
  rsvpId: string | null;
  hasRsvp: boolean;
  attend: string | null;
};

type PhotoItem = {
  id: string;
  kind: "ai" | "throwback";
  status: string;
  createdAt: string;
  submittedToGalleryAt: string | null;
  errorMessage: string | null;
  url: string | null;
};

type Rate = {
  remaining: number;
  limit: number;
  resetAt: string | null;
  allowed: boolean;
};

const STEPS_AI = ["Choose", "Upload", "Confirm", "Generate", "Preview", "Complete"] as const;

const CONSENT =
  "I understand my photo may be reviewed before appearing in the party gallery/slideshow. Unpublished booth drafts (including AI originals and results) are kept up to 24 hours, then deleted automatically. I confirm I have the right to upload this photo.";

/** Soft cap so one throwback batch can't overwhelm temp storage / gallery moderation. */
const THROWBACK_MAX_FILES = 12;

/** Soft ceiling while waiting on OpenAI (~15–45s). Never hits finalize % until the request returns. */
const PROGRESS_START = 10;
const PROGRESS_SOFT_CAP = 90;
/** Characteristic time (ms) for 1−e^(−t/τ). ~63% of the climb at 16s; mid-range for typical edits. */
const PROGRESS_TAU_MS = 16000;
const PROGRESS_TICK_MS = 200;
const PROGRESS_WAIT_MAX = 89.5;

function firstNameOf(guest: Guest | null) {
  return guest?.firstName?.trim() || "";
}

/** Asymptotic wait progress: slow climb, most time mid-range, never reaches soft cap. */
function waitProgressAt(elapsedMs: number) {
  const climb = PROGRESS_SOFT_CAP - PROGRESS_START;
  const raw = PROGRESS_START + climb * (1 - Math.exp(-elapsedMs / PROGRESS_TAU_MS));
  return Math.min(raw, PROGRESS_WAIT_MAX);
}

export function PhotoBooth() {
  const [step, setStep] = useState<Step>("entry");
  const [mode, setMode] = useState<"ai" | "throwback">("ai");
  const [guest, setGuest] = useState<Guest | null>(null);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [rate, setRate] = useState<Rate | null>(null);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);

  const [uploadId, setUploadId] = useState<string | null>(null);
  const [uploadIds, setUploadIds] = useState<string[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const localPreviewRef = useRef<string | null>(null);
  const localPreviewsRef = useRef<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [galleryAddedCount, setGalleryAddedCount] = useState(0);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [progress, setProgress] = useState(12);
  const [flash, setFlash] = useState(false);
  const [propFlash, setPropFlash] = useState(false);
  const [polaroidPhase, setPolaroidPhase] = useState<"idle" | "eject" | "develop" | "ready">("idle");
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultId, setResultId] = useState<string | null>(null);
  const [draftExpiresAt, setDraftExpiresAt] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<PhotoItem | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [rsvpPrompt, setRsvpPrompt] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingAction = useRef<
    "ai" | "throwback" | "myphotos" | "download" | null
  >(null);
  const pendingDownloadId = useRef<string | null>(null);
  const pendingFile = useRef<File | null>(null);
  const pendingFiles = useRef<File[] | null>(null);
  const propFlashTimer = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const progressStartedAtRef = useRef(0);
  const progressValueRef = useRef(12);
  const rsvpPromptedFor = useRef<string | null>(null);

  const clearProgressTicker = useCallback(() => {
    if (progressTimerRef.current != null) {
      window.clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }, []);

  const setProgressBoth = useCallback((value: number) => {
    progressValueRef.current = value;
    setProgress(value);
  }, []);

  const startProgressTicker = useCallback(() => {
    clearProgressTicker();
    progressStartedAtRef.current = performance.now();
    setProgressBoth(PROGRESS_START);
    progressTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - progressStartedAtRef.current;
      setProgressBoth(waitProgressAt(elapsed));
    }, PROGRESS_TICK_MS);
  }, [clearProgressTicker, setProgressBoth]);

  /** Request finished — ease through finalize (~95%) then 100% without a hard jump from mid-range. */
  const completeProgress = useCallback(async () => {
    clearProgressTicker();
    const from = progressValueRef.current;
    const targets =
      from < 70 ? [Math.max(from + 8, 72), 88, 95, 100] : from < 90 ? [92, 95, 100] : [95, 100];
    for (const target of targets) {
      setProgressBoth(target);
      await new Promise((r) => setTimeout(r, target === 100 ? 220 : 320));
    }
  }, [clearProgressTicker, setProgressBoth]);

  useEffect(() => () => clearProgressTicker(), [clearProgressTicker]);
  const applyDraft = useCallback(
    (
      latest?: {
        photoId: string;
        rawUrl: string;
        draftExpiresAt: string;
        kind: "ai" | "throwback";
      } | null,
    ) => {
      const snap = readBoothFlowSnapshot();
      const pick =
        latest ||
        (snap?.resultId && snap.resultUrl
          ? {
              photoId: snap.resultId,
              rawUrl: snap.resultUrl,
              draftExpiresAt: snap.draftExpiresAt,
              kind: "ai" as const,
            }
          : null);
      if (!pick?.photoId || !pick.rawUrl) return;
      if (new Date(pick.draftExpiresAt).getTime() < Date.now()) {
        clearBoothFlowSnapshot();
        return;
      }
      setResultId(pick.photoId);
      setResultUrl(pick.rawUrl);
      setDraftExpiresAt(pick.draftExpiresAt);
      if (snap?.step === "ready" || snap?.step === "submitted") {
        setStep(snap.step as Step);
        if (snap.step === "ready" || snap.step === "submitted") {
          setPolaroidPhase("ready");
        }
      }
    },
    [],
  );

  const persistDraftFlow = useCallback(
    (flowStep: Step, opts?: { draftExpiresAt?: string | null }) => {
      const exp = opts?.draftExpiresAt || draftExpiresAt;
      if (!resultId || !resultUrl || !exp) return;
      writeBoothFlowSnapshot({
        step: flowStep,
        resultId,
        resultUrl,
        uploadId,
        draftExpiresAt: exp,
      });
    },
    [draftExpiresAt, resultId, resultUrl, uploadId],
  );

  const refreshSession = useCallback(async () => {
    const res = await fetch("/api/booth/session");
    const data = await readBoothJson<{
      authenticated?: boolean;
      anonymous?: boolean;
      guest?: Guest | null;
      photos?: PhotoItem[];
      latestDraft?: {
        photoId: string;
        rawUrl: string;
        draftExpiresAt: string;
        kind: "ai" | "throwback";
      } | null;
      rate?: Rate | null;
      ai?: { configured?: boolean };
      error?: string;
    }>(res);
    setAiConfigured(Boolean(data.ai?.configured));
    if (data.authenticated && data.guest) {
      setGuest(data.guest);
      setPhotos(data.photos || []);
      setRate(data.rate || null);
      setEmail(data.guest.email || "");
      setFirstName(data.guest.firstName || "");
    } else {
      setGuest(null);
      setPhotos(data.photos || []);
      setRate(data.rate ?? null);
    }
    applyDraft(data.latestDraft || null);
    setLoading(false);
    return data;
  }, [applyDraft]);

  const offerRsvpHandoff = useCallback(
    (current: Guest | null, opts?: { forcePopup?: boolean }) => {
      if (!current?.email) return;
      if (current.hasRsvp) {
        emitBoothRsvpHandoff({
          firstName: current.firstName || "",
          email: current.email,
          hasRsvp: true,
          prefill: false,
          source: "submitted",
        });
        setRsvpPrompt(false);
        return;
      }
      emitBoothRsvpHandoff({
        firstName: current.firstName || firstName,
        email: current.email || email,
        hasRsvp: false,
        prefill: true,
        source: "submitted",
      });
      const key = `${current.email}:${resultId || "done"}`;
      if (opts?.forcePopup || rsvpPromptedFor.current !== key) {
        rsvpPromptedFor.current = key;
        setRsvpPrompt(true);
      }
    },
    [email, firstName, resultId],
  );

  const goRsvpNow = useCallback(() => {
    const name = guest?.firstName || firstName;
    const mail = guest?.email || email;
    emitBoothRsvpHandoff({
      firstName: name,
      email: mail,
      hasRsvp: Boolean(guest?.hasRsvp),
      prefill: !guest?.hasRsvp,
      source: "popup",
    });
    setRsvpPrompt(false);
    document.documentElement.dataset.seenRsvp = "1";
    history.replaceState(null, "", "#rsvp");
    scrollToSection("rsvp");
  }, [guest, firstName, email]);

  useEffect(() => {
    void refreshSession();
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    const boothEmail = params.get("booth_email");
    const boothCode = params.get("booth_code");
    if (boothEmail && boothCode) {
      setEmail(boothEmail);
      setOtp(boothCode);
      setOtpSent(true);
      setStep("auth");
    }
  }, [refreshSession]);

  useEffect(() => {
    return () => {
      if (propFlashTimer.current) window.clearTimeout(propFlashTimer.current);
      if (localPreviewRef.current) {
        URL.revokeObjectURL(localPreviewRef.current);
        localPreviewRef.current = null;
      }
      for (const url of localPreviewsRef.current) URL.revokeObjectURL(url);
      localPreviewsRef.current = [];
    };
  }, []);

  const clearLocalPreview = () => {
    if (localPreviewRef.current) {
      URL.revokeObjectURL(localPreviewRef.current);
      localPreviewRef.current = null;
    }
    for (const url of localPreviewsRef.current) URL.revokeObjectURL(url);
    localPreviewsRef.current = [];
    setPreviewUrls([]);
  };

  const setPreviewFromFile = (file: File) => {
    clearLocalPreview();
    const localUrl = URL.createObjectURL(file);
    localPreviewRef.current = localUrl;
    localPreviewsRef.current = [localUrl];
    // Local blob so confirm always shows the selected photo even if the
    // authenticated /api/booth/file preview fails to load.
    setPreviewUrl(localUrl);
    setPreviewUrls([localUrl]);
  };

  const setPreviewsFromFiles = (files: File[]) => {
    clearLocalPreview();
    const urls = files.map((file) => URL.createObjectURL(file));
    localPreviewsRef.current = urls;
    localPreviewRef.current = urls[0] || null;
    setPreviewUrl(urls[0] || null);
    setPreviewUrls(urls);
  };

  const stepIndex = useMemo(() => {
    switch (step) {
      case "entry":
      case "auth":
      case "myphotos":
        return 0;
      case "upload":
      case "throwback":
        return 1;
      case "confirm":
        return 2;
      case "generate":
        return 3;
      case "ready":
        return 4;
      case "submitted":
        return 5;
      default:
        return 0;
    }
  }, [step]);

  const notifySlideshowClosed = () => {
    setError(PARTY_SLIDESHOW_CLOSED_MESSAGE);
  };

  const requireAuthThen = async (
    action: "ai" | "throwback" | "myphotos" | "download",
  ) => {
    if (PARTY_SLIDESHOW_CLOSED && action === "throwback") {
      notifySlideshowClosed();
      return false;
    }
    setError("");
    const data = await refreshSession();
    if (data.authenticated) {
      if (action === "myphotos") setStep("myphotos");
      else if (action === "download") {
        return true;
      } else if (action === "throwback") {
        setMode("throwback");
        setStep("upload");
      } else {
        setMode("ai");
        setStep("upload");
      }
      return true;
    }
    pendingAction.current = action;
    setOtpSent(false);
    setDevCode(null);
    setStep("auth");
    return false;
  };

  const triggerPhotoDownload = async (photoId: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/booth/photos/${photoId}/download`, {
        method: "GET",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        pendingDownloadId.current = photoId;
        pendingAction.current = "download";
        setOtpSent(false);
        setDevCode(null);
        setStep("auth");
        setError(BOOTH_GUEST_MESSAGES.downloadNeedsAuth);
        return false;
      }
      if (!res.ok) {
        const data = await readBoothJson<{ error?: string; needsAuth?: boolean }>(res);
        if (data.needsAuth) {
          pendingDownloadId.current = photoId;
          pendingAction.current = "download";
          setOtpSent(false);
          setDevCode(null);
          setStep("auth");
          setError(
            guestVisibleBoothError(
              data.error,
              BOOTH_GUEST_MESSAGES.downloadNeedsAuth,
            ),
          );
          return false;
        }
        throw new Error(
          guestVisibleBoothError(data.error, BOOTH_GUEST_MESSAGES.generic),
        );
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `landon-jordan-80s-photo-${photoId}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return true;
    } catch (err) {
      setError(
        guestVisibleBoothError(
          err instanceof Error ? err.message : "",
          BOOTH_GUEST_MESSAGES.generic,
        ),
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const downloadCurrentResult = async (photoId?: string | null) => {
    const id = photoId || resultId;
    if (!id) return;
    const ok = await requireAuthThen("download");
    if (!ok) {
      pendingDownloadId.current = id;
      return;
    }
    pendingDownloadId.current = null;
    await triggerPhotoDownload(id);
  };

  const startCreate = (action: "ai" | "throwback") => {
    // Throwback path exists only to feed the party slideshow — closed with it.
    if (PARTY_SLIDESHOW_CLOSED && action === "throwback") {
      notifySlideshowClosed();
      return;
    }
    setError("");
    setMode(action);
    setStep("upload");
  };

  const flashCornerProp = () => {
    if (propFlashTimer.current) return;
    setPropFlash(true);
    propFlashTimer.current = window.setTimeout(() => {
      setPropFlash(false);
      propFlashTimer.current = null;
    }, 420);
  };

  const uploadOneTemp = async (file: File, purpose: "ai" | "throwback") => {
    const fd = new FormData();
    fd.set("file", file);
    fd.set("purpose", purpose === "throwback" ? "throwback" : "ai_source");
    const res = await fetch("/api/booth/upload", { method: "POST", body: fd });
    const data = await readBoothJson<{ error?: string; uploadId?: string; previewUrl?: string }>(
      res,
    );
    if (!res.ok) {
      throw new Error(
        guestVisibleBoothError(data.error, BOOTH_GUEST_MESSAGES.uploadFailed),
      );
    }
    if (!data.uploadId) {
      throw new Error(BOOTH_GUEST_MESSAGES.uploadFailed);
    }
    return data.uploadId;
  };

  const onFiles = async (
    files: FileList | File[] | null,
    purposeOverride?: "ai" | "throwback",
  ) => {
    const list = files ? Array.from(files).filter(Boolean) : [];
    if (list.length === 0) return;
    const purpose = purposeOverride ?? (mode === "throwback" ? "throwback" : "ai");
    if (purposeOverride) setMode(purposeOverride);

    // AI transform stays single-source; throwback can batch into the gallery.
    const selected =
      purpose === "throwback" ? list.slice(0, THROWBACK_MAX_FILES) : list.slice(0, 1);
    if (purpose === "throwback" && list.length > THROWBACK_MAX_FILES) {
      setError(`You can add up to ${THROWBACK_MAX_FILES} photos at once.`);
    } else {
      setError("");
    }

    setBusy(true);
    setGalleryAddedCount(0);
    setBatchProgress(null);
    if (selected.length === 1) setPreviewFromFile(selected[0]);
    else setPreviewsFromFiles(selected);

    try {
      const ids: string[] = [];
      for (const file of selected) {
        ids.push(await uploadOneTemp(file, purpose));
      }
      if (ids.length === 0) throw new Error(BOOTH_GUEST_MESSAGES.uploadFailed);
      setUploadIds(ids);
      setUploadId(ids[0]);
      setConsent(false);
      setStep("confirm");
    } catch (err) {
      clearLocalPreview();
      setPreviewUrl(null);
      setUploadIds([]);
      setUploadId(null);
      setError(
        guestVisibleBoothError(
          err instanceof Error ? err.message : "",
          BOOTH_GUEST_MESSAGES.uploadFailed,
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  /** @deprecated Prefer onFiles — kept for single-file call sites / auth queue. */
  const onFile = async (file: File | null, purposeOverride?: "ai" | "throwback") => {
    if (!file) return;
    await onFiles([file], purposeOverride);
  };

  const afterAuth = async () => {
    const next = pendingAction.current || "ai";
    pendingAction.current = null;
    const queued = pendingFile.current;
    pendingFile.current = null;
    const queuedMany = pendingFiles.current;
    pendingFiles.current = null;
    if (next === "download") {
      const id = pendingDownloadId.current || resultId;
      pendingDownloadId.current = null;
      if (id) {
        setStep(resultId ? "ready" : "myphotos");
        await triggerPhotoDownload(id);
      } else {
        setStep("entry");
      }
      return;
    }
    if (next === "myphotos") {
      setStep("myphotos");
      return;
    }
    if (next === "throwback") {
      if (PARTY_SLIDESHOW_CLOSED) {
        notifySlideshowClosed();
        setStep("entry");
        return;
      }
      setMode("throwback");
      if (queuedMany?.length) await onFiles(queuedMany, "throwback");
      else if (queued) await onFile(queued, "throwback");
      else setStep("upload");
      return;
    }
    setMode("ai");
    if (queued) await onFile(queued, "ai");
    else setStep("upload");
  };

  const startAuth = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/booth/auth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, firstName }),
      });
      const data = await readBoothJson<{
        ok?: boolean;
        error?: string;
        devCode?: string;
        message?: string;
      }>(res);
      if (!res.ok || data.ok === false) {
        throw new Error(
          guestVisibleBoothError(
            data.error || data.message,
            "Could not send a verification code. Please try again.",
          ),
        );
      }
      setOtpSent(true);
      setDevCode(data.devCode || null);
    } catch (err) {
      setError(
        guestVisibleBoothError(
          err instanceof Error ? err.message : "",
          "Could not send a verification code. Please try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const verifyAuth = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/booth/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code: otp }),
      });
      const data = await readBoothJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || data.ok === false) {
        throw new Error(
          guestVisibleBoothError(data.error, BOOTH_GUEST_MESSAGES.verifyFailed),
        );
      }
      await refreshSession();
      await afterAuth();
    } catch (err) {
      setError(
        guestVisibleBoothError(
          err instanceof Error ? err.message : "",
          BOOTH_GUEST_MESSAGES.verifyFailed,
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitPhotoId = async (photoId: string) => {
    if (PARTY_SLIDESHOW_CLOSED) {
      throw new Error(PARTY_SLIDESHOW_CLOSED_MESSAGE);
    }
    const res = await fetch(`/api/booth/photos/${photoId}/submit`, { method: "POST" });
    const data = await readBoothJson<{
      error?: string;
      message?: string;
      ok?: boolean;
      closed?: boolean;
    }>(res);
    if (!res.ok) {
      throw new Error(
        guestVisibleBoothError(
          data.message || data.error,
          BOOTH_GUEST_MESSAGES.saveFailed,
        ),
      );
    }
    return true;
  };

  /** Already-80s path: create throwback + gallery-submit for each temp upload (no OTP). */
  const runThrowbackBatch = async (ids: string[]) => {
    if (PARTY_SLIDESHOW_CLOSED) {
      notifySlideshowClosed();
      return;
    }
    setBusy(true);
    setError("");
    setGalleryAddedCount(0);
    setBatchProgress({ done: 0, total: ids.length });
    setStep("generate");
    setPolaroidPhase("idle");
    setFlash(false);
    setResultUrl(null);
    setResultId(null);
    clearProgressTicker();
    setProgressBoth(ids.length === 1 ? PROGRESS_START : 8);

    let added = 0;
    let lastId: string | null = null;
    let lastUrl: string | null = null;
    const failures: string[] = [];

    try {
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        setBatchProgress({ done: i, total: ids.length });
        setProgressBoth(Math.round(((i + 0.35) / ids.length) * 100));
        const res = await fetch("/api/booth/throwback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uploadId: id, consent: true }),
        });
        const data = await readBoothJson<{
          error?: string;
          photoId?: string;
          rawUrl?: string;
          brandedUrl?: string;
          draftExpiresAt?: string;
        }>(res);
        if (!res.ok || !data.photoId) {
          failures.push(
            guestVisibleBoothError(data.error, BOOTH_GUEST_MESSAGES.uploadFailed),
          );
          continue;
        }
        try {
          await submitPhotoId(data.photoId);
          added += 1;
          lastId = data.photoId;
          lastUrl = data.rawUrl || data.brandedUrl || null;
          if (data.draftExpiresAt) setDraftExpiresAt(data.draftExpiresAt);
        } catch (err) {
          failures.push(
            guestVisibleBoothError(
              err instanceof Error ? err.message : "",
              BOOTH_GUEST_MESSAGES.saveFailed,
            ),
          );
        }
        setBatchProgress({ done: i + 1, total: ids.length });
        setProgressBoth(Math.round(((i + 1) / ids.length) * 100));
      }

      setGalleryAddedCount(added);
      setResultId(lastId);
      setResultUrl(lastUrl);
      clearBoothFlowSnapshot();
      const session = await refreshSession();
      setUploadIds([]);
      setUploadId(null);

      if (added === 0) {
        setPolaroidPhase("idle");
        setError(
          failures[0] ||
            "We couldn't add those photos. Please try again.",
        );
        setStep("confirm");
        return;
      }

      setPolaroidPhase("ready");
      setStep("submitted");
      if (failures.length > 0) {
        setError(
          `${added} photo${added === 1 ? "" : "s"} added · ${failures.length} couldn't be added.`,
        );
      } else {
        setError("");
      }
      offerRsvpHandoff((session.guest as Guest | null) || guest, { forcePopup: true });
    } catch (err) {
      setPolaroidPhase("idle");
      setError(
        guestVisibleBoothError(
          err instanceof Error ? err.message : "",
          BOOTH_GUEST_MESSAGES.generic,
        ),
      );
      setStep("confirm");
    } finally {
      setBusy(false);
      setBatchProgress(null);
    }
  };

  const runGenerate = async () => {
    const ids = uploadIds.length > 0 ? uploadIds : uploadId ? [uploadId] : [];
    if (ids.length === 0 || !consent) return;

    // Multi (or single) already-80s → batch gallery add, no AI / no OTP.
    if (mode === "throwback") {
      if (PARTY_SLIDESHOW_CLOSED) {
        notifySlideshowClosed();
        return;
      }
      await runThrowbackBatch(ids);
      return;
    }

    const singleId = ids[0];
    setBusy(true);
    setError("");
    setGalleryAddedCount(0);
    setBatchProgress(null);
    setStep("generate");
    setPolaroidPhase("idle");
    setFlash(false);
    setResultUrl(null);
    setResultId(null);
    startProgressTicker();

    // Flash → eject blank polaroid while request runs
    requestAnimationFrame(() => {
      setFlash(true);
      window.setTimeout(() => {
        setFlash(false);
        setPolaroidPhase("eject");
      }, 420);
    });

    try {
      const res = await fetch("/api/booth/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadId: singleId, consent: true }),
      });
      const data = await readBoothJson<{
        error?: string;
        rate?: Rate;
        photoId?: string;
        rawUrl?: string;
        brandedUrl?: string;
        draftExpiresAt?: string;
      }>(res);
      if (!res.ok) {
        clearProgressTicker();
        setPolaroidPhase("idle");
        setError(
          guestVisibleBoothError(data.error, BOOTH_GUEST_MESSAGES.generateFailed),
        );
        if (data.rate) setRate(data.rate);
        setStep("confirm");
        return;
      }

      await completeProgress();
      const nextId = data.photoId || null;
      const nextUrl = data.rawUrl || data.brandedUrl || null;
      const nextExpires = data.draftExpiresAt || null;
      // Hold blank eject, then develop once AI image is ready (never reveal early)
      setPolaroidPhase("eject");
      await new Promise((r) => setTimeout(r, 700));
      setResultId(nextId);
      setResultUrl(nextUrl);
      if (nextExpires) setDraftExpiresAt(nextExpires);
      setPolaroidPhase("develop");
      await new Promise((r) => setTimeout(r, 5200));
      setPolaroidPhase("ready");
      await refreshSession();
      if (nextId && nextUrl && nextExpires) {
        writeBoothFlowSnapshot({
          step: "ready",
          resultId: nextId,
          resultUrl: nextUrl,
          uploadId: singleId,
          draftExpiresAt: nextExpires,
        });
      }
      // Party slideshow intake is closed — keep the draft private for download only.
      setStep("ready");
      persistDraftFlow("ready");
    } catch (err) {
      clearProgressTicker();
      setPolaroidPhase("idle");
      setError(
        guestVisibleBoothError(
          err instanceof Error ? err.message : "",
          BOOTH_GUEST_MESSAGES.generateFailed,
        ),
      );
      setStep("confirm");
    } finally {
      setBusy(false);
    }
  };

  const submitToGallery = async (opts?: {
    photoId?: string | null;
    quietBusy?: boolean;
  }) => {
    if (PARTY_SLIDESHOW_CLOSED) {
      notifySlideshowClosed();
      return false;
    }
    const id = opts?.photoId || resultId;
    if (!id) return false;
    if (!opts?.quietBusy) {
      setBusy(true);
      setError("");
    }
    try {
      const res = await fetch(`/api/booth/photos/${id}/submit`, { method: "POST" });
      const data = await readBoothJson<{
        error?: string;
        message?: string;
        ok?: boolean;
        closed?: boolean;
      }>(res);
      if (!res.ok) {
        throw new Error(
          guestVisibleBoothError(
            data.message || data.error,
            BOOTH_GUEST_MESSAGES.saveFailed,
          ),
        );
      }
      clearBoothFlowSnapshot();
      const session = await refreshSession();
      setGalleryAddedCount(1);
      setStep("submitted");
      persistDraftFlow("submitted");
      offerRsvpHandoff((session.guest as Guest | null) || guest, { forcePopup: true });
      return true;
    } catch (err) {
      setError(
        guestVisibleBoothError(
          err instanceof Error ? err.message : "",
          BOOTH_GUEST_MESSAGES.saveFailed,
        ),
      );
      return false;
    } finally {
      if (!opts?.quietBusy) setBusy(false);
    }
  };

  const resumeReadyDraft = () => {
    if (!resultId || !resultUrl) return;
    setPolaroidPhase("ready");
    setStep("ready");
    persistDraftFlow("ready");
  };

  const resetCreate = () => {
    setUploadId(null);
    setUploadIds([]);
    clearLocalPreview();
    setPreviewUrl(null);
    setConsent(false);
    setGalleryAddedCount(0);
    setBatchProgress(null);
    setPolaroidPhase("idle");
    clearProgressTicker();
    setProgressBoth(12);
    setError("");
    setMode("ai");
    setStep("upload");
  };

  const throwbackCount = uploadIds.length > 0 ? uploadIds.length : uploadId ? 1 : 0;
  const isThrowbackBatch = mode === "throwback" && throwbackCount > 1;

  const welcomeName = firstNameOf(guest);

  // Dev/screenshot helper: ?booth_step= or window.__boothGoto(step); __boothFlash() for sample Polaroid
  useEffect(() => {
    const apply = (s: string) => {
      const flashOnly = s === "entry-flash";
      const stepName = flashOnly ? "entry" : s;
      if (
        !["entry", "auth", "upload", "confirm", "generate", "ready", "submitted", "myphotos"].includes(
          stepName
        )
      ) {
        return;
      }
      setLoading(false);
      setStep(stepName as Step);
      if (flashOnly) {
        window.setTimeout(() => flashCornerProp(), 80);
      }
      if (stepName === "confirm" || stepName === "generate" || stepName === "ready" || stepName === "submitted") {
        setPreviewUrl((u) => u || "/images/booth/sample-after-face.jpg");
        setResultUrl((u) => u || "/images/booth/sample-after-face.jpg");
        setUploadId((id) => id || "demo");
        setResultId((id) => id || "demo");
        setConsent(true);
        if (stepName === "generate") {
          setPolaroidPhase("eject");
          setProgressBoth(55);
          setFlash(true);
        }
        if (stepName === "ready" || stepName === "submitted") setPolaroidPhase("ready");
      }
    };
    const params = new URLSearchParams(
      location.hash.includes("?") ? location.hash.split("?")[1] : location.search
    );
    const fromUrl = params.get("booth_step");
    if (fromUrl) apply(fromUrl);
    if (params.get("booth_rsvp_prompt") === "1") {
      setGuest((g) =>
        g || {
          email: "guest@example.com",
          firstName: "Guest",
          rsvpId: null,
          hasRsvp: false,
          attend: null,
        },
      );
      setRsvpPrompt(true);
    }
    const w = window as unknown as {
      __boothGoto?: (s: string) => void;
      __boothFlash?: () => void;
      __boothRsvpPrompt?: () => void;
    };
    w.__boothGoto = apply;
    w.__boothFlash = flashCornerProp;
    w.__boothRsvpPrompt = () => {
      setGuest((g) =>
        g || {
          email: "guest@example.com",
          firstName: "Guest",
          rsvpId: null,
          hasRsvp: false,
          attend: null,
        },
      );
      setRsvpPrompt(true);
    };
    return () => {
      delete w.__boothGoto;
      delete w.__boothFlash;
      delete w.__boothRsvpPrompt;
    };
  }, []);

  return (
    <section id="photobooth" className="scene-section" aria-label="80s Photo Booth">
      {/* ONE fixed OpenArt environment plate for every step */}
      <div className="booth-scene" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="booth-env" src="/images/booth/environment.jpg" alt="" decoding="async" />
        <div className="booth-scene-veil" />
        <div className={`booth-scene-flash${propFlash ? " is-on" : ""}`} />
      </div>

      <div className="booth-wrap">
        <header className="booth-header">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="booth-title-chrome"
            src="/images/booth/title-photo-booth-sm.png"
            alt="PHOTO BOOTH"
          />
          <h2 className="booth-chrome-fallback" aria-hidden="true">PHOTO BOOTH</h2>
        </header>

        <div className="booth-panel">
          {step !== "entry" && step !== "auth" && step !== "myphotos" ? (
            <div className="booth-steps" aria-label="Progress">
              {STEPS_AI.map((label, i) => (
                <span
                  key={label}
                  className={`booth-step-dot${i < stepIndex ? " is-done" : ""}${i === stepIndex ? " is-active" : ""}`}
                >
                  {label}
                </span>
              ))}
            </div>
          ) : null}

          {loading ? <p className="text-center text-white/70">Warming up the booth…</p> : null}

          {!loading && step === "entry" ? (
            <div className="booth-entry">
              <div className="booth-entry-visual">
                <div className="booth-print-scene">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className="booth-camera-prop"
                    src="/images/booth/polaroid-camera-cut.png"
                    alt=""
                    draggable={false}
                  />
                  <button
                    type="button"
                    className={`booth-entry-polaroid booth-polaroid is-sample is-ready${propFlash ? " is-flashing" : ""}`}
                    onClick={flashCornerProp}
                    aria-label="Sample 80s Polaroid — click to flash"
                  >
                    <span className={`booth-corner-flash${propFlash ? " is-on" : ""}`} aria-hidden />
                    <div className="booth-polaroid-img-wrap">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        className="booth-polaroid-img"
                        src="/images/booth/sample-after-face.jpg"
                        alt="Sample 80s Polaroid"
                        draggable={false}
                      />
                      <span className="booth-polaroid-torn" aria-hidden />
                    </div>
                  </button>
                </div>
              </div>

              <div className="booth-entry-main">
                {welcomeName ? (
                  <p className="booth-entry-welcome">Welcome back, {welcomeName}.</p>
                ) : null}
                <p className="booth-subcopy booth-entry-subcopy">
                  Upload a <strong>current</strong> photo and we&apos;ll turn it into an 80s
                  throwback you can download. The party slideshow is closed for new photos.
                </p>
                <div className="booth-entry-choices" role="group" aria-label="Photo Booth paths">
                  <button
                    type="button"
                    className="booth-btn booth-btn-pink booth-entry-choice"
                    disabled={busy}
                    onClick={() => startCreate("ai")}
                  >
                    Upload current photo
                  </button>
                  <p className="booth-entry-choice-hint">AI transforms it into a late-80s film snapshot.</p>
                  <button
                    type="button"
                    className={`booth-btn booth-btn-outline booth-entry-choice${PARTY_SLIDESHOW_CLOSED ? " is-closed" : ""}`}
                    disabled={busy}
                    aria-disabled={PARTY_SLIDESHOW_CLOSED || undefined}
                    onClick={() => startCreate("throwback")}
                    data-booth-save="gallery-closed"
                  >
                    Upload 80&apos;s photo
                  </button>
                  <p className="booth-entry-choice-hint booth-closed-hint">
                    {PARTY_SLIDESHOW_CLOSED
                      ? "Party slideshow closed — this path no longer adds photos."
                      : "Skip the AI — send one or more already-80s shots to the gallery."}
                  </p>
                </div>
                {resultId && resultUrl ? (
                  <div className="booth-entry-resume">
                    <button
                      type="button"
                      className="booth-btn booth-btn-outline booth-entry-choice"
                      onClick={resumeReadyDraft}
                    >
                      View your saved photo (24h)
                    </button>
                    <p className="booth-entry-choice-hint">
                      Your last booth draft is still here — open it to finish or download.
                    </p>
                  </div>
                ) : null}
                <div className="booth-entry-links">
                  <button
                    type="button"
                    className="booth-linkish"
                    onClick={() => void requireAuthThen("myphotos")}
                  >
                    See my photos
                  </button>
                </div>
                {rate ? (
                  <p className="booth-rate booth-entry-rate">
                    AI photos left this hour: {rate.remaining}/{rate.limit}
                    {rate.resetAt && rate.remaining === 0
                      ? ` · next at ${new Date(rate.resetAt).toLocaleTimeString()}`
                      : ""}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {!loading && step === "auth" ? (
            <div className="mx-auto max-w-md space-y-4 text-center" data-booth-auth="verify-library">
              <h3 className="booth-panel-title">
                {pendingAction.current === "download"
                  ? "Verify your email to download"
                  : pendingAction.current === "myphotos"
                    ? "See my photos"
                    : "Verify your email"}
              </h3>
              <p className="text-sm text-white/70">
                {pendingAction.current === "download"
                  ? "Verify once with a one-time code, then you can download this photo and any others in this session."
                  : "We email a one-time code for downloads and your photo library."}
              </p>
              {!otpSent ? (
                <form onSubmit={startAuth} className="space-y-3 text-left">
                  <label className="block text-sm">
                    First name
                    <input
                      className="input-dark mt-1 w-full"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      required
                      autoComplete="given-name"
                    />
                  </label>
                  <label className="block text-sm">
                    Email
                    <input
                      className="input-dark mt-1 w-full"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      autoComplete="email"
                    />
                  </label>
                  <button type="submit" className="booth-btn booth-btn-pink w-full" disabled={busy}>
                    {busy ? "Sending…" : "Send code"}
                  </button>
                </form>
              ) : (
                <form onSubmit={verifyAuth} className="space-y-3 text-left">
                  <label className="block text-sm">
                    6-digit code
                    <input
                      className="input-dark mt-1 w-full tracking-[0.3em]"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                      inputMode="numeric"
                      pattern="\d{6}"
                      required
                    />
                  </label>
                  {devCode ? (
                    <p className="text-xs text-[#c6ff00]" data-booth-dev-otp>
                      Dev / preview code: {devCode}
                    </p>
                  ) : null}
                  <button type="submit" className="booth-btn booth-btn-pink w-full" disabled={busy}>
                    {busy
                      ? "Checking…"
                      : pendingAction.current === "download"
                        ? "Verify & download"
                        : "Verify & continue"}
                  </button>
                  <button
                    type="button"
                    className="booth-btn booth-btn-outline w-full"
                    onClick={() => setOtpSent(false)}
                  >
                    Use a different email
                  </button>
                </form>
              )}
              <button
                type="button"
                className="text-sm text-white/50 underline"
                onClick={() => setStep(resultId ? "ready" : "entry")}
              >
                Back
              </button>
            </div>
          ) : null}

          {!loading && step === "upload" ? (
            <div className="booth-entry-main booth-upload-step">
              <h3 className="booth-panel-title">
                {mode === "throwback" ? "Upload 80's photo" : "Upload current photo"}
              </h3>
              <p className="booth-subcopy">
                {mode === "throwback"
                  ? "Drop in one or more photos that are already 80s — we'll add them straight to the party slideshow."
                  : "Drop in a current photo — we'll transform it into a late-80s / early-90s film snapshot."}
              </p>
              <div
                className={`booth-drop${dragOver ? " is-drag" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const dropped = e.dataTransfer.files;
                  if (mode === "throwback") void onFiles(dropped);
                  else void onFile(dropped?.[0] || null);
                }}
              >
                <span className="booth-drop-icon" aria-hidden>
                  ☁
                </span>
                <p className="font-nav tracking-[0.12em] text-sm">
                  {mode === "throwback"
                    ? "DRAG & DROP YOUR PHOTOS HERE"
                    : "DRAG & DROP YOUR PHOTO HERE"}
                </p>
              </div>
              <div className="booth-or" aria-hidden>
                <span />
                OR
                <span />
              </div>
              <button
                type="button"
                className="booth-btn booth-btn-pink booth-btn-upload"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                {busy
                  ? "Uploading…"
                  : mode === "throwback"
                    ? "Upload photos"
                    : "Upload photo"}
              </button>
              <p className="booth-file-specs">
                {mode === "throwback"
                  ? `JPG, PNG, or HEIC • Up to 10MB each • Select up to ${THROWBACK_MAX_FILES}`
                  : "JPG, PNG, or HEIC • Up to 10MB"}
              </p>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                multiple={mode === "throwback"}
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files;
                  if (mode === "throwback") void onFiles(picked);
                  else void onFile(picked?.[0] || null);
                  e.target.value = "";
                }}
              />
              <div className="booth-actions-row">
                <button type="button" className="booth-btn booth-btn-outline" onClick={() => setStep("entry")}>
                  Back
                </button>
              </div>
            </div>
          ) : null}

          {!loading && step === "confirm" ? (
            <div className="booth-confirm">
              <div className="booth-confirm-preview">
                {isThrowbackBatch ? (
                  <>
                    <div className="booth-preview-grid" role="list" aria-label="Selected photos">
                      {previewUrls.map((url, i) => (
                        <div key={`${url}-${i}`} className="booth-preview-frame booth-preview-thumb" role="listitem">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt={`Selected photo ${i + 1}`} />
                        </div>
                      ))}
                    </div>
                    <p className="font-nav text-xs tracking-[0.14em] text-white/50">
                      {throwbackCount} photos selected
                    </p>
                  </>
                ) : (
                  <>
                    <div className="booth-preview-frame">
                      {previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={previewUrl}
                          alt="Selected photo"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (img.dataset.failed === "1") return;
                            img.dataset.failed = "1";
                            img.removeAttribute("src");
                            img.alt = "Selected photo unavailable";
                          }}
                        />
                      ) : (
                        <div className="booth-preview-missing" aria-hidden>
                          No preview
                        </div>
                      )}
                      <span className="booth-check" aria-hidden>
                        ✓
                      </span>
                    </div>
                    <p className="font-nav text-xs tracking-[0.14em] text-white/50">Selected photo</p>
                  </>
                )}
              </div>
              <div className="booth-confirm-copy">
                <h3 className="booth-panel-title">
                  {isThrowbackBatch ? "Your Photos" : "Your Photo"}
                </h3>
                <p className="mt-2 text-sm text-white/75">
                  {mode === "throwback"
                    ? PARTY_SLIDESHOW_CLOSED
                      ? "The party slideshow has been closed — throwbacks can no longer be added."
                      : isThrowbackBatch
                        ? `We'll add all ${throwbackCount} photos straight to the Party Gallery after you continue — no email code needed.`
                        : "We'll add this straight to the Party Gallery after you continue — no email code needed."
                    : "This is the photo you selected. Ready to print it as a late-80s / early-90s film snapshot? You can download the result when it’s ready."}
                </p>
                {!aiConfigured && mode === "ai" ? (
                  <p className="booth-error">{BOOTH_GUEST_MESSAGES.aiUnavailable}</p>
                ) : null}
                <div className="booth-consent">
                  <label>
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    <span>{CONSENT}</span>
                  </label>
                </div>
                {rate && mode === "ai" ? (
                  <p className="booth-rate mb-3">
                    Remaining AI gens: {rate.remaining}/{rate.limit}
                    {rate.resetAt && !rate.allowed
                      ? ` · available ${new Date(rate.resetAt).toLocaleString()}`
                      : ""}
                  </p>
                ) : null}
                <div className="booth-btn-stack">
                  <button
                    type="button"
                    className={`booth-btn booth-btn-pink${PARTY_SLIDESHOW_CLOSED && mode === "throwback" ? " is-closed" : ""}`}
                    disabled={
                      busy ||
                      !consent ||
                      (mode === "ai" && (!aiConfigured || (rate !== null && !rate.allowed)))
                    }
                    aria-disabled={
                      PARTY_SLIDESHOW_CLOSED && mode === "throwback" ? true : undefined
                    }
                    onClick={() => {
                      if (PARTY_SLIDESHOW_CLOSED && mode === "throwback") {
                        notifySlideshowClosed();
                        return;
                      }
                      void runGenerate();
                    }}
                    data-booth-save={
                      mode === "throwback" && PARTY_SLIDESHOW_CLOSED
                        ? "gallery-closed"
                        : undefined
                    }
                  >
                    {mode === "throwback"
                      ? isThrowbackBatch
                        ? `Add ${throwbackCount} photos to gallery →`
                        : "Continue with throwback →"
                      : "Create my 80s photo →"}
                  </button>
                  <button
                    type="button"
                    className="booth-btn booth-btn-outline"
                    onClick={() => {
                      setUploadId(null);
                      setUploadIds([]);
                      clearLocalPreview();
                      setPreviewUrl(null);
                      setStep("upload");
                    }}
                  >
                    {isThrowbackBatch ? "Choose different photos" : "Choose a different photo"}
                  </button>
                  {resultId && resultUrl ? (
                    <button
                      type="button"
                      className="booth-btn booth-btn-outline"
                      onClick={resumeReadyDraft}
                    >
                      Back to your ready photo
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {!loading && step === "generate" ? (
            <div className="booth-stage">
              <div className="booth-camera-wrap">
                <div className={`booth-flash${flash ? " is-on" : ""}`} />
                <div className="booth-camera">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className="booth-camera-img"
                    src="/images/booth/polaroid-camera-cut.png"
                    alt=""
                  />
                  <div
                    className={`booth-polaroid is-from-camera${
                      polaroidPhase === "eject"
                        ? " is-ejecting"
                        : polaroidPhase === "develop"
                          ? " is-ejecting is-developing"
                          : polaroidPhase === "ready"
                            ? " is-ready"
                            : ""
                    }`}
                  >
                    <div className="booth-polaroid-img-wrap">
                      {resultUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="booth-polaroid-img" src={resultUrl} alt="" />
                      ) : (
                        <div className="booth-polaroid-img" />
                      )}
                      <span className="booth-polaroid-torn" aria-hidden />
                    </div>
                  </div>
                </div>
              </div>
              <div className="text-center md:text-left">
                <div className="booth-status-icon" aria-hidden>
                  ⎙
                </div>
                <h3 className="booth-panel-title">
                  {mode === "throwback"
                    ? batchProgress && batchProgress.total > 1
                      ? "Adding your photos..."
                      : "Adding your photo..."
                    : "Printing your photo..."}
                </h3>
                <div className="booth-progress" aria-hidden>
                  <span style={{ width: `${progress}%` }} />
                </div>
                <p className="booth-rate">
                  {mode === "throwback"
                    ? batchProgress
                      ? `ADDING ${batchProgress.done} OF ${batchProgress.total} TO THE PARTY GALLERY`
                      : "ADDING TO THE PARTY GALLERY"
                    : "CREATING YOUR 80'S TRANSFORM"}
                </p>
                {mode === "throwback" ? (
                  <ul className="booth-checklist">
                    <li>
                      <span className="dot is-done" /> Photos uploaded
                    </li>
                    <li>
                      <span
                        className={`dot${
                          progress >= 100 ? " is-done" : " is-active"
                        }`}
                      />{" "}
                      Saving to Party Gallery
                    </li>
                  </ul>
                ) : (
                  <ul className="booth-checklist">
                    <li>
                      <span className="dot is-done" /> Photo Uploaded
                    </li>
                    <li>
                      <span className={`dot${progress < 90 ? " is-active" : " is-done"}`} /> Applying
                      80s Style
                    </li>
                    <li>
                      <span
                        className={`dot${
                          progress >= 100 ? " is-done" : progress >= 90 ? " is-active" : ""
                        }`}
                      />{" "}
                      Finalizing Your Photo
                    </li>
                  </ul>
                )}
              </div>
            </div>
          ) : null}

          {!loading && step === "ready" ? (
            <div className="booth-stage">
              <div className="flex justify-center">
                <div className="booth-print-scene">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className="booth-camera-prop"
                    src="/images/booth/polaroid-camera-cut.png"
                    alt=""
                    draggable={false}
                  />
                  <div className="booth-polaroid is-ready">
                    <div className="booth-polaroid-img-wrap">
                      {resultUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="booth-polaroid-img" src={resultUrl} alt="Your 80s photo" />
                      ) : null}
                      <span className="booth-polaroid-torn" aria-hidden />
                    </div>
                  </div>
                </div>
              </div>
              <div className="text-center md:text-left">
                <div className="booth-status-icon is-ok" aria-hidden>
                  ✓
                </div>
                <h3 className="booth-panel-title">
                  {mode === "throwback" ? "Throwback ready!" : "Your 80's Photo is Ready!"}
                </h3>
                <p className="booth-subcopy">
                  {PARTY_SLIDESHOW_CLOSED
                    ? "Download your photo anytime (email verify). The party slideshow is closed for new adds. Creating another draft stays available (5 AI photos per hour)."
                    : "Gallery save didn’t finish yet — tap below to add it (no email code). Download still uses a one-time email verify. Creating another draft stays available (5 AI photos per hour)."}
                </p>
                <p className="booth-download-note" data-download-type="raw">
                  Download is the raw 80s photo only — no Polaroid frame or logo.
                </p>
                <div className="booth-btn-stack mx-auto md:mx-0">
                  <button
                    type="button"
                    className={`booth-btn booth-btn-pink${PARTY_SLIDESHOW_CLOSED ? " is-closed" : ""}`}
                    disabled={busy && !PARTY_SLIDESHOW_CLOSED}
                    aria-disabled={PARTY_SLIDESHOW_CLOSED || undefined}
                    onClick={() => {
                      if (PARTY_SLIDESHOW_CLOSED) {
                        notifySlideshowClosed();
                        return;
                      }
                      void submitToGallery();
                    }}
                    data-booth-save={PARTY_SLIDESHOW_CLOSED ? "gallery-closed" : "gallery"}
                  >
                    {PARTY_SLIDESHOW_CLOSED
                      ? "Add to Party Gallery"
                      : busy
                        ? "Adding…"
                        : "Add to Party Gallery"}
                  </button>
                  <button
                    type="button"
                    className="booth-btn booth-btn-outline"
                    disabled={busy || !resultId}
                    onClick={() => void downloadCurrentResult(resultId)}
                    data-download-type="raw"
                    data-booth-download="gated"
                  >
                    {busy ? "Working…" : "Download photo"}
                  </button>
                  <button type="button" className="booth-btn booth-btn-outline" onClick={resetCreate}>
                    Create another
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {!loading && step === "submitted" ? (
            <div className="booth-stage">
              <div className="flex justify-center">
                <div className="booth-print-scene">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    className="booth-camera-prop"
                    src="/images/booth/polaroid-camera-cut.png"
                    alt=""
                    draggable={false}
                  />
                  <div className="booth-polaroid is-ready">
                    <div className="booth-polaroid-img-wrap">
                      {resultUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="booth-polaroid-img" src={resultUrl} alt="Submitted photo" />
                      ) : null}
                      <span className="booth-polaroid-torn" aria-hidden />
                    </div>
                  </div>
                </div>
              </div>
              <div className="text-center md:text-left">
                <div className="booth-status-icon is-ok" aria-hidden>
                  ✓
                </div>
                <h3 className="booth-panel-title">
                  {galleryAddedCount > 1
                    ? `${galleryAddedCount} photos added`
                    : "Added to the Party Gallery!"}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-white/75" data-booth-save="confirmed">
                  {galleryAddedCount > 1 ? (
                    <>
                      You&apos;re in — no verify code needed. All {galleryAddedCount} photos are
                      queued for a quick host check, then they join the event slideshow and Party
                      Gallery.
                    </>
                  ) : (
                    <>
                      You&apos;re in — no verify code needed. Your photo is queued for a quick host
                      check, then it joins the event slideshow and Party Gallery.
                    </>
                  )}
                </p>
                <p className="booth-download-note" data-download-type="raw">
                  Download is the raw 80s photo only — no Polaroid frame or logo.
                </p>
                <div className="booth-btn-stack mx-auto mt-4 md:mx-0">
                  <button
                    type="button"
                    className="booth-btn booth-btn-pink"
                    disabled={busy || !resultId}
                    onClick={() => void downloadCurrentResult(resultId)}
                    data-download-type="raw"
                    data-booth-download="gated"
                  >
                    {busy ? "Working…" : "Download photo"}
                  </button>
                  {guest?.hasRsvp ? (
                    <button
                      type="button"
                      className="booth-btn booth-btn-outline"
                      onClick={() => {
                        offerRsvpHandoff(guest);
                        document.documentElement.dataset.seenRsvp = "1";
                        history.replaceState(null, "", "#rsvp");
                        scrollToSection("rsvp");
                      }}
                    >
                      View my RSVP
                    </button>
                  ) : (
                    <button type="button" className="booth-btn booth-btn-outline" onClick={goRsvpNow}>
                      RSVP now
                    </button>
                  )}
                  <button
                    type="button"
                    className="booth-btn booth-btn-outline"
                    onClick={() => {
                      offerRsvpHandoff(guest, { forcePopup: !guest?.hasRsvp });
                      setStep("entry");
                      resetCreate();
                    }}
                  >
                    Back to photo booth
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {!loading && step === "myphotos" ? (
            <div className="space-y-5">
              <h3 className="booth-panel-title text-center">My Photos</h3>
              <div>
                <p className="font-nav mb-2 text-xs tracking-[0.14em] text-[#c6ff00]">
                  My 80s AI photos
                </p>
                <div className="booth-thumbs">
                  {photos.filter((p) => p.kind === "ai").length === 0 ? (
                    <p className="text-sm text-white/50">No AI photos yet.</p>
                  ) : (
                    photos
                      .filter((p) => p.kind === "ai")
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className="booth-thumb"
                          onClick={() => setLightbox(p)}
                        >
                          {p.url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.url} alt="" />
                          ) : (
                            <div className="aspect-square bg-white/10" />
                          )}
                          <span className="booth-thumb-meta">{p.status}</span>
                        </button>
                      ))
                  )}
                </div>
              </div>
              <div>
                <p className="font-nav mb-2 text-xs tracking-[0.14em] text-[#c6ff00]">
                  My throwback uploads
                </p>
                <div className="booth-thumbs">
                  {photos.filter((p) => p.kind === "throwback").length === 0 ? (
                    <p className="text-sm text-white/50">No throwbacks yet.</p>
                  ) : (
                    photos
                      .filter((p) => p.kind === "throwback")
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className="booth-thumb"
                          onClick={() => setLightbox(p)}
                        >
                          {p.url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.url} alt="" />
                          ) : (
                            <div className="aspect-square bg-white/10" />
                          )}
                          <span className="booth-thumb-meta">{p.status}</span>
                        </button>
                      ))
                  )}
                </div>
              </div>
              <div className="booth-actions-row">
                <button type="button" className="booth-btn booth-btn-pink" onClick={resetCreate}>
                  Create another 80s photo
                </button>
                <button type="button" className="booth-btn booth-btn-outline" onClick={() => setStep("entry")}>
                  Back
                </button>
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="booth-error text-center" role="alert">
              {guestVisibleBoothError(error, BOOTH_GUEST_MESSAGES.generic)}
            </p>
          ) : null}
        </div>
      </div>

      {lightbox ? (
        <div className="booth-lightbox" role="dialog" aria-modal="true">
          <div className="booth-lightbox-inner">
            {lightbox.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={lightbox.url} alt="" />
            ) : null}
            <p className="mt-2 text-center text-sm text-white/70">
              {lightbox.kind} · {lightbox.status}
            </p>
            <div className="booth-actions-row">
              <button
                type="button"
                className="booth-btn booth-btn-pink"
                disabled={busy}
                onClick={() => {
                  const id = lightbox.id;
                  setLightbox(null);
                  void downloadCurrentResult(id);
                }}
                data-booth-download="gated"
              >
                Download
              </button>
              {lightbox.status === "private" ? (
                <button
                  type="button"
                  className={`booth-btn booth-btn-green${PARTY_SLIDESHOW_CLOSED ? " is-closed" : ""}`}
                  aria-disabled={PARTY_SLIDESHOW_CLOSED || undefined}
                  data-booth-save={PARTY_SLIDESHOW_CLOSED ? "gallery-closed" : "gallery"}
                  onClick={async () => {
                    if (PARTY_SLIDESHOW_CLOSED) {
                      notifySlideshowClosed();
                      return;
                    }
                    const id = lightbox.id;
                    setResultId(id);
                    setResultUrl(lightbox.url);
                    setLightbox(null);
                    await submitToGallery({ photoId: id });
                  }}
                >
                  Add to gallery
                </button>
              ) : null}
              <button type="button" className="booth-btn booth-btn-outline" onClick={() => setLightbox(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {rsvpPrompt && !guest?.hasRsvp ? (
        <div
          className="booth-rsvp-popup"
          role="dialog"
          aria-modal="true"
          aria-labelledby="booth-rsvp-popup-title"
        >
          <div className="booth-rsvp-popup-card">
            <p className="booth-rsvp-popup-eyebrow">You&apos;re in the booth</p>
            <h3 id="booth-rsvp-popup-title" className="booth-panel-title booth-rsvp-popup-title">
              RSVP now
            </h3>
            <p className="booth-rsvp-popup-copy">
              Your photo is saved. Jump to RSVP and we&apos;ll pre-fill your name and email from this
              booth session — Photo Booth never marks you as attending.
            </p>
            <div className="booth-rsvp-popup-actions">
              <button type="button" className="booth-btn booth-btn-pink" onClick={goRsvpNow}>
                RSVP now
              </button>
              <button
                type="button"
                className="booth-btn booth-btn-outline"
                onClick={() => setRsvpPrompt(false)}
              >
                Maybe later
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

