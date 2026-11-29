import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCode2,
  FolderSync,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { ResearchPaper } from '../types';
import {
  exportPapersByFormat,
  importReferenceFile,
  listZoteroCollections,
  pullZoteroCollection,
  pushPapersToZoteroCollection,
  triggerBridgeDownload,
  verifyObsidianVaultFiles,
  type ObsidianVaultVerificationSummary,
  type ReferenceImportSource,
  type ZoteroCollectionInfo,
  type ZoteroCredentials,
} from '../services/libraryBridgeService';
import { emitStatement } from '../services/s3aWasmService';

interface LibraryBridgePanelProps {
  papers: ResearchPaper[];
  onStagePapers: (papers: ResearchPaper[]) => void;
}

export const LibraryBridgePanel: React.FC<LibraryBridgePanelProps> = ({
  papers,
  onStagePapers,
}) => {
  // Reference Manager File Import state
  const refFileInputRef = useRef<HTMLInputElement>(null);
  const [importSource, setImportSource] = useState<ReferenceImportSource>('zotero');
  const [isImportingRef, setIsImportingRef] = useState(false);
  const [refStatus, setRefStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Optional Zotero API Sync state (in-memory only, never persisted)
  const [showZoteroApi, setShowZoteroApi] = useState(false);
  const [zoteroCreds, setZoteroCreds] = useState<ZoteroCredentials>({
    userId: '',
    apiKey: '',
    libraryType: 'users',
  });
  const [zoteroCollections, setZoteroCollections] = useState<ZoteroCollectionInfo[]>([]);
  const [selectedCollectionKey, setSelectedCollectionKey] = useState<string>('all');
  const [isZoteroBusy, setIsZoteroBusy] = useState(false);
  const [zoteroStatus, setZoteroStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Obsidian Vault On-Ramp state
  const obsidianInputRef = useRef<HTMLInputElement>(null);
  const [isVerifyingObsidian, setIsVerifyingObsidian] = useState(false);
  const [obsidianSummary, setObsidianSummary] = useState<ObsidianVaultVerificationSummary | null>(null);
  const [obsidianError, setObsidianError] = useState<string | null>(null);
  const [obsidianStagedMsg, setObsidianStagedMsg] = useState<string | null>(null);

  const handleReferenceFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIsImportingRef(true);
    setRefStatus(null);
    try {
      let totalParsed = 0;
      let totalHits = 0;
      let totalDupes = 0;
      const stagedBatch: ResearchPaper[] = [];
      let workingExisting = [...papers];

      for (const file of Array.from(fileList)) {
        const res = await importReferenceFile(file, workingExisting, importSource);
        totalParsed += res.totalParsed;
        totalHits += res.registryHits;
        totalDupes += res.duplicatesSkipped;
        stagedBatch.push(...res.papers);
        workingExisting = [...workingExisting, ...res.papers];
      }

      if (stagedBatch.length > 0) {
        onStagePapers(stagedBatch);
        emitStatement('saved', {
          id: `urn:s3a:bridge:import:${importSource}`,
          name: `Imported ${stagedBatch.length} references from ${importSource}`,
          type: 'reference-library',
        }).catch(() => {});
      }

      setRefStatus({
        kind: 'success',
        text: `Parsed ${totalParsed} record(s): staged ${stagedBatch.length} new (${totalHits} GCP Registry hits, ${totalDupes} duplicates skipped).`,
      });
    } catch (err: any) {
      setRefStatus({
        kind: 'error',
        text: err?.message || 'Could not parse reference file.',
      });
    } finally {
      setIsImportingRef(false);
      if (refFileInputRef.current) refFileInputRef.current.value = '';
    }
  };

  const handleExportFormat = (format: 'ris' | 'bib' | 'csl-json') => {
    if (papers.length === 0) return;
    const { content, filename, mimeType } = exportPapersByFormat(papers, format);
    triggerBridgeDownload(content, filename, mimeType);
    emitStatement('created', {
      id: `urn:s3a:bridge:export:${format}`,
      name: `Exported ${papers.length} staged papers as ${format.toUpperCase()}`,
      type: 'reference-export',
    }).catch(() => {});
    setRefStatus({
      kind: 'success',
      text: `Downloaded ${papers.length} paper(s) as ${filename}.`,
    });
  };

  const handleLoadZoteroCollections = async () => {
    setIsZoteroBusy(true);
    setZoteroStatus(null);
    try {
      const cols = await listZoteroCollections(zoteroCreds);
      setZoteroCollections(cols);
      setZoteroStatus({
        kind: 'success',
        text: `Connected to Zotero (${cols.length} collection(s) found).`,
      });
    } catch (err: any) {
      setZoteroStatus({ kind: 'error', text: err?.message || 'Failed to load Zotero collections.' });
    } finally {
      setIsZoteroBusy(false);
    }
  };

  const handlePullZotero = async () => {
    setIsZoteroBusy(true);
    setZoteroStatus(null);
    try {
      const colName =
        selectedCollectionKey === 'all'
          ? 'All Top-Level Items'
          : zoteroCollections.find((c) => c.key === selectedCollectionKey)?.name || selectedCollectionKey;
      const res = await pullZoteroCollection(zoteroCreds, selectedCollectionKey, colName, papers);
      if (res.papers.length > 0) {
        onStagePapers(res.papers);
        emitStatement('saved', {
          id: `urn:s3a:bridge:zotero-pull:${selectedCollectionKey}`,
          name: `Pulled ${res.papers.length} papers from Zotero (${colName})`,
          type: 'reference-library',
        }).catch(() => {});
      }
      setZoteroStatus({
        kind: 'success',
        text: `Pulled ${res.totalParsed} Zotero item(s): staged ${res.papers.length} new (${res.registryHits} Registry hits, ${res.duplicatesSkipped} duplicates skipped).`,
      });
    } catch (err: any) {
      setZoteroStatus({ kind: 'error', text: err?.message || 'Zotero pull failed.' });
    } finally {
      setIsZoteroBusy(false);
    }
  };

  const handlePushZotero = async () => {
    const verifiedOrAll = papers.filter((p) => p.registryStatus === 'verified');
    const targetPapers = verifiedOrAll.length > 0 ? verifiedOrAll : papers;
    if (targetPapers.length === 0) {
      setZoteroStatus({ kind: 'error', text: 'Stage at least one paper before pushing to Zotero.' });
      return;
    }
    setIsZoteroBusy(true);
    setZoteroStatus(null);
    try {
      const res = await pushPapersToZoteroCollection(zoteroCreds, selectedCollectionKey, targetPapers);
      emitStatement('saved', {
        id: `urn:s3a:bridge:zotero-push:${selectedCollectionKey}`,
        name: `Pushed ${res.createdCount} papers to Zotero`,
        type: 'reference-library',
      }).catch(() => {});
      setZoteroStatus({ kind: 'success', text: res.message });
    } catch (err: any) {
      setZoteroStatus({ kind: 'error', text: err?.message || 'Zotero push failed.' });
    } finally {
      setIsZoteroBusy(false);
    }
  };

  const handleObsidianFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIsVerifyingObsidian(true);
    setObsidianError(null);
    setObsidianStagedMsg(null);
    try {
      const summary = await verifyObsidianVaultFiles(Array.from(fileList), papers);
      setObsidianSummary(summary);
      emitStatement('saved', {
        id: 'urn:s3a:bridge:obsidian-scan',
        name: `Scanned ${summary.totalNotesScanned} Obsidian notes (${summary.totalReferences} references)`,
        type: 'obsidian-vault',
      }).catch(() => {});
    } catch (err: any) {
      setObsidianError(err?.message || 'Failed to inspect Obsidian vault files.');
    } finally {
      setIsVerifyingObsidian(false);
      if (obsidianInputRef.current) obsidianInputRef.current.value = '';
    }
  };

  const handleStageObsidianVerified = () => {
    if (!obsidianSummary) return;
    const toStage = obsidianSummary.items
      .filter((item) => item.status === 'registry_verified' || item.status === 'newly_verified')
      .map((item) => item.paper);

    const fallback =
      toStage.length > 0
        ? toStage
        : obsidianSummary.items
            .filter((item) => item.status !== 'retracted_or_flagged')
            .map((item) => item.paper);

    if (fallback.length === 0) {
      setObsidianError('No non-retracted references available to stage.');
      return;
    }

    onStagePapers(fallback);
    emitStatement('accepted', {
      id: 'urn:s3a:bridge:obsidian-stage',
      name: `Staged ${fallback.length} Obsidian vault papers into S3A Workspace`,
      type: 'obsidian-vault',
    }).catch(() => {});
    setObsidianStagedMsg(`Staged ${fallback.length} verified paper(s) into your S3A Workspace.`);
  };

  return (
    <div className="space-y-6">
      {/* 1. TWO-WAY REFERENCE MANAGER BRIDGE */}
      <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-2xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <BookMarked className="w-4 h-4 text-indigo-600" />
              Two-Way Reference Manager Bridge (Zotero, Mendeley, EndNote)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Import <code className="font-mono">.ris</code>, <code className="font-mono">.bib</code>, or CSL-JSON libraries through the GCP Verified Registry, or export staged papers back to your citation manager.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[11px] font-medium text-slate-500">Source:</label>
            <select
              value={importSource}
              onChange={(e) => setImportSource(e.target.value as ReferenceImportSource)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50 text-slate-800"
            >
              <option value="zotero">Zotero</option>
              <option value="mendeley">Mendeley</option>
              <option value="endnote">EndNote</option>
              <option value="reference-file">Other (.ris / .bib / JSON)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Import Box */}
          <div className="p-4 bg-slate-50 border border-dashed border-slate-300 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Import Reference Library</span>
              <span className="text-[10px] font-mono text-slate-500">.ris · .bib · .json</span>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Imported entries are deduplicated by canonical DOI / title+year+author, hydrated from the GCP Verified Registry, and counted in PRISMA under <em>Other Methods</em>.
            </p>
            <input
              ref={refFileInputRef}
              type="file"
              accept=".ris,.bib,.json,application/json,text/plain"
              multiple
              onChange={(e) => handleReferenceFiles(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => refFileInputRef.current?.click()}
              disabled={isImportingRef}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
            >
              {isImportingRef ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              <span>{isImportingRef ? 'Importing & Hydrating...' : 'Upload .ris / .bib / CSL-JSON'}</span>
            </button>
          </div>

          {/* Export Box */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Export Staged Papers ({papers.length})</span>
              <span className="text-[10px] font-semibold text-emerald-700">One-Click Download</span>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Download your staged &amp; verified workspace corpus for import back into Zotero, Mendeley, or EndNote.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleExportFormat('ris')}
                disabled={papers.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 rounded-lg disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.RIS (EndNote / Zotero)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportFormat('bib')}
                disabled={papers.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 rounded-lg disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.BIB (BibTeX)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportFormat('csl-json')}
                disabled={papers.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 rounded-lg disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSL-JSON</span>
              </button>
            </div>
          </div>
        </div>

        {refStatus && (
          <div
            className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
              refStatus.kind === 'success'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {refStatus.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{refStatus.text}</span>
          </div>
        )}

        {/* Collapsible Optional Zotero Collection Sync */}
        <div className="border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => setShowZoteroApi((v) => !v)}
            className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900"
          >
            <FolderSync className="w-3.5 h-3.5 text-indigo-600" />
            <span>Connect Zotero API (Optional Collection Sync)</span>
            {showZoteroApi ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showZoteroApi && (
            <div className="mt-3 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                Credentials are sent only to your session proxy (<code className="font-mono">/api/bridge/zotero/*</code>) and are never stored in the shared Registry.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={zoteroCreds.libraryType}
                  onChange={(e) =>
                    setZoteroCreds((c) => ({ ...c, libraryType: e.target.value as 'users' | 'groups' }))
                  }
                  className="text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                >
                  <option value="users">Personal User Library</option>
                  <option value="groups">Group Library</option>
                </select>
                <input
                  type="text"
                  value={zoteroCreds.userId}
                  onChange={(e) => setZoteroCreds((c) => ({ ...c, userId: e.target.value }))}
                  placeholder="Zotero User / Group ID"
                  className="text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                />
                <input
                  type="password"
                  value={zoteroCreds.apiKey}
                  onChange={(e) => setZoteroCreds((c) => ({ ...c, apiKey: e.target.value }))}
                  placeholder="Zotero Personal API Key"
                  className="text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadZoteroCollections}
                  disabled={isZoteroBusy || !zoteroCreds.userId.trim() || !zoteroCreds.apiKey.trim()}
                  className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 rounded-lg disabled:opacity-40"
                >
                  Load Collections
                </button>

                <select
                  value={selectedCollectionKey}
                  onChange={(e) => setSelectedCollectionKey(e.target.value)}
                  className="text-xs px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg min-w-[180px]"
                >
                  <option value="all">All Top-Level Items</option>
                  {zoteroCollections.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.name} {typeof c.numItems === 'number' ? `(${c.numItems})` : ''}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handlePullZotero}
                  disabled={isZoteroBusy || !zoteroCreds.userId.trim() || !zoteroCreds.apiKey.trim()}
                  className="px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-40"
                >
                  Pull Collection into Workspace
                </button>

                <button
                  type="button"
                  onClick={handlePushZotero}
                  disabled={
                    isZoteroBusy ||
                    papers.length === 0 ||
                    !zoteroCreds.userId.trim() ||
                    !zoteroCreds.apiKey.trim()
                  }
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg disabled:opacity-40"
                >
                  Push Verified Papers to Zotero
                </button>
              </div>

              {zoteroStatus && (
                <p
                  className={`text-xs ${
                    zoteroStatus.kind === 'success' ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {zoteroStatus.text}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. OBSIDIAN VAULT IMPORT -> S3A VERIFICATION ON-RAMP */}
      <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-purple-600" />
              Obsidian Vault Import → S3A Verification On-Ramp (Import-Only)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Drop or select Obsidian <code className="font-mono">.md</code> literature notes or a <code className="font-mono">.zip</code> vault folder to extract YAML frontmatter &amp; inline DOIs/arXiv IDs and verify them against the GCP Registry.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded-full shrink-0">
            <Lock className="w-3 h-3 text-emerald-600" />
            Private Notes Stay Local
          </span>
        </div>

        <div className="p-4 bg-slate-50 border border-dashed border-slate-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-800">
              Select <code className="font-mono">.md</code> literature notes or a <code className="font-mono">.zip</code> vault export
            </p>
            <p className="text-[11px] text-slate-500">
              Your private Markdown note text never leaves your browser and is never written to the shared GCP Verified Paper Registry.
            </p>
          </div>
          <input
            ref={obsidianInputRef}
            type="file"
            accept=".md,.zip,text/markdown,application/zip"
            multiple
            onChange={(e) => handleObsidianFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => obsidianInputRef.current?.click()}
            disabled={isVerifyingObsidian}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 rounded-lg disabled:opacity-50 shrink-0"
          >
            {isVerifyingObsidian ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{isVerifyingObsidian ? 'Scanning & Verifying...' : 'Select Obsidian Notes / .zip'}</span>
          </button>
        </div>

        {obsidianError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{obsidianError}</span>
          </div>
        )}

        {obsidianSummary && (
          <div className="space-y-3">
            <div className="p-3.5 bg-slate-900 text-white rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Obsidian Vault Verification Summary ({obsidianSummary.totalNotesScanned} notes scanned)
                </span>
                <p className="text-xs font-medium">
                  Found <strong>{obsidianSummary.totalReferences}</strong> references:{' '}
                  <span className="text-emerald-300">{obsidianSummary.registryVerifiedCount} Registry Verified</span>,{' '}
                  <span className="text-sky-300">{obsidianSummary.newlyCheckedCount} newly checked</span>,{' '}
                  <span className="text-amber-300">{obsidianSummary.flaggedOrMissingDoiCount} missing DOI or flagged</span>
                </p>
              </div>
              <button
                type="button"
                onClick={handleStageObsidianVerified}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-600 text-slate-950 rounded-lg shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Stage Verified Papers into S3A Workspace</span>
              </button>
            </div>

            {obsidianStagedMsg && (
              <p className="text-xs font-medium text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>{obsidianStagedMsg}</span>
              </p>
            )}

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-72 overflow-y-auto">
              {obsidianSummary.items.map((item, idx) => (
                <div key={`${item.paper.id}-${idx}`} className="p-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {item.status === 'registry_verified' && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                          ✓ Registry Verified
                        </span>
                      )}
                      {item.status === 'newly_verified' && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200 rounded">
                          ✓ Crossref Verified
                        </span>
                      )}
                      {item.status === 'missing_doi' && (
                        <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                          Missing / Unverified DOI
                        </span>
                      )}
                      {item.status === 'retracted_or_flagged' && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-800 rounded inline-flex items-center gap-1">
                          <ShieldAlert className="w-3 h-3" />
                          Flagged / Retracted
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-slate-400">{item.noteFilename}</span>
                      {item.citekey && (
                        <span className="text-[10px] font-mono text-purple-600">@{item.citekey}</span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-slate-900 truncate">{item.paper.title}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {item.paper.authors || 'Unknown authors'} {item.paper.year ? `(${item.paper.year})` : ''} • {item.detail}
                    </p>
                  </div>
                  {item.paper.doi && (
                    <span className="text-[10px] font-mono text-slate-500 shrink-0">{item.paper.doi}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
