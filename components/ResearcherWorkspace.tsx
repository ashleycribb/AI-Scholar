import React, { useState, useMemo, useEffect, useRef } from 'react';
import { 
    Layers, 
    Table, 
    FileText, 
    ShieldCheck, 
    GitCommit, 
    Download, 
    Trash2, 
    ExternalLink, 
    Search, 
    Filter, 
    Plus, 
    Check, 
    Quote, 
    Database, 
    ArrowRight,
    SlidersHorizontal,
    Sparkles,
    CheckCircle2,
    Clock,
    FileCheck,
    Cpu,
    ArrowUpRight,
    BookOpen,
    MessageSquare,
    PenTool,
    Compass,
    Send,
    Copy,
    FileDown,
    ListChecks,
    FolderGit2,
    Zap,
    FileSpreadsheet,
    Users,
    Award,
    FileCode,
    BarChart3,
    Hash,
    Edit3,
    Tag,
    Link2,
    X,
    RefreshCw
} from 'lucide-react';
import type { AnalysisResult, ModelDefinition, ResearchPaper, SummaryLength, SummaryStyle } from '../types';
import * as apiService from '../services/apiService';
import type { ExtractedStructuredClaim } from '../services/geminiService';
import { checkS3ALrsHealth } from '../services/s3aBridgeService';
import { isLiveLabHandoffAvailable } from '../services/s3aLiveLabHandoff';
import { emitStatement } from '../services/s3aWasmService';
import { recordAgentStatement, generateSessionUuid } from '../services/lrsService';
import { trackExplorerPrompt, trackExplorerAiResponse } from '../services/explorerTrackingService';
import { SourceCheckBadge } from './SourceCheckBadge';
import { SearchResultsAnalysis } from './SearchResultsAnalysis';
import { FormattedReport } from './FormattedReport';
import { FrequentlyCitedPanel } from './FrequentlyCitedPanel';
import { NoteSaveStatus, saveNoteLocally, type NoteSaveState } from './NoteSaveStatus';
import { loadWorkspace, noteIdForProject } from '../services/localWorkspaceLog';
import { LibraryBridgePanel } from './LibraryBridgePanel';

export type WorkspaceTab = 'overview' | 'papers' | 'analytics' | 'frequently-cited' | 'evidence' | 'notes' | 'ai-assistant' | 'bridge' | 'snapshots';
export type EvidenceSubTab = 'matrix' | 'claims' | 'pdf_claims' | 'collaboration' | 'protocol';

interface ResearcherWorkspaceProps {
    papers: ResearchPaper[];
    onRemovePaper: (paper: ResearchPaper) => void;
    onSelectPaper: (paper: ResearchPaper) => void;
    onAddPaper?: (paper: ResearchPaper) => void;
    onOpenSnapshotDialog: () => void;
    onNavigateToSearch: () => void;
    onNavigateToResults?: () => void;
    searchQuery?: string;
    activeSearchSources?: string[];
    onCitePaper?: (paper: ResearchPaper) => void;
    projectName?: string;
    searchResults?: ResearchPaper[];
    searchAnalysis?: AnalysisResult | null;
    searchSummary?: string;
    isSearchAnalysisLoading?: boolean;
    isSearchSummaryLoading?: boolean;
    summaryLength?: SummaryLength;
    summaryStyle?: SummaryStyle;
    selectedDomain?: string;
    onRetrySearchSynthesis?: () => void;
    model?: ModelDefinition;
    activeTab?: WorkspaceTab;
    onTabChange?: (tab: WorkspaceTab) => void;
}

export const ResearcherWorkspace: React.FC<ResearcherWorkspaceProps> = ({
    papers,
    onRemovePaper,
    onSelectPaper,
    onAddPaper,
    onOpenSnapshotDialog,
    onNavigateToSearch,
    onNavigateToResults,
    searchQuery = '',
    activeSearchSources = ['OpenAlex', 'Semantic Scholar', 'Crossref'],
    onCitePaper,
    projectName = 'Literature Review',
    searchResults = [],
    searchAnalysis = null,
    searchSummary = '',
    isSearchAnalysisLoading = false,
    isSearchSummaryLoading = false,
    summaryLength = 'medium',
    summaryStyle = 'paragraph',
    selectedDomain,
    onRetrySearchSynthesis,
    model,
    activeTab: controlledActiveTab,
    onTabChange
}) => {
    const [internalActiveTab, setInternalActiveTab] = useState<WorkspaceTab>('overview');
    const activeTab = controlledActiveTab ?? internalActiveTab;
    const setActiveTab = (tab: WorkspaceTab) => {
        setInternalActiveTab(tab);
        onTabChange?.(tab);
    };
    const [analyticsScope, setAnalyticsScope] = useState<'staged' | 'search'>('staged');
    const [evidenceSubTab, setEvidenceSubTab] = useState<EvidenceSubTab>('matrix');
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedStudyFilter, setSelectedStudyFilter] = useState<string>('all');

    // Dynamic analysis & synthesis for staged workspace papers
    const [stagedAnalysis, setStagedAnalysis] = useState<AnalysisResult | null>(null);
    const [isStagedAnalysisLoading, setIsStagedAnalysisLoading] = useState(false);
    const [stagedSummary, setStagedSummary] = useState('');
    const [isStagedSummaryLoading, setIsStagedSummaryLoading] = useState(false);
    const [summarizedSignature, setSummarizedSignature] = useState('');

    const stagedPaperSignature = useMemo(
        () => `${papers.map(p => p.id).join('|')}::${summaryLength}::${summaryStyle}`,
        [papers, summaryLength, summaryStyle]
    );

    useEffect(() => {
        if (papers.length === 0) {
            setStagedAnalysis(null);
            setIsStagedAnalysisLoading(false);
            setStagedSummary('');
            setSummarizedSignature('');
            return;
        }
        let cancelled = false;
        setIsStagedAnalysisLoading(true);
        apiService.analyzePapers(papers, selectedDomain)
            .then(res => {
                if (!cancelled) setStagedAnalysis(res);
            })
            .catch(() => {
                if (!cancelled) setStagedAnalysis(null);
            })
            .finally(() => {
                if (!cancelled) setIsStagedAnalysisLoading(false);
            });
        return () => { cancelled = true; };
    }, [papers, selectedDomain]);

    const handleGenerateStagedSynthesis = React.useCallback(() => {
        if (papers.length === 0) return;
        setIsStagedSummaryLoading(true);
        setSummarizedSignature(stagedPaperSignature);
        apiService.generateSummary(papers.slice(0, 10), summaryLength, summaryStyle)
            .then(setStagedSummary)
            .catch(err => {
                console.error('Failed to synthesize staged papers:', err);
                setStagedSummary('Failed to generate synthesis for staged papers.');
            })
            .finally(() => setIsStagedSummaryLoading(false));
    }, [papers, stagedPaperSignature, summaryLength, summaryStyle]);

    useEffect(() => {
        if (
            activeTab === 'analytics' &&
            analyticsScope === 'staged' &&
            papers.length > 0 &&
            stagedPaperSignature !== summarizedSignature &&
            !isStagedSummaryLoading
        ) {
            handleGenerateStagedSynthesis();
        }
    }, [activeTab, analyticsScope, papers.length, stagedPaperSignature, summarizedSignature, isStagedSummaryLoading, handleGenerateStagedSynthesis]);
    
    // S3A LRS Server health status via /api/xapi/about -> https://34.74.163.88.sslip.io/xapi/about
    const liveLabAvailable = isLiveLabHandoffAvailable();
    const [isS3AOnline, setIsS3AOnline] = useState<boolean>(false);
    useEffect(() => {
        let mounted = true;
        checkS3ALrsHealth().then(({ online }) => {
            if (mounted) setIsS3AOnline(online);
        }).catch(() => {
            if (mounted) setIsS3AOnline(false);
        });
        return () => { mounted = false; };
    }, []);

    // Editable Research Question / Review Scope (persisted in localStorage)
    const [researchQuestion, setResearchQuestion] = useState<string>(() => {
        try {
            const saved = localStorage.getItem('scholar_workspace_research_question');
            if (saved && saved.trim()) return saved;
        } catch {}
        return searchQuery || '';
    });
    const [reviewScopeLabel, setReviewScopeLabel] = useState<string>(() => {
        try {
            const saved = localStorage.getItem('scholar_workspace_scope_label');
            if (saved && saved.trim()) return saved;
        } catch {}
        return projectName || 'Literature Review';
    });
    const [isEditingScope, setIsEditingScope] = useState(false);
    const [draftQuestion, setDraftQuestion] = useState(researchQuestion);
    const [draftScopeLabel, setDraftScopeLabel] = useState(reviewScopeLabel);
    const [hasCustomQuestion, setHasCustomQuestion] = useState<boolean>(() => {
        try {
            return Boolean(localStorage.getItem('scholar_workspace_research_question'));
        } catch {
            return false;
        }
    });

    useEffect(() => {
        if (searchQuery && !hasCustomQuestion) {
            setResearchQuestion(searchQuery);
            setDraftQuestion(searchQuery);
        }
    }, [searchQuery, hasCustomQuestion]);

    const handleSaveResearchScope = () => {
        const nextQ = draftQuestion.trim();
        const nextLabel = draftScopeLabel.trim() || 'Literature Review';
        setResearchQuestion(nextQ);
        setReviewScopeLabel(nextLabel);
        setHasCustomQuestion(Boolean(nextQ));
        setIsEditingScope(false);
        try {
            if (nextQ) localStorage.setItem('scholar_workspace_research_question', nextQ);
            else localStorage.removeItem('scholar_workspace_research_question');
            localStorage.setItem('scholar_workspace_scope_label', nextLabel);
        } catch {}
    };

    // Multi-Note Workspace State
    interface WorkspaceNote {
        id: string;
        title: string;
        content: string;
        tags: string[];
        linkedPaperIds: string[];
        updatedAt: string;
    }

    const NOTES_STORAGE_KEY = 'scholar_workspace_multi_notes_v1';
    const [notesList, setNotesList] = useState<WorkspaceNote[]>(() => {
        try {
            const raw = localStorage.getItem(NOTES_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
        } catch {}
        return [
            {
                id: 'note-default',
                title: searchQuery ? `Synthesis: ${searchQuery.slice(0, 48)}` : 'Literature Synthesis Notes',
                content: searchQuery
                    ? `# ${searchQuery}\n\n## Key Observations\n- \n`
                    : '# Literature Synthesis Notes\n\n## Key Observations\n- \n',
                tags: ['Synthesis'],
                linkedPaperIds: [],
                updatedAt: new Date().toISOString()
            }
        ];
    });
    const [activeNoteId, setActiveNoteId] = useState<string>(() => notesList[0]?.id || 'note-default');
    const [newTagInput, setNewTagInput] = useState('');
    const [notesFilter, setNotesFilter] = useState('');
    const [noteToast, setNoteToast] = useState<string | null>(null);
    const [addedNoteKey, setAddedNoteKey] = useState<string | null>(null);
    const [notesCopied, setNotesCopied] = useState(false);

    const activeNote = useMemo(
        () => notesList.find(n => n.id === activeNoteId) || notesList[0],
        [notesList, activeNoteId]
    );
    const researchNotes = activeNote?.content || '';

    useEffect(() => {
        try {
            localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notesList));
        } catch {}
    }, [notesList]);

    const updateActiveNote = (patch: Partial<WorkspaceNote>) => {
        if (!activeNote) return;
        setNotesList(prev =>
            prev.map(n =>
                n.id === activeNote.id
                    ? { ...n, ...patch, updatedAt: new Date().toISOString() }
                    : n
            )
        );
    };

    const handleCreateNote = () => {
        const id = `note-${Date.now()}`;
        const newNote: WorkspaceNote = {
            id,
            title: `Untitled Note ${notesList.length + 1}`,
            content: '',
            tags: [],
            linkedPaperIds: [],
            updatedAt: new Date().toISOString()
        };
        setNotesList(prev => [newNote, ...prev]);
        setActiveNoteId(id);
    };

    const handleDeleteNote = (id: string) => {
        setNotesList(prev => {
            const remaining = prev.filter(n => n.id !== id);
            if (remaining.length === 0) {
                const fallback: WorkspaceNote = {
                    id: `note-${Date.now()}`,
                    title: 'Literature Synthesis Notes',
                    content: '',
                    tags: [],
                    linkedPaperIds: [],
                    updatedAt: new Date().toISOString()
                };
                setActiveNoteId(fallback.id);
                return [fallback];
            }
            if (activeNoteId === id) {
                setActiveNoteId(remaining[0].id);
            }
            return remaining;
        });
    };

    const appendToNotesWithFeedback = (snippet: string, paperId?: string, feedbackKey?: string) => {
        if (!activeNote) return;
        const cleanSnippet = snippet.trim();
        setNotesList(prev =>
            prev.map(n => {
                if (n.id !== activeNote.id) return n;
                const nextContent = n.content ? `${n.content.trimEnd()}\n\n${cleanSnippet}` : cleanSnippet;
                const nextLinked = paperId && !n.linkedPaperIds.includes(paperId)
                    ? [...n.linkedPaperIds, paperId]
                    : n.linkedPaperIds;
                return { ...n, content: nextContent, linkedPaperIds: nextLinked, updatedAt: new Date().toISOString() };
            })
        );
        notesEditedRef.current = true;
        if (feedbackKey) {
            setAddedNoteKey(feedbackKey);
            setTimeout(() => setAddedNoteKey(prev => (prev === feedbackKey ? null : prev)), 2000);
        }
        setNoteToast(`Added to "${activeNote.title}"`);
        setTimeout(() => setNoteToast(prev => (prev?.startsWith('Added to') ? null : prev)), 2500);
    };

    // Legacy localWorkspaceLog sync for compatibility
    const noteId = noteIdForProject(reviewScopeLabel);
    const notesEditedRef = useRef<boolean>(false);
    const [isNotePersisted, setIsNotePersisted] = useState<boolean>(false);
    const [lastSavedNotesText, setLastSavedNotesText] = useState<string | null>(null);
    const [noteSaveState, setNoteSaveState] = useState<NoteSaveState>('idle');
    const savedLabelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        let mounted = true;
        loadWorkspace()
            .then(ws => {
                const note = ws.notes[noteId];
                if (!mounted || !note) return;
                setIsNotePersisted(true);
                setLastSavedNotesText(note.text);
            })
            .catch(() => {});
        return () => {
            mounted = false;
            if (savedLabelTimerRef.current) clearTimeout(savedLabelTimerRef.current);
        };
    }, [noteId]);

    const handleSaveResearchNotes = async (manual = false) => {
        if (!manual && !isNotePersisted && !researchNotes.trim()) return;
        const wasPersisted = isNotePersisted;
        setNoteSaveState('saving');
        const result = await saveNoteLocally({
            noteId,
            text: researchNotes,
            exists: wasPersisted,
            lastSavedText: lastSavedNotesText,
        });
        if (result.state === 'error') {
            setNoteSaveState('error');
            return;
        }
        if (result.state === 'unchanged') {
            setNoteSaveState('idle');
            return;
        }
        setIsNotePersisted(true);
        setLastSavedNotesText(result.record.text);
        setNoteSaveState('saved');
        if (savedLabelTimerRef.current) clearTimeout(savedLabelTimerRef.current);
        savedLabelTimerRef.current = setTimeout(() => setNoteSaveState(s => (s === 'saved' ? 'idle' : s)), 2500);

        await emitStatement(wasPersisted ? 'edited' : 'created', {
            id: `urn:notes:${encodeURIComponent(reviewScopeLabel || 'research-notes')}`,
            name: `Research Notes: ${activeNote?.title || reviewScopeLabel}`,
            type: 'research-notes'
        }, wasPersisted
            ? { actor: 'human', noteLength: result.record.text.length }
            : { actor: 'human', noteLength: result.record.text.length, first_saved: true }
        ).catch(() => {});
    };

    // AI Assistant state (Scholar Explorer Assistant)
    const [assistantMessages, setAssistantMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; citations?: string[] }>>([
        {
            role: 'assistant',
            text: `Welcome to your Research Workspace. I am your Scholar Explorer Assistant. I can help synthesize evidence, identify methodological limitations, or draft literature review summaries directly grounded in your ${papers.length} selected candidate ${papers.length === 1 ? 'work' : 'works'}. What would you like to explore?`
        }
    ]);
    const [assistantInput, setAssistantInput] = useState('');
    const [isAssistantResponding, setIsAssistantResponding] = useState(false);

    // Editable Inclusion / Exclusion criteria state (persisted in localStorage)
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
    const [exclusionCriteria, setExclusionCriteria] = useState<string[]>(() => {
        try {
            const raw = localStorage.getItem('scholar_workspace_exclusion_criteria');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) return parsed;
            }
        } catch {}
        return [
            'Retracted works or unverified editorial commentary',
            'Duplicate works with identical DOIs across multiple aggregators'
        ];
    });
    const [newInclusionInput, setNewInclusionInput] = useState('');
    const [newExclusionInput, setNewExclusionInput] = useState('');

    useEffect(() => {
        try { localStorage.setItem('scholar_workspace_inclusion_criteria', JSON.stringify(inclusionCriteria)); } catch {}
    }, [inclusionCriteria]);

    useEffect(() => {
        try { localStorage.setItem('scholar_workspace_exclusion_criteria', JSON.stringify(exclusionCriteria)); } catch {}
    }, [exclusionCriteria]);

    // Filtered papers based on workspace search term
    const filteredPapers = useMemo(() => {
        return papers.filter(p => {
            const matchesSearch = searchTerm.trim() === '' || 
                p.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                p.authors.toLowerCase().includes(searchTerm.toLowerCase()) ||
                (p.abstract && p.abstract.toLowerCase().includes(searchTerm.toLowerCase()));
            
            const matchesStudy = selectedStudyFilter === 'all' || 
                (p.enrichmentSource && p.enrichmentSource.toLowerCase().includes(selectedStudyFilter.toLowerCase()));

            return matchesSearch && matchesStudy;
        });
    }, [papers, searchTerm, selectedStudyFilter]);

    // Structured Claim Extraction (LLM-backed over staged paper abstracts)
    const [structuredClaims, setStructuredClaims] = useState<Array<ExtractedStructuredClaim & { id: string; paper: ResearchPaper }>>([]);
    const [isExtractingClaims, setIsExtractingClaims] = useState(false);
    const [claimsError, setClaimsError] = useState<string | null>(null);
    const [claimsSignature, setClaimsSignature] = useState('');

    const currentPapersSignature = useMemo(() => papers.map(p => p.id).join('|'), [papers]);

    const handleExtractClaims = React.useCallback(async () => {
        if (papers.length === 0) {
            setStructuredClaims([]);
            return;
        }
        setIsExtractingClaims(true);
        setClaimsError(null);
        try {
            const extracted = await apiService.extractStructuredClaims(papers, model);
            const paperMap = new Map(papers.map(p => [p.id, p]));
            const mapped = extracted
                .map((item, idx) => {
                    const paper = paperMap.get(item.paperId) || papers[idx];
                    if (!paper) return null;
                    return {
                        ...item,
                        id: `claim-${paper.id || idx}`,
                        paper
                    };
                })
                .filter((x): x is ExtractedStructuredClaim & { id: string; paper: ResearchPaper } => x !== null);
            setStructuredClaims(mapped);
            setClaimsSignature(currentPapersSignature);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to extract structured claims.';
            setClaimsError(msg);
        } finally {
            setIsExtractingClaims(false);
        }
    }, [papers, model, currentPapersSignature]);

    useEffect(() => {
        if (
            activeTab === 'evidence' &&
            evidenceSubTab === 'claims' &&
            papers.length > 0 &&
            claimsSignature !== currentPapersSignature &&
            !isExtractingClaims
        ) {
            handleExtractClaims();
        }
    }, [activeTab, evidenceSubTab, papers.length, claimsSignature, currentPapersSignature, isExtractingClaims, handleExtractClaims]);

    // Live PRISMA Flow Metrics derived from session
    const prismaMetrics = useMemo(() => {
        const identified = searchResults.length;
        const identifiedViaOther = papers.filter(p => Boolean(p.importSource)).length;
        const dedupKeys = new Set<string>();
        searchResults.forEach(p => {
            const key = p.doi?.trim().toLowerCase() || p.title.trim().toLowerCase();
            dedupKeys.add(key);
        });
        const deduplicated = identified > 0 ? dedupKeys.size : 0;
        const screened = identified > 0 ? deduplicated + identifiedViaOther : papers.length;
        const included = papers.length;
        const excluded = identified > 0 ? Math.max(0, deduplicated - Math.max(0, included - identifiedViaOther)) : 0;
        return { identified, identifiedViaOther, deduplicated, screened, included, excluded };
    }, [searchResults, papers]);

    // Metrics for the Overview tab
    const corpusMetrics = useMemo(() => {
        const total = papers.length;
        const openAccessCount = papers.filter(p => p.isOpenAccess).length;
        const totalCitations = papers.reduce((sum, p) => sum + (p.citations || 0), 0);
        const years = papers.map(p => p.year).filter((y): y is number => typeof y === 'number' && Number.isFinite(y) && y > 0);
        const minYear = years.length > 0 ? Math.min(...years) : null;
        const maxYear = years.length > 0 ? Math.max(...years) : null;
        const yearRange = minYear && maxYear
            ? (minYear === maxYear ? `${minYear}` : `${minYear} – ${maxYear}`)
            : (total === 0 ? '—' : 'No dates');

        const sourceSet = new Set<string>();
        papers.forEach(p => {
            if (p.enrichmentSource?.trim()) sourceSet.add(p.enrichmentSource.trim());
            if (p.isInDoaj) sourceSet.add('DOAJ');
        });

        return {
            total,
            openAccessCount,
            openAccessPercent: total > 0 ? Math.round((openAccessCount / total) * 100) : 0,
            totalCitations,
            yearRange,
            indexedSources: Array.from(sourceSet)
        };
    }, [papers]);

    const handleCopyNotes = () => {
        navigator.clipboard.writeText(researchNotes);
        setNotesCopied(true);
        setTimeout(() => setNotesCopied(false), 2000);
    };

    const handleDownloadNotes = () => {
        const title = activeNote?.title || reviewScopeLabel || 'research_notes';
        const header = `# ${title}\n${activeNote?.tags?.length ? `Tags: ${activeNote.tags.join(', ')}\n` : ''}\n`;
        const element = document.createElement('a');
        const file = new Blob([`${header}${researchNotes}`], { type: 'text/markdown' });
        element.href = URL.createObjectURL(file);
        element.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'research'}_notes.md`;
        document.body.appendChild(element);
        element.click();
        document.body.removeChild(element);
    };

    // CSV and Markdown Matrix Export for Academic Appendices
    const handleExportMatrixCSV = () => {
        if (papers.length === 0) return;
        const headers = ['Title', 'Authors', 'Year', 'Venue/Source', 'DOI', 'Citations', 'Core Findings / Abstract'];
        const escapeCsv = (str: string | number | undefined) => {
            if (str === undefined || str === null) return '""';
            const val = String(str).replace(/"/g, '""');
            return `"${val}"`;
        };

        const rows = papers.map(p => [
            escapeCsv(p.title),
            escapeCsv(p.authors),
            escapeCsv(p.year),
            escapeCsv(p.journal || p.enrichmentSource || 'Peer-Reviewed'),
            escapeCsv(p.doi || ''),
            escapeCsv(p.citations || 0),
            escapeCsv(p.abstract || '')
        ].join(','));

        const csvContent = [headers.join(','), ...rows].join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `evidence_matrix_${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(url);
    };

    const handleExportMatrixMarkdown = () => {
        if (papers.length === 0) return;
        const mdHeader = `| Paper & Authors | Year | Venue / Design | Core Evidence & Methodology | Citations | DOI |\n|:---|:---:|:---|:---|:---:|:---|`;
        const mdRows = papers.map(p => {
            const cleanTitle = (p.title || '').replace(/\|/g, '-');
            const authorEtAl = p.authors ? `${p.authors.split(',')[0]} et al.` : 'Unknown';
            const year = p.year || '—';
            const venue = (p.journal || p.enrichmentSource || 'Peer-Reviewed').replace(/\|/g, '-');
            const findings = (p.abstract ? p.abstract.substring(0, 140) + '...' : 'Empirical study').replace(/\|/g, '-').replace(/\n/g, ' ');
            const citations = p.citations !== undefined ? p.citations : '—';
            const doi = p.doi ? `[${p.doi}](https://doi.org/${p.doi})` : '—';
            return `| **${cleanTitle}** (${authorEtAl}) | ${year} | ${venue} | ${findings} | ${citations} | ${doi} |`;
        }).join('\n');

        const fullMd = `# Comparative Evidence Matrix\n\nGenerated via Scholar Explorer Research OS on ${new Date().toLocaleDateString()}.\n\n${mdHeader}\n${mdRows}\n`;
        const blob = new Blob([fullMd], { type: 'text/markdown;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `evidence_matrix_${new Date().toISOString().slice(0, 10)}.md`;
        link.click();
        URL.revokeObjectURL(url);
    };

    // Full-Text PDF Claim Extraction State
    const [selectedPdfPaperId, setSelectedPdfPaperId] = useState<string>(papers[0]?.id || '');
    useEffect(() => {
        if (papers.length > 0 && (!selectedPdfPaperId || !papers.some(p => p.id === selectedPdfPaperId))) {
            setSelectedPdfPaperId(papers[0].id);
        }
    }, [papers, selectedPdfPaperId]);

    const activePdfPaper = useMemo(() => {
        return papers.find(p => p.id === selectedPdfPaperId) || papers[0];
    }, [papers, selectedPdfPaperId]);

    // Optional Collaboration & Committee Sign-Off State (Solo mode by default, zero demo placeholders)
    const [isCollaborationEnabled, setIsCollaborationEnabled] = useState<boolean>(() => {
        try { return localStorage.getItem('scholar_workspace_collab_enabled') === 'true'; } catch { return false; }
    });
    const [committeeMembers, setCommitteeMembers] = useState<Array<{ id: string; name: string; role: string; institution: string; status: 'Approved' | 'Review In Progress' | 'Pending Signoff' }>>(() => {
        try {
            const raw = localStorage.getItem('scholar_workspace_committee_members');
            return raw ? JSON.parse(raw) : [];
        } catch { return []; }
    });
    const [reviewNotes, setReviewNotes] = useState<Array<{ id: string; author: string; role: string; date: string; comment: string; tag: string }>>(() => {
        try {
            const raw = localStorage.getItem('scholar_workspace_review_notes');
            return raw ? JSON.parse(raw) : [];
        } catch { return []; }
    });
    const [newMemberName, setNewMemberName] = useState('');
    const [newMemberRole, setNewMemberRole] = useState('Reviewer');
    const [newMemberInstitution, setNewMemberInstitution] = useState('');
    const [newMemberStatus, setNewMemberStatus] = useState<'Approved' | 'Review In Progress' | 'Pending Signoff'>('Pending Signoff');
    const [newReviewAuthor, setNewReviewAuthor] = useState('');
    const [newReviewComment, setNewReviewComment] = useState('');
    const [newReviewTag, setNewReviewTag] = useState('Methodology Feedback');

    useEffect(() => {
        try { localStorage.setItem('scholar_workspace_collab_enabled', String(isCollaborationEnabled)); } catch {}
    }, [isCollaborationEnabled]);

    useEffect(() => {
        try { localStorage.setItem('scholar_workspace_committee_members', JSON.stringify(committeeMembers)); } catch {}
    }, [committeeMembers]);

    useEffect(() => {
        try { localStorage.setItem('scholar_workspace_review_notes', JSON.stringify(reviewNotes)); } catch {}
    }, [reviewNotes]);

    const handleAddCommitteeMember = () => {
        if (!newMemberName.trim()) return;
        setCommitteeMembers(prev => [
            ...prev,
            {
                id: `cm-${Date.now()}`,
                name: newMemberName.trim(),
                role: newMemberRole.trim() || 'Reviewer',
                institution: newMemberInstitution.trim() || 'Independent',
                status: newMemberStatus
            }
        ]);
        setNewMemberName('');
        setNewMemberInstitution('');
    };

    const handleAddReviewNote = () => {
        if (!newReviewAuthor.trim() || !newReviewComment.trim()) return;
        setReviewNotes(prev => [
            {
                id: `rn-${Date.now()}`,
                author: newReviewAuthor.trim(),
                role: 'Reviewer',
                date: new Date().toISOString().slice(0, 10),
                comment: newReviewComment.trim(),
                tag: newReviewTag
            },
            ...prev
        ]);
        setNewReviewComment('');
    };

    const handleExportCommitteeReport = () => {
        const report = `# Research Committee Review & Audit Dossier
**Review Scope:** ${reviewScopeLabel}
**Date Generated:** ${new Date().toLocaleDateString()}

---

## 1. Committee Sign-Off Ledger
${committeeMembers.length > 0 ? committeeMembers.map(m => `- **${m.name}** (${m.role}, ${m.institution}): \`[${m.status}]\``).join('\n') : '_No committee sign-offs recorded._'}

---

## 2. Reviewer Logs & Methodological Sign-Offs
${reviewNotes.length > 0 ? reviewNotes.map(n => `### [${n.tag}] ${n.author} (${n.role}) — ${n.date}\n> "${n.comment}"\n`).join('\n') : '_No reviewer notes recorded._'}

---

## 3. Systematic Screening Audit
- **Core Research Inquiry:** ${searchQuery || 'General Topic Search'}
- **Total Selected Literature:** ${papers.length} Works
- **Corpus Accession Status:** Synchronized with Local Research Lab
`;
        const blob = new Blob([report], { type: 'text/markdown;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `committee_review_dossier_${new Date().toISOString().slice(0, 10)}.md`;
        link.click();
        URL.revokeObjectURL(url);
    };

    const handleSendAssistantMessage = async (customPrompt?: string) => {
        const promptToSend = (customPrompt || assistantInput).trim();
        if (!promptToSend || isAssistantResponding) return;

        const sessionUuid = generateSessionUuid('workspace-assistant');
        const modelId = model?.id || 'gemini-2.5-flash';
        const modelLabel = model?.name || modelId;

        // Emit xAPI statement for AI question asked (actor: human)
        emitStatement('asked', {
            id: `urn:ai:prompt:${Date.now()}`,
            name: `AI Question: "${promptToSend.slice(0, 80)}"`,
            type: 'ai-prompt'
        }, { actor: 'human', prompt: promptToSend, stagedCount: papers.length }).catch(() => {});

        const newMessages = [...assistantMessages, { role: 'user' as const, text: promptToSend }];
        setAssistantMessages(newMessages);
        setAssistantInput('');

        if (papers.length === 0) {
            setAssistantMessages(prev => [
                ...prev,
                {
                    role: 'assistant',
                    text: 'Your workspace currently has **0 staged papers**. Stage candidate works from Search Results so I can synthesize themes, compare study designs, and cite your selected literature.'
                }
            ]);
            return;
        }

        setIsAssistantResponding(true);
        let explorerPromptId = '';
        try {
            explorerPromptId = await trackExplorerPrompt(promptToSend, 'workspace-assistant', modelLabel);
        } catch {
            // Non-blocking telemetry
        }

        const getFirstAuthor = (p: ResearchPaper): string => {
            if (typeof p.authors === 'string' && p.authors.trim()) {
                return p.authors.split(',')[0].trim();
            }
            if (Array.isArray(p.authors) && p.authors.length > 0) {
                return String(p.authors[0]).trim();
            }
            if (p.authorList && p.authorList.length > 0) {
                return p.authorList[0].name.trim();
            }
            return 'Author';
        };

        try {
            const history = assistantMessages
                .slice(1)
                .map(m => ({
                    role: m.role === 'user' ? 'user' : 'model',
                    parts: [{ text: m.text }]
                }));

            const chat = apiService.createWorkspaceChatSession(papers, modelId, history);
            const groundedPrompt = [
                searchQuery ? `Active Research Inquiry: "${searchQuery}"` : null,
                `Staged Workspace Papers (${papers.length}):`,
                `User Request: ${promptToSend}`,
                '',
                'Instructions: Ground every claim strictly in the provided staged papers. Use clear Markdown headings, bullet lists, and bold emphasis where helpful, and include inline author-year citations (e.g., Smith et al., 2023) for referenced works.'
            ].filter(Boolean).join('\n');

            const response = await chat.sendMessage({ message: groundedPrompt });
            const responseText = response.text?.trim() || 'No response generated from the model.';

            const lowerResponse = responseText.toLowerCase();
            const matchedCitations = papers
                .filter(p => {
                    const lastName = getFirstAuthor(p).split(' ').pop()?.toLowerCase() || '';
                    const yearStr = p.year ? String(p.year) : '';
                    return (lastName.length > 2 && lowerResponse.includes(lastName))
                        || (yearStr && lowerResponse.includes(yearStr))
                        || lowerResponse.includes(p.title.slice(0, 24).toLowerCase());
                })
                .slice(0, 6)
                .map(p => `${getFirstAuthor(p)} (${p.year || 'n.d.'})`);

            const citationsList = matchedCitations.length > 0
                ? matchedCitations
                : papers.slice(0, 4).map(p => `${getFirstAuthor(p)} (${p.year || 'n.d.'})`);

            // Log real AI trace events (xAPI + LRS)
            emitStatement('ai-answered', {
                id: `urn:ai:response:${sessionUuid}`,
                name: `Workspace Assistant Response (${papers.length} works)`,
                type: 'ai-response'
            }, {
                actor: 'agent',
                agentSlug: 'workspace-assistant',
                model: modelLabel,
                stagedCount: papers.length,
                responsePreview: responseText.slice(0, 200)
            }).catch(() => {});

            recordAgentStatement(
                'Scholar Explorer Assistant',
                sessionUuid,
                '/ontologies/agent_traceability.owl#responded',
                'Generated Grounded Literature Synthesis',
                `urn:workspace:assistant:${sessionUuid}`,
                `Answered "${promptToSend.slice(0, 80)}" across ${papers.length} staged papers`,
                {
                    model: modelLabel,
                    paperCount: papers.length,
                    paperIds: papers.map(p => p.id),
                    responseLength: responseText.length
                }
            );

            if (explorerPromptId) {
                trackExplorerAiResponse({
                    promptedStatementId: explorerPromptId,
                    aiAnswerText: responseText,
                    agentSlug: 'workspace-assistant',
                    action: 'summarized',
                    sources: citationsList
                }).catch(() => {});
            }

            setAssistantMessages(prev => [
                ...prev,
                {
                    role: 'assistant',
                    text: responseText,
                    citations: citationsList
                }
            ]);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to reach AI assistant.';
            setAssistantMessages(prev => [
                ...prev,
                {
                    role: 'assistant',
                    text: `**Assistant Error**: ${msg}\n\nPlease check your API configuration or try again.`
                }
            ]);
        } finally {
            setIsAssistantResponding(false);
        }
    };

    return (
        <div id="researcher-workspace" className="space-y-6">
            {/* Floating Note Toast Confirmation */}
            {noteToast && (
                <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 bg-slate-900 text-white text-xs font-semibold rounded-xl shadow-lg border border-slate-700">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{noteToast}</span>
                    <button
                        type="button"
                        onClick={() => setActiveTab('notes')}
                        className="ml-1 underline text-indigo-300 hover:text-white"
                    >
                        Open Notes
                    </button>
                </div>
            )}

            {/* Top Workspace Header answering: What evidence supports my research? */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200/80 min-h-[68px]">
                <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                            Research Workspace
                        </h1>
                        <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
                            {papers.length} {papers.length === 1 ? 'Selected Work' : 'Selected Works'}
                        </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-500 font-normal">
                        What evidence supports my research? Evaluate, synthesize, and package your curated literature.
                    </p>
                </div>

                {/* Primary Continue in Local Lab Action */}
                <div className="flex items-center gap-2.5 shrink-0">
                    <button
                        type="button"
                        onClick={onOpenSnapshotDialog}
                        disabled={papers.length === 0}
                        className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs whitespace-nowrap ${
                            isS3AOnline 
                                ? 'bg-emerald-700 hover:bg-emerald-800 text-white' 
                                : 'bg-slate-900 hover:bg-slate-800 text-white'
                        }`}
                        title={papers.length === 0 ? "Stage at least one paper to export." : isS3AOnline ? "Local Lab online: stream session directly to scholar_live_lab.s3a" : "Package candidate works into a Discovery Snapshot to continue research locally"}
                    >
                        {isS3AOnline ? (
                            <>
                                <span className="relative flex h-2 w-2">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
                                </span>
                                <Zap className="w-3.5 h-3.5 text-emerald-200" />
                                <span>Sync to Local Lab</span>
                            </>
                        ) : (
                            <>
                                <Download className="w-4 h-4" />
                                <span>Continue in Local Lab</span>
                            </>
                        )}
                    </button>
                </div>
            </div>

            {/* Navigation Tabs (Overview, Papers, Analytics, Frequently Cited, Evidence, Notes, AI Assistant, Snapshots) */}
            <div className="flex items-center justify-between gap-2 overflow-x-auto border-b border-slate-200/80 pb-px min-h-[38px]">
                <nav className="flex items-center gap-1 sm:gap-1.5 shrink-0 whitespace-nowrap" role="tablist">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'overview'}
                        onClick={() => setActiveTab('overview')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'overview'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <Compass className="w-3.5 h-3.5" />
                        <span>Overview</span>
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'papers'}
                        onClick={() => setActiveTab('papers')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'papers'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>Papers</span>
                        {papers.length > 0 && (
                            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                                activeTab === 'papers' ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-700'
                            }`}>
                                {papers.length}
                            </span>
                        )}
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'analytics'}
                        onClick={() => setActiveTab('analytics')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'analytics'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Analytics</span>
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'frequently-cited'}
                        onClick={() => setActiveTab('frequently-cited')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'frequently-cited'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <Hash className="w-3.5 h-3.5" />
                        <span>Frequently Cited</span>
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'evidence'}
                        onClick={() => setActiveTab('evidence')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'evidence'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <Table className="w-3.5 h-3.5" />
                        <span>Evidence</span>
                        {papers.length > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-100 text-slate-600 font-medium">
                                Matrix & Claims
                            </span>
                        )}
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'notes'}
                        onClick={() => setActiveTab('notes')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'notes'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <PenTool className="w-3.5 h-3.5" />
                        <span>Notes</span>
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'ai-assistant'}
                        onClick={() => setActiveTab('ai-assistant')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'ai-assistant'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Research Assistant</span>
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'bridge'}
                        onClick={() => setActiveTab('bridge')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'bridge'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <FolderGit2 className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Bridge</span>
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'snapshots'}
                        onClick={() => setActiveTab('snapshots')}
                        className={`inline-flex items-center gap-2 px-3 py-2 text-xs rounded-t-lg border-b-2 transition-all ${
                            activeTab === 'snapshots'
                                ? 'border-slate-900 text-slate-900 font-semibold bg-white'
                                : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50 font-medium'
                        }`}
                    >
                        <Download className="w-3.5 h-3.5" />
                        <span>Snapshots</span>
                    </button>
                </nav>

                <div className="hidden lg:flex items-center gap-2 text-[11px] text-slate-500 font-normal pr-1 shrink-0 whitespace-nowrap">
                    {papers.length === 0 ? (
                        <>
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                            <span>S3A LRS Server: {isS3AOnline ? 'Online' : 'Offline'}</span>
                        </>
                    ) : isS3AOnline ? (
                        <>
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            <span className="text-emerald-700 font-medium">S3A LRS Server: Online</span>
                        </>
                    ) : (
                        <>
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                            <span>S3A LRS Server: Offline (.s3a export)</span>
                        </>
                    )}
                </div>
            </div>

            {/* TAB 1: OVERVIEW */}
            {activeTab === 'overview' && (
                <div className="space-y-6">
                    {/* Research Question Anchor Card */}
                    <div className="p-5 sm:p-6 bg-white border border-slate-200/80 rounded-2xl shadow-2xs space-y-3">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                                Research Question &amp; Review Scope
                            </span>
                            <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-slate-700 bg-slate-100 px-2.5 py-0.5 rounded-full">
                                    {reviewScopeLabel}
                                </span>
                                {!isEditingScope && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDraftQuestion(researchQuestion);
                                            setDraftScopeLabel(reviewScopeLabel);
                                            setIsEditingScope(true);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors"
                                    >
                                        <Edit3 className="w-3 h-3" />
                                        <span>Edit Scope</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {isEditingScope ? (
                            <div className="space-y-3 pt-1">
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <div className="sm:col-span-2">
                                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Research Question / Inquiry</label>
                                        <input
                                            type="text"
                                            value={draftQuestion}
                                            onChange={(e) => setDraftQuestion(e.target.value)}
                                            placeholder="e.g. How do LLM-assisted literature reviews affect researcher synthesis quality?"
                                            className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-500 text-slate-900"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Review Scope Label</label>
                                        <input
                                            type="text"
                                            value={draftScopeLabel}
                                            onChange={(e) => setDraftScopeLabel(e.target.value)}
                                            placeholder="e.g. Scoping Review"
                                            className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-500 text-slate-900"
                                        />
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={handleSaveResearchScope}
                                        className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors"
                                    >
                                        Save Scope
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setIsEditingScope(false)}
                                        className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 rounded-lg transition-colors"
                                    >
                                        Cancel
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <>
                                <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight leading-snug">
                                    {researchQuestion ? `"${researchQuestion}"` : 'Define your research question or review scope'}
                                </h2>
                                <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-3xl">
                                    {papers.length > 0
                                        ? `Synthesizing ${papers.length} staged ${papers.length === 1 ? 'work' : 'works'} against your review protocol, structured claims, and workspace notes.`
                                        : 'Stage candidate papers from Search Results to populate your evidence matrix, structured claims, and bibliometric analytics.'}
                                </p>
                            </>
                        )}
                    </div>

                    {/* Corpus Metrics Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                        <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-2xs space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Selected Works</span>
                            <p className="text-2xl font-bold text-slate-900">{corpusMetrics.total}</p>
                            <span className="text-[11px] text-slate-500">In current workspace</span>
                        </div>

                        <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-2xs space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Publication Years</span>
                            <p className="text-2xl font-bold text-slate-900">{corpusMetrics.yearRange}</p>
                            <span className="text-[11px] text-slate-500">Publication range</span>
                        </div>

                        <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-2xs space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Open Access</span>
                            <p className="text-2xl font-bold text-slate-900">{corpusMetrics.openAccessPercent}%</p>
                            <span className="text-[11px] text-slate-500">{corpusMetrics.openAccessCount} accessible full texts</span>
                        </div>

                        <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-2xs space-y-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Total Citations</span>
                            <p className="text-2xl font-bold text-slate-900">{corpusMetrics.totalCitations.toLocaleString()}</p>
                            <span className="text-[11px] text-slate-500">Corroboration impact</span>
                        </div>
                    </div>

                    {/* Quick Exploration Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div 
                            onClick={() => setActiveTab('analytics')}
                            className="p-4 bg-white border border-slate-200/80 hover:border-slate-300 rounded-xl transition-all shadow-2xs cursor-pointer group space-y-2"
                        >
                            <div className="flex items-center justify-between">
                                <span className="p-2 rounded-lg bg-indigo-50 text-indigo-700 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                                    <BarChart3 className="w-4 h-4" />
                                </span>
                                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900">Verification &amp; Analytics</h3>
                            <p className="text-xs text-slate-500 leading-relaxed">
                                Inspect synthesis, citation validity, thematic clusters, and bibliometrics for staged works.
                            </p>
                        </div>

                        <div 
                            onClick={() => setActiveTab('evidence')}
                            className="p-4 bg-white border border-slate-200/80 hover:border-slate-300 rounded-xl transition-all shadow-2xs cursor-pointer group space-y-2"
                        >
                            <div className="flex items-center justify-between">
                                <span className="p-2 rounded-lg bg-slate-100 text-slate-700 group-hover:bg-slate-900 group-hover:text-white transition-colors">
                                    <Table className="w-4 h-4" />
                                </span>
                                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900">Comparative Evidence</h3>
                            <p className="text-xs text-slate-500 leading-relaxed">
                                Contrast sample sizes, empirical methodologies, and findings in the matrix.
                            </p>
                        </div>

                        <div 
                            onClick={() => setActiveTab('ai-assistant')}
                            className="p-4 bg-white border border-slate-200/80 hover:border-slate-300 rounded-xl transition-all shadow-2xs cursor-pointer group space-y-2"
                        >
                            <div className="flex items-center justify-between">
                                <span className="p-2 rounded-lg bg-indigo-50 text-indigo-700 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                                    <Sparkles className="w-4 h-4" />
                                </span>
                                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900">Research Assistant</h3>
                            <p className="text-xs text-slate-500 leading-relaxed">
                                Query your selected corpus for synthesis, literature reviews, and research gaps.
                            </p>
                        </div>

                        <div 
                            onClick={() => setActiveTab('snapshots')}
                            className="p-4 bg-white border border-slate-200/80 hover:border-slate-300 rounded-xl transition-all shadow-2xs cursor-pointer group space-y-2"
                        >
                            <div className="flex items-center justify-between">
                                <span className="p-2 rounded-lg bg-emerald-50 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                                    <Download className="w-4 h-4" />
                                </span>
                                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900">Continue in Local Lab</h3>
                            <p className="text-xs text-slate-500 leading-relaxed">
                                Package your evidence base into an offline snapshot for confidential processing.
                            </p>
                        </div>
                    </div>

                    {/* Frequently Cited Co-citation Panel */}
                    <FrequentlyCitedPanel
                        selectedPapers={papers}
                        onSelectPaper={onAddPaper || onSelectPaper}
                        onViewPaperDetail={onSelectPaper}
                        topN={5}
                    />
                </div>
            )}

            {/* TAB: FREQUENTLY CITED */}
            {activeTab === 'frequently-cited' && (
                <div className="space-y-4">
                    <FrequentlyCitedPanel
                        selectedPapers={papers}
                        onSelectPaper={onAddPaper || onSelectPaper}
                        onViewPaperDetail={onSelectPaper}
                        topN={10}
                    />
                </div>
            )}

            {/* TAB 1B: ANALYTICS & VERIFICATION */}
            {activeTab === 'analytics' && (() => {
                const canCompareSearch = searchResults.length > 0;
                const effectiveScope = analyticsScope === 'search' && canCompareSearch ? 'search' : 'staged';
                const activeScopePapers = effectiveScope === 'search' ? searchResults : papers;
                const activeScopeAnalysis = effectiveScope === 'search' ? searchAnalysis : stagedAnalysis;
                const activeScopeSummary = effectiveScope === 'search' ? searchSummary : stagedSummary;
                const activeScopeAnalysisLoading = effectiveScope === 'search' ? isSearchAnalysisLoading : isStagedAnalysisLoading;
                const activeScopeSummaryLoading = effectiveScope === 'search' ? isSearchSummaryLoading : isStagedSummaryLoading;
                const activeRetrySynthesis = effectiveScope === 'search' ? onRetrySearchSynthesis : handleGenerateStagedSynthesis;

                return (
                    <div className="space-y-6">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
                            <div className="space-y-1">
                                <h3 className="text-lg font-bold tracking-tight text-slate-900">
                                    AI Verification &amp; Search Analytics
                                </h3>
                                <p className="text-xs text-slate-500 font-medium">
                                    {effectiveScope === 'staged'
                                        ? `Computed dynamically from ${papers.length} staged ${papers.length === 1 ? 'paper' : 'papers'} in your workspace.`
                                        : `Comparing against all ${searchResults.length} papers from the current search result set.`}
                                </p>
                            </div>

                            {canCompareSearch && (
                                <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200/80 self-start sm:self-auto">
                                    <button
                                        type="button"
                                        onClick={() => setAnalyticsScope('staged')}
                                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                                            effectiveScope === 'staged'
                                                ? 'bg-white text-slate-900 shadow-2xs'
                                                : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                    >
                                        Staged ({papers.length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setAnalyticsScope('search')}
                                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                                            effectiveScope === 'search'
                                                ? 'bg-white text-slate-900 shadow-2xs'
                                                : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                    >
                                        Search Results ({searchResults.length})
                                    </button>
                                </div>
                            )}
                        </div>

                        {activeScopePapers.length === 0 ? (
                            <div className="text-center py-16 px-6 bg-white border border-dashed border-slate-300 rounded-2xl space-y-4">
                                <BarChart3 className="w-11 h-11 text-slate-300 mx-auto" />
                                <div className="space-y-1 max-w-md mx-auto">
                                    <h4 className="text-base font-bold text-slate-800">No papers staged for analytics</h4>
                                    <p className="text-xs text-slate-500 leading-relaxed">
                                        Stage papers from Search Results into your workspace to compute Search Intelligence, Thematic Landscape clusters, citation validity, and Bibliometric Data.
                                    </p>
                                </div>
                                <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
                                    {onNavigateToResults ? (
                                        <button
                                            type="button"
                                            onClick={onNavigateToResults}
                                            className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 text-white hover:bg-slate-800 transition-colors"
                                        >
                                            Browse Search Results ({searchResults.length})
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={onNavigateToSearch}
                                            className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 text-white hover:bg-slate-800 transition-colors"
                                        >
                                            Go to Search
                                        </button>
                                    )}
                                    {canCompareSearch && (
                                        <button
                                            type="button"
                                            onClick={() => setAnalyticsScope('search')}
                                            className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
                                        >
                                            Inspect Full Search Results ({searchResults.length})
                                        </button>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <SearchResultsAnalysis
                                analysis={activeScopeAnalysis}
                                summary={activeScopeSummary}
                                isSummaryLoading={activeScopeSummaryLoading}
                                isAnalysisLoading={activeScopeAnalysisLoading}
                                papers={activeScopePapers}
                                onRetrySynthesis={activeRetrySynthesis}
                                scopeLabel={effectiveScope === 'staged' ? `Staged Workspace (${papers.length})` : `Search Results (${searchResults.length})`}
                            />
                        )}
                    </div>
                );
            })()}

            {/* TAB 2: PAPERS */}
            {activeTab === 'papers' && (
                <div className="space-y-4">
                    {/* Filter & Subheader Row */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
                        <div className="relative flex-1 max-w-sm">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                            <input
                                type="text"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                placeholder="Filter selected papers by author, title, abstract..."
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400 focus:bg-white transition-colors text-slate-900 placeholder:text-slate-400"
                            />
                        </div>

                        <div className="flex items-center gap-3 text-xs text-slate-500">
                            <span>Showing {filteredPapers.length} of {papers.length}</span>
                            <button
                                type="button"
                                onClick={() => setActiveTab('bridge')}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors"
                            >
                                <FolderGit2 className="w-3 h-3" />
                                <span>Library / Obsidian Bridge</span>
                            </button>
                        </div>
                    </div>

                    {/* Paper Cards List */}
                    {papers.length === 0 ? (
                        <div className="text-center py-16 px-4 bg-white border border-dashed border-slate-200 rounded-2xl space-y-3">
                            <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mx-auto">
                                <BookOpen className="w-5 h-5" />
                            </div>
                            <h3 className="text-sm font-semibold text-slate-800">
                                No Papers Selected in Workspace
                            </h3>
                            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                                Search for scholarly literature and save candidate works to your workspace to evaluate evidence.
                            </p>
                            <button
                                type="button"
                                onClick={onNavigateToSearch}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors mt-2 shadow-xs"
                            >
                                <Search className="w-3.5 h-3.5" />
                                <span>Search Literature</span>
                            </button>
                        </div>
                    ) : filteredPapers.length === 0 ? (
                        <div className="text-center py-10 bg-white border border-slate-200 rounded-xl text-xs text-slate-500">
                            No papers match "{searchTerm}".
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {filteredPapers.map((paper, idx) => (
                                <div 
                                    key={paper.id || idx}
                                    className="p-4 sm:p-5 bg-white border border-slate-200/80 hover:border-slate-300 rounded-xl transition-all shadow-2xs group flex flex-col sm:flex-row items-start justify-between gap-4"
                                >
                                    <div className="space-y-2 flex-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded border border-slate-200/60 uppercase tracking-tight">
                                                {paper.enrichmentSource || 'Peer-Reviewed'}
                                            </span>
                                            {paper.registryStatus === 'verified' && (
                                                <span
                                                    className="px-2 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-700 rounded border border-emerald-200"
                                                    title={`Verified via ${paper.registrySource || 'GCP Registry'}${paper.verifiedAt ? ` (${paper.verifiedAt})` : ''}`}
                                                >
                                                    ✓ Registry Verified
                                                </span>
                                            )}
                                            {paper.importSource && (
                                                <span
                                                    className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 rounded border border-amber-200"
                                                    title={paper.importOriginLabel ? `Imported from ${paper.importSource}: ${paper.importOriginLabel}` : `Imported from ${paper.importSource}`}
                                                >
                                                    {paper.importSource === 'obsidian' ? 'Obsidian Vault' : `Library: ${paper.importSource}`}
                                                </span>
                                            )}
                                            {paper.isOpenAccess && (
                                                <span className="px-2 py-0.5 text-[10px] font-medium bg-emerald-50 text-emerald-700 rounded border border-emerald-200/60">
                                                    Open Access
                                                </span>
                                            )}
                                            {paper.year && (
                                                <span className="text-xs font-medium text-slate-500">
                                                    {paper.year}
                                                </span>
                                            )}
                                            {paper.citations !== undefined && (
                                                <span className="text-[11px] text-slate-400 font-mono">
                                                    • {paper.citations} citations
                                                </span>
                                            )}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => onSelectPaper(paper)}
                                            className="text-left font-semibold text-sm sm:text-base text-slate-900 hover:text-indigo-600 transition-colors line-clamp-2 leading-snug group-hover:underline"
                                        >
                                            {paper.title}
                                        </button>

                                        <p className="text-xs text-slate-500 line-clamp-1">
                                            {paper.authors}
                                        </p>

                                        {paper.abstract && (
                                            <p className="text-xs text-slate-600 leading-relaxed line-clamp-2 pt-0.5">
                                                {paper.abstract}
                                            </p>
                                        )}

                                        {/* Source checks (DOI match, retraction status, reference check) */}
                                        <SourceCheckBadge paper={paper} />
                                    </div>

                                    {/* Action buttons */}
                                    <div className="flex items-center gap-1.5 self-end sm:self-start shrink-0 pt-1">
                                        <button
                                            type="button"
                                            onClick={() => onSelectPaper(paper)}
                                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200/80"
                                            title="View deep paper details"
                                        >
                                            View Details
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                const snippet = `> **${paper.title}** (${paper.authors || 'Unknown'}, ${paper.year || 'n.d.'})\n${paper.abstract ? paper.abstract.replace(/\s+/g, ' ').trim().slice(0, 280) + (paper.abstract.length > 280 ? '...' : '') : ''}`;
                                                appendToNotesWithFeedback(snippet, paper.id, `paper-${paper.id}`);
                                            }}
                                            className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors border ${
                                                addedNoteKey === `paper-${paper.id}`
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : 'text-indigo-700 hover:bg-indigo-50 border-indigo-200/80'
                                            }`}
                                            title="Add paper summary to active note"
                                        >
                                            {addedNoteKey === `paper-${paper.id}` ? '✓ Added to Notes' : '+ Add to Notes'}
                                        </button>

                                        {onCitePaper && (
                                            <button
                                                type="button"
                                                onClick={() => onCitePaper(paper)}
                                                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                                                title="Cite this paper"
                                            >
                                                <Quote className="w-4 h-4" />
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            onClick={() => onRemovePaper(paper)}
                                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                                            title="Remove from workspace"
                                            aria-label={`Remove ${paper.title} from workspace`}
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* TAB 3: EVIDENCE (Matrix, Claims, Protocol) */}
            {activeTab === 'evidence' && (
                <div className="space-y-4">
                    {/* Sub-view switcher */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setEvidenceSubTab('matrix')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                                    evidenceSubTab === 'matrix'
                                        ? 'bg-slate-900 text-white font-semibold'
                                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                }`}
                            >
                                Comparative Matrix
                            </button>
                            <button
                                type="button"
                                onClick={() => setEvidenceSubTab('claims')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                                    evidenceSubTab === 'claims'
                                        ? 'bg-slate-900 text-white font-semibold'
                                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                }`}
                            >
                                Extracted Claims ({structuredClaims.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setEvidenceSubTab('pdf_claims')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                                    evidenceSubTab === 'pdf_claims'
                                        ? 'bg-slate-900 text-white font-semibold'
                                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                }`}
                            >
                                PDF Claim Extraction
                            </button>
                            <button
                                type="button"
                                onClick={() => setEvidenceSubTab('protocol')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                                    evidenceSubTab === 'protocol'
                                        ? 'bg-slate-900 text-white font-semibold'
                                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                }`}
                            >
                                Review Protocol &amp; PRISMA
                            </button>
                            {isCollaborationEnabled && (
                                <button
                                    type="button"
                                    onClick={() => setEvidenceSubTab('collaboration')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                                        evidenceSubTab === 'collaboration'
                                            ? 'bg-slate-900 text-white font-semibold'
                                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                    }`}
                                >
                                    Committee Ledger &amp; Audit
                                </button>
                            )}
                        </div>

                        <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-600 cursor-pointer select-none px-2 py-1 rounded-lg hover:bg-slate-50">
                            <input
                                type="checkbox"
                                checked={isCollaborationEnabled}
                                onChange={(e) => {
                                    const next = e.target.checked;
                                    setIsCollaborationEnabled(next);
                                    if (!next && evidenceSubTab === 'collaboration') {
                                        setEvidenceSubTab('matrix');
                                    }
                                }}
                                className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                            />
                            <span>Collaboration Ledger</span>
                        </label>
                    </div>

                    {/* SUB-VIEW 1: COMPARATIVE MATRIX */}
                    {evidenceSubTab === 'matrix' && (
                        <div className="space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white border border-slate-200/80 rounded-xl">
                                <div className="space-y-1">
                                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                        <Table className="w-4 h-4 text-slate-700" />
                                        Comparative Evidence Matrix
                                    </h3>
                                    <p className="text-xs text-slate-500">
                                        Cross-study synthesis of methodology, sample size, primary findings, and citation corroboration.
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <button
                                        type="button"
                                        onClick={handleExportMatrixCSV}
                                        disabled={papers.length === 0}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 rounded-lg border border-slate-200 transition-colors"
                                        title="Export matrix as CSV table"
                                    >
                                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                                        <span>Export CSV</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleExportMatrixMarkdown}
                                        disabled={papers.length === 0}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 rounded-lg border border-slate-200 transition-colors"
                                        title="Export matrix as Markdown table for dissertation appendix"
                                    >
                                        <FileCode className="w-3.5 h-3.5 text-indigo-600" />
                                        <span>Export Markdown</span>
                                    </button>
                                </div>
                            </div>

                            {papers.length === 0 ? (
                                <div className="text-center py-12 bg-white border border-slate-200 rounded-xl text-xs text-slate-500">
                                    Add candidate papers to generate the Comparative Evidence Matrix.
                                </div>
                            ) : (
                                <div className="border border-slate-200/80 rounded-xl overflow-hidden bg-white shadow-2xs">
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-left text-xs divide-y divide-slate-200">
                                            <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                                                <tr>
                                                    <th scope="col" className="px-4 py-3 min-w-[220px]">Paper & Authors</th>
                                                    <th scope="col" className="px-4 py-3 min-w-[80px]">Year</th>
                                                    <th scope="col" className="px-4 py-3 min-w-[130px]">Source / Design</th>
                                                    <th scope="col" className="px-4 py-3 min-w-[280px]">Core Evidence & Methodology</th>
                                                    <th scope="col" className="px-4 py-3 min-w-[90px]">Citations</th>
                                                    <th scope="col" className="px-4 py-3 min-w-[90px] text-right">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100 bg-white">
                                                {papers.map((paper, idx) => (
                                                    <tr key={paper.id || idx} className="hover:bg-slate-50/60 transition-colors">
                                                        <td className="px-4 py-3.5">
                                                            <div className="space-y-1">
                                                                <button 
                                                                    type="button"
                                                                    onClick={() => onSelectPaper(paper)}
                                                                    className="font-medium text-slate-900 hover:text-indigo-600 hover:underline text-left block line-clamp-2"
                                                                >
                                                                    {paper.title}
                                                                </button>
                                                                <p className="text-[11px] text-slate-500 truncate">
                                                                    {paper.authors}
                                                                </p>
                                                            </div>
                                                        </td>
                                                        <td className="px-4 py-3.5 font-mono text-slate-600">
                                                            {paper.year || '—'}
                                                        </td>
                                                        <td className="px-4 py-3.5">
                                                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700">
                                                                {paper.enrichmentSource || 'Peer-Reviewed'}
                                                            </span>
                                                        </td>
                                                        <td className="px-4 py-3.5 text-slate-600 leading-relaxed">
                                                            <p className="line-clamp-2">
                                                                {paper.abstract ? paper.abstract.substring(0, 160) + '...' : 'Empirical study findings documented in repository.'}
                                                            </p>
                                                        </td>
                                                        <td className="px-4 py-3.5 font-mono text-slate-600">
                                                            {paper.citations !== undefined ? `${paper.citations} cit.` : 'Indexed'}
                                                        </td>
                                                        <td className="px-4 py-3.5 text-right">
                                                            <button
                                                                type="button"
                                                                onClick={() => onSelectPaper(paper)}
                                                                className="text-slate-600 hover:text-slate-900 font-medium inline-flex items-center gap-1 hover:underline"
                                                            >
                                                                <span>Inspect</span>
                                                                <ArrowUpRight className="w-3 h-3" />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* SUB-VIEW 2: EXTRACTED CLAIMS */}
                    {evidenceSubTab === 'claims' && (
                        <div className="space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white border border-slate-200/80 rounded-xl">
                                <div className="space-y-1">
                                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                        <FileCheck className="w-4 h-4 text-indigo-600" />
                                        Structured Claim Extraction
                                    </h3>
                                    <p className="text-xs text-slate-500">
                                        AI-extracted Claim, Method, Finding, and Limitation grounded in staged paper abstracts, with explicit provenance badges.
                                    </p>
                                </div>
                                {papers.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={handleExtractClaims}
                                        disabled={isExtractingClaims}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors shrink-0"
                                    >
                                        <RefreshCw className={`w-3.5 h-3.5 ${isExtractingClaims ? 'animate-spin' : ''}`} />
                                        <span>{isExtractingClaims ? 'Extracting...' : 'Re-extract Claims'}</span>
                                    </button>
                                )}
                            </div>

                            {papers.length === 0 ? (
                                <div className="text-center py-12 bg-white border border-slate-200 rounded-xl text-xs text-slate-500">
                                    Stage papers in your workspace to extract structured claims, methods, findings, and limitations.
                                </div>
                            ) : isExtractingClaims ? (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {[1, 2].map(i => (
                                        <div key={i} className="p-5 bg-white border border-slate-200 rounded-xl animate-pulse space-y-3">
                                            <div className="h-4 bg-slate-100 rounded w-1/3" />
                                            <div className="h-4 bg-slate-100 rounded w-full" />
                                            <div className="h-3 bg-slate-100 rounded w-5/6" />
                                            <div className="h-3 bg-slate-100 rounded w-4/6" />
                                        </div>
                                    ))}
                                </div>
                            ) : claimsError ? (
                                <div className="p-5 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-4">
                                    <div className="text-xs text-rose-800">
                                        <span className="font-semibold">Extraction failed: </span>{claimsError}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleExtractClaims}
                                        className="px-3 py-1.5 text-xs font-semibold bg-white text-rose-800 border border-rose-300 rounded-lg hover:bg-rose-100 shrink-0"
                                    >
                                        Retry
                                    </button>
                                </div>
                            ) : structuredClaims.length === 0 ? (
                                <div className="text-center py-12 bg-white border border-slate-200 rounded-xl space-y-3">
                                    <p className="text-xs text-slate-500">No structured claims extracted yet for the current staged papers.</p>
                                    <button
                                        type="button"
                                        onClick={handleExtractClaims}
                                        className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                                    >
                                        Extract Structured Claims
                                    </button>
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {structuredClaims.map((item) => (
                                        <div 
                                            key={item.id}
                                            className="p-5 bg-white border border-slate-200/80 rounded-xl space-y-3 hover:border-slate-300 transition-all shadow-2xs flex flex-col justify-between"
                                        >
                                            <div className="space-y-2.5">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                                                        item.provenance === 'Full-text PDF'
                                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                            : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                                    }`}>
                                                        {item.provenance}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            const snippet = `### Claim (${item.paper.year || 'n.d.'}): ${item.paper.title.trim()}\n- **Claim:** ${item.claim.trim()}\n- **Method:** ${item.method.trim()}\n- **Finding:** ${item.finding.trim()}\n- **Limitation:** ${item.limitation.trim()}\n- **Provenance:** ${item.provenance}`;
                                                            appendToNotesWithFeedback(snippet, item.paper.id, item.id);
                                                        }}
                                                        className={`text-xs font-semibold transition-colors ${
                                                            addedNoteKey === item.id ? 'text-emerald-700' : 'text-indigo-600 hover:text-indigo-900'
                                                        }`}
                                                    >
                                                        {addedNoteKey === item.id ? '✓ Added to Notes' : '+ Add to Notes'}
                                                    </button>
                                                </div>

                                                <div className="space-y-1.5 text-xs">
                                                    <p className="font-semibold text-slate-900 leading-snug">
                                                        {item.claim}
                                                    </p>
                                                    <p className="text-slate-600">
                                                        <span className="font-semibold text-slate-700">Method: </span>{item.method}
                                                    </p>
                                                    <p className="text-slate-600">
                                                        <span className="font-semibold text-slate-700">Finding: </span>{item.finding}
                                                    </p>
                                                    <p className="text-slate-500">
                                                        <span className="font-semibold text-slate-700">Limitation: </span>{item.limitation}
                                                    </p>
                                                </div>
                                            </div>

                                            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                                                <span className="text-[11px] text-slate-400 truncate max-w-[220px]" title={item.paper.title}>
                                                    Source: {item.paper.title}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => onSelectPaper(item.paper)}
                                                    className="text-slate-700 hover:text-slate-900 font-medium inline-flex items-center gap-1 shrink-0"
                                                >
                                                    <span>View Paper</span>
                                                    <ArrowRight className="w-3 h-3" />
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* SUB-VIEW 3: REVIEW PROTOCOL & PRISMA */}
                    {evidenceSubTab === 'protocol' && (
                        <div className="space-y-5">
                            <div className="p-4 bg-white border border-slate-200/80 rounded-xl space-y-1">
                                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                    <FileText className="w-4 h-4 text-slate-700" />
                                    Systematic Review Protocol &amp; PRISMA Flow
                                </h3>
                                <p className="text-xs text-slate-500">
                                    Editable inclusion/exclusion criteria and live screening counts derived from your current session.
                                </p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="p-5 bg-white border border-slate-200/80 rounded-xl space-y-3">
                                    <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                        Inclusion Criteria ({inclusionCriteria.length})
                                    </h4>
                                    <ul className="space-y-2">
                                        {inclusionCriteria.map((c, i) => (
                                            <li key={i} className="text-xs text-slate-700 flex items-start justify-between gap-2 group">
                                                <div className="flex items-start gap-2">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                                                    <span>{c}</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setInclusionCriteria(prev => prev.filter((_, idx) => idx !== i))}
                                                    className="text-slate-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                                                    aria-label="Remove inclusion criterion"
                                                >
                                                    <X className="w-3.5 h-3.5" />
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                    <form
                                        onSubmit={(e) => {
                                            e.preventDefault();
                                            if (!newInclusionInput.trim()) return;
                                            setInclusionCriteria(prev => [...prev, newInclusionInput.trim()]);
                                            setNewInclusionInput('');
                                        }}
                                        className="flex items-center gap-2 pt-2 border-t border-slate-100"
                                    >
                                        <input
                                            type="text"
                                            value={newInclusionInput}
                                            onChange={(e) => setNewInclusionInput(e.target.value)}
                                            placeholder="Add inclusion criterion..."
                                            className="flex-1 text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                                        />
                                        <button
                                            type="submit"
                                            disabled={!newInclusionInput.trim()}
                                            className="px-2.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40"
                                        >
                                            Add
                                        </button>
                                    </form>
                                </div>

                                <div className="p-5 bg-white border border-slate-200/80 rounded-xl space-y-3">
                                    <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                                        <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
                                        Exclusion Criteria ({exclusionCriteria.length})
                                    </h4>
                                    <ul className="space-y-2">
                                        {exclusionCriteria.map((c, i) => (
                                            <li key={i} className="text-xs text-slate-700 flex items-start justify-between gap-2 group">
                                                <div className="flex items-start gap-2">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 mt-1.5 shrink-0" />
                                                    <span>{c}</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setExclusionCriteria(prev => prev.filter((_, idx) => idx !== i))}
                                                    className="text-slate-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                                                    aria-label="Remove exclusion criterion"
                                                >
                                                    <X className="w-3.5 h-3.5" />
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                    <form
                                        onSubmit={(e) => {
                                            e.preventDefault();
                                            if (!newExclusionInput.trim()) return;
                                            setExclusionCriteria(prev => [...prev, newExclusionInput.trim()]);
                                            setNewExclusionInput('');
                                        }}
                                        className="flex items-center gap-2 pt-2 border-t border-slate-100"
                                    >
                                        <input
                                            type="text"
                                            value={newExclusionInput}
                                            onChange={(e) => setNewExclusionInput(e.target.value)}
                                            placeholder="Add exclusion criterion..."
                                            className="flex-1 text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                                        />
                                        <button
                                            type="submit"
                                            disabled={!newExclusionInput.trim()}
                                            className="px-2.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40"
                                        >
                                            Add
                                        </button>
                                    </form>
                                </div>
                            </div>

                            <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                                        Live PRISMA Screening Flow Metrics
                                    </span>
                                    <span className="text-[11px] text-slate-500 truncate max-w-sm">
                                        Query: {researchQuestion || searchQuery || 'No active search query'}
                                    </span>
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                                    <div className="p-3 bg-white border border-slate-200/80 rounded-lg">
                                        <span className="text-[10px] text-slate-400 font-medium uppercase">Records Identified</span>
                                        <p className="text-lg font-bold text-slate-900 mt-0.5">{prismaMetrics.identified}</p>
                                        <span className="text-[10px] text-slate-500">From search results</span>
                                    </div>
                                    <div className="p-3 bg-white border border-slate-200/80 rounded-lg">
                                        <span className="text-[10px] text-slate-400 font-medium uppercase">Other Methods</span>
                                        <p className="text-lg font-bold text-indigo-700 mt-0.5">{prismaMetrics.identifiedViaOther}</p>
                                        <span className="text-[10px] text-slate-500">Reference Library / Vault</span>
                                    </div>
                                    <div className="p-3 bg-white border border-slate-200/80 rounded-lg">
                                        <span className="text-[10px] text-slate-400 font-medium uppercase">Deduplicated</span>
                                        <p className="text-lg font-bold text-slate-900 mt-0.5">{prismaMetrics.deduplicated}</p>
                                        <span className="text-[10px] text-slate-500">Unique DOI / Title</span>
                                    </div>
                                    <div className="p-3 bg-white border border-slate-200/80 rounded-lg">
                                        <span className="text-[10px] text-slate-400 font-medium uppercase">Screened</span>
                                        <p className="text-lg font-bold text-slate-900 mt-0.5">{prismaMetrics.screened}</p>
                                        <span className="text-[10px] text-slate-500">Title &amp; abstract</span>
                                    </div>
                                    <div className="p-3 bg-white border border-slate-200/80 rounded-lg">
                                        <span className="text-[10px] text-slate-400 font-medium uppercase">Staged / Included</span>
                                        <p className="text-lg font-bold text-emerald-700 mt-0.5">{prismaMetrics.included}</p>
                                        <span className="text-[10px] text-slate-500">In workspace</span>
                                    </div>
                                    <div className="p-3 bg-white border border-slate-200/80 rounded-lg">
                                        <span className="text-[10px] text-slate-400 font-medium uppercase">Excluded</span>
                                        <p className="text-lg font-bold text-slate-700 mt-0.5">{prismaMetrics.excluded}</p>
                                        <span className="text-[10px] text-slate-500">Not staged</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* SUB-VIEW 4: FULL-TEXT PDF CLAIM EXTRACTION */}
                    {evidenceSubTab === 'pdf_claims' && (
                        <div className="space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white border border-slate-200/80 rounded-xl">
                                <div className="space-y-1">
                                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                        <BookOpen className="w-4 h-4 text-indigo-600" />
                                        Full-Text PDF Claim Extraction
                                    </h3>
                                    <p className="text-xs text-slate-500">
                                        PDF-only extraction is disabled until a full-text PDF is attached and parsed in your Local Lab. Use Extracted Claims for abstract-derived synthesis.
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setEvidenceSubTab('claims')}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-200 transition-colors"
                                    >
                                        <span>Use Abstract-Derived Claims</span>
                                        <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                    {activePdfPaper && (activePdfPaper.pdfURL || activePdfPaper.openAccessPdfUrl || activePdfPaper.sourceURL) && (
                                        <a
                                            href={activePdfPaper.pdfURL || activePdfPaper.openAccessPdfUrl || activePdfPaper.sourceURL}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 transition-colors"
                                        >
                                            <span>Open Source PDF</span>
                                            <ArrowUpRight className="w-3.5 h-3.5" />
                                        </a>
                                    )}
                                </div>
                            </div>

                            {papers.length === 0 ? (
                                <div className="text-center py-12 bg-white border border-slate-200 rounded-xl text-xs text-slate-500">
                                    Stage papers in your workspace to inspect PDF availability.
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                                        {papers.map((p) => {
                                            const isSelected = p.id === (activePdfPaper?.id || papers[0].id);
                                            const hasPdfLink = Boolean(p.pdfURL || p.openAccessPdfUrl);
                                            return (
                                                <button
                                                    key={p.id}
                                                    type="button"
                                                    onClick={() => setSelectedPdfPaperId(p.id)}
                                                    className={`px-3 py-2 rounded-lg text-xs font-medium border text-left shrink-0 max-w-[280px] truncate transition-all ${
                                                        isSelected
                                                            ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                                                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                                    }`}
                                                    title={p.title}
                                                >
                                                    <span className="block font-semibold truncate">{p.title}</span>
                                                    <span className={`text-[10px] block ${isSelected ? 'text-slate-300' : 'text-slate-400'}`}>
                                                        {hasPdfLink ? 'PDF link available (unparsed)' : 'No PDF attached'}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {activePdfPaper && (
                                        <div className="p-6 bg-slate-50 border border-dashed border-slate-300 rounded-xl text-center space-y-3">
                                            <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                                            <div className="space-y-1 max-w-lg mx-auto">
                                                <h4 className="text-sm font-semibold text-slate-800">
                                                    {activePdfPaper.pdfURL || activePdfPaper.openAccessPdfUrl
                                                        ? 'PDF Full-Text Not Yet Parsed'
                                                        : 'No PDF Attached to This Paper'}
                                                </h4>
                                                <p className="text-xs text-slate-500 leading-relaxed">
                                                    {activePdfPaper.pdfURL || activePdfPaper.openAccessPdfUrl
                                                        ? 'A remote PDF URL is linked, but full-text PDF parsing is disabled in browser-only mode. Open the PDF directly or extract structured claims from the abstract.'
                                                        : 'This record does not include an attached or open-access PDF. Switch to Extracted Claims to synthesize structured Claim, Method, Finding, and Limitation from its abstract.'}
                                                </p>
                                            </div>
                                            <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                                                <button
                                                    type="button"
                                                    disabled
                                                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-200 text-slate-500 cursor-not-allowed"
                                                    title="Attach and parse a PDF in Local Lab to enable full-text extraction"
                                                >
                                                    Extract PDF Claims (Requires Parsed PDF)
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setEvidenceSubTab('claims')}
                                                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors"
                                                >
                                                    Go to Extracted Claims
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {/* SUB-VIEW 5: MULTI-RESEARCHER COLLABORATION & COMMITTEE LEDGER */}
                    {evidenceSubTab === 'collaboration' && isCollaborationEnabled && (
                        <div className="space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white border border-slate-200/80 rounded-xl">
                                <div className="space-y-1">
                                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                        <Users className="w-4 h-4 text-slate-700" />
                                        Committee &amp; Co-Reviewer Sign-Off Ledger
                                    </h3>
                                    <p className="text-xs text-slate-500">
                                        Record real co-reviewer sign-offs, methodology audit feedback, and review decisions.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={handleExportCommitteeReport}
                                    disabled={committeeMembers.length === 0 && reviewNotes.length === 0}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 rounded-lg border border-slate-200 transition-colors shrink-0"
                                >
                                    <FileDown className="w-3.5 h-3.5 text-slate-600" />
                                    <span>Export Dossier (.md)</span>
                                </button>
                            </div>

                            {/* Committee Members Table + Add Form */}
                            <div className="border border-slate-200/80 rounded-xl overflow-hidden bg-white shadow-2xs">
                                <div className="p-3.5 bg-slate-50 border-b border-slate-200 font-semibold text-xs text-slate-700 flex items-center gap-2">
                                    <Award className="w-4 h-4 text-indigo-600" />
                                    <span>Reviewers &amp; Sign-Off Status ({committeeMembers.length})</span>
                                </div>
                                {committeeMembers.length === 0 ? (
                                    <div className="p-6 text-center text-xs text-slate-500">
                                        No reviewers added yet. Add a co-reviewer or advisor below to track sign-offs.
                                    </div>
                                ) : (
                                    <div className="divide-y divide-slate-100">
                                        {committeeMembers.map((member) => (
                                            <div key={member.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/50">
                                                <div>
                                                    <span className="text-xs font-semibold text-slate-900">{member.name}</span>
                                                    <span className="text-slate-400 text-xs mx-1.5">•</span>
                                                    <span className="text-xs text-slate-500">{member.role}</span>
                                                    <span className="text-slate-400 text-xs mx-1.5">•</span>
                                                    <span className="text-[11px] text-slate-400">{member.institution}</span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <select
                                                        value={member.status}
                                                        onChange={(e) => {
                                                            const nextStatus = e.target.value as 'Approved' | 'Review In Progress' | 'Pending Signoff';
                                                            setCommitteeMembers(prev => prev.map(m => m.id === member.id ? { ...m, status: nextStatus } : m));
                                                        }}
                                                        className="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-slate-200 bg-white text-slate-700"
                                                    >
                                                        <option value="Pending Signoff">Pending Signoff</option>
                                                        <option value="Review In Progress">Review In Progress</option>
                                                        <option value="Approved">Approved</option>
                                                    </select>
                                                    <button
                                                        type="button"
                                                        onClick={() => setCommitteeMembers(prev => prev.filter(m => m.id !== member.id))}
                                                        className="text-slate-400 hover:text-rose-600 p-1"
                                                        aria-label={`Remove ${member.name}`}
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div className="p-3.5 bg-slate-50/60 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-2">
                                    <input
                                        type="text"
                                        value={newMemberName}
                                        onChange={(e) => setNewMemberName(e.target.value)}
                                        placeholder="Reviewer name"
                                        className="text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                                    />
                                    <input
                                        type="text"
                                        value={newMemberRole}
                                        onChange={(e) => setNewMemberRole(e.target.value)}
                                        placeholder="Role (e.g. Advisor)"
                                        className="text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                                    />
                                    <input
                                        type="text"
                                        value={newMemberInstitution}
                                        onChange={(e) => setNewMemberInstitution(e.target.value)}
                                        placeholder="Institution"
                                        className="text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                                    />
                                    <button
                                        type="button"
                                        onClick={handleAddCommitteeMember}
                                        disabled={!newMemberName.trim()}
                                        className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40"
                                    >
                                        + Add Reviewer
                                    </button>
                                </div>
                            </div>

                            {/* Add Review Note Form */}
                            <div className="p-4 bg-white border border-slate-200/80 rounded-xl space-y-3">
                                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                                    <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
                                    Log Advisor or Reviewer Audit Feedback
                                </h4>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Reviewer Name</label>
                                        <input
                                            type="text"
                                            value={newReviewAuthor}
                                            onChange={(e) => setNewReviewAuthor(e.target.value)}
                                            placeholder="e.g. Dr. Young Baek"
                                            className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[11px] font-medium text-slate-600 block mb-1">Feedback Tag</label>
                                        <select
                                            value={newReviewTag}
                                            onChange={(e) => setNewReviewTag(e.target.value)}
                                            className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400 bg-white"
                                        >
                                            <option value="Methodology Signoff">Methodology Signoff</option>
                                            <option value="PRISMA Audit">PRISMA Audit</option>
                                            <option value="Sample Size Review">Sample Size Review</option>
                                            <option value="Literature Gap Note">Literature Gap Note</option>
                                            <option value="Defense Ready">Defense Ready</option>
                                        </select>
                                    </div>
                                </div>
                                <div>
                                    <label className="text-[11px] font-medium text-slate-600 block mb-1">Reviewer Comment / Guidance</label>
                                    <textarea
                                        value={newReviewComment}
                                        onChange={(e) => setNewReviewComment(e.target.value)}
                                        placeholder="Record committee directives, empirical clarifications, or methodology approval comments..."
                                        rows={2}
                                        className="w-full text-xs p-3 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400 resize-none font-sans"
                                    />
                                </div>
                                <div className="flex justify-end">
                                    <button
                                        type="button"
                                        onClick={handleAddReviewNote}
                                        disabled={!newReviewAuthor.trim() || !newReviewComment.trim()}
                                        className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors"
                                    >
                                        Record in Committee Ledger
                                    </button>
                                </div>
                            </div>

                            {/* Review Logs */}
                            <div className="space-y-2.5">
                                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                                    Audit Trail &amp; Reviewer Notes ({reviewNotes.length})
                                </h4>
                                {reviewNotes.length === 0 ? (
                                    <div className="p-6 bg-white border border-dashed border-slate-300 rounded-xl text-center text-xs text-slate-500">
                                        No review notes recorded yet.
                                    </div>
                                ) : (
                                    reviewNotes.map((note) => (
                                        <div key={note.id} className="p-3.5 bg-white border border-slate-200/80 rounded-xl space-y-1.5">
                                            <div className="flex items-center justify-between text-xs">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-semibold text-slate-900">{note.author}</span>
                                                    <span className="text-[10px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded font-medium">
                                                        {note.tag}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-[11px] font-mono text-slate-400">{note.date}</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setReviewNotes(prev => prev.filter(n => n.id !== note.id))}
                                                        className="text-slate-400 hover:text-rose-600"
                                                        aria-label="Delete review note"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                </div>
                                            </div>
                                            <p className="text-xs text-slate-600 leading-relaxed font-serif">
                                                "{note.comment}"
                                            </p>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* TAB 4: NOTES (Multi-Note Workspace) */}
            {activeTab === 'notes' && activeNote && (
                <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white border border-slate-200/80 rounded-xl">
                        <div className="space-y-1">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <PenTool className="w-4 h-4 text-slate-700" />
                                Multi-Note Research Workspace ({notesList.length})
                            </h3>
                            <p className="text-xs text-slate-500">
                                Create, tag, and link synthesis notes directly to staged papers in your workspace.
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={handleCreateNote}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                            >
                                <Plus className="w-3.5 h-3.5" />
                                <span>New Note</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleCopyNotes}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors"
                            >
                                {notesCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                                <span>{notesCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                            <NoteSaveStatus
                                state={noteSaveState}
                                exists={isNotePersisted}
                                onSave={() => handleSaveResearchNotes(true)}
                                onRetry={() => handleSaveResearchNotes(true)}
                            />
                            <button
                                type="button"
                                onClick={handleDownloadNotes}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors"
                            >
                                <FileDown className="w-3.5 h-3.5 text-slate-500" />
                                <span>Export .md</span>
                            </button>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                        {/* Notes List Sidebar */}
                        <div className="lg:col-span-1 bg-white border border-slate-200/80 rounded-xl p-3 space-y-2.5 h-fit">
                            <input
                                type="text"
                                value={notesFilter}
                                onChange={(e) => setNotesFilter(e.target.value)}
                                placeholder="Filter notes or tags..."
                                className="w-full text-xs px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                            />
                            <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
                                {notesList
                                    .filter(n => {
                                        if (!notesFilter.trim()) return true;
                                        const q = notesFilter.toLowerCase();
                                        return n.title.toLowerCase().includes(q)
                                            || n.tags.some(t => t.toLowerCase().includes(q));
                                    })
                                    .map(note => {
                                        const isActive = note.id === activeNote.id;
                                        return (
                                            <div
                                                key={note.id}
                                                onClick={() => setActiveNoteId(note.id)}
                                                className={`p-2.5 rounded-lg border cursor-pointer transition-all group ${
                                                    isActive
                                                        ? 'bg-slate-900 text-white border-slate-900'
                                                        : 'bg-slate-50/70 text-slate-800 border-slate-200/70 hover:bg-slate-100'
                                                }`}
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <p className="text-xs font-semibold truncate">{note.title || 'Untitled Note'}</p>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleDeleteNote(note.id);
                                                        }}
                                                        className={`p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity ${
                                                            isActive ? 'text-slate-300 hover:text-white' : 'text-slate-400 hover:text-rose-600'
                                                        }`}
                                                        aria-label={`Delete ${note.title}`}
                                                    >
                                                        <Trash2 className="w-3 h-3" />
                                                    </button>
                                                </div>
                                                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                                    <span className={`text-[10px] ${isActive ? 'text-slate-300' : 'text-slate-400'}`}>
                                                        {note.linkedPaperIds.length} linked
                                                    </span>
                                                    {note.tags.slice(0, 2).map(t => (
                                                        <span
                                                            key={t}
                                                            className={`text-[9px] px-1.5 py-0.2 rounded ${
                                                                isActive ? 'bg-slate-700 text-slate-200' : 'bg-white border border-slate-200 text-slate-600'
                                                            }`}
                                                        >
                                                            {t}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        );
                                    })}
                            </div>
                        </div>

                        {/* Active Note Editor */}
                        <div className="lg:col-span-3 bg-white border border-slate-200/80 rounded-xl p-4 shadow-2xs space-y-3">
                            <input
                                type="text"
                                value={activeNote.title}
                                onChange={(e) => updateActiveNote({ title: e.target.value })}
                                placeholder="Note title..."
                                className="w-full text-sm font-bold text-slate-900 px-3 py-2 bg-slate-50/70 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400 focus:bg-white"
                            />

                            {/* Tags Row */}
                            <div className="flex flex-wrap items-center gap-1.5">
                                <Tag className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
                                {activeNote.tags.map(tag => (
                                    <span
                                        key={tag}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-full"
                                    >
                                        <span>{tag}</span>
                                        <button
                                            type="button"
                                            onClick={() => updateActiveNote({ tags: activeNote.tags.filter(t => t !== tag) })}
                                            className="hover:text-indigo-950"
                                            aria-label={`Remove tag ${tag}`}
                                        >
                                            <X className="w-3 h-3" />
                                        </button>
                                    </span>
                                ))}
                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        const t = newTagInput.trim();
                                        if (!t || activeNote.tags.includes(t)) return;
                                        updateActiveNote({ tags: [...activeNote.tags, t] });
                                        setNewTagInput('');
                                    }}
                                    className="inline-flex items-center gap-1"
                                >
                                    <input
                                        type="text"
                                        value={newTagInput}
                                        onChange={(e) => setNewTagInput(e.target.value)}
                                        placeholder="+ Add tag"
                                        className="text-[11px] px-2 py-0.5 w-24 border border-dashed border-slate-300 rounded-full focus:outline-none focus:border-slate-500"
                                    />
                                </form>
                            </div>

                            {/* Linked Staged Papers */}
                            {papers.length > 0 && (
                                <div className="p-2.5 bg-slate-50/70 border border-slate-200/70 rounded-lg space-y-1.5">
                                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                        <Link2 className="w-3 h-3" />
                                        <span>Link Staged Papers ({activeNote.linkedPaperIds.length} linked)</span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                        {papers.map(p => {
                                            const isLinked = activeNote.linkedPaperIds.includes(p.id);
                                            return (
                                                <button
                                                    key={p.id}
                                                    type="button"
                                                    onClick={() => {
                                                        const nextIds = isLinked
                                                            ? activeNote.linkedPaperIds.filter(id => id !== p.id)
                                                            : [...activeNote.linkedPaperIds, p.id];
                                                        updateActiveNote({ linkedPaperIds: nextIds });
                                                    }}
                                                    className={`text-[11px] px-2 py-0.5 rounded-md border truncate max-w-[240px] transition-colors ${
                                                        isLinked
                                                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold'
                                                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                                    }`}
                                                    title={p.title}
                                                >
                                                    {isLinked ? '✓ ' : '+ '}
                                                    {p.title}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            <textarea
                                value={activeNote.content}
                                onChange={(e) => {
                                    notesEditedRef.current = true;
                                    updateActiveNote({ content: e.target.value });
                                }}
                                onBlur={() => handleSaveResearchNotes(false)}
                                rows={14}
                                className="w-full font-mono text-xs leading-relaxed text-slate-800 bg-slate-50/50 p-4 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400 focus:bg-white transition-all resize-y"
                                placeholder="Write synthesis notes, methodology comparisons, or linked paper annotations..."
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* TAB 5: RESEARCH ASSISTANT */}
            {activeTab === 'ai-assistant' && (
                <div className="space-y-4">
                    <div className="p-4 bg-white border border-slate-200/80 rounded-xl space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <Sparkles className="w-4 h-4 text-indigo-600" />
                                Scholar Explorer Assistant
                            </h3>
                            <span className="text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200/70 px-2.5 py-0.5 rounded-full">
                                Grounded in {papers.length} staged {papers.length === 1 ? 'work' : 'works'}
                            </span>
                        </div>
                        <p className="text-xs text-slate-500">
                            Context-aware literature collaborator synthesizing your staged papers{searchQuery ? ` for "${searchQuery}"` : ''}. All AI responses are traced in your session ledger.
                        </p>
                    </div>

                    {/* Quick research prompts */}
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            disabled={isAssistantResponding}
                            onClick={() => handleSendAssistantMessage("Synthesize key themes & consensus across my staged workspace papers, with inline citations.")}
                            className="text-xs px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 transition-colors shadow-2xs"
                        >
                            Synthesize key themes &amp; consensus
                        </button>
                        <button
                            type="button"
                            disabled={isAssistantResponding}
                            onClick={() => handleSendAssistantMessage("Identify methodological gaps & contradictions across my staged papers, citing specific works.")}
                            className="text-xs px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 transition-colors shadow-2xs"
                        >
                            Identify methodological gaps &amp; contradictions
                        </button>
                        <button
                            type="button"
                            disabled={isAssistantResponding}
                            onClick={() => handleSendAssistantMessage("Compare study designs & sample limitations across my staged papers.")}
                            className="text-xs px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 transition-colors shadow-2xs"
                        >
                            Compare study designs &amp; sample limitations
                        </button>
                        <button
                            type="button"
                            disabled={isAssistantResponding}
                            onClick={() => handleSendAssistantMessage("Draft a thematic literature review outline with citations grounded in my staged papers.")}
                            className="text-xs px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 transition-colors shadow-2xs"
                        >
                            Draft a thematic literature review outline with citations
                        </button>
                    </div>

                    {/* Chat Messages */}
                    <div className="border border-slate-200/80 rounded-xl bg-white p-4 space-y-4 min-h-[300px] max-h-[540px] overflow-y-auto">
                        {assistantMessages.map((msg, idx) => (
                            <div 
                                key={idx} 
                                className={`flex flex-col space-y-1.5 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                            >
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                                    {msg.role === 'user' ? 'Researcher' : 'Scholar Explorer Assistant'}
                                </span>
                                {msg.role === 'user' ? (
                                    <div className="p-3.5 rounded-xl text-xs leading-relaxed max-w-2xl bg-slate-900 text-white rounded-tr-xs">
                                        {msg.text}
                                    </div>
                                ) : (
                                    <div className="p-4 rounded-xl text-xs leading-relaxed max-w-3xl w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-tl-xs">
                                        <FormattedReport text={msg.text} showConfidenceLegend={false} />
                                    </div>
                                )}
                                {msg.citations && msg.citations.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-1 px-1">
                                        <span className="text-[10px] text-slate-400 font-medium">Grounded Sources:</span>
                                        {msg.citations.map((c, ci) => (
                                            <span key={ci} className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-mono">
                                                {c}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ))}

                        {isAssistantResponding && (
                            <div className="flex items-center gap-2 text-xs text-indigo-600 py-2">
                                <div className="w-3.5 h-3.5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                                <span>Synthesizing across {papers.length} staged {papers.length === 1 ? 'paper' : 'papers'}...</span>
                            </div>
                        )}
                    </div>

                    {/* Chat Input */}
                    <form 
                        onSubmit={(e) => { e.preventDefault(); handleSendAssistantMessage(); }} 
                        className="flex items-center gap-2 bg-white p-2 rounded-xl border border-slate-200"
                    >
                        <input
                            type="text"
                            value={assistantInput}
                            onChange={(e) => setAssistantInput(e.target.value)}
                            placeholder="Ask Scholar Explorer Assistant across your selected papers..."
                            className="flex-1 px-3 py-2 text-xs bg-transparent focus:outline-none text-slate-900 placeholder:text-slate-400"
                            disabled={isAssistantResponding}
                        />
                        <button
                            type="submit"
                            disabled={!assistantInput.trim() || isAssistantResponding}
                            className="p-2 rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 transition-colors"
                            aria-label="Send query to assistant"
                        >
                            <Send className="w-3.5 h-3.5" />
                        </button>
                    </form>
                </div>
            )}

            {/* TAB: REFERENCE MANAGER & OBSIDIAN BRIDGE */}
            {activeTab === 'bridge' && (
                <LibraryBridgePanel
                    papers={papers}
                    onStagePapers={(newPapers) => {
                        if (!onAddPaper) return;
                        newPapers.forEach((p) => onAddPaper(p));
                    }}
                />
            )}

            {/* TAB 6: SNAPSHOTS & LOCAL LAB */}
            {activeTab === 'snapshots' && (
                <div className="space-y-5">
                    <div className="p-5 bg-white border border-slate-200/80 rounded-xl space-y-2">
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                {isS3AOnline ? <Zap className="w-4 h-4 text-emerald-600" /> : <Download className="w-4 h-4 text-slate-700" />}
                                Continue Research in Local Lab
                            </h3>
                            <div className="flex items-center gap-1.5">
                                <span className={`px-2 py-0.5 text-[10px] font-semibold rounded flex items-center gap-1.5 ${
                                    isS3AOnline 
                                        ? 'bg-emerald-100 text-emerald-800' 
                                        : 'bg-slate-100 text-slate-700'
                                }`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${isS3AOnline ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                                    {isS3AOnline ? 'S3A LRS Server: Online' : 'S3A LRS Server: Offline (.s3a export)'}
                                </span>
                            </div>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
                            Research trace telemetry connects to the hosted <strong>S3A LRS Server</strong> via <code className="font-mono text-slate-700">/api/xapi/about</code>. Download a portable <code className="font-mono text-slate-700">.s3a</code> snapshot anytime for offline archival.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="p-4 bg-white border border-slate-200/80 rounded-xl space-y-2 shadow-2xs">
                            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Curated Dataset</span>
                            <p className="text-sm font-semibold text-slate-800">{papers.length} Works Packaged</p>
                            <p className="text-xs text-slate-500">Includes DOIs, abstracts, author affiliations, and citation metrics.</p>
                        </div>

                        <div className="p-4 bg-white border border-slate-200/80 rounded-xl space-y-2 shadow-2xs">
                            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Local Engine Target</span>
                            <p className="text-sm font-semibold text-slate-800">{isS3AOnline ? 'scholar_live_lab.s3a' : 'Portable Snapshot'}</p>
                            <p className="text-xs text-slate-500">{isS3AOnline ? 'Zero-latency direct ingest (< 1ms)' : 'Portable .s3a binary snapshot'}</p>
                        </div>

                        <div className="p-4 bg-white border border-slate-200/80 rounded-xl space-y-2 shadow-2xs">
                            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Confidential Boundary</span>
                            <p className="text-sm font-semibold text-slate-800">100% Private Offline</p>
                            <p className="text-xs text-slate-500">Deep validation occurs within your local machine boundary.</p>
                        </div>
                    </div>

                    <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="space-y-1 text-center sm:text-left">
                            <h4 className="text-sm font-semibold text-slate-900">
                                {isS3AOnline ? 'Sync Session to Local Research Lab' : 'Package and Continue Locally'}
                            </h4>
                            <p className="text-xs text-slate-500">
                                {isS3AOnline 
                                    ? 'Stream curated literature into your local S3A high-performance database.' 
                                    : 'Open the snapshot dialog to review the contract or download the bundled snapshot.'}
                            </p>
                        </div>

                        <div className="flex flex-col sm:flex-row items-center gap-3">
                            <button
                                type="button"
                                onClick={onOpenSnapshotDialog}
                                disabled={papers.length === 0}
                                title={papers.length === 0 ? 'Stage at least one paper to export.' : undefined}
                                className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors shadow-xs ${
                                    isS3AOnline 
                                        ? 'bg-emerald-700 hover:bg-emerald-800 text-white' 
                                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                                }`}
                            >
                                {isS3AOnline ? (
                                    <>
                                        <Zap className="w-4 h-4 text-emerald-200" />
                                        <span>Sync to Local Research Lab</span>
                                    </>
                                ) : (
                                    <>
                                        <Download className="w-4 h-4" />
                                        <span>Open Local Lab Snapshot</span>
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
