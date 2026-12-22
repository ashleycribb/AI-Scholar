// Honest fallback score explanation (Dec. 22, 2026).
//
// Replaces the dead rerankService explanation inputs (semantic 40% /
// keyword 54% / recency 6% / citations tie-breaker), which displayed
// weights that did not produce the number on the card. The live formula
// is embeddingService's: keyword stage = keyword 100% (meaning loading);
// semantic stage = 70% meaning + 30% keyword. Citations, venue, recency:
// weight 0%, explicitly not a quality rating.
//
// Structural paper shape (no repo type import) so this file can be
// dropped into AI-Scholar services/ and typed against ResearchPaper
// there, or unit-tested standalone.
export interface FallbackPaper {
  title?: string;
  abstract?: string;
  semanticScore?: number;        // 0-100 query-match %, if scored
  scoreSource?: "keyword" | "semantic";
  keywordMatch?: number;         // 0-100 keyword component, if known
  rawSemanticSimilarity?: number; // 0-100 calibrated meaning %, if known
  semanticHighlights?: { text: string; score?: number }[];
  keyConcepts?: string[];
}
export interface ExplanationInput {
  label: string; value: string; weight: string; isLoading?: boolean;
}
export interface FallbackExplanation {
  method: string;
  matchedTerms: { term: string; locations: ("title" | "abstract" | "passage")[] }[];
  topPassage: string;
  topPassageScore?: number;
  inputs: ExplanationInput[];
}

export const MEANING_WEIGHT = 0.7; // must match embeddingService.MEANING_WEIGHT

const STOP = new Set(["the","and","for","with","that","this","from","are","was","were",
  "what","how","why","when","where","who","which","can","does","into","about",
  "between","using","based","study","paper","research"]);

const pct = (v: number | undefined): string =>
  v === undefined || !Number.isFinite(v) ? "Calculating…" : `${Math.round(v)}%`;

/** Inputs that actually produced semanticScore, by stage. Never invents
 *  a component: unknown meaning/keyword split is labelled as such. */
export function honestScoreInputs(paper: FallbackPaper): ExplanationInput[] {
  const notUsed: ExplanationInput = {
    label: "Citations, venue, recency",
    value: "Not used: this is a match to your search term, not a quality rating",
    weight: "0%",
  };
  if (paper.scoreSource === "semantic") {
    return [
      { label: "Meaning match", value: pct(paper.rawSemanticSimilarity),
        weight: `${Math.round(MEANING_WEIGHT * 100)}%`,
        isLoading: paper.rawSemanticSimilarity === undefined },
      { label: "Keyword match", value: pct(paper.keywordMatch),
        weight: `${Math.round((1 - MEANING_WEIGHT) * 100)}%`,
        isLoading: paper.keywordMatch === undefined },
      notUsed,
    ];
  }
  if (paper.scoreSource === "keyword" || paper.semanticScore !== undefined) {
    const kw = paper.keywordMatch ?? paper.semanticScore;
    return [
      { label: "Keyword match", value: pct(kw),
        weight: "100% (meaning match loading)" },
      { label: "Meaning match", value: "Calculating…",
        weight: `${Math.round(MEANING_WEIGHT * 100)}% once ready`, isLoading: true },
      notUsed,
    ];
  }
  return [
    { label: "Match to search term", value: "Calculating…", weight: "100%", isLoading: true },
    notUsed,
  ];
}

export function buildHonestScoreExplanation(
  paper: FallbackPaper, query: string,
  methodName = "Match to your search term",
): FallbackExplanation {
  const terms = [...new Set((query || "").toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ").split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t)))];
  const title = (paper.title || "").toLowerCase();
  const abstract = (paper.abstract || "").toLowerCase();

  let topPassage = paper.semanticHighlights?.[0]?.text || "";
  const topPassageScore = paper.semanticHighlights?.[0]?.score;
  if (!topPassage && paper.abstract && !paper.abstract.includes("No abstract")) {
    const sentences = paper.abstract.match(/[^.!?]+[.!?]+(?=\s|$)/g) || [paper.abstract];
    let best = sentences[0] || paper.abstract, maxHits = -1;
    for (const s of sentences) {
      const hits = terms.filter((t) => s.toLowerCase().includes(t)).length;
      if (hits > maxHits) { maxHits = hits; best = s.trim(); }
    }
    topPassage = best.trim();
  } else if (!topPassage) {
    topPassage = paper.title || "";
  }
  const passage = topPassage.toLowerCase();
  const matchedTerms: FallbackExplanation["matchedTerms"] = [];
  for (const term of terms) {
    const locations: ("title" | "abstract" | "passage")[] = [];
    if (title.includes(term)) locations.push("title");
    if (abstract.includes(term)) locations.push("abstract");
    if (passage.includes(term)) locations.push("passage");
    if (locations.length) matchedTerms.push({ term, locations });
  }
  if (!matchedTerms.length && paper.keyConcepts?.length) {
    for (const concept of paper.keyConcepts.slice(0, 3)) {
      const c = concept.toLowerCase();
      const locations: ("title" | "abstract" | "passage")[] = [];
      if (title.includes(c)) locations.push("title");
      if (abstract.includes(c)) locations.push("abstract");
      if (passage.includes(c) || !locations.length) locations.push("passage");
      matchedTerms.push({ term: concept, locations });
    }
  }
  return { method: methodName, matchedTerms, topPassage, topPassageScore,
           inputs: honestScoreInputs(paper) };
}
