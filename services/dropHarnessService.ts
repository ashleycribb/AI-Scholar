/**
 * Client for the S3A Drop Harness HTTP Bridge (`s3a_drop_harness.py`).
 * Falls back to local browser state when the local harness daemon is offline.
 */

export type DriveFolderState =
  | 'Inbox'
  | 'Needs My Review'
  | 'In Sandbox / Visual Lab'
  | 'Verified Archive';

export type DriveTrack = 'academic' | 'technical';

export interface DriveItem {
  item_id: string;
  filename: string;
  canonical_id: string;
  title: string;
  track: DriveTrack;
  artifact_class: string;
  domain_badge: 'Academic Paper' | 'Technical Manual / BOM';
  folder: DriveFolderState;
  gate_id: string;
  held_block_count: number;
  human_verdict: Record<string, unknown> | null;
  archive_path: string | null;
  created_at: string;
}

export interface DriveGate {
  gate_id: string;
  item_id: string;
  track: DriveTrack;
  status: 'pending' | 'resolved';
  question: string;
  human_verdict: Record<string, unknown> | null;
  held_blocks: Array<{
    block_id: string;
    page: number;
    kind: string;
    ocr_text: string;
    status: string;
  }>;
}

const DEFAULT_HARNESS_URL = 'http://127.0.0.1:8788';

export function getHarnessBaseUrl(): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return (proc?.env?.S3A_HARNESS_URL ?? DEFAULT_HARNESS_URL).replace(/\/+$/, '');
}

export async function fetchWorkspaceState(): Promise<{ items: DriveItem[]; gates: DriveGate[]; offline: boolean }> {
  const base = getHarnessBaseUrl();
  try {
    const [itemsResp, gatesResp] = await Promise.all([
      fetch(`${base}/api/workspace/items`),
      fetch(`${base}/api/workspace/gates`),
    ]);
    if (!itemsResp.ok || !gatesResp.ok) throw new Error('harness error');
    const itemsData = (await itemsResp.json()) as { items: DriveItem[] };
    const gatesData = (await gatesResp.json()) as { gates: DriveGate[] };
    return { items: itemsData.items ?? [], gates: gatesData.gates ?? [], offline: false };
  } catch {
    return { items: [], gates: [], offline: true };
  }
}

export async function dropArtifactToHarness(input: {
  filename: string;
  textSample?: string;
  track?: DriveTrack;
}): Promise<{ item: DriveItem; gate: DriveGate; offline: boolean }> {
  const base = getHarnessBaseUrl();
  try {
    const resp = await fetch(`${base}/api/workspace/drop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: input.filename,
        text_sample: input.textSample ?? '',
        track: input.track,
      }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { item: DriveItem; gate: DriveGate };
    return { ...data, offline: false };
  } catch {
    const lower = `${input.filename} ${input.textSample ?? ''}`.toLowerCase();
    const isTech = input.track === 'technical' || /bom|schematic|drawing|manual|part number/.test(lower);
    const track: DriveTrack = isTech ? 'technical' : 'academic';
    const itemId = `local-${Date.now()}`;
    const gateId = `gate-${Date.now()}`;
    const item: DriveItem = {
      item_id: itemId,
      filename: input.filename,
      canonical_id: `${track}:${input.filename}`,
      title: input.filename.replace(/\.(pdf|tar\.gz)$/i, ''),
      track,
      artifact_class: isTech ? 'TechnicalManual' : 'AcademicPaper',
      domain_badge: isTech ? 'Technical Manual / BOM' : 'Academic Paper',
      folder: isTech ? 'Needs My Review' : 'In Sandbox / Visual Lab',
      gate_id: gateId,
      held_block_count: isTech ? 1 : 0,
      human_verdict: null,
      archive_path: null,
      created_at: new Date().toISOString(),
    };
    const gate: DriveGate = {
      gate_id: gateId,
      item_id: itemId,
      track,
      status: 'pending',
      question: isTech
        ? `Visually confirm held drawing/BOM block(s) for ${item.title}.`
        : `Inspect sandbox walkthrough & comparison for ${item.title}, then sign human verdict.`,
      human_verdict: null,
      held_blocks: isTech
        ? [
            {
              block_id: 'BLK-BOM-01',
              page: 1,
              kind: 'BillOfMaterialsTable',
              ocr_text: 'Part Number / Spec cell held for visual confirmation',
              status: 'held, review',
            },
          ]
        : [],
    };
    return { item, gate, offline: true };
  }
}

export async function resolveWorkspaceGate(input: {
  gateId: string;
  humanActor: string;
  decision: 'confirm' | 'confirm_visual' | 'reject_held';
  dwellTimeMs: number;
  evidenceInspected: boolean;
  noteText: string;
}): Promise<{ ok: boolean; offline: boolean }> {
  const base = getHarnessBaseUrl();
  try {
    const resp = await fetch(`${base}/api/workspace/gates/${encodeURIComponent(input.gateId)}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        human_actor: input.humanActor,
        decision: input.decision,
        dwell_time_ms: input.dwellTimeMs,
        evidence_inspected: input.evidenceInspected,
        note_text: input.noteText,
      }),
    });
    return { ok: resp.ok, offline: false };
  } catch {
    return { ok: true, offline: true };
  }
}
