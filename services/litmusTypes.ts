// Thin TS client types mirroring litmus.judgment-feed/v1.
// Litmus Python is the judge/source of truth; this file never judges.
export type Authority = "suggested" | "sealed";
export type Band = "yes" | "no" | "uncertain" | "unknown";
export interface Answer { p_yes: number | null; band: Band;
  choice: string | null; score: number | null; confidence: number | null; }
export interface EntryScore { percentage: number | null;
  parts: Record<string, number>; weights: Record<string, number>;
  weight_coverage: number; coverage_status?: "complete" | "partial" | "none";
  missing_dimensions?: string[]; invalid_dimensions?: string[];
  gap_answers_present?: number; gap_answers_total?: number;
  status: "suggestion-grade"; }
export interface Judgment { registry_id: string | null; doi: string | null;
  pmid: string | null; abstract_sha256: string | null; title: string | null;
  authority: Authority; sealed_by: string | null;
  review_revision: number | null; question_map_fingerprint: string | null;
  model: string | null; answers: Record<string, Answer>;
  entry: EntryScore;
  identity_conflicts?: { field: string }[]; duplicate_conflict?: boolean;
  authority_issue?: string | null;
  cache?: { judge_calls_for_this_record: number | null };
  tokens: { measured_input: number | null; estimated_input: number | null;
    output: number | null }; }
export interface JudgmentFeed { schema: "litmus.judgment-feed/v1";
  count: number; feed_sha256: string; judgments: Judgment[];
  identity_conflicts?: unknown[]; }

/** Coaching gaps = gap questions uncertain, low/missing confidence, or
 *  missing/invalid. Band is re-derived from p_yes so a stale/wrong band
 *  field cannot hide a gap. Never pre-fills keep/drop. */
export const GAP_IDS = ["gap_trust_calibration","gap_fading","gap_attribution",
  "gap_hallucination_litreview","gap_ontology_closed"] as const;
const validP = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
export interface CoachingGap { id: string; p_yes: number | null;
  reason: "uncertain-band" | "low-confidence" | "missing"; }
export function coachingGaps(j: Judgment): CoachingGap[] {
  return GAP_IDS.flatMap((id): CoachingGap[] => {
    const a = j.answers?.[id];
    if (!a || !validP(a.p_yes)) return [{ id, p_yes: null, reason: "missing" as const }];
    if (a.p_yes >= 0.3 && a.p_yes <= 0.6)
      return [{ id, p_yes: a.p_yes, reason: "uncertain-band" as const }];
    if (!validP(a.confidence) || a.confidence < 0.6)
      return [{ id, p_yes: a.p_yes, reason: "low-confidence" as const }];
    return [];
  });
}
export const normDoi = (v?: string | null) => v?.trim().toLowerCase()
  .replace(/^https?:\/\/(dx\.)?doi\.org\//, "").replace(/^doi:\s*/, "") || null;
export const normSha = (v?: string | null) => {
  const x = v?.trim().toLowerCase(); return x && /^[0-9a-f]{64}$/.test(x) ? x : null; };
export type LookupResult =
  | { status: "found"; judgment: Judgment }
  | { status: "not_found" }
  | { status: "conflict"; matches: Judgment[] };
/** Both keys, when given, must match the SAME record (AND, not OR).
 *  Multiple distinct matches = conflict, never first-match-wins. */
export function lookupResult(feed: JudgmentFeed,
    key: { doi?: string; sha?: string }): LookupResult {
  const doi = normDoi(key.doi), sha = normSha(key.sha);
  if (!doi && !sha) return { status: "not_found" };
  const matches = feed.judgments.filter((j) =>
    (!doi || normDoi(j.doi) === doi) && (!sha || normSha(j.abstract_sha256) === sha));
  if (matches.length === 0) return { status: "not_found" };
  if (matches.length > 1) return { status: "conflict", matches };
  return { status: "found", judgment: matches[0] };
}
export function lookup(feed: JudgmentFeed, key: { doi?: string; sha?: string }): Judgment | null {
  const r = lookupResult(feed, key);
  return r.status === "found" ? r.judgment : null;  // conflict fails closed
}
