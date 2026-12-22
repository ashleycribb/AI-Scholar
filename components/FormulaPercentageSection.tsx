// Decisions formula % as a SECOND, authority-labelled number inside the
// existing Why-this-score popover (Dec. 22, 2026). Query-match % (70/30)
// is untouched and remains "match to your search term, never a quality
// rating"; this section is the Litmus formula judgment (approved weights
// relevance 40 / about_lit_review 15 / screening 10+10 / gap cells 25
// max-not-sum), suggestion-grade until sealed by a named human.
// Renders nothing when no judgment exists: unjudged workflow continues.
import React from "react";
import type { Judgment } from "../services/litmusTypes";
import { coachingGaps } from "../services/litmusTypes";

const PART_LABELS: Record<string, string> = {
  relevance: "Relevance",
  about_lit_review: "About literature review",
  about_genai_learning: "About GenAI in learning",
  empirical: "Empirical",
  gap_cells: "Gap cells (max, not sum)",
};

export function FormulaPercentageSection({ j }: { j: Judgment | null }) {
  if (!j) return null;
  const sealed = j.authority === "sealed";
  const gaps = coachingGaps(j);
  const uncertain = Object.entries(j.answers ?? {}).filter(
    ([, a]) => a.p_yes != null && a.p_yes >= 0.3 && a.p_yes <= 0.6);
  return (
    <div className="space-y-1.5" data-authority={j.authority}
      style={{ borderTop: sealed ? "2px solid" : "1px dashed", paddingTop: 6 }}>
      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
        Formula judgment (Litmus) — separate from search match
      </span>
      <div className="text-[11px]">
        <strong>{j.entry.percentage == null ? "—" : `${j.entry.percentage}%`}</strong>{" "}
        suggestion-grade · coverage {j.entry.weight_coverage}/100
        {j.entry.coverage_status === "partial" ? " (partial — renormalized)" : ""}{" "}
        · {sealed ? `sealed by ${j.sealed_by ?? "unknown — verify"}`
                  : "suggested — not sealed"}
      </div>
      {(j.duplicate_conflict || (j.identity_conflicts?.length ?? 0) > 0) && (
        <p className="text-[11px]">Identity conflict flagged — do not treat as authority.</p>)}
      <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-lg bg-slate-50/60">
        {Object.entries(j.entry.parts).map(([k, v]) => (
          <div key={k} className="flex items-center justify-between px-2.5 py-1.5 text-[11px] gap-2">
            <span className="font-semibold text-slate-800">{PART_LABELS[k] ?? k}</span>
            <span className="font-mono text-slate-900 font-semibold">
              {v} / {j.entry.weights[k] ?? "?"}
            </span>
          </div>))}
      </div>
      {uncertain.map(([id, a]) => (
        <p key={id} className="text-[11px]">
          {id}: P(yes)={a.p_yes} — uncertain, read the abstract</p>))}
      {gaps.length > 0 && (
        <div className="text-[11px]"><em>Coaching gaps:</em>
          <ul>{gaps.map((g) => <li key={g.id}>{g.id} ({g.reason})</li>)}</ul>
        </div>)}
    </div>
  );
}
