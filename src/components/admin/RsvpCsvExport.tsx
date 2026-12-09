"use client";

import { useMemo, useState } from "react";
import {
  DEFAULT_RSVP_CSV_COLUMNS,
  RSVP_CSV_COLUMNS,
  type RsvpCsvColumnId,
  type RsvpExportAudience,
} from "@/lib/rsvp-csv";

export function RsvpCsvExport() {
  const [expanded, setExpanded] = useState(false);
  const [audience, setAudience] = useState<RsvpExportAudience>("coming");
  const [columns, setColumns] = useState<Set<RsvpCsvColumnId>>(
    () => new Set(DEFAULT_RSVP_CSV_COLUMNS),
  );

  const downloadUrl = useMemo(() => {
    const params = new URLSearchParams();
    params.set("audience", audience);
    params.set(
      "columns",
      RSVP_CSV_COLUMNS.filter((c) => columns.has(c.id))
        .map((c) => c.id)
        .join(","),
    );
    return `/api/admin/rsvps/export?${params.toString()}`;
  }, [audience, columns]);

  const toggleColumn = (id: RsvpCsvColumnId, on: boolean) => {
    setColumns((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      if (next.size === 0) next.add(id);
      return next;
    });
  };

  const canDownload = columns.size > 0;

  if (!expanded) {
    return (
      <div className="mb-5">
        <button
          type="button"
          className="btn-pink-outline w-full max-w-md px-6 py-3 text-base font-semibold tracking-wide sm:w-auto"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
        >
          Export list
        </button>
      </div>
    );
  }

  return (
    <div className="mb-5 rounded-xl border border-white/15 bg-black/25 p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold tracking-wide text-violet-100">Export guest list (CSV)</p>
          <p className="mt-1 text-xs text-violet-300">
            One row per person (primary guest plus each named companion). Email, phone, and dietary
            notes appear on the primary row only. Sample practice rows are omitted.
          </p>
        </div>
        <button
          type="button"
          className="text-xs font-medium text-violet-300 underline-offset-2 hover:text-violet-100 hover:underline shrink-0"
          onClick={() => setExpanded(false)}
          aria-expanded
        >
          Hide options
        </button>
      </div>
      <label className="block text-sm">
        <span className="label-muted">Who to include</span>
        <select
          className="input-dark mt-1 w-full max-w-xs"
          value={audience}
          onChange={(e) => setAudience(e.target.value as RsvpExportAudience)}
        >
          <option value="coming">Confirmed / coming</option>
          <option value="not_coming">Not coming</option>
          <option value="everyone">Everyone (includes started-not-finished)</option>
        </select>
      </label>
      <fieldset className="text-sm">
        <legend className="label-muted mb-2">Columns</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {RSVP_CSV_COLUMNS.map((col) => (
            <label key={col.id} className="flex items-center gap-2 text-violet-100">
              <input
                type="checkbox"
                checked={columns.has(col.id)}
                onChange={(e) => toggleColumn(col.id, e.target.checked)}
              />
              <span>{col.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <a
        href={canDownload ? downloadUrl : undefined}
        className={`btn-pink-outline inline-block text-sm${canDownload ? "" : " pointer-events-none opacity-50"}`}
        aria-disabled={!canDownload}
      >
        Download CSV
      </a>
    </div>
  );
}