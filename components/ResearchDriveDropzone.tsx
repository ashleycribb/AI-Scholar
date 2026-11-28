import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileText,
  FolderOpen,
  ShieldCheck,
  UploadCloud,
  Wrench,
} from 'lucide-react';
import {
  dropArtifactToHarness,
  fetchWorkspaceState,
  resolveWorkspaceGate,
  type DriveFolderState,
  type DriveGate,
  type DriveItem,
} from '../services/dropHarnessService';

const FOLDERS: DriveFolderState[] = [
  'Inbox',
  'Needs My Review',
  'In Sandbox / Visual Lab',
  'Verified Archive',
];

export const ResearchDriveDropzone: React.FC<{ actorName?: string }> = ({
  actorName = 'researcher',
}) => {
  const [activeFolder, setActiveFolder] = useState<DriveFolderState>('Needs My Review');
  const [items, setItems] = useState<DriveItem[]>([]);
  const [gates, setGates] = useState<Record<string, DriveGate>>({});
  const [isDragging, setIsDragging] = useState(false);
  const [isHarnessOffline, setIsHarnessOffline] = useState(false);
  const [activeGate, setActiveGate] = useState<DriveGate | null>(null);
  const [gateOpenedAt, setGateOpenedAt] = useState<number>(Date.now());
  const [evidenceInspected, setEvidenceInspected] = useState(false);
  const [noteText, setNoteText] = useState('');

  useEffect(() => {
    void fetchWorkspaceState().then((res) => {
      setIsHarnessOffline(res.offline);
      if (res.items.length > 0) setItems(res.items);
      const map: Record<string, DriveGate> = {};
      for (const g of res.gates) map[g.gate_id] = g;
      setGates((prev) => ({ ...prev, ...map }));
    });
  }, []);

  const handleFilesDropped = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    for (const file of Array.from(fileList)) {
      const sample = file.name.endsWith('.txt') || file.name.endsWith('.md')
        ? await file.text().catch(() => '')
        : '';
      const res = await dropArtifactToHarness({ filename: file.name, textSample: sample });
      setIsHarnessOffline(res.offline);
      setItems((prev) => [res.item, ...prev]);
      setGates((prev) => ({ ...prev, [res.gate.gate_id]: res.gate }));
      setActiveFolder(res.item.folder);
    }
  };

  const openGateReview = (gateId: string) => {
    const g = gates[gateId];
    if (!g) return;
    setActiveGate(g);
    setGateOpenedAt(Date.now());
    setEvidenceInspected(false);
    setNoteText('');
  };

  const handleResolveGate = async (decision: 'confirm' | 'confirm_visual' | 'reject_held') => {
    if (!activeGate) return;
    const dwell = Math.max(0, Date.now() - gateOpenedAt);
    await resolveWorkspaceGate({
      gateId: activeGate.gate_id,
      humanActor: actorName,
      decision,
      dwellTimeMs: dwell,
      evidenceInspected,
      noteText,
    });
    setGates((prev) => ({
      ...prev,
      [activeGate.gate_id]: { ...activeGate, status: 'resolved' },
    }));
    setItems((prev) =>
      prev.map((it) =>
        it.gate_id === activeGate.gate_id
          ? {
              ...it,
              folder: decision === 'reject_held' ? 'Needs My Review' : 'Verified Archive',
              human_verdict: { decision, human_actor: actorName, dwell_time_ms: dwell },
            }
          : it,
      ),
    );
    setActiveGate(null);
  };

  const folderItems = items.filter((it) => it.folder === activeFolder);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Research &amp; Technical Drive</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Drop academic papers (PDF / .tar.gz) or technical manuals &amp; BOM drawings. Human review is always required before archiving.
          </p>
        </div>
        <span className="text-xs px-2.5 py-1 rounded-full border border-slate-200 bg-slate-50 text-slate-700 font-medium">
          {isHarnessOffline ? 'Local Preview Mode' : 's3a-harness Connected'}
        </span>
      </div>

      {/* Drag-and-Drop Zone */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          void handleFilesDropped(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer transition-colors ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70'
            : 'border-slate-300 bg-slate-50/60 hover:border-slate-400 hover:bg-slate-50'
        }`}
      >
        <UploadCloud className="h-8 w-8 text-indigo-600 mb-2" />
        <span className="text-sm font-semibold text-slate-800">
          Drag &amp; drop PDFs or .tar.gz bundles here, or click to browse
        </span>
        <span className="text-xs text-slate-500 mt-1">
          Academic papers route to Student Sandbox Lab · Technical drawings/BOMs route to Visual Inspector
        </span>
        <input
          type="file"
          multiple
          accept=".pdf,.tar.gz,.tgz,.txt,.md"
          className="hidden"
          onChange={(e) => void handleFilesDropped(e.target.files)}
        />
      </label>

      {/* Folder Tabs */}
      <div className="flex flex-wrap gap-2">
        {FOLDERS.map((folder) => {
          const count = items.filter((i) => i.folder === folder).length;
          return (
            <button
              key={folder}
              type="button"
              onClick={() => setActiveFolder(folder)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors ${
                activeFolder === folder
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{folder}</span>
              <span className="rounded-full bg-slate-200/80 text-slate-800 px-1.5 py-0.2 text-[10px]">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Folder Contents */}
      {folderItems.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No items in <strong>{activeFolder}</strong> yet. Drop a PDF or bundle above to start.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {folderItems.map((item) => {
            const isTech = item.track === 'technical';
            const gate = gates[item.gate_id];
            return (
              <div
                key={item.item_id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        isTech
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-indigo-100 text-indigo-900'
                      }`}
                    >
                      {isTech ? <Wrench className="h-3 w-3" /> : <FileText className="h-3 w-3" />}
                      {item.domain_badge}
                    </span>
                    <span className="text-[11px] text-slate-500 font-medium">{item.folder}</span>
                  </div>
                  <div className="font-semibold text-sm text-slate-900">{item.title}</div>
                  <div className="text-xs text-slate-500">
                    {item.filename}
                    {item.held_block_count > 0 ? ` · ${item.held_block_count} held block(s) for review` : ''}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  {item.human_verdict ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Human signed &amp; archived
                    </span>
                  ) : (
                    <span className="text-xs text-amber-700 font-medium">Awaiting human review</span>
                  )}
                  {gate && gate.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => openGateReview(gate.gate_id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{isTech ? 'Open Visual Inspector' : 'Open Sandbox Lab'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Human Review Gate Modal */}
      {activeGate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-slate-900">Human Verification Gate</h3>
            <p className="text-xs text-slate-600">{activeGate.question}</p>

            {activeGate.held_blocks.length > 0 && (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                <div className="font-semibold text-amber-900">Held Blocks (`held, review`)</div>
                {activeGate.held_blocks.map((b) => (
                  <div key={b.block_id} className="text-amber-800">
                    <strong>{b.block_id}</strong> (p.{b.page}, {b.kind}): {b.ocr_text}
                  </div>
                ))}
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={evidenceInspected}
                onChange={(e) => setEvidenceInspected(e.target.checked)}
              />
              <span>I visually inspected the original PDF page / sandbox comparison output</span>
            </label>

            <textarea
              rows={3}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Add verification notes or citation anchors before signing..."
              className="w-full rounded-lg border border-slate-300 p-2 text-xs"
            />

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveGate(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleResolveGate('reject_held')}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
              >
                Flag / Reject Held Block
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleResolveGate(activeGate.track === 'technical' ? 'confirm_visual' : 'confirm')
                }
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Sign &amp; Verify</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
