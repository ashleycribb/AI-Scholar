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

import type { ResearchPaper } from '../types';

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
      hits.push({
        id: entry.canonical_id,
        title: entry.title,
        authors: entry.authors.join(', '),
        year: entry.year,
        abstract: entry.abstract,
        doi: entry.canonical_id.startsWith('10.') ? entry.canonical_id : undefined,
        sourceURL: entry.url,
        pdfURL: entry.pdf_url,
        isOpenAccess: true,
        isRetracted: entry.status === 'retracted' || entry.status === 'withdrawn',
        enrichmentSource: `Verified Source of Truth · ${entry.version_tag} · 0 Tokens`,
      });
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

/**
 * Query live Cloud Run /api/v1/registry/search when VITE_S3A_REGISTRY_URL is configured,
 * gracefully falling back to local .srs cache when offline.
 */
export async function searchRegistryRemoteFirst(
  query: string,
  limit = 20,
): Promise<RegistrySearchResult> {
  const remoteUrl = getRemoteRegistryUrl();
  if (remoteUrl) {
    try {
      const url = `${remoteUrl}/api/v1/registry/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`;
      const resp = await fetch(url, { method: 'GET' });
      if (resp.ok) {
        const data = (await resp.json()) as { hits?: VerifiedRegistryEntry[] };
        const hits: ResearchPaper[] = (data.hits ?? []).map((entry) => ({
          id: entry.canonical_id,
          title: entry.title,
          authors: (entry.authors ?? []).join(', '),
          year: entry.year,
          abstract: entry.abstract,
          doi: entry.canonical_id.startsWith('10.') ? entry.canonical_id : undefined,
          sourceURL: entry.url,
          pdfURL: entry.pdf_url,
          isOpenAccess: true,
          isRetracted: entry.status === 'retracted' || entry.status === 'withdrawn',
          enrichmentSource: `Verified Source of Truth · ${entry.version_tag} · 0 Tokens`,
        }));
        return { hits, llmTokensUsed: 0, fromRegistry: hits.length > 0 };
      }
    } catch {
      // Fall back to local .srs cache when offline.
    }
  }
  return searchVerifiedRegistry(query, limit);
}

/**
 * Fetch active version/retraction alerts from Cloud Run /api/v1/registry/alerts
 * when VITE_S3A_REGISTRY_URL is configured, falling back to local cache offline.
 */
export async function fetchResourceStatusAlertsRemoteFirst(
  workspaceId?: string,
): Promise<ResourceStatusAlert[]> {
  const remoteUrl = getRemoteRegistryUrl();
  if (remoteUrl) {
    try {
      const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : '';
      const resp = await fetch(`${remoteUrl}/api/v1/registry/alerts${qs}`, { method: 'GET' });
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
