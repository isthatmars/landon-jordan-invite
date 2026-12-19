"use client";

import { useEffect, useId, useState } from "react";
import { MAX_COMPANIONS } from "@/lib/rsvp";
import type { PartyPerson, RsvpRecord, RsvpStatus } from "@/lib/types";

const STATUSES: RsvpStatus[] = [
  "confirmed",
  "maybe",
  "declined",
  "pending",
  "incomplete",
];

type EditDraft = {
  firstName: string;
  lastName: string;
  status: RsvpStatus;
  guestCount: number;
  email: string;
  phone: string;
  companions: PartyPerson[];
  dietary: "yes" | "no" | "";
  dietaryNotes: string;
  anythingElse: "yes" | "no" | "";
  specialRequests: string;
};

function draftFromRsvp(r: RsvpRecord): EditDraft {
  return {
    firstName: r.firstName || "",
    lastName: r.lastName || "",
    status: r.status,
    guestCount: Number(r.guestCount) || 0,
    email: r.email || "",
    phone: r.phone || "",
    companions: (r.companions || []).map((p) => ({
      firstName: p.firstName || "",
      lastName: p.lastName || "",
      age: p.age || "",
    })),
    dietary: r.dietary || "",
    dietaryNotes: r.dietaryNotes || "",
    anythingElse: r.anythingElse || "",
    specialRequests: r.specialRequests || "",
  };
}

export function RsvpEditModal({
  rsvp,
  busy,
  onCancel,
  onSave,
}: {
  rsvp: RsvpRecord;
  busy: boolean;
  onCancel: () => void;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const titleId = useId();
  const [draft, setDraft] = useState(() => draftFromRsvp(rsvp));
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  const updateCompanion = (index: number, patch: Partial<PartyPerson>) => {
    setDraft((d) => {
      const companions = [...d.companions];
      companions[index] = { ...companions[index], ...patch };
      return { ...d, companions };
    });
  };

  const removeCompanion = (index: number) => {
    setDraft((d) => ({
      ...d,
      companions: d.companions.filter((_, i) => i !== index),
    }));
  };

  const addCompanion = () => {
    setDraft((d) => {
      if (d.companions.length >= MAX_COMPANIONS) return d;
      return {
        ...d,
        companions: [...d.companions, { firstName: "", lastName: "", age: "" }],
      };
    });
  };

  const submit = async () => {
    setError("");
    const firstName = draft.firstName.trim();
    const lastName = draft.lastName.trim();
    if (!firstName && !lastName) {
      setError("Add at least a first or last name.");
      return;
    }
    const companions = draft.companions
      .map((p) => ({
        firstName: p.firstName.trim(),
        lastName: p.lastName.trim(),
        age: (p.age || "").trim(),
      }))
      .filter((p) => p.firstName || p.lastName || p.age);

    const guestCount = Math.max(0, Number(draft.guestCount) || 0);
    try {
      await onSave({
        id: rsvp.id,
        firstName,
        lastName,
        fullName: `${firstName} ${lastName}`.trim(),
        status: draft.status,
        guestCount,
        email: draft.email.trim(),
        phone: draft.phone.trim(),
        companions,
        dietary: draft.dietary,
        dietaryNotes: draft.dietaryNotes.trim(),
        anythingElse: draft.anythingElse,
        specialRequests: draft.specialRequests.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save that RSVP.");
    }
  };

  const displayName =
    `${draft.firstName} ${draft.lastName}`.trim() || rsvp.fullName || "this guest";

  return (
    <div
      className="admin-rsvp-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        className="admin-rsvp-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 id={titleId} className="text-lg font-bold tracking-wide text-white">
              Edit reservation
            </h3>
            <p className="mt-1 text-xs text-violet-300">{displayName}</p>
          </div>
          <button
            type="button"
            className="admin-template-close"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label-muted">First name</span>
            <input
              className="input-dark"
              value={draft.firstName}
              onChange={(e) => setDraft((d) => ({ ...d, firstName: e.target.value }))}
              autoComplete="off"
            />
          </label>
          <label className="block">
            <span className="label-muted">Last name</span>
            <input
              className="input-dark"
              value={draft.lastName}
              onChange={(e) => setDraft((d) => ({ ...d, lastName: e.target.value }))}
              autoComplete="off"
            />
          </label>
          <label className="block">
            <span className="label-muted">Status</span>
            <select
              className="input-dark"
              value={draft.status}
              onChange={(e) =>
                setDraft((d) => ({ ...d, status: e.target.value as RsvpStatus }))
              }
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label-muted">Guest count</span>
            <input
              className="input-dark"
              type="number"
              min={0}
              max={40}
              value={draft.guestCount}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  guestCount: Math.max(0, Number(e.target.value) || 0),
                }))
              }
            />
          </label>
          <label className="block">
            <span className="label-muted">Email</span>
            <input
              className="input-dark"
              type="email"
              value={draft.email}
              onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))}
              autoComplete="off"
            />
          </label>
          <label className="block">
            <span className="label-muted">Phone</span>
            <input
              className="input-dark"
              type="tel"
              value={draft.phone}
              onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
              autoComplete="off"
            />
          </label>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="label-muted mb-0">Companions</p>
            <button
              type="button"
              className="btn-pink-outline text-xs px-3 py-1"
              onClick={addCompanion}
              disabled={draft.companions.length >= MAX_COMPANIONS || busy}
            >
              Add companion
            </button>
          </div>
          {draft.companions.length === 0 ? (
            <p className="text-xs text-violet-400">No additional guests named.</p>
          ) : (
            draft.companions.map((person, index) => (
              <div
                key={index}
                className="grid gap-2 sm:grid-cols-[1fr_1fr_5rem_auto] border border-white/10 rounded-xl p-3"
              >
                <input
                  className="input-dark"
                  placeholder="First"
                  value={person.firstName}
                  onChange={(e) => updateCompanion(index, { firstName: e.target.value })}
                />
                <input
                  className="input-dark"
                  placeholder="Last"
                  value={person.lastName}
                  onChange={(e) => updateCompanion(index, { lastName: e.target.value })}
                />
                <input
                  className="input-dark"
                  placeholder="Age"
                  value={person.age || ""}
                  onChange={(e) => updateCompanion(index, { age: e.target.value })}
                />
                <button
                  type="button"
                  className="admin-rsvp-action-btn admin-rsvp-action-btn--danger text-xs"
                  onClick={() => removeCompanion(index)}
                  disabled={busy}
                >
                  Remove
                </button>
              </div>
            ))
          )}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label-muted">Dietary needs?</span>
            <select
              className="input-dark"
              value={draft.dietary}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  dietary: e.target.value as EditDraft["dietary"],
                }))
              }
            >
              <option value="">—</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <label className="block sm:col-span-1">
            <span className="label-muted">Dietary notes</span>
            <input
              className="input-dark"
              value={draft.dietaryNotes}
              onChange={(e) => setDraft((d) => ({ ...d, dietaryNotes: e.target.value }))}
              disabled={draft.dietary === "no"}
            />
          </label>
          <label className="block">
            <span className="label-muted">Anything else?</span>
            <select
              className="input-dark"
              value={draft.anythingElse}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  anythingElse: e.target.value as EditDraft["anythingElse"],
                }))
              }
            >
              <option value="">—</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <label className="block">
            <span className="label-muted">Special requests</span>
            <input
              className="input-dark"
              value={draft.specialRequests}
              onChange={(e) =>
                setDraft((d) => ({ ...d, specialRequests: e.target.value }))
              }
              disabled={draft.anythingElse === "no"}
            />
          </label>
        </div>

        {error && (
          <p className="mt-3 text-sm text-amber-200" role="alert">
            {error}
          </p>
        )}

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn-pink-outline text-sm px-4 py-2"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn-green-solid text-sm px-4 py-2"
            onClick={() => void submit()}
            disabled={busy}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
