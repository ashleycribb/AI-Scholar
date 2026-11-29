/**
 * S3A Local Research Lab Bridge Service
 *
 * Live streaming to the local daemon at http://127.0.0.1:8080 is used only when
 * Scholar Explorer itself is served on localhost over http (local dev).
 * From an https origin the browser would block those requests (mixed content),
 * so the portable .s3a download is the handoff.
 */

import { useState, useEffect, useCallback } from 'react';
import { scholarPackPaperKey } from '../utils/scholarPackKey';
import type { ResearchPaper } from '../types';
import { exportS3ASession, stageQueuePapersInSession } from './s3aWasmService';

export {
  S3A_LOCAL_BASE,
  DEFAULT_S3A_LOCAL_BASE,
  DEFAULT_TARGET_DB,
  HOSTED_LAB_DOWNLOAD_LABEL,
  HOSTED_LAB_HANDOFF_HINT,
  getPageOrigin,
  isLiveLabHandoffAvailable,
  getS3ABaseUrl,
  setS3ABaseUrl,
  getS3ATargetDb,
  setS3ATargetDb,
  checkS3ALocalHealth,
  syncToS3ALocalLab,
  lastKnownHealth,
  listeners,
} from './s3aLiveLabHandoff';
export type {
  S3APaperPayload,
  S3ASnapshotPayload,
  S3AHealthResponse,
  S3AIngestResponse,
  S3AHealthResult,
  PageOrigin,
} from './s3aLiveLabHandoff';

import {
  checkS3ALocalHealth,
  getLastKnownHealth,
  getS3ABaseUrl,
  getS3ATargetDb,
  isLiveLabHandoffAvailable,
  listeners,
  setLastKnownHealth,
  setS3ABaseUrl,
  setS3ATargetDb,
} from './s3aLiveLabHandoff';
import type { S3AHealthResult, S3ASnapshotPayload } from './s3aLiveLabHandoff';

/**
 * Converts Scholar Explorer ResearchPaper models to the S3A Snapshot specification.
 */
export async function checkS3ALrsHealth(): Promise<{ online: boolean; endpoint: string; about?: any }> {
  try {
    const res = await fetch('/api/xapi/about', {
      method: 'GET',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { online: false, endpoint: 'https://34.74.163.88.sslip.io/xapi' };
    const data = (await res.json()) as { online?: boolean; endpoint?: string; about?: any };
    return {
      online: Boolean(data.online),
      endpoint: data.endpoint || 'https://34.74.163.88.sslip.io/xapi',
      about: data.about,
    };
  } catch {
    return { online: false, endpoint: 'https://34.74.163.88.sslip.io/xapi' };
  }
}

export function getWorkspaceSnapshotContext(): {
  research_question?: string;
  review_scope?: string;
  inclusion_criteria?: string[];
  exclusion_criteria?: string[];
} {
  try {
    const rq = localStorage.getItem('scholar_workspace_research_question')?.trim();
    const scope = localStorage.getItem('scholar_workspace_scope_label')?.trim();
    const incRaw = localStorage.getItem('scholar_workspace_inclusion_criteria');
    const excRaw = localStorage.getItem('scholar_workspace_exclusion_criteria');
    const inclusion_criteria = incRaw ? JSON.parse(incRaw) : undefined;
    const exclusion_criteria = excRaw ? JSON.parse(excRaw) : undefined;
    return {
      ...(rq ? { research_question: rq } : {}),
      ...(scope ? { review_scope: scope } : {}),
      ...(Array.isArray(inclusion_criteria) ? { inclusion_criteria } : {}),
      ...(Array.isArray(exclusion_criteria) ? { exclusion_criteria } : {}),
    };
  } catch {
    return {};
  }
}

export function convertPapersToS3APayload(
  papers: ResearchPaper[],
  query: string = '',
  settings?: Record<string, any>,
  services?: string[]
): S3ASnapshotPayload {
  return {
    query: query || 'Scholarly Research Session',
    query_settings: settings || {},
    services: services || [],
    selected_work_ids: papers.map(p => p.id),
    papers: papers.map(p => ({
      title: p.title,
      doi: p.doi || undefined,
      openalex_id: scholarPackPaperKey(p).cleanOpenAlex || undefined,
      citations: typeof p.citations === 'number' ? p.citations : undefined,
      year: p.year || undefined,
      authors: p.authors ? (typeof p.authors === 'string' ? p.authors.split(',').map(a => a.trim()) : p.authors) : undefined,
      abstract: p.abstract || undefined,
      source_service: p.enrichmentSource || undefined,
      open_access_pdf_url: p.pdfURL || undefined
    })),
    retrieved_at: new Date().toISOString(),
    provenance: {
      app: 'Scholar Explorer Research OS',
      version: '2.4.0',
      mode: 's3a-connector'
    }
  };
}

/**
 * Reconstructs ResearchPaper records from an S3A snapshot payload so a
 * download can be built from the current selection queue (including papers
 * that were restored into the queue but never restaged into the WASM session).
 */
export function researchPapersFromSnapshotPayload(payload: S3ASnapshotPayload): ResearchPaper[] {
  const ids = Array.isArray(payload.selected_work_ids) ? payload.selected_work_ids : [];
  return (payload.papers || []).map((p, i) => {
    const id = (ids[i] && String(ids[i]).trim()) || (p.doi ? String(p.doi) : '') || p.title;
    const authors = Array.isArray(p.authors)
      ? p.authors.join(', ')
      : (typeof p.authors === 'string' ? p.authors : '');
    const yearRaw = p.year;
    const parsedYear = typeof yearRaw === 'number' && Number.isFinite(yearRaw)
      ? Math.floor(yearRaw)
      : (typeof yearRaw === 'string' ? parseInt(yearRaw, 10) : NaN);
    // Missing stays missing: no year 0, and a work id is not relabelled as an OpenAlex id unless it is one.
    const year = Number.isInteger(parsedYear) && parsedYear > 0 ? parsedYear : undefined;
    const openalex = p.openalex_id || /^(?:openalex:|https?:\/\/openalex\.org\/)?(W[1-9][0-9]*)$/i.exec(String(ids[i] ?? '').trim())?.[1];
    return {
      id,
      openalex_id: openalex ? openalex.toUpperCase() : undefined,
      title: p.title,
      doi: p.doi,
      year,
      authors,
      abstract: p.abstract || '',
      pdfURL: p.open_access_pdf_url,
      citations: typeof p.citations === 'number' ? p.citations : undefined,
    };
  });
}

/**
 * Stages every paper in the payload into the WASM session (without recording
 * new inclusion statements) and exports a real .s3a snapshot. Used by the
 * portable download path so a restored queue is not omitted.
 */
export async function exportS3ASnapshotFromPayload(
  payload: S3ASnapshotPayload,
  fileName?: string,
  opts: { download?: boolean } = {}
): Promise<{ filename: string; bytes: Uint8Array; warnings: string[] }> {
  const papers = researchPapersFromSnapshotPayload(payload);
  // The payload is the selection queue, so each paper is a researcher selection.
  await stageQueuePapersInSession(papers, { recordInclusionStatement: false, researcherSelected: true });
  const baseName = buildScholarExportBaseName(fileName || payload.query || 'research-session');
  return exportS3ASession({ projectOrSessionName: baseName, download: opts.download });
}

/**
 * Builds the standard export base filename `scholar-<name>-<YYYY-MM-DD>`
 * where `<name>` is a slug of the project name or search query and `<YYYY-MM-DD>` is the local date.
 */
export function buildScholarExportBaseName(rawName?: string): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}-${mm}-${dd}`;

  const raw = (rawName || 'research-session').trim();
  const stripped = raw
    .replace(/(\.snapshot)?\.(s3a|json)$/i, '')
    .replace(/^scholar[-_]+/i, '')
    .replace(/[-_]+\d{4}-\d{2}-\d{2}$/, '');
  const slug = stripped
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'research-session';

  return `scholar-${slug}-${dateStr}`;
}

/**
 * Generates and triggers download of a genuine binary S3A snapshot (.s3a)
 * produced by the S3A engine (export_bytes), checked with from_bytes, and saved as application/octet-stream,
 * or downloads the JSON contract (.json) using the same `scholar-<name>-<YYYY-MM-DD>` base name.
 */
export async function downloadFallbackSnapshot(
  payload: S3ASnapshotPayload,
  fileName: string = 'research-session',
  format: 's3a' | 'json' = 's3a'
): Promise<string> {
  const baseName = buildScholarExportBaseName(fileName || payload.query || 'research-session');
  if (format === 'json') {
    const jsonFilename = `${baseName}.json`;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = jsonFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return jsonFilename;
  }

  const result = await exportS3ASnapshotFromPayload(payload, fileName || payload.query || 'research-session');
  return result.filename;
}

/**
 * React hook to observe S3A daemon status in real-time across the app.
 */
export function useS3ABridgeStatus(checkIntervalMs: number = 20000) {
  const [status, setStatus] = useState<S3AHealthResult>(getLastKnownHealth());
  const [isChecking, setIsChecking] = useState(false);
  const [baseUrl, setBaseUrlState] = useState(getS3ABaseUrl());
  const [targetDb, setTargetDbState] = useState(getS3ATargetDb());

  const checkStatus = useCallback(async () => {
    setIsChecking(true);
    try {
      const isOnline = await checkS3ALocalHealth();
      setStatus({ ...getLastKnownHealth(), isOnline });
      return isOnline;
    } finally {
      setIsChecking(false);
    }
  }, []);

  useEffect(() => {
    const updateFromService = () => {
      setStatus(getLastKnownHealth());
      setBaseUrlState(getS3ABaseUrl());
      setTargetDbState(getS3ATargetDb());
    };

    listeners.add(updateFromService);

    if (!isLiveLabHandoffAvailable()) {
      const skipped = {
        isOnline: false,
        timestamp: new Date().toISOString()
      };
      setLastKnownHealth(skipped);
      setStatus(skipped);
      return () => {
        listeners.delete(updateFromService);
      };
    }

    checkStatus();

    const interval = setInterval(() => {
      checkStatus();
    }, checkIntervalMs);

    const onFocus = () => checkStatus();
    window.addEventListener('focus', onFocus);

    return () => {
      listeners.delete(updateFromService);
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [checkIntervalMs, checkStatus]);

  const updateBaseUrl = useCallback((url: string) => {
    setS3ABaseUrl(url);
    setBaseUrlState(url);
    checkStatus();
  }, [checkStatus]);

  const updateTargetDb = useCallback((db: string) => {
    setS3ATargetDb(db);
    setTargetDbState(db);
  }, []);

  return {
    isOnline: status.isOnline,
    isChecking,
    latencyMs: status.latencyMs,
    info: status.info,
    error: status.error,
    lastChecked: status.timestamp,
    baseUrl,
    targetDb,
    updateBaseUrl,
    updateTargetDb,
    checkStatus
  };
}
