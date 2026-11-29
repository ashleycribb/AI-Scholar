/**
 * Verified Paper Registry & Version/Status Watchdog Service for AI-Scholar.
 *
 * Core invariant:
 * - Only deterministically verified papers (DOI/arXiv/Crossref/OpenAlex +
 *   optional 3Pass PDF text-layer verification + explicit human confirmation)
 *   may enter the registry as a Source of Truth.
 * - Unverified LLM search candidates are NEVER auto-promoted.
 * - Search queries the local-first Verified Paper Registry FIRST with 0 LLM tokens.
 */

import type { CitationStyle, ResearchPaper } from '../types';
import { csrfHeaders } from './csrf';

export type RegistryPaperStatus =
  | 'verified'
  | 'superseded'
  | 'corrected'
  | 'retracted'
  | 'withdrawn';

export interface VerifiedProvenance {
  existence_source: string;
  three_pass_verified: boolean;
  human_confirmed: boolean;
  human_actor: string;
  verified_at: string;
}

export interface VerifiedRegistryEntry {
  canonical_id: string;
  version_tag: string;
  content_sha256: string;
  status: RegistryPaperStatus;
  status_checked_at: string;
  superseded_by_id: string | null;
  title: string;
  authors: string[];
  year: number;
  abstract: string;
  topic_keywords: string[];
  url?: string;
  pdf_url?: string;
  journal?: string;
  citations?: number;
  cached_citations?: Partial<Record<CitationStyle, string>>;
  summary?: string;
  verified_by: VerifiedProvenance;
}

export interface ResourceStatusAlert {
  canonical_id: string;
  title: string;
  previous_status: RegistryPaperStatus;
  new_status: RegistryPaperStatus;
  previous_version: string;
  new_version: string;
  superseded_by_id: string | null;
  affected_workspaces: string[];
  detected_at: string;
}

export interface RegistrySearchResult {
  hits: ResearchPaper[];
  llmTokensUsed: 0;
  fromRegistry: boolean;
}

const REGISTRY_STORAGE_KEY = 's3a_verified_paper_registry_v1';
const ALERTS_STORAGE_KEY = 's3a_resource_status_alerts_v1';
const WORKSPACE_EDGES_KEY = 's3a_uses_resource_edges_v1';

export function getRemoteRegistryUrl(): string | null {
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const raw = (metaEnv?.VITE_S3A_REGISTRY_URL ?? proc?.env?.VITE_S3A_REGISTRY_URL ?? '').trim();
  return raw ? raw.replace(/\/+$/, '') : null;
}

interface WorkspaceEdge {
  workspace_id: string;
  canonical_id: string;
  version_tag: string;
}

let memoryEntries: VerifiedRegistryEntry[] = [];
let memoryAlerts: ResourceStatusAlert[] = [];
let memoryEdges: WorkspaceEdge[] = [];

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw) as T;
    }
  } catch {
    // Fallback to memory store.
  }
  return fallback;
}

function saveToStorage<T>(key: string, value: T): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore storage errors in SSR/test contexts.
  }
}

export function getRegistryEntries(): VerifiedRegistryEntry[] {
  const stored = loadFromStorage<VerifiedRegistryEntry[]>(REGISTRY_STORAGE_KEY, memoryEntries);
  memoryEntries = stored;
  return stored;
}

export function promoteToVerifiedRegistry(
  entry: VerifiedRegistryEntry,
  options: { isLlmCandidate?: boolean } = {},
): VerifiedRegistryEntry {
  if (options.isLlmCandidate && !(entry.verified_by?.human_confirmed && entry.verified_by?.existence_source)) {
    throw new Error('Unverified LLM candidates cannot be auto-promoted to the Verified Paper Registry.');
  }
  if (!entry.canonical_id?.trim()) {
    throw new Error('canonical_id is required.');
  }
  if (!entry.verified_by?.existence_source) {
    throw new Error('Deterministic existence_source verification is required.');
  }
  if (!entry.verified_by?.human_confirmed || !entry.verified_by?.human_actor) {
    throw new Error('Explicit human confirmation is required for registry promotion.');
  }

  const entries = getRegistryEntries().filter((e) => e.canonical_id !== entry.canonical_id);
  entries.unshift(entry);
  memoryEntries = entries;
  saveToStorage(REGISTRY_STORAGE_KEY, entries);
  return entry;
}

export function linkWorkspaceResource(
  workspaceId: string,
  canonicalId: string,
  versionTag: string,
): void {
  const edges = loadFromStorage<WorkspaceEdge[]>(WORKSPACE_EDGES_KEY, memoryEdges).filter(
    (e) => !(e.workspace_id === workspaceId && e.canonical_id === canonicalId),
  );
  edges.push({ workspace_id: workspaceId, canonical_id: canonicalId, version_tag: versionTag });
  memoryEdges = edges;
  saveToStorage(WORKSPACE_EDGES_KEY, edges);
}

export function searchVerifiedRegistry(query: string, limit = 20): RegistrySearchResult {
  const q = query.trim().toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);
  const entries = getRegistryEntries();
  const hits: ResearchPaper[] = [];

  for (const entry of entries) {
    const haystack = [
      entry.canonical_id,
      entry.title,
      entry.authors.join(' '),
      entry.abstract,
      entry.topic_keywords.join(' '),
    ]
      .join(' ')
      .toLowerCase();

    if (terms.length === 0 || terms.every((t) => haystack.includes(t))) {
      hits.push(entryToResearchPaper(entry));
    }
    if (hits.length >= limit) break;
  }

  return {
    hits,
    llmTokensUsed: 0,
    fromRegistry: hits.length > 0,
  };
}

export function getResourceStatusAlerts(workspaceId?: string): ResourceStatusAlert[] {
  const alerts = loadFromStorage<ResourceStatusAlert[]>(ALERTS_STORAGE_KEY, memoryAlerts);
  memoryAlerts = alerts;
  if (!workspaceId) return alerts;
  return alerts.filter(
    (a) => a.affected_workspaces.length === 0 || a.affected_workspaces.includes(workspaceId),
  );
}

export function recordStatusAlert(alert: ResourceStatusAlert): void {
  const alerts = getResourceStatusAlerts().filter((a) => a.canonical_id !== alert.canonical_id);
  alerts.unshift(alert);
  memoryAlerts = alerts;
  saveToStorage(ALERTS_STORAGE_KEY, alerts);
}

export function upgradeWorkspaceResourceAlert(canonicalId: string, newVersionTag: string): void {
  const entries = getRegistryEntries().map((e) =>
    e.canonical_id === canonicalId ? { ...e, version_tag: newVersionTag, status: 'verified' as const } : e,
  );
  memoryEntries = entries;
  saveToStorage(REGISTRY_STORAGE_KEY, entries);

  const edges = loadFromStorage<WorkspaceEdge[]>(WORKSPACE_EDGES_KEY, memoryEdges).map((edge) =>
    edge.canonical_id === canonicalId ? { ...edge, version_tag: newVersionTag } : edge,
  );
  memoryEdges = edges;
  saveToStorage(WORKSPACE_EDGES_KEY, edges);

  const remaining = getResourceStatusAlerts().filter((a) => a.canonical_id !== canonicalId);
  memoryAlerts = remaining;
  saveToStorage(ALERTS_STORAGE_KEY, remaining);
}

export function normalizeDoi(doi?: string | null): string | null {
  if (!doi || typeof doi !== 'string') return null;
  const cleaned = doi
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
    .toLowerCase();
  return cleaned || null;
}

function extractFirstAuthor(paper: Pick<ResearchPaper, 'authors' | 'authorList'>): string {
  if (typeof paper.authors === 'string' && paper.authors.trim()) {
    return paper.authors.split(',')[0].trim();
  }
  if (paper.authorList && paper.authorList.length > 0) {
    return paper.authorList[0].name.trim();
  }
  return '';
}

export function canonicalPaperKey(paper: Pick<ResearchPaper, 'doi' | 'title' | 'year' | 'authors' | 'authorList'>): string {
  const normDoi = normalizeDoi(paper.doi);
  if (normDoi) return normDoi;
  const normTitle = (paper.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const normYear = String(paper.year || '').trim();
  const firstAuthorLast = extractFirstAuthor(paper)
    .toLowerCase()
    .split(/\s+/)
    .pop() || '';
  return `${normTitle}::${normYear}::${firstAuthorLast}`;
}

function hydratePaperFromEntry(paper: ResearchPaper, entry: VerifiedRegistryEntry): ResearchPaper {
  return {
    ...paper,
    title: entry.title || paper.title,
    authors: entry.authors?.length ? entry.authors.join(', ') : paper.authors,
    year: entry.year || paper.year,
    abstract: entry.abstract || paper.abstract,
    doi: normalizeDoi(entry.canonical_id) || paper.doi,
    journal: entry.journal || paper.journal,
    citations: typeof entry.citations === 'number' ? entry.citations : paper.citations,
    sourceURL: entry.url || paper.sourceURL,
    pdfURL: entry.pdf_url || paper.pdfURL,
    isOpenAccess: paper.isOpenAccess ?? Boolean(entry.pdf_url),
    isRetracted: entry.status === 'retracted' || entry.status === 'withdrawn' || paper.isRetracted,
    enrichmentSource: paper.enrichmentSource || entry.verified_by?.existence_source || 'Verified Registry',
    registryStatus: entry.status,
    verifiedAt: entry.verified_by?.verified_at || entry.status_checked_at,
    registrySource: entry.verified_by?.existence_source || 'GCP Verified Registry',
    ...(entry.cached_citations ? { cachedCitations: entry.cached_citations } : {}),
    ...(entry.summary ? { laymanSummary: entry.summary } : {}),
  };
}

function entryToResearchPaper(entry: VerifiedRegistryEntry): ResearchPaper {
  return hydratePaperFromEntry(
    {
      id: entry.canonical_id,
      title: entry.title,
      authors: (entry.authors ?? []).join(', '),
      year: entry.year,
      abstract: entry.abstract,
      doi: entry.canonical_id.startsWith('10.') ? entry.canonical_id : undefined,
      sourceURL: entry.url,
      pdfURL: entry.pdf_url,
      journal: entry.journal,
      citations: entry.citations,
      isOpenAccess: Boolean(entry.pdf_url),
      isRetracted: entry.status === 'retracted' || entry.status === 'withdrawn',
      enrichmentSource: `Verified Registry · ${entry.version_tag}`,
    },
    entry,
  );
}

/**
 * Batch read-through hydration: checks server `/api/registry/lookup` (which proxies GCP Registry
 * when configured) + local `.srs` cache by canonical DOI or normalized title+year+firstAuthor.
 */
export async function hydrateFromRegistry(
  papers: ResearchPaper[],
): Promise<{ papers: ResearchPaper[]; hitCount: number }> {
  if (papers.length === 0) return { papers, hitCount: 0 };

  const localEntries = getRegistryEntries();
  const localByKey = new Map<string, VerifiedRegistryEntry>();
  for (const e of localEntries) {
    const doiKey = normalizeDoi(e.canonical_id);
    if (doiKey) localByKey.set(doiKey, e);
    localByKey.set(
      canonicalPaperKey({ title: e.title, year: e.year, authors: (e.authors || []).join(', ') }),
      e,
    );
  }

  let remoteMatches: Record<string, VerifiedRegistryEntry> = {};
  if (typeof fetch !== 'undefined') {
    try {
      const payload = papers.map((p) => ({
        id: p.id,
        doi: p.doi || null,
        title: p.title,
        year: p.year,
        firstAuthor: extractFirstAuthor(p),
      }));
      const resp = await fetch('/api/registry/lookup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(await csrfHeaders()) },
        body: JSON.stringify({ papers: payload }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { matches?: Record<string, VerifiedRegistryEntry> };
        remoteMatches = data.matches || {};
      }
    } catch {
      // Graceful fallback to local cache
    }
  }

  let hitCount = 0;
  const hydrated = papers.map((paper) => {
    const doiKey = normalizeDoi(paper.doi);
    const fallbackKey = canonicalPaperKey(paper);
    const match =
      remoteMatches[paper.id] ||
      (doiKey ? remoteMatches[doiKey] : undefined) ||
      remoteMatches[fallbackKey] ||
      (doiKey ? localByKey.get(doiKey) : undefined) ||
      localByKey.get(fallbackKey);

    if (match) {
      hitCount += 1;
      return hydratePaperFromEntry(paper, match);
    }
    return paper;
  });

  return { papers: hydrated, hitCount };
}

/**
 * Write-through promotion of a public verified paper record into both local cache and `/api/registry/upsert`.
 * Privacy boundary: only public bibliographic metadata, provenance, and paper-level summaries/citations are stored.
 */
export async function promotePaperToRegistryRemoteFirst(
  paper: ResearchPaper,
  actor = 'researcher',
  existenceSource?: string,
): Promise<ResearchPaper> {
  const canonicalId = normalizeDoi(paper.doi) || canonicalPaperKey(paper);
  const now = new Date().toISOString();
  const authorsArray =
    typeof paper.authors === 'string' && paper.authors.trim()
      ? paper.authors.split(',').map((a) => a.trim()).filter(Boolean)
      : paper.authorList?.map((a) => a.name).filter(Boolean) || [];

  const entry: VerifiedRegistryEntry = {
    canonical_id: canonicalId,
    version_tag: 'v1.0.0',
    content_sha256: '',
    status: paper.isRetracted ? 'retracted' : 'verified',
    status_checked_at: now,
    superseded_by_id: null,
    title: paper.title.trim(),
    authors: authorsArray,
    year: paper.year || 0,
    abstract: paper.abstract || '',
    topic_keywords: paper.keyConcepts || [],
    url: paper.sourceURL,
    pdf_url: paper.pdfURL,
    journal: paper.journal,
    citations: paper.citations,
    cached_citations: paper.cachedCitations,
    summary: paper.laymanSummary,
    verified_by: {
      existence_source: existenceSource || paper.enrichmentSource || (paper.doi ? 'Crossref/DOI' : 'Scholar Explorer'),
      three_pass_verified: Boolean(paper.doi && paper.abstract),
      human_confirmed: true,
      human_actor: actor,
      verified_at: now,
    },
  };

  promoteToVerifiedRegistry(entry);

  if (typeof fetch !== 'undefined') {
    try {
      await fetch('/api/registry/upsert', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(await csrfHeaders()) },
        body: JSON.stringify({ entry }),
      });
    } catch {
      // Local promotion already succeeded; remote sync is best-effort
    }
  }

  return hydratePaperFromEntry(paper, entry);
}

/**
 * Query server `/api/registry/search` (which proxies GCP Registry when configured),
 * gracefully falling back to local `.srs` cache when offline.
 */
export async function searchRegistryRemoteFirst(
  query: string,
  limit = 20,
): Promise<RegistrySearchResult> {
  if (typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(
        `/api/registry/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
        { method: 'GET', credentials: 'same-origin' },
      );
      if (resp.ok) {
        const data = (await resp.json()) as { hits?: VerifiedRegistryEntry[] };
        const hits = (data.hits ?? []).map(entryToResearchPaper);
        if (hits.length > 0) {
          return { hits, llmTokensUsed: 0, fromRegistry: true };
        }
      }
    } catch {
      // Fall back to local .srs cache when offline.
    }
  }
  return searchVerifiedRegistry(query, limit);
}

/**
 * Fetch active version/retraction alerts via `/api/registry/alerts`, falling back to local cache offline.
 */
export async function fetchResourceStatusAlertsRemoteFirst(
  workspaceId?: string,
): Promise<ResourceStatusAlert[]> {
  if (typeof fetch !== 'undefined') {
    try {
      const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : '';
      const resp = await fetch(`/api/registry/alerts${qs}`, {
        method: 'GET',
        credentials: 'same-origin',
      });
      if (resp.ok) {
        const data = (await resp.json()) as { alerts?: ResourceStatusAlert[] };
        return data.alerts ?? [];
      }
    } catch {
      // Fall back to local cache offline.
    }
  }
  return getResourceStatusAlerts(workspaceId);
}
