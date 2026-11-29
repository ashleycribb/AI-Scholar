
import { Type, GenerateContentResponse } from "@google/genai";
import { ai, type Chat } from "./geminiClient";
import type { ResearchPaper, SummaryLength, SummaryStyle, ModelDefinition, CitationStyle, InnovationResult, SynthesisResult } from "../types";
import { papersToToonCollection } from "../utils/toon";
import { embedText } from "../utils/embeddings";

// The Gemini client forwards to the server-side proxy; no API key lives in the browser.
export { ai };

// Helper for exponential backoff with jitter
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function runWithRetry<T>(fn: () => Promise<T>, retries = 5, delay = 3000): Promise<T> {
  try {
    return await fn();
  } catch (error: any) {
    // Check for rate limit errors (429 or RESOURCE_EXHAUSTED)
    const errBody = error?.error || error;
    const errorCode = errBody?.code || error?.status;
    const errorMessage = errBody?.message || error?.message || JSON.stringify(error);
    const errorStatus = errBody?.status;

    if (retries > 0 && (
        errorCode === 429 || 
        errorStatus === 'RESOURCE_EXHAUSTED' ||
        errorMessage?.includes('429') || 
        errorMessage?.includes('RESOURCE_EXHAUSTED') ||
        errorMessage?.includes('quota')
    )) {
      const jitter = Math.random() * 1000;
      // Honor the proxy's Retry-After when it sent one (bounded, so a long window fails fast instead of hanging the UI).
      const hinted = typeof error?.retryAfterMs === 'number' ? error.retryAfterMs : undefined;
      if (hinted !== undefined && hinted > 30_000) throw error;
      const waitMs = (hinted !== undefined ? Math.max(hinted, delay) : delay) + jitter;
      console.warn(`Gemini API rate limit hit. Retrying in ${waitMs.toFixed(0)}ms...`);
      await wait(waitMs);
      return runWithRetry(fn, retries - 1, delay * 2);
    }
    throw error;
  }
}

// Existing summarization function updated to use TOON
export const generateSummaryForPapers = async (papers: ResearchPaper[], length: SummaryLength, style: SummaryStyle): Promise<string> => {
  if (papers.length === 0) return "";

  // Use TOON format for denser context representation
  const papersText = papersToToonCollection(papers);

  const lengthPrompt = length === 'short' ? "1-2 paragraphs" : length === 'medium' ? "3-4 paragraphs" : "a detailed report";
  const stylePrompt = style === 'bullets' ? "bullet points" : "paragraphs";

  const prompt = `Based on the following academic papers (formatted in TOON), write a synthesis summary of the research topic. 
  
  Format: ${stylePrompt}
  Length: ${lengthPrompt}
  
  Source Material (TOON):
  ${papersText}
  
  Focus on common themes, conflicting results, and the overall state of research represented by these papers. Cite the papers using their index numbers like [1], [2].`;

  try {
    const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    }));
    return response.text || "Failed to generate summary.";
  } catch (error) {
    console.error("Error generating summary:", error);
    return "Error generating summary. Rate limit exceeded or API error.";
  }
};

/**
 * Generates optimal search queries for academic databases based on a user's natural language question.
 */
export const generateSearchQueries = async (question: string): Promise<string[]> => {
    const systemInstruction = `Suggest academic search queries to retrieve relevant papers to answer the user's research question. The search queries must be short (2-4 words), technical, and comma separated.

    Search queries:`;

    try {
        const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: question,
            config: { systemInstruction },
        }));
        
        const text = response.text || "";
        const cleanText = text.replace(/Search queries:/i, '').trim();
        return cleanText.split(',').map(q => q.trim()).filter(q => q.length > 0);
    } catch (error) {
        console.error("Error generating search queries:", error);
        return [question]; 
    }
};

/**
 * Generates a plain-language (layman) summary of an academic abstract.
 * Inspired by the "Get The Research" plain language translation feature.
 */
export interface LaymanSummaryResult {
    text: string;
    /** Model that actually answered, from the server (X-LLM-Model); marked as only requested when the server did not say. */
    model: string;
    /** Provider-reported model version, or null when none was reported. */
    modelRevision: string | null;
    /** Exactly what was sent, for the derived cache's input hash. */
    input: { model: string; prompt: string };
}

/** Throws when the model gives no summary: an error message is never returned as if it were a summary. */
export const generateLaymanSummary = async (paper: ResearchPaper): Promise<LaymanSummaryResult> => {
    const requestedModel = "gemini-3-flash-preview";
    const prompt = `Translate the following academic abstract into plain language that a curious non-specialist (e.g., a high school student or a patient) can understand perfectly. 
    
    Guidelines:
    1. Avoid all technical jargon. If you must use a complex term, define it simply.
    2. Focus on the real-world significance and practical findings.
    3. Use an engaging, empathetic, and clear tone.
    4. Keep it under 150 words.
    
    Paper Title: ${paper.title}
    Abstract: ${paper.abstract}
    
    Layman Summary:`;

    const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
        model: requestedModel,
        contents: prompt,
    }));
    const text = (response.text || '').trim();
    if (!text) throw new Error('The model returned no plain-language summary.');
    const servedBy = (response as { servedBy?: { model: string | null; modelVersion: string | null } }).servedBy;
    return {
        text,
        // Without the server's X-LLM-Model header only the request is known, and the label says so.
        model: servedBy?.model || `${requestedModel} (requested; server did not confirm)`,
        modelRevision: servedBy?.modelVersion ?? null,
        input: { model: requestedModel, prompt },
    };
};

/**
 * NEW: Extracts keywords specifically from a dense text block like a hypothetical abstract.
 * Used to expand search scope based on semantic predictions.
 */
export const extractKeywordsFromText = async (text: string): Promise<string[]> => {
    const systemInstruction = `Extract 3 high-impact, technical academic search keywords from the user's text that would yield similar research papers.
    Return only the keywords, separated by commas.`;

    try {
        const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: text,
            config: { systemInstruction },
        }));
        return (response.text || "").split(',').map(s => s.trim()).filter(Boolean);
    } catch (e) {
        return [];
    }
};

/**
 * Generates a hypothetical answer (abstract) for the user's query.
 * This is used for HyDE (Hypothetical Document Embeddings).
 */
export const generateHypotheticalAnswer = async (query: string, opts: { retries?: number } = {}): Promise<string> => {
  const systemInstruction = `Act as an expert academic researcher. Generate a high-quality, dense hypothetical abstract for a peer-reviewed paper that provides a comprehensive answer to the user's research question.

The abstract should:
1. Use professional academic terminology.
2. Outline a standard methodology (e.g., randomized control trial, quantitative longitudinal study, or qualitative meta-synthesis).
3. State specific, plausible findings and statistical results.
4. Conclude with the theoretical and practical implications.

The goal is to generate a document that is semantically similar to real relevant research papers in scientific databases. Do not include placeholders like "[Result Here]".`;

  try {
    const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: query,
      config: { systemInstruction },
    }), opts.retries ?? 5);
    return response.text || query; // Fallback to query if generation fails
  } catch (error) {
    console.error("Error generating hypothetical answer:", error);
    return query;
  }
};

/**
 * Generates an embedding vector for a given text string.
 */
export const getEmbedding = async (text: string): Promise<number[]> => {
  // Shared embedder: cached, de-duplicated, batched with any other pending texts, bounded retries,
  // and never throws (an unavailable embedding service yields [] and callers fall back to keyword scoring).
  return embedText(text);
};

/**
 * Extracts detailed metadata for citation purposes when standard fields are missing.
 */
export const extractCitationMetadata = async (paper: ResearchPaper, model: ModelDefinition): Promise<object> => {
    const prompt = `Extract citation metadata from the following paper information into CSL-JSON format.
    Title: ${paper.title}
    Abstract: ${paper.abstract}
    Authors: ${paper.authors}
    Year: ${paper.year}
    Journal: ${paper.journal || ''}
    DOI: ${paper.doi || ''}
    
    Return ONLY JSON.`;

    try {
        const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
            model: model.id || "gemini-2.0-flash",
            contents: prompt,
            config: { responseMimeType: "application/json" }
        }));
        
        try {
            return JSON.parse(response.text || '{}');
        } catch {
            return {};
        }
    } catch (e) {
        return {};
    }
};

/**
 * Fallback citation formatter using LLM if CSL processor fails.
 */
export const formatCitation = async (paper: ResearchPaper, style: CitationStyle, model: ModelDefinition): Promise<string> => {
    const prompt = `Generate a citation for this paper in ${style.toUpperCase()} format.
    Title: ${paper.title}
    Authors: ${paper.authors}
    Year: ${paper.year}
    Journal: ${paper.journal || ''}
    DOI: ${paper.doi || ''}
    
    Return only the citation string.`;

    try {
        const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
            model: model.id || "gemini-2.0-flash",
            contents: prompt,
        }));
        return response.text?.trim() || "";
    } catch (e) {
        return `${paper.authors} (${paper.year}). ${paper.title}.`;
    }
};

/**
 * NEW: Generates innovative research ideas and hypotheses based on a collection of papers.
 * Inspired by DeepInnovator's "Knowledge Synthesis Pipeline".
 */
export const generateInnovationInsights = async (papers: ResearchPaper[], model: ModelDefinition): Promise<InnovationResult> => {
    const papersText = papersToToonCollection(papers);
    const prompt = `Act as an elite scientific innovation strategist. Analyze the following research papers (formatted in TOON) and synthesize breakthrough insights.
    
    Source Material (TOON):
    ${papersText}
    
    Your task is to:
    1. Generate 3 highly novel research ideas that address gaps or combine insights from these papers.
    2. Formulate 2 testable scientific hypotheses with experimental designs.
    3. Identify 2 cross-disciplinary connections (e.g., applying a method from one domain to another).
    
    Return the result in JSON format matching this schema:
    {
      "ideas": [
        { "title": "...", "description": "...", "novelty": "...", "potentialImpact": "...", "feasibility": "..." }
      ],
      "hypotheses": [
        { "hypothesis": "...", "rationale": "...", "proposedExperiment": "...", "expectedOutcome": "..." }
      ],
      "interdisciplinaryConnections": [
        { "domains": ["...", "..."], "connection": "...", "potential": "..." }
      ]
    }`;

    try {
        const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
            model: model.id || "gemini-2.0-flash",
            contents: prompt,
            config: { responseMimeType: "application/json" }
        }));
        
        return JSON.parse(response.text || '{"ideas":[], "hypotheses":[], "interdisciplinaryConnections":[]}');
    } catch (e) {
        console.error("Innovation Engine Error:", e);
        return { ideas: [], hypotheses: [], interdisciplinaryConnections: [] };
    }
};

/**
 * Creates a chat session context aware of a specific paper.
 */
export const synthesizeWorkspace = async (papers: ResearchPaper[], model: ModelDefinition): Promise<SynthesisResult> => {
    const papersText = papersToToonCollection(papers);
    const prompt = `Act as an expert academic researcher. Synthesize the following research papers (formatted in TOON) into a comparative matrix.
    
    Source Material (TOON):
    ${papersText}
    
    Return a JSON array where each object represents a paper and contains the following fields:
    - title: The title of the paper.
    - mainFinding: The primary contribution or finding of the paper.
    - methodology: The methodological approach used in the paper.
    - context: A brief context or background of the paper.
    
    Return ONLY the JSON array.`;

    try {
        const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
            model: model.id || "gemini-3-flash-preview",
            contents: prompt,
            config: { 
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            title: { type: Type.STRING, description: "The title of the paper." },
                            mainFinding: { type: Type.STRING, description: "The primary contribution or finding of the paper." },
                            methodology: { type: Type.STRING, description: "The methodological approach used in the paper." },
                            context: { type: Type.STRING, description: "A brief context or background of the paper." }
                        },
                        required: ["title", "mainFinding", "methodology", "context"]
                    }
                }
            }
        }));
        
        return JSON.parse(response.text || '[]');
    } catch (e) {
        console.error("Synthesis Error:", e);
        return [];
    }
};

export const analyzeGaps = async (papers: ResearchPaper[], model: ModelDefinition): Promise<string> => {
    const papersText = papersToToonCollection(papers);
    const prompt = `Act as an expert academic researcher. Analyze the following research papers (formatted in TOON) and identify theoretical and empirical gaps in the current literature.
    
    Source Material (TOON):
    ${papersText}
    
    Write a detailed report highlighting the missing areas of research, conflicting findings, and opportunities for future studies. Use Markdown formatting.`;

    try {
        const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
            model: model.id || "gemini-3-flash-preview",
            contents: prompt,
        }));
        
        return response.text || "Failed to generate gap analysis.";
    } catch (e) {
        console.error("Gap Analysis Error:", e);
        return "Error generating gap analysis.";
    }
};

export const createPaperChatSession = (paper: ResearchPaper, modelId: string): Chat => {
    return ai.chats.create({
        model: modelId,
        config: {
            systemInstruction: `You are a helpful research assistant discussing the paper: "${paper.title}".
            Abstract: "${paper.abstract}"
            Authors: "${paper.authors}"
            Year: "${paper.year}"
            
            Answer questions based on the abstract and metadata provided. If you don't know, say so.`
        }
    });
};

export const createWorkspaceChatSession = (papers: ResearchPaper[], modelId: string, history: {role: string, parts: {text: string}[]}[] = []): Chat => {
    const papersText = papersToToonCollection(papers);
    return ai.chats.create({
        model: modelId || "gemini-3-flash-preview",
        config: {
            systemInstruction: `You are a helpful research assistant discussing a collection of research papers.
            
            Source Material (TOON):
            ${papersText}
            
            Answer questions based on the provided papers. If you don't know the answer based on the provided papers, say so.`
        },
        history: history
    });
};

export const extractKeyConcepts = async (text: string, model?: ModelDefinition): Promise<string[]> => {
    if (!text || text.trim().length < 10) {
        throw new Error('Insufficient text to extract key concepts.');
    }
    const systemInstruction = `Extract 5 to 8 concise academic key concepts or domain terms from the following research text.
Return ONLY a JSON array of strings (for example: ["causal inference", "human-AI trust", "literature review"]).`;

    const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
        model: model?.id || "gemini-2.5-flash",
        contents: text.slice(0, 4000),
        config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
            }
        }
    }));

    const raw = response.text?.trim();
    if (!raw) {
        throw new Error('Empty response from concept extraction model.');
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('No key concepts returned.');
    }
    return parsed
        .map((item: any) => String(item || '').trim())
        .filter((item: string) => item.length > 0)
        .slice(0, 8);
};

export interface ExtractedStructuredClaim {
    paperId: string;
    claim: string;
    method: string;
    finding: string;
    limitation: string;
    provenance: 'Abstract-derived' | 'Full-text PDF';
}

export const extractStructuredClaims = async (
    papers: ResearchPaper[],
    model?: ModelDefinition
): Promise<ExtractedStructuredClaim[]> => {
    const candidates = papers.filter(p => (p.abstract && p.abstract.trim().length > 20) || p.title);
    if (candidates.length === 0) return [];

    const paperBundle = candidates.slice(0, 12).map(p => ({
        paperId: p.id,
        title: p.title.replace(/\s+/g, ' ').trim(),
        authors: p.authors,
        year: p.year,
        abstract: (p.abstract || '').replace(/\s+/g, ' ').trim()
    }));

    const prompt = `Analyze the following research papers and extract one primary structured empirical/theoretical claim per paper based strictly on its abstract.
Return ONLY a JSON array where each object has:
- paperId: exact paperId from input
- claim: concise core claim or hypothesis (1-2 sentences)
- method: study design, methodology, or analytical approach mentioned (or "Not specified in abstract")
- finding: key empirical or theoretical result reported (or "Not specified in abstract")
- limitation: stated limitation, scope constraint, or caveat (or "Not stated in abstract")

Papers:
${JSON.stringify(paperBundle)}`;

    const response = await runWithRetry<GenerateContentResponse>(() => ai.models.generateContent({
        model: model?.id || 'gemini-2.5-flash',
        contents: prompt,
        config: {
            systemInstruction: 'Extract structured scholarly claims strictly from the provided abstracts. Do not invent facts or cite unprovided PDF sections.',
            responseMimeType: 'application/json',
            responseSchema: {
                type: Type.ARRAY,
                items: {
                    type: Type.OBJECT,
                    properties: {
                        paperId: { type: Type.STRING },
                        claim: { type: Type.STRING },
                        method: { type: Type.STRING },
                        finding: { type: Type.STRING },
                        limitation: { type: Type.STRING }
                    },
                    required: ['paperId', 'claim', 'method', 'finding', 'limitation']
                }
            }
        }
    }));

    const raw = response.text?.trim();
    if (!raw) {
        throw new Error('Empty response from claim extraction model.');
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
        throw new Error('Invalid claim extraction format.');
    }

    const clean = (val: unknown, fallback: string) =>
        String(val || '').replace(/\s+/g, ' ').trim() || fallback;

    return parsed.map((item: any) => ({
        paperId: String(item.paperId || ''),
        claim: clean(item.claim, 'No claim extracted.'),
        method: clean(item.method, 'Not specified in abstract'),
        finding: clean(item.finding, 'Not specified in abstract'),
        limitation: clean(item.limitation, 'Not stated in abstract'),
        provenance: 'Abstract-derived' as const
    }));
};

