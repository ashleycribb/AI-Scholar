/**
 * Scholar Explorer `.srs` / `.s3a` Snapshot Loader & Exporter
 * Aligned with `s3a-storage/docs/spec/scholar_pack_v1.schema.json` (Tiles 10-15, 20)
 * and `srs_pipeline_v1.schema.json`.
 */

import type { ResearchPaper } from '../types';

export type LifecycleStage = 'DISCOVERED' | 'CLASSIFIED' | 'EXTRACTED' | 'REPRODUCED';

export const SCHOLAR_LAYOUT_VERSION_V1 = 1;

export const SCHOLAR_TILE_IDS = {
  HUMAN_LRS: 10,
  AI_TRACE_LOG: 11,
  ACADEMIC_PAPERS: 12,
  RESEARCH_GRAPH: 13,
  SRS_WORKSPACE: 14,
  SRS_MANIFEST: 15,
  SCHOLAR_NOTE_CLAIMS: 20,
} as const;

export interface ProvLineageStep {
  stage: LifecycleStage;
  wasGeneratedBy: string;
  derivedFrom: string;
  actor_kind: 'ai_agent' | 'human';
  actor_id?: string;
  timestamp: string;
}

export interface HumanVerdictGate {
  verdict: 'supports' | 'partially-supports' | 'does-not-support' | 'inconclusive' | null;
  professor_identity?: string | null;
  signed_at?: string | null;
  signature?: string | null;
}

export interface SrsArtifactEntry {
  paper_id: string;
  discovery_uri: string;
  sha256: string | null;
  lifecycle_stage: LifecycleStage;
  human_confirmed_classification: boolean;
  wiki_dossier_path: string | null;
  paperlab_case_dir: string | null;
  claims: Array<{ quote_sha256: string; passage_page: number }>;
  human_verdict: HumanVerdictGate | null;
}

export interface SrsPipelineManifest {
  schema_version: '1.0.0';
  record_layout_version: 1;
  project_uuid: string;
  snapshot_uuid: string;
  parent_snapshot_uuid: string | null;
  lifecycle_stage: LifecycleStage;
  srs_workspace: {
    tile_id: 14;
    status: 0 | 1 | 2 | 3;
    status_label: LifecycleStage;
    question_hash: number;
    collection_mask: number;
  };
  srs_manifest: {
    tile_id: 15;
    magic: 'S3ASTOR1';
    schema_version: 1;
  };
  provenance: {
    prov_context: 'http://www.w3.org/ns/prov#';
    human_gate_status: 'pending' | 'confirmed';
    lineage: ProvLineageStep[];
  };
  artifacts: SrsArtifactEntry[];
}

export interface ParsedSrsSnapshotView {
  manifest: SrsPipelineManifest;
  gateBanner: string;
  canPublishVerdict: boolean;
}

const STAGE_TO_STATUS: Record<LifecycleStage, 0 | 1 | 2 | 3> = {
  DISCOVERED: 0,
  CLASSIFIED: 1,
  EXTRACTED: 2,
  REPRODUCED: 3,
};

/**
 * Enforces the Scholar invariant: AI agents may never emit a non-null or unsigned final verdict.
 */
export function assertHumanGateInvariant(manifest: SrsPipelineManifest): void {
  for (const art of manifest.artifacts) {
    if (art.human_verdict && art.human_verdict.verdict !== null) {
      if (!art.human_verdict.signature || !art.human_verdict.professor_identity) {
        throw new Error(
          `Blocked: artifact '${art.paper_id}' has a non-null human_verdict without a human signature.`
        );
      }
    }
  }
}

/**
 * Exports a Scholar Explorer discovery set as a `srs_pipeline_v1` manifest at stage `DISCOVERED`.
 */
export function exportDiscoveryToSrsManifest(
  papers: ResearchPaper[],
  projectUuid: string,
  snapshotUuid: string
): SrsPipelineManifest {
  const now = new Date().toISOString();
  const manifest: SrsPipelineManifest = {
    schema_version: '1.0.0',
    record_layout_version: SCHOLAR_LAYOUT_VERSION_V1,
    project_uuid: projectUuid,
    snapshot_uuid: snapshotUuid,
    parent_snapshot_uuid: null,
    lifecycle_stage: 'DISCOVERED',
    srs_workspace: {
      tile_id: SCHOLAR_TILE_IDS.SRS_WORKSPACE,
      status: STAGE_TO_STATUS.DISCOVERED,
      status_label: 'DISCOVERED',
      question_hash: 0,
      collection_mask: 1,
    },
    srs_manifest: {
      tile_id: SCHOLAR_TILE_IDS.SRS_MANIFEST,
      magic: 'S3ASTOR1',
      schema_version: SCHOLAR_LAYOUT_VERSION_V1,
    },
    provenance: {
      prov_context: 'http://www.w3.org/ns/prov#',
      human_gate_status: 'pending',
      lineage: papers.map((p) => ({
        stage: 'DISCOVERED',
        wasGeneratedBy: 'scholar-explorer:discovery',
        derivedFrom: p.sourceURL || p.doi || p.id,
        actor_kind: 'ai_agent',
        actor_id: 'scholar-explorer',
        timestamp: now,
      })),
    },
    artifacts: papers.map((p) => ({
      paper_id: p.doi || p.id,
      discovery_uri: p.sourceURL || p.pdfURL || p.id,
      sha256: null,
      lifecycle_stage: 'DISCOVERED',
      human_confirmed_classification: false,
      wiki_dossier_path: null,
      paperlab_case_dir: null,
      claims: [],
      human_verdict: null,
    })),
  };
  assertHumanGateInvariant(manifest);
  return manifest;
}

/**
 * Parses a `srs_pipeline_v1.json` manifest and computes UI gate status without allowing AI verdicts.
 */
export function loadSrsPipelineManifest(rawJson: string): ParsedSrsSnapshotView {
  const parsed = JSON.parse(rawJson) as SrsPipelineManifest;
  if (parsed.record_layout_version !== SCHOLAR_LAYOUT_VERSION_V1) {
    throw new Error(`Unsupported record_layout_version: ${parsed.record_layout_version}`);
  }
  assertHumanGateInvariant(parsed);

  const hasSignedVerdict = parsed.artifacts.some(
    (a) => a.human_verdict?.verdict !== null && Boolean(a.human_verdict?.signature)
  );
  const gateBanner = hasSignedVerdict
    ? `Stage: ${parsed.lifecycle_stage} — Signed human verdict present`
    : `Stage: ${parsed.lifecycle_stage} — Pending human confirmation / verdict (AI draft only)`;

  return {
    manifest: parsed,
    gateBanner,
    canPublishVerdict: hasSignedVerdict,
  };
}
