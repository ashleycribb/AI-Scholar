import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  FileDown,
  RefreshCw,
  FileText,
  Database,
  Bot,
  User,
  BookOpen,
  ArrowRight,
  Trash2,
  ClipboardCheck
} from 'lucide-react';
import type {
  AdvancedSearchOptions,
  AnalysisResult,
  ResearchPaper,
  UserSession
} from '../types';
import * as apiService from '../services/apiService';
import { emitStatement, getAiActivityLog, getHumanActivityLog } from '../services/s3aWasmService';
import { SearchResultsAnalysis } from './SearchResultsAnalysis';

interface IRBInspectionViewProps {
  user?: UserSession | null;
  searchQuery: string;
  searchOptions?: AdvancedSearchOptions;
  searchResults: ResearchPaper[];
  workspacePapers: ResearchPaper[];
  activeSearchSources?: string[];
  onSelectPaper?: (paper: ResearchPaper) => void;
  onOpenSnapshotDialog?: () => void;
}

type IrbStatus = 'Cleared — No Issues' | 'Clarification Requested' | 'Flagged';

interface IrbReviewRecord {
  id: string;
  reviewer: string;
  status: IrbStatus;
  notes: string;
  date: string;
}

interface ComplianceCheckResult {
  id: string;
  title: string;
  status: 'pass' | 'warn' | 'flag';
  summary: string;
  details: string[];
}

const IRB_REVIEWS_KEY = 'scholar_workspace_irb_reviews_v1';

export const IRBInspectionView: React.FC<IRBInspectionViewProps> = ({
  user,
  searchQuery,
  searchOptions = {},
  searchResults,
  workspacePapers,
  activeSearchSources = ['OpenAlex', 'Semantic Scholar', 'Crossref'],
  onSelectPaper,
  onOpenSnapshotDialog
}) => {
  // Read shared study protocol & notes from localStorage (kept in sync with ResearcherWorkspace & PI View)
  const studyContext = useMemo(() => {
    let researchQuestion = searchQuery || '';
    let scopeLabel = 'Literature Review';
    let inclusionCriteria: string[] = [];
    let exclusionCriteria: string[] = [];
    let workspaceNotes: Array<{ id: string; title: string; content: string; tags: string[] }> = [];
    let committeeNotes: Array<{ id: string; author: string; date: string; tag: string; comment: string }> = [];

    try {
      const rq = localStorage.getItem('scholar_workspace_research_question');
      if (rq && rq.trim()) researchQuestion = rq.trim();
      const sl = localStorage.getItem('scholar_workspace_scope_label');
      if (sl && sl.trim()) scopeLabel = sl.trim();
      const inc = localStorage.getItem('scholar_workspace_inclusion_criteria');
      if (inc) inclusionCriteria = JSON.parse(inc);
      const exc = localStorage.getItem('scholar_workspace_exclusion_criteria');
      if (exc) exclusionCriteria = JSON.parse(exc);
      const notesRaw = localStorage.getItem('scholar_workspace_multi_notes_v1');
      if (notesRaw) workspaceNotes = JSON.parse(notesRaw);
      const revRaw = localStorage.getItem('scholar_workspace_review_notes');
      if (revRaw) committeeNotes = JSON.parse(revRaw);
    } catch {}

    return {
      researchQuestion,
      scopeLabel,
      inclusionCriteria: Array.isArray(inclusionCriteria) ? inclusionCriteria : [],
      exclusionCriteria: Array.isArray(exclusionCriteria) ? exclusionCriteria : [],
      workspaceNotes: Array.isArray(workspaceNotes) ? workspaceNotes : [],
      committeeNotes: Array.isArray(committeeNotes) ? committeeNotes : []
    };
  }, [searchQuery, workspacePapers.length]);

  // Live S3A WASM Audit Logs
  const [humanLogs, setHumanLogs] = useState<Array<any>>([]);
  const [aiLogs, setAiLogs] = useState<Array<any>>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  const loadS3ALogs = React.useCallback(async () => {
    setIsLoadingLogs(true);
    try {
      const [h, a] = await Promise.all([
        getHumanActivityLog().catch(() => []),
        getAiActivityLog().catch(() => [])
      ]);
      setHumanLogs(Array.isArray(h) ? h : []);
      setAiLogs(Array.isArray(a) ? a : []);
    } finally {
      setIsLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    loadS3ALogs();
  }, [loadS3ALogs, workspacePapers.length]);

  // Dynamic Analysis for Staged Study Corpus
  const [stagedAnalysis, setStagedAnalysis] = useState<AnalysisResult | null>(null);
  const [isAnalysisLoading, setIsAnalysisLoading] = useState(false);

  useEffect(() => {
    if (workspacePapers.length === 0) {
      setStagedAnalysis(null);
      setIsAnalysisLoading(false);
      return;
    }
    let cancelled = false;
    setIsAnalysisLoading(true);
    apiService.analyzePapers(workspacePapers, searchOptions?.domain)
      .then(res => { if (!cancelled) setStagedAnalysis(res); })
      .catch(() => { if (!cancelled) setStagedAnalysis(null); })
      .finally(() => { if (!cancelled) setIsAnalysisLoading(false); });
    return () => { cancelled = true; };
  }, [workspacePapers, searchOptions?.domain]);

  // Live PRISMA Counts
  const prisma = useMemo(() => {
    const identified = searchResults.length;
    const identifiedViaOther = workspacePapers.filter(p => Boolean(p.importSource)).length;
    const dedup = new Set(searchResults.map(p => p.doi?.trim().toLowerCase() || p.title.trim().toLowerCase())).size;
    const screened = identified > 0 ? dedup + identifiedViaOther : workspacePapers.length;
    const included = workspacePapers.length;
    const excluded = identified > 0 ? Math.max(0, dedup - Math.max(0, included - identifiedViaOther)) : 0;
    return { identified, identifiedViaOther, deduplicated: dedup, screened, included, excluded };
  }, [searchResults, workspacePapers]);

  // Automated IRB Pre-Screening Checks
  const complianceChecks = useMemo<ComplianceCheckResult[]>(() => {
    const corpusText = [
      studyContext.researchQuestion,
      ...studyContext.inclusionCriteria,
      ...studyContext.exclusionCriteria,
      ...studyContext.workspaceNotes.map(n => `${n.title} ${n.content}`),
      ...studyContext.committeeNotes.map(c => c.comment)
    ].join('\n');

    // 1. Human Subjects / Secondary Data Check
    const humanSubjectTerms = [
      'recruit', 'recruitment', 'survey', 'interview', 'focus group',
      'clinical trial', 'human subject', 'consent form', 'questionnaire',
      'patient', 'minor', 'child', 'prisoner', 'pregnant', 'intervention'
    ];
    const matchedSubjectTerms = humanSubjectTerms.filter(term =>
      new RegExp(`\\b${term.replace(/\s+/g, '\\s+')}`, 'i').test(corpusText)
    );
    const humanCheck: ComplianceCheckResult = matchedSubjectTerms.length === 0
      ? {
          id: 'human-subjects',
          title: 'Human Subjects / Secondary Data Check',
          status: 'pass',
          summary: 'Protocol and notes reference only published secondary literature.',
          details: []
        }
      : {
          id: 'human-subjects',
          title: 'Human Subjects / Secondary Data Check',
          status: 'flag',
          summary: `Detected ${matchedSubjectTerms.length} term(s) associated with primary human-subjects research or vulnerable populations.`,
          details: matchedSubjectTerms.map(t => `Keyword matched in study text/protocol: "${t}"`)
        };

    // 2. PII & Confidentiality Check
    const emailMatches = corpusText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
    const ssnMatches = corpusText.match(/\b\d{3}-\d{2}-\d{4}\b/g) || [];
    const phoneMatches = corpusText.match(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g) || [];
    const idMatches = corpusText.match(/\b(?:participant_id|mrn|patient_id)\s*[:=]\s*\S+/gi) || [];
    const piiFindings = [
      ...(emailMatches.length > 0 ? [`${emailMatches.length} email address(es) found in notes/protocol`] : []),
      ...(ssnMatches.length > 0 ? [`${ssnMatches.length} SSN-like pattern(s) detected`] : []),
      ...(phoneMatches.length > 0 ? [`${phoneMatches.length} phone number(s) detected`] : []),
      ...(idMatches.length > 0 ? [`${idMatches.length} explicit participant/MRN identifier(s) detected`] : [])
    ];
    const piiCheck: ComplianceCheckResult = piiFindings.length === 0
      ? {
          id: 'pii',
          title: 'PII & Confidentiality Check',
          status: 'pass',
          summary: 'No emails, phone numbers, SSNs, or participant identifiers found in study notes or protocol.',
          details: []
        }
      : {
          id: 'pii',
          title: 'PII & Confidentiality Check',
          status: 'flag',
          summary: `${piiFindings.length} potential PII pattern(s) detected in study text.`,
          details: piiFindings
        };

    // 3. Integrity & Retraction Check (including Verified Registry Record of Truth coverage)
    const retractedPapers = workspacePapers.filter(p => Boolean(p.isRetracted));
    const missingDoiPapers = workspacePapers.filter(p => !p.doi?.trim());
    const registryVerifiedCount = workspacePapers.filter(p => p.registryStatus === 'verified').length;
    const integrityDetails: string[] = [
      ...retractedPapers.map(p => `Retracted work flagged: "${p.title}"`),
      ...(missingDoiPapers.length > 0 ? [`${missingDoiPapers.length} staged paper(s) lack a verified DOI`] : []),
      ...(workspacePapers.length > 0 ? [`${registryVerifiedCount} of ${workspacePapers.length} staged paper(s) backed by Verified Registry Record of Truth`] : [])
    ];
    const integrityCheck: ComplianceCheckResult = retractedPapers.length > 0
      ? {
          id: 'integrity',
          title: 'Integrity & Retraction Check',
          status: 'flag',
          summary: `${retractedPapers.length} retracted work(s) present in staged corpus (${registryVerifiedCount}/${workspacePapers.length} Registry Verified).`,
          details: integrityDetails
        }
      : missingDoiPapers.length > 0
      ? {
          id: 'integrity',
          title: 'Integrity & Retraction Check',
          status: 'warn',
          summary: `0 retracted works; ${missingDoiPapers.length} staged paper(s) missing DOI metadata (${registryVerifiedCount}/${workspacePapers.length} Registry Verified).`,
          details: integrityDetails
        }
      : {
          id: 'integrity',
          title: 'Integrity & Retraction Check',
          status: 'pass',
          summary: workspacePapers.length > 0
            ? `All ${workspacePapers.length} staged works have DOIs and 0 retractions (${registryVerifiedCount}/${workspacePapers.length} Registry Verified).`
            : 'No retracted works in staged corpus.',
          details: workspacePapers.length > 0 ? [`${registryVerifiedCount} of ${workspacePapers.length} backed by Verified Registry`] : []
        };

    // 4. AI Governance & Reproducibility Check
    const aiGovCheck: ComplianceCheckResult = aiLogs.length > 0 && workspacePapers.length === 0
      ? {
          id: 'ai-gov',
          title: 'AI Governance & Reproducibility Check',
          status: 'warn',
          summary: `${aiLogs.length} AI trace(s) logged, but 0 staged papers are currently attached.`,
          details: ['Stage supporting papers so AI outputs remain grounded in an auditable corpus.']
        }
      : {
          id: 'ai-gov',
          title: 'AI Governance & Reproducibility Check',
          status: 'pass',
          summary: `${humanLogs.length} human and ${aiLogs.length} AI S3A trace entries recorded; ${workspacePapers.length} staged works linked.`,
          details: []
        };

    return [humanCheck, piiCheck, integrityCheck, aiGovCheck];
  }, [studyContext, workspacePapers, humanLogs.length, aiLogs.length]);

  const hasFlaggedIssues = complianceChecks.some(c => c.status === 'flag');
  const hasWarnings = complianceChecks.some(c => c.status === 'warn');

  // IRB Sign-Off & Notes (persisted in localStorage, zero demo data)
  const [irbReviews, setIrbReviews] = useState<IrbReviewRecord[]>(() => {
    try {
      const raw = localStorage.getItem(IRB_REVIEWS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [irbStatus, setIrbStatus] = useState<IrbStatus>('Cleared — No Issues');
  const [irbNotes, setIrbNotes] = useState('');

  const handleRecordIrbReview = (e: React.FormEvent) => {
    e.preventDefault();
    const reviewer = user?.displayName || user?.name || user?.email || 'IRB Reviewer';
    const record: IrbReviewRecord = {
      id: `irb-${Date.now()}`,
      reviewer,
      status: irbStatus,
      notes: irbNotes.trim() || `Automated pre-screening reviewed (${irbStatus}).`,
      date: new Date().toISOString().slice(0, 10)
    };
    const next = [record, ...irbReviews];
    setIrbReviews(next);
    setIrbNotes('');
    try {
      localStorage.setItem(IRB_REVIEWS_KEY, JSON.stringify(next));
    } catch {}

    emitStatement('reviewed', {
      id: `urn:irb:inspection:${record.id}`,
      name: `IRB Inspection: ${irbStatus}`,
      type: 'irb-inspection'
    }, {
      actor: 'human',
      status: irbStatus,
      stagedCount: workspacePapers.length
    }).catch(() => {});
  };

  const handleExportIrbReport = () => {
    const lines: string[] = [
      `# IRB Study Inspection & Compliance Report`,
      `**Generated:** ${new Date().toISOString()}`,
      `**Review Scope:** ${studyContext.scopeLabel}`,
      `**Research Question:** ${studyContext.researchQuestion || 'Not specified'}`,
      ``,
      `> **Disclaimer:** Automated pre-screening aid only; not a formal IRB determination.`,
      ``,
      `## 1. Automated Compliance Pre-Screening`,
      ...complianceChecks.map(c => `- **[${c.status.toUpperCase()}] ${c.title}:** ${c.summary}${c.details.length ? '\n  - ' + c.details.join('\n  - ') : ''}`),
      ``,
      `## 2. Protocol & PRISMA Screening Counts`,
      `- **Records Identified:** ${prisma.identified}`,
      `- **Deduplicated:** ${prisma.deduplicated}`,
      `- **Screened:** ${prisma.screened}`,
      `- **Included (Staged):** ${prisma.included}`,
      `- **Excluded:** ${prisma.excluded}`,
      `- **Inclusion Criteria:** ${studyContext.inclusionCriteria.length > 0 ? studyContext.inclusionCriteria.join('; ') : 'None recorded'}`,
      `- **Exclusion Criteria:** ${studyContext.exclusionCriteria.length > 0 ? studyContext.exclusionCriteria.join('; ') : 'None recorded'}`,
      ``,
      `## 3. IRB Reviewer Determinations (${irbReviews.length})`,
      ...(irbReviews.length > 0
        ? irbReviews.map(r => `- **${r.date} — ${r.reviewer} [${r.status}]:** ${r.notes}`)
        : ['_No IRB determinations recorded yet._']),
      ``,
      `## 4. S3A Oversight Audit Summary`,
      `- **Human Actions Logged:** ${humanLogs.length}`,
      `- **AI Trace Entries Logged:** ${aiLogs.length}`,
      ``,
      `## 5. Staged Bibliography (${workspacePapers.length} Works)`,
      ...(workspacePapers.length > 0
        ? workspacePapers.map((p, idx) => `${idx + 1}. **${p.title}** — ${p.authors || 'Unknown'} (${p.year || 'n.d.'}) | DOI: ${p.doi || 'N/A'} | Source: ${p.enrichmentSource || 'Registry'}${p.isRetracted ? ' | [RETRACTED]' : ''}`)
        : ['_No papers staged._'])
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `irb_inspection_report_${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Top Status Banner */}
      <div className={`p-5 rounded-2xl border shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
        hasFlaggedIssues
          ? 'bg-rose-50 border-rose-200'
          : hasWarnings
          ? 'bg-amber-50 border-amber-200'
          : 'bg-emerald-50 border-emerald-200'
      }`}>
        <div className="flex items-start gap-3">
          {hasFlaggedIssues ? (
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          ) : hasWarnings ? (
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <h3 className={`text-sm font-bold ${
              hasFlaggedIssues ? 'text-rose-900' : hasWarnings ? 'text-amber-900' : 'text-emerald-900'
            }`}>
              {hasFlaggedIssues
                ? 'Potential IRB / Compliance Items Flagged for Review'
                : hasWarnings
                ? 'No Critical IRB Issues — Minor Metadata Warnings Noted'
                : 'No Potential IRB Issues Detected — Secondary Literature Review Only'}
            </h3>
            <p className="text-xs text-slate-700">
              Automated pre-screening aid only over study metadata, protocol, notes, and S3A audit logs — not a formal IRB determination.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleExportIrbReport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-colors"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export IRB Report (.md)</span>
          </button>
          {onOpenSnapshotDialog && workspacePapers.length > 0 && (
            <button
              type="button"
              onClick={onOpenSnapshotDialog}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl transition-colors"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Inspect .s3a Bundle</span>
            </button>
          )}
        </div>
      </div>

      {/* Automated IRB Issue & Risk Screening Panel */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-indigo-600" />
          <h4 className="text-sm font-bold text-slate-900">Automated IRB Issue &amp; Risk Screening</h4>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {complianceChecks.map(check => (
            <div
              key={check.id}
              className={`p-4 rounded-xl border space-y-1.5 ${
                check.status === 'flag'
                  ? 'bg-rose-50/50 border-rose-200'
                  : check.status === 'warn'
                  ? 'bg-amber-50/50 border-amber-200'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">{check.title}</span>
                <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-full ${
                  check.status === 'flag'
                    ? 'bg-rose-100 text-rose-800'
                    : check.status === 'warn'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {check.status === 'pass' ? 'Pass' : check.status === 'warn' ? 'Notice' : 'Flagged'}
                </span>
              </div>
              <p className="text-xs text-slate-600">{check.summary}</p>
              {check.details.length > 0 && (
                <ul className="text-[11px] text-slate-600 list-disc pl-4 space-y-0.5 pt-1">
                  {check.details.map((d, i) => <li key={i}>{d}</li>)}
                </ul>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Study Scope, Protocol & PRISMA */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-slate-700" />
            <h4 className="text-sm font-bold text-slate-900">Study Scope, Protocol &amp; PRISMA Screening</h4>
          </div>
          <span className="text-[11px] font-semibold bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full">
            {studyContext.scopeLabel}
          </span>
        </div>

        <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Active Research Question</span>
          <p className="text-xs font-semibold text-slate-900">
            {studyContext.researchQuestion || 'No research question defined yet.'}
          </p>
          <p className="text-[11px] text-slate-500">
            Active Registries: {activeSearchSources.join(', ')} • Domain: {searchOptions?.domain || 'all'}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
          {[
            { label: 'Identified (Search)', val: prisma.identified },
            { label: 'Other Methods (Library)', val: prisma.identifiedViaOther },
            { label: 'Deduplicated', val: prisma.deduplicated },
            { label: 'Screened', val: prisma.screened },
            { label: 'Included', val: prisma.included },
            { label: 'Excluded', val: prisma.excluded }
          ].map(s => (
            <div key={s.label} className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-lg text-center">
              <span className="text-[10px] font-semibold uppercase text-slate-400 block">{s.label}</span>
              <span className="text-base font-bold text-slate-900">{s.val}</span>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 bg-slate-50/70 border border-slate-200/80 rounded-xl space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
              Inclusion Criteria ({studyContext.inclusionCriteria.length})
            </span>
            {studyContext.inclusionCriteria.length > 0 ? (
              <ul className="list-disc pl-4 space-y-1 text-slate-600">
                {studyContext.inclusionCriteria.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
            ) : (
              <p className="text-slate-400 italic">None specified</p>
            )}
          </div>
          <div className="p-3.5 bg-slate-50/70 border border-slate-200/80 rounded-xl space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
              Exclusion Criteria ({studyContext.exclusionCriteria.length})
            </span>
            {studyContext.exclusionCriteria.length > 0 ? (
              <ul className="list-disc pl-4 space-y-1 text-slate-600">
                {studyContext.exclusionCriteria.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
            ) : (
              <p className="text-slate-400 italic">None specified</p>
            )}
          </div>
        </div>
      </div>

      {/* Full Study Analysis */}
      {workspacePapers.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-bold text-slate-900">Full Study Analysis (Staged Corpus)</h4>
          <SearchResultsAnalysis
            analysis={stagedAnalysis}
            summary=""
            isSummaryLoading={false}
            isAnalysisLoading={isAnalysisLoading}
            papers={workspacePapers}
            scopeLabel={`IRB Read-Only (${workspacePapers.length} works)`}
          />
        </div>
      )}

      {/* Staged Corpus & Provenance */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-slate-700" />
          <h4 className="text-sm font-bold text-slate-900">
            Staged Corpus &amp; Provenance ({workspacePapers.length})
          </h4>
        </div>
        {workspacePapers.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">No papers staged in the study yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {workspacePapers.map(p => (
              <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded">
                      {p.enrichmentSource || 'Registry'}
                    </span>
                    {p.registryStatus === 'verified' && (
                      <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                        ✓ Registry Verified
                      </span>
                    )}
                    {p.importSource && (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                        Imported: {p.importSource}{p.importOriginLabel ? ` (${p.importOriginLabel})` : ''}
                      </span>
                    )}
                    <span className="px-2 py-0.5 text-[10px] font-medium bg-indigo-50 text-indigo-700 rounded">
                      Abstract-derived
                    </span>
                    {p.doi && (
                      <span className="text-[10px] font-mono text-slate-500">DOI: {p.doi}</span>
                    )}
                    {p.isRetracted && (
                      <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-800 rounded">RETRACTED</span>
                    )}
                  </div>
                  <p className="text-xs font-semibold text-slate-900 truncate">{p.title}</p>
                  <p className="text-[11px] text-slate-500 truncate">{p.authors} ({p.year || 'n.d.'})</p>
                </div>
                {onSelectPaper && (
                  <button
                    type="button"
                    onClick={() => onSelectPaper(p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 shrink-0"
                  >
                    <span>Inspect</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* S3A AI & Human-Oversight Audit Trail */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">S3A AI &amp; Human-Oversight Audit Trail</h4>
            <p className="text-xs text-slate-500">
              Live trace log from the S3A WASM engine ({humanLogs.length} human, {aiLogs.length} AI events).
            </p>
          </div>
          <button
            type="button"
            onClick={loadS3ALogs}
            disabled={isLoadingLogs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLogs ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-2 max-h-60 overflow-y-auto">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <User className="w-3.5 h-3.5 text-slate-600" />
              <span>Human Oversight Events ({humanLogs.length})</span>
            </div>
            {humanLogs.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No human trace events recorded in this session.</p>
            ) : (
              humanLogs.slice(0, 20).map((ev, i) => (
                <div key={i} className="text-[11px] bg-white p-2 rounded-lg border border-slate-200/60">
                  <span className="font-semibold text-slate-800">{ev.verb_name || ev.verb || 'action'}</span>
                  {ev.object_name && <span className="text-slate-600"> — {ev.object_name}</span>}
                </div>
              ))
            )}
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-2 max-h-60 overflow-y-auto">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Bot className="w-3.5 h-3.5 text-indigo-600" />
              <span>AI Trace Events ({aiLogs.length})</span>
            </div>
            {aiLogs.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No AI trace events recorded in this session.</p>
            ) : (
              aiLogs.slice(0, 20).map((ev, i) => (
                <div key={i} className="text-[11px] bg-white p-2 rounded-lg border border-slate-200/60">
                  <span className="font-semibold text-indigo-700">{ev.agent || 'ai-agent'}</span>
                  {ev.object_name && <span className="text-slate-600"> — {ev.object_name}</span>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* IRB Sign-Off & Inspection Notes */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-emerald-600" />
          <h4 className="text-sm font-bold text-slate-900">IRB Sign-Off &amp; Inspection Notes</h4>
        </div>

        <form onSubmit={handleRecordIrbReview} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Inspection Status</label>
              <select
                value={irbStatus}
                onChange={(e) => setIrbStatus(e.target.value as IrbStatus)}
                className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 text-slate-800 font-medium"
              >
                <option value="Cleared — No Issues">Cleared — No Issues</option>
                <option value="Clarification Requested">Clarification Requested</option>
                <option value="Flagged">Flagged</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">Inspection Notes</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={irbNotes}
                  onChange={(e) => setIrbNotes(e.target.value)}
                  placeholder="Record IRB determination rationale, exemptions, or follow-up conditions..."
                  className="flex-1 text-xs px-3 py-2 border border-slate-200 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg shrink-0"
                >
                  Record IRB Sign-Off
                </button>
              </div>
            </div>
          </div>
        </form>

        {irbReviews.length === 0 ? (
          <p className="text-xs text-slate-400 italic">No IRB sign-offs recorded yet.</p>
        ) : (
          <div className="space-y-2">
            {irbReviews.map(r => (
              <div key={r.id} className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl flex items-start justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-slate-900">{r.reviewer}</span>
                    <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${
                      r.status === 'Cleared — No Issues'
                        ? 'bg-emerald-100 text-emerald-800'
                        : r.status === 'Clarification Requested'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}>
                      {r.status}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">{r.date}</span>
                  </div>
                  <p className="text-slate-600">{r.notes}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = irbReviews.filter(x => x.id !== r.id);
                    setIrbReviews(next);
                    try { localStorage.setItem(IRB_REVIEWS_KEY, JSON.stringify(next)); } catch {}
                  }}
                  className="text-slate-400 hover:text-rose-600 p-1"
                  aria-label="Delete IRB note"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
