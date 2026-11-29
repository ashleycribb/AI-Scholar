/**
 * Resilient GCP LRS Dual-Trace Batch Sync Service for Scholar Explorer.
 *
 * Streams AiTraceRecord (Tile 11) and HumanLrsRecord (Tile 10) xAPI 1.0.3
 * statements with review-gate telemetry extensions (`dwell_time_ms`,
 * `evidence_inspected`, `override_delta`, `note_substantiveness`) to the
 * GCP-hosted S3A LRS (`S3A_LRS_URL`, default `https://34.74.163.88.sslip.io`).
 *
 * - Never hardcodes credentials; reads `S3A_LRS_URL` and optional
 *   `S3A_LRS_TOKEN` from environment/runtime config when present.
 * - Persists offline queue and `last_synced_lrs_seq` cursor in localStorage
 *   (or caller-provided storage adapter).
 */

export const DEFAULT_S3A_LRS_URL = 'https://34.74.163.88.sslip.io';
export const XAPI_VERSION = '1.0.3';

export const S3A_XAPI_EXTENSIONS = {
  DWELL_TIME_MS: 'https://w3id.org/xapi/s3a/extensions/dwell_time_ms',
  EVIDENCE_INSPECTED: 'https://w3id.org/xapi/s3a/extensions/evidence_inspected',
  OVERRIDE_DELTA: 'https://w3id.org/xapi/s3a/extensions/override_delta',
  NOTE_SUBSTANTIVENESS: 'https://w3id.org/xapi/s3a/extensions/note_substantiveness',
  STAGE: 'https://w3id.org/xapi/s3a/extensions/stage',
  RECORD_KIND: 'https://w3id.org/xapi/s3a/extensions/record_kind',
  LRS_SEQ: 'https://w3id.org/xapi/s3a/extensions/lrs_seq',
} as const;

export type S3aRecordKind = 'human_lrs' | 'ai_trace';
export type S3aLifecycleStage = 'DISCOVERED' | 'CLASSIFIED' | 'EXTRACTED' | 'REPRODUCED';

export interface OverrideDelta {
  changed: boolean;
  ai_suggested: string | null;
  human_selected: string | null;
  held_block_rejected?: boolean;
  needs_human_annotated?: boolean;
}

export interface NoteSubstantiveness {
  char_count: number;
  token_count: number;
  citation_anchor_count: number;
  is_empty_template: boolean;
}

export interface DualTraceEventInput {
  record_kind: S3aRecordKind;
  actor_id: string;
  verb: string;
  object_id: string;
  stage: S3aLifecycleStage;
  seq: number;
  session_id: string;
  dwell_time_ms: number;
  evidence_inspected: boolean;
  override_delta?: OverrideDelta | null;
  note_text?: string;
  timestamp?: string;
}

export interface XapiStatement {
  id: string;
  actor: {
    objectType: 'Agent';
    account: {
      homePage: string;
      name: string;
    };
  };
  verb: {
    id: string;
    display: { en: string };
  };
  object: {
    objectType: 'Activity';
    id: string;
    definition: { type: string };
  };
  context: {
    registration: string;
    extensions: Record<string, unknown>;
  };
  timestamp: string;
}

export interface SignedBatchSyncRequest {
  session_id: string;
  from_cursor: number;
  to_cursor: number;
  bytes: string;
  checksum: number;
  signature: string;
  public_key: string;
}

export interface LrsSyncConfig {
  lrsUrl?: string;
  lrsToken?: string;
  storageKeyPrefix?: string;
  fetchImpl?: typeof fetch;
}

export interface BatchSyncOutcome {
  sentBatches: number;
  sentRecords: number;
  queuedBatches: number;
  lastSyncedLrsSeq: number;
}

function resolveEnv(key: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[key];
}

export function computeNoteSubstantiveness(noteText?: string): NoteSubstantiveness {
  const raw = (noteText ?? '').trim();
  if (!raw || raw === '<!-- human appraisal -->' || raw === 'TBD' || raw === 'TODO') {
    return {
      char_count: 0,
      token_count: 0,
      citation_anchor_count: 0,
      is_empty_template: true,
    };
  }
  const tokens = raw.split(/\s+/).filter(Boolean);
  const anchors = (raw.match(/(sha256:|quote_sha256|p\.|page |SRC-|arxiv:|doi:)/gi) ?? []).length;
  return {
    char_count: raw.length,
    token_count: tokens.length,
    citation_anchor_count: anchors,
    is_empty_template: false,
  };
}

export function buildDualTraceStatement(input: DualTraceEventInput): XapiStatement {
  const verbId = input.verb.startsWith('http')
    ? input.verb
    : `https://w3id.org/xapi/s3a/verbs/${input.verb}`;
  const verbLabel = verbId.split('/').pop() ?? input.verb;
  const extensions: Record<string, unknown> = {
    [S3A_XAPI_EXTENSIONS.DWELL_TIME_MS]: Math.max(0, Math.round(input.dwell_time_ms)),
    [S3A_XAPI_EXTENSIONS.EVIDENCE_INSPECTED]: Boolean(input.evidence_inspected),
    [S3A_XAPI_EXTENSIONS.NOTE_SUBSTANTIVENESS]: computeNoteSubstantiveness(input.note_text),
    [S3A_XAPI_EXTENSIONS.STAGE]: input.stage,
    [S3A_XAPI_EXTENSIONS.RECORD_KIND]: input.record_kind,
    [S3A_XAPI_EXTENSIONS.LRS_SEQ]: input.seq,
  };
  if (input.override_delta) {
    extensions[S3A_XAPI_EXTENSIONS.OVERRIDE_DELTA] = input.override_delta;
  }

  return {
    id: `${input.session_id}-${input.seq}-${input.record_kind}`,
    actor: {
      objectType: 'Agent',
      account: {
        homePage: 'https://w3id.org/xapi/s3a-scholar/v1',
        name: input.actor_id,
      },
    },
    verb: {
      id: verbId,
      display: { en: verbLabel },
    },
    object: {
      objectType: 'Activity',
      id: input.object_id,
      definition: {
        type: `https://w3id.org/xapi/s3a/activities/${input.record_kind}`,
      },
    },
    context: {
      registration: input.session_id,
      extensions,
    },
    timestamp: input.timestamp ?? new Date().toISOString(),
  };
}

interface QueuedBatch {
  endpoint: '/xapi/s3a/batch' | '/xapi/statements';
  idempotencyKey: string;
  toSeq: number;
  recordCount: number;
  payload: unknown;
}

export class LrsSyncService {
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly prefix: string;
  private readonly fetchFn: typeof fetch;
  private memoryQueue: QueuedBatch[] = [];
  private memoryCursor = 0;

  constructor(config: LrsSyncConfig = {}) {
    const rawUrl = config.lrsUrl ?? resolveEnv('S3A_LRS_URL') ?? DEFAULT_S3A_LRS_URL;
    this.baseUrl = rawUrl.replace(/\/+$/, '') || DEFAULT_S3A_LRS_URL;
    this.token = config.lrsToken ?? resolveEnv('S3A_LRS_TOKEN') ?? undefined;
    this.prefix = config.storageKeyPrefix ?? 's3a_lrs_sync';
    this.fetchFn = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private buildHeaders(idempotencyKey?: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Experience-API-Version': XAPI_VERSION,
    };
    if (this.token) {
      headers['Authorization'] =
        this.token.startsWith('Bearer ') || this.token.startsWith('Basic ')
          ? this.token
          : `Bearer ${this.token}`;
    }
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    return headers;
  }

  getLastSyncedSeq(): number {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${this.prefix}:last_synced_lrs_seq`);
        if (raw !== null) return Number(raw) || 0;
      }
    } catch {
      // Fallback to in-memory cursor when localStorage is unavailable.
    }
    return this.memoryCursor;
  }

  private setLastSyncedSeq(seq: number): void {
    this.memoryCursor = seq;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${this.prefix}:last_synced_lrs_seq`, String(seq));
      }
    } catch {
      // Ignore storage quota / SSR errors.
    }
  }

  private loadQueue(): QueuedBatch[] {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${this.prefix}:offline_queue`);
        if (raw) return JSON.parse(raw) as QueuedBatch[];
      }
    } catch {
      // Fallback to in-memory queue.
    }
    return [...this.memoryQueue];
  }

  private saveQueue(queue: QueuedBatch[]): void {
    this.memoryQueue = [...queue];
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${this.prefix}:offline_queue`, JSON.stringify(queue));
      }
    } catch {
      // Ignore storage quota / SSR errors.
    }
  }

  async checkAbout(): Promise<{ version: string[] }> {
    const resp = await this.fetchFn(`${this.baseUrl}/xapi/about`, {
      method: 'GET',
      headers: this.buildHeaders(),
    });
    if (!resp.ok) {
      throw new Error(`GET /xapi/about failed (${resp.status})`);
    }
    return (await resp.json()) as { version: string[] };
  }

  private async postBatch(batch: QueuedBatch): Promise<boolean> {
    try {
      const resp = await this.fetchFn(`${this.baseUrl}${batch.endpoint}`, {
        method: 'POST',
        headers: this.buildHeaders(batch.idempotencyKey),
        body: JSON.stringify(batch.payload),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }

  async flushOfflineQueue(): Promise<BatchSyncOutcome> {
    const queue = this.loadQueue();
    if (queue.length === 0) {
      return {
        sentBatches: 0,
        sentRecords: 0,
        queuedBatches: 0,
        lastSyncedLrsSeq: this.getLastSyncedSeq(),
      };
    }

    const remaining: QueuedBatch[] = [];
    let sentBatches = 0;
    let sentRecords = 0;
    let cursor = this.getLastSyncedSeq();
    let halted = false;

    for (const item of queue) {
      if (halted) {
        remaining.push(item);
        continue;
      }
      const ok = await this.postBatch(item);
      if (ok) {
        sentBatches += 1;
        sentRecords += item.recordCount;
        if (item.toSeq > cursor) {
          cursor = item.toSeq;
          this.setLastSyncedSeq(cursor);
        }
      } else {
        halted = true;
        remaining.push(item);
      }
    }

    this.saveQueue(remaining);
    return {
      sentBatches,
      sentRecords,
      queuedBatches: remaining.length,
      lastSyncedLrsSeq: cursor,
    };
  }

  async syncSignedBatch(req: SignedBatchSyncRequest, recordCount = 1): Promise<BatchSyncOutcome> {
    const flushed = await this.flushOfflineQueue();
    const batch: QueuedBatch = {
      endpoint: '/xapi/s3a/batch',
      idempotencyKey: `s3a-batch-${req.session_id}-${req.from_cursor}-${req.to_cursor}`,
      toSeq: req.to_cursor,
      recordCount,
      payload: req,
    };
    const ok = await this.postBatch(batch);
    if (ok) {
      const nextSeq = Math.max(flushed.lastSyncedLrsSeq, req.to_cursor);
      this.setLastSyncedSeq(nextSeq);
      return {
        sentBatches: flushed.sentBatches + 1,
        sentRecords: flushed.sentRecords + recordCount,
        queuedBatches: flushed.queuedBatches,
        lastSyncedLrsSeq: nextSeq,
      };
    }
    const queue = this.loadQueue();
    queue.push(batch);
    this.saveQueue(queue);
    return {
      sentBatches: flushed.sentBatches,
      sentRecords: flushed.sentRecords,
      queuedBatches: queue.length,
      lastSyncedLrsSeq: flushed.lastSyncedLrsSeq,
    };
  }

  async syncStatements(
    statements: XapiStatement[],
    sessionId: string,
    batchSize = 50,
  ): Promise<BatchSyncOutcome> {
    const flushed = await this.flushOfflineQueue();
    let cursor = Math.max(flushed.lastSyncedLrsSeq, this.getLastSyncedSeq());
    const pending = statements.filter((stmt) => {
      const seq = Number(stmt.context.extensions[S3A_XAPI_EXTENSIONS.LRS_SEQ] ?? 0);
      return seq === 0 || seq > cursor;
    });

    let sentBatches = flushed.sentBatches;
    let sentRecords = flushed.sentRecords;
    const queue = this.loadQueue();

    for (let i = 0; i < pending.length; i += Math.max(1, batchSize)) {
      const chunk = pending.slice(i, i + Math.max(1, batchSize));
      const fromSeq = Number(chunk[0].context.extensions[S3A_XAPI_EXTENSIONS.LRS_SEQ] ?? i + 1);
      const toSeq = Number(chunk[chunk.length - 1].context.extensions[S3A_XAPI_EXTENSIONS.LRS_SEQ] ?? i + chunk.length);
      const batch: QueuedBatch = {
        endpoint: '/xapi/statements',
        idempotencyKey: `s3a-stmt-${sessionId}-${fromSeq}-${toSeq}`,
        toSeq,
        recordCount: chunk.length,
        payload: chunk,
      };
      const ok = await this.postBatch(batch);
      if (ok) {
        sentBatches += 1;
        sentRecords += chunk.length;
        cursor = Math.max(cursor, toSeq);
        this.setLastSyncedSeq(cursor);
      } else {
        queue.push(batch);
      }
    }

    this.saveQueue(queue);
    return {
      sentBatches,
      sentRecords,
      queuedBatches: queue.length,
      lastSyncedLrsSeq: cursor,
    };
  }
}
