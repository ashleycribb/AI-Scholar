import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Database,
  Check,
  Plus,
  Trash2,
  ArrowRight,
  Download,
  RefreshCw,
  FileCheck,
  Calendar,
  BookOpen,
  Quote,
  ShieldCheck,
  Edit3,
  MessageSquare,
  X
} from 'lucide-react';
import type {
  AdvancedSearchOptions,
  AnalysisResult,
  ResearchPaper,
  SummaryLength,
  SummaryStyle,
  UserSession
} from '../types';
import * as apiService from '../services/apiService';
import { SearchResultsAnalysis } from './SearchResultsAnalysis';

interface StudyResultsDashboardProps {
  role: 'pi' | 'committee';
  user?: UserSession | null;
  searchQuery: string;
  searchOptions?: AdvancedSearchOptions;
  searchResults: ResearchPaper[];
  workspacePapers: ResearchPaper[];
  isSearching?: boolean;
  searchAnalysis?: AnalysisResult | null;
  searchSummary?: string;
  isSearchAnalysisLoading?: boolean;
  isSearchSummaryLoading?: boolean;
  summaryLength?: SummaryLength;
  summaryStyle?: SummaryStyle;
  onRunSearch: (query: string, options: AdvancedSearchOptions) => void;
  onToggleWorkspacePaper: (paper: ResearchPaper) => void;
  onSelectPaper?: (paper: ResearchPaper) => void;
  onOpenSnapshotDialog?: () => void;
  onRetrySearchSynthesis?: () => void;
  onOpenCommitteeDecisions?: () => void;
}

export const StudyResultsDashboard: React.FC<StudyResultsDashboardProps> = ({
  role,
  user,
  searchQuery,
  searchOptions = {},
  searchResults,
  workspacePapers,
  isSearching = false,
  searchAnalysis = null,
  searchSummary = '',
  isSearchAnalysisLoading = false,
  isSearchSummaryLoading = false,
  summaryLength = 'medium',
  summaryStyle = 'paragraph',
  onRunSearch,
  onToggleWorkspacePaper,
  onSelectPaper,
  onOpenSnapshotDialog,
  onRetrySearchSynthesis,
  onOpenCommitteeDecisions
}) => {
  const [localQuery, setLocalQuery] = useState(searchQuery || '');
  const [domain, setDomain] = useState(searchOptions.domain || 'all');
  const [openAccessOnly, setOpenAccessOnly] = useState(Boolean(searchOptions.isOpenAccess));
  const [analyticsScope, setAnalyticsScope] = useState<'staged' | 'search'>('staged');

  // Shared Research Question & Inclusion Criteria (synced with ResearcherWorkspace localStorage)
  const [researchQuestion, setResearchQuestion] = useState<string>(() => {
    try {
      return localStorage.getItem('scholar_workspace_research_question') || searchQuery || '';
    } catch {
      return searchQuery || '';
    }
  });
  const [isEditingQuestion, setIsEditingQuestion] = useState(false);
  const [draftQuestion, setDraftQuestion] = useState(researchQuestion);

  const [inclusionCriteria, setInclusionCriteria] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('scholar_workspace_inclusion_criteria');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [
      'Peer-reviewed scholarly literature or recognized preprint repositories',
      'Published in target timeframe with full abstract available',
      'Direct topical relevance to core research inquiry'
    ];
  });
  const [newCriterion, setNewCriterion] = useState('');

  // Real Committee Review Notes (persisted in localStorage, zero demo placeholders)
  const [reviewNotes, setReviewNotes] = useState<Array<{
    id: string;
    author: string;
    date: string;
    tag: string;
    comment: string;
  }>>(() => {
    try {
      const raw = localStorage.getItem('scholar_workspace_review_notes');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [noteComment, setNoteComment] = useState('');
  const [noteTag, setNoteTag] = useState('Methodology Verification');

  useEffect(() => {
    if (searchQuery) setLocalQuery(searchQuery);
  }, [searchQuery]);

  // Dynamic Analysis & Synthesis for Staged Study Papers
  const [stagedAnalysis, setStagedAnalysis] = useState<AnalysisResult | null>(null);
  const [isStagedAnalysisLoading, setIsStagedAnalysisLoading] = useState(false);
  const [stagedSummary, setStagedSummary] = useState('');
  const [isStagedSummaryLoading, setIsStagedSummaryLoading] = useState(false);

  useEffect(() => {
    if (workspacePapers.length === 0) {
      setStagedAnalysis(null);
      setIsStagedAnalysisLoading(false);
      setStagedSummary('');
      return;
    }
    let cancelled = false;
    setIsStagedAnalysisLoading(true);
    apiService.analyzePapers(workspacePapers, domain)
      .then(res => { if (!cancelled) setStagedAnalysis(res); })
      .catch(() => { if (!cancelled) setStagedAnalysis(null); })
      .finally(() => { if (!cancelled) setIsStagedAnalysisLoading(false); });
    return () => { cancelled = true; };
  }, [workspacePapers, domain]);

  const handleGenerateStagedSynthesis = () => {
    if (workspacePapers.length === 0 || isStagedSummaryLoading) return;
    setIsStagedSummaryLoading(true);
    apiService.generateSummary(workspacePapers.slice(0, 10), summaryLength, summaryStyle)
      .then(setStagedSummary)
      .catch(() => setStagedSummary('Unable to generate synthesis for staged papers.'))
      .finally(() => setIsStagedSummaryLoading(false));
  };

  const stagedIds = useMemo(() => new Set(workspacePapers.map(p => p.id)), [workspacePapers]);

  const kpis = useMemo(() => {
    const total = workspacePapers.length;
    const years = workspacePapers.map(p => p.year).filter((y): y is number => typeof y === 'number' && y > 0);
    const minY = years.length > 0 ? Math.min(...years) : null;
    const maxY = years.length > 0 ? Math.max(...years) : null;
    const yearSpan = minY && maxY ? (minY === maxY ? `${minY}` : `${minY} – ${maxY}`) : '—';
    const oaCount = workspacePapers.filter(p => p.isOpenAccess).length;
    const doiCount = workspacePapers.filter(p => Boolean(p.doi?.trim())).length;
    const totalCitations = workspacePapers.reduce((s, p) => s + (p.citations || 0), 0);

    const dedupKeys = new Set<string>();
    searchResults.forEach(p => dedupKeys.add(p.doi?.trim().toLowerCase() || p.title.trim().toLowerCase()));
    const identified = searchResults.length;
    const deduplicated = identified > 0 ? dedupKeys.size : 0;
    const screened = identified > 0 ? deduplicated : total;
    const excluded = identified > 0 ? Math.max(0, deduplicated - total) : 0;

    return {
      total,
      yearSpan,
      oaPercent: total > 0 ? Math.round((oaCount / total) * 100) : 0,
      doiCount,
      totalCitations,
      identified,
      deduplicated,
      screened,
      excluded
    };
  }, [workspacePapers, searchResults]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!localQuery.trim()) return;
    onRunSearch(localQuery.trim(), {
      ...searchOptions,
      domain,
      isOpenAccess: openAccessOnly
    });
  };

  const handleSaveQuestion = () => {
    const next = draftQuestion.trim();
    setResearchQuestion(next);
    setIsEditingQuestion(false);
    try {
      if (next) localStorage.setItem('scholar_workspace_research_question', next);
      else localStorage.removeItem('scholar_workspace_research_question');
    } catch {}
  };

  const handleUpdateCriteria = (next: string[]) => {
    setInclusionCriteria(next);
    try {
      localStorage.setItem('scholar_workspace_inclusion_criteria', JSON.stringify(next));
    } catch {}
  };

  const handleAddCommitteeNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteComment.trim()) return;
    const authorName = user?.displayName || user?.name || user?.email || 'Committee Reviewer';
    const next = [
      {
        id: `rn-${Date.now()}`,
        author: authorName,
        date: new Date().toISOString().slice(0, 10),
        tag: noteTag,
        comment: noteComment.trim()
      },
      ...reviewNotes
    ];
    setReviewNotes(next);
    setNoteComment('');
    try {
      localStorage.setItem('scholar_workspace_review_notes', JSON.stringify(next));
    } catch {}
  };

  const canCompareSearch = searchResults.length > 0;
  const effectiveScope = analyticsScope === 'search' && canCompareSearch ? 'search' : 'staged';

  return (
    <div className="space-y-6">
      {/* 1. Embedded Literature Search Bar */}
      <form
        onSubmit={handleSubmitSearch}
        className="p-4 sm:p-5 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-3"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Search className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {role === 'pi' ? 'Study Literature Search & Staging' : 'Supplementary Verification Search'}
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            {role === 'pi'
              ? 'Query academic registries and stage papers directly into the active study.'
              : 'Run verification queries and inspect staged evidence without leaving Committee View.'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
              placeholder={role === 'pi' ? 'Search literature for this study...' : 'Run supplementary verification search...'}
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-slate-400 text-slate-900"
            />
          </div>

          <select
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className="text-xs px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 text-slate-700 font-medium"
          >
            <option value="all">All Domains</option>
            <option value="education">Education</option>
            <option value="computer_science">Computer Science</option>
            <option value="psychology">Psychology</option>
            <option value="medicine">Medicine &amp; Health</option>
            <option value="social_sciences">Social Sciences</option>
          </select>

          <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer select-none">
            <input
              type="checkbox"
              checked={openAccessOnly}
              onChange={(e) => setOpenAccessOnly(e.target.checked)}
              className="rounded border-slate-300 text-slate-900"
            />
            <span>Open Access</span>
          </label>

          <button
            type="submit"
            disabled={isSearching || !localQuery.trim()}
            className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
          >
            {isSearching ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>{isSearching ? 'Searching...' : 'Search'}</span>
          </button>
        </div>

        {/* Live Search Results Preview for Direct Staging */}
        {searchResults.length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span className="font-semibold text-slate-700">
                Search Results ({searchResults.length})
              </span>
              <span>Click Stage to include/exclude papers in the shared study</span>
            </div>
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200/80 rounded-xl bg-slate-50/40">
              {searchResults.slice(0, 20).map((paper) => {
                const isStaged = stagedIds.has(paper.id);
                return (
                  <div key={paper.id} className="p-3 flex items-start justify-between gap-3 hover:bg-white transition-colors">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => onSelectPaper?.(paper)}
                        className="text-left text-xs font-semibold text-slate-900 hover:text-indigo-600 line-clamp-1"
                      >
                        {paper.title}
                      </button>
                      <p className="text-[11px] text-slate-500 truncate">
                        {paper.authors} • {paper.year || 'n.d.'} {paper.journal ? `• ${paper.journal}` : ''} • {paper.citations || 0} cit.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onSelectPaper && (
                        <button
                          type="button"
                          onClick={() => onSelectPaper(paper)}
                          className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg bg-white"
                        >
                          Inspect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleWorkspacePaper(paper)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors ${
                          isStaged
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                        }`}
                      >
                        {isStaged ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                        <span>{isStaged ? 'Staged' : 'Stage'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </form>

      {/* 2. Empty State when no search results & no staged papers */}
      {workspacePapers.length === 0 && searchResults.length === 0 ? (
        <div className="p-10 bg-white border border-dashed border-slate-300 rounded-2xl text-center space-y-3">
          <Database className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="space-y-1 max-w-md mx-auto">
            <h4 className="text-sm font-bold text-slate-800">No Study Papers Staged Yet</h4>
            <p className="text-xs text-slate-500 leading-relaxed">
              Run a literature search above to identify candidate works and stage them into the shared study corpus.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* 3. Study KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Records Identified</span>
              <p className="text-2xl font-bold text-slate-900">{kpis.identified}</p>
              <span className="text-[11px] text-slate-500">From live search</span>
            </div>
            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Staged / Included</span>
              <p className="text-2xl font-bold text-emerald-700">{kpis.total}</p>
              <span className="text-[11px] text-slate-500">In study corpus</span>
            </div>
            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Calendar className="w-3 h-3" /> Year Span
              </span>
              <p className="text-2xl font-bold text-slate-900">{kpis.yearSpan}</p>
              <span className="text-[11px] text-slate-500">Staged works</span>
            </div>
            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <BookOpen className="w-3 h-3" /> OA &amp; DOI Rate
              </span>
              <p className="text-2xl font-bold text-slate-900">{kpis.oaPercent}%</p>
              <span className="text-[11px] text-slate-500">{kpis.doiCount}/{kpis.total} DOI-verified</span>
            </div>
            <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-2xs space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Quote className="w-3 h-3" /> Citations
              </span>
              <p className="text-2xl font-bold text-slate-900">{kpis.totalCitations.toLocaleString()}</p>
              <span className="text-[11px] text-slate-500">Aggregate impact</span>
            </div>
          </div>

          {/* 4. Screening & Protocol Progress */}
          <div className="p-5 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  PRISMA Screening &amp; Study Protocol
                </h4>
                <p className="text-xs text-slate-700 font-semibold mt-0.5">
                  {researchQuestion ? `"${researchQuestion}"` : (searchQuery ? `"${searchQuery}"` : 'Research question not yet specified')}
                </p>
              </div>
              {role === 'pi' && !isEditingQuestion && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftQuestion(researchQuestion);
                    setIsEditingQuestion(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 rounded-lg self-start"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>Edit Research Question</span>
                </button>
              )}
            </div>

            {role === 'pi' && isEditingQuestion && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={draftQuestion}
                  onChange={(e) => setDraftQuestion(e.target.value)}
                  placeholder="Enter study research question..."
                  className="flex-1 text-xs px-3 py-1.5 border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleSaveQuestion}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingQuestion(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* PRISMA Flow */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {[
                { label: 'Identified', val: kpis.identified },
                { label: 'Deduplicated', val: kpis.deduplicated },
                { label: 'Screened', val: kpis.screened },
                { label: 'Included', val: kpis.total },
                { label: 'Excluded', val: kpis.excluded }
              ].map((step) => (
                <div key={step.label} className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-lg text-center">
                  <span className="text-[10px] font-semibold uppercase text-slate-400 block">{step.label}</span>
                  <span className="text-base font-bold text-slate-900">{step.val}</span>
                </div>
              ))}
            </div>

            {/* Inclusion Criteria */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Active Inclusion Criteria ({inclusionCriteria.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {inclusionCriteria.map((c, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-full"
                  >
                    <span>{c}</span>
                    {role === 'pi' && (
                      <button
                        type="button"
                        onClick={() => handleUpdateCriteria(inclusionCriteria.filter((_, i) => i !== idx))}
                        className="hover:text-rose-600"
                        aria-label="Remove criterion"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {role === 'pi' && (
                <div className="flex items-center gap-2 pt-1 max-w-md">
                  <input
                    type="text"
                    value={newCriterion}
                    onChange={(e) => setNewCriterion(e.target.value)}
                    placeholder="Add inclusion criterion..."
                    className="flex-1 text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={!newCriterion.trim()}
                    onClick={() => {
                      if (!newCriterion.trim()) return;
                      handleUpdateCriteria([...inclusionCriteria, newCriterion.trim()]);
                      setNewCriterion('');
                    }}
                    className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 5. Study Analytics (SearchResultsAnalysis) */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">Study Analytics &amp; Verification</h4>
              {canCompareSearch && (
                <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200/80 self-start">
                  <button
                    type="button"
                    onClick={() => setAnalyticsScope('staged')}
                    className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all ${
                      effectiveScope === 'staged' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    Staged ({workspacePapers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnalyticsScope('search')}
                    className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all ${
                      effectiveScope === 'search' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    Search Results ({searchResults.length})
                  </button>
                </div>
              )}
            </div>

            {effectiveScope === 'staged' && workspacePapers.length === 0 ? (
              <div className="p-6 bg-white border border-dashed border-slate-300 rounded-xl text-center text-xs text-slate-500">
                Stage at least one paper from Search Results above to compute study analytics.
              </div>
            ) : (
              <SearchResultsAnalysis
                analysis={effectiveScope === 'search' ? searchAnalysis : stagedAnalysis}
                summary={effectiveScope === 'search' ? searchSummary : stagedSummary}
                isSummaryLoading={effectiveScope === 'search' ? isSearchSummaryLoading : isStagedSummaryLoading}
                isAnalysisLoading={effectiveScope === 'search' ? isSearchAnalysisLoading : isStagedAnalysisLoading}
                papers={effectiveScope === 'search' ? searchResults : workspacePapers}
                onRetrySynthesis={effectiveScope === 'search' ? onRetrySearchSynthesis : handleGenerateStagedSynthesis}
                scopeLabel={effectiveScope === 'staged' ? `Study Corpus (${workspacePapers.length})` : `Search Results (${searchResults.length})`}
              />
            )}
          </div>

          {/* 6. Included Papers & Role-Specific Actions */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Included Study Papers ({workspacePapers.length})
                </h4>
                <p className="text-xs text-slate-500">
                  {role === 'pi'
                    ? 'Manage staged papers, review synthesis, or export an .s3a snapshot.'
                    : 'Inspect evidence provenance, abstracts, and DOI status.'}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {role === 'pi' && onOpenSnapshotDialog && (
                  <button
                    type="button"
                    disabled={workspacePapers.length === 0}
                    onClick={onOpenSnapshotDialog}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export / Sync .s3a</span>
                  </button>
                )}
                {role === 'committee' && onOpenCommitteeDecisions && (
                  <button
                    type="button"
                    onClick={onOpenCommitteeDecisions}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-xl"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Record Signed Decision</span>
                  </button>
                )}
              </div>
            </div>

            {workspacePapers.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No papers staged in the study yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {workspacePapers.map((p) => (
                  <div key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded">
                          {p.enrichmentSource || 'Registry'}
                        </span>
                        {p.doi && (
                          <span className="px-2 py-0.5 text-[10px] font-mono bg-indigo-50 text-indigo-700 rounded">
                            DOI: {p.doi}
                          </span>
                        )}
                        {p.isOpenAccess && (
                          <span className="px-2 py-0.5 text-[10px] font-medium bg-emerald-50 text-emerald-700 rounded">
                            Open Access
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-900">{p.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {p.authors} ({p.year || 'n.d.'}) • {p.citations || 0} citations
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onSelectPaper && (
                        <button
                          type="button"
                          onClick={() => onSelectPaper(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                        >
                          <span>Inspect</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                      {role === 'pi' && (
                        <button
                          type="button"
                          onClick={() => onToggleWorkspacePaper(p)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                          title="Remove from study"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 7. Committee Review Notes (Committee View only, zero demo placeholders) */}
          {role === 'committee' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-amber-600" />
                <h4 className="text-sm font-bold text-slate-900">Committee Review Notes ({reviewNotes.length})</h4>
              </div>
              <form onSubmit={handleAddCommitteeNote} className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={noteTag}
                    onChange={(e) => setNoteTag(e.target.value)}
                    className="text-xs px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 text-slate-700"
                  >
                    <option value="Methodology Verification">Methodology Verification</option>
                    <option value="PRISMA Audit">PRISMA Audit</option>
                    <option value="Evidence Gap">Evidence Gap</option>
                    <option value="Approved for Defense">Approved for Defense</option>
                  </select>
                  <input
                    type="text"
                    value={noteComment}
                    onChange={(e) => setNoteComment(e.target.value)}
                    placeholder="Record committee observation or verification note..."
                    className="flex-1 text-xs px-3 py-2 border border-slate-200 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={!noteComment.trim()}
                    className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg disabled:opacity-40 shrink-0"
                  >
                    Add Note
                  </button>
                </div>
              </form>
              {reviewNotes.length === 0 ? (
                <p className="text-xs text-slate-400 italic">No committee review notes recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {reviewNotes.map(n => (
                    <div key={n.id} className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">{n.author} • <span className="text-indigo-700">{n.tag}</span></span>
                        <span className="text-[11px] font-mono text-slate-400">{n.date}</span>
                      </div>
                      <p className="text-slate-600">{n.comment}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
