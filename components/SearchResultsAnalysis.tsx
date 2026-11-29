import React, { useEffect, useMemo, useState } from 'react';
import type { AnalysisResult, PublicationYearData, ResearchPaper } from '../types';
import { PublicationYearChart } from './PublicationYearChart';
import { TopAuthorsChart } from './TopAuthorsChart';
import { FormattedSummary } from './FormattedSummary';
import { SparklesIcon, ThumbsUp, MessageSquare, ThumbsDown, ShieldCheck, ChevronDown, ChevronUp, RefreshCw, BookOpen, Database, Quote, Calendar } from 'lucide-react';

interface SearchResultsAnalysisProps {
  analysis: AnalysisResult | null;
  summary: string;
  isSummaryLoading: boolean;
  isAnalysisLoading: boolean;
  papers: ResearchPaper[];
  onRetrySynthesis?: () => void;
  scopeLabel?: string;
}

export const SearchResultsAnalysis: React.FC<SearchResultsAnalysisProps> = ({
    analysis,
    summary,
    isSummaryLoading,
    isAnalysisLoading,
    papers,
    onRetrySynthesis,
    scopeLabel
}) => {
    const [isSummaryExpanded, setIsSummaryExpanded] = useState(true);
    const [isSciteExpanded, setIsSciteExpanded] = useState(false);
    const [isThematicExpanded, setIsThematicExpanded] = useState(false);
    const [isBibliometricExpanded, setIsBibliometricExpanded] = useState(false);
    const [isSynthesisTakingLong, setIsSynthesisTakingLong] = useState(false);

    useEffect(() => {
        if (!isSummaryLoading) {
            setIsSynthesisTakingLong(false);
            return;
        }
        const timer = setTimeout(() => {
            setIsSynthesisTakingLong(true);
        }, 30000);
        return () => clearTimeout(timer);
    }, [isSummaryLoading]);

    const sciteAggregate = useMemo(() => {
        const tallies = papers.map(p => p.sciteTally).filter(Boolean);
        if (tallies.length === 0) return null;
        
        return tallies.reduce((acc, curr) => ({
            supporting: acc.supporting + (curr?.supporting || 0),
            mentioning: acc.mentioning + (curr?.mentioning || 0),
            contrasting: acc.contrasting + (curr?.contrasting || 0),
            total: acc.total + (curr?.total || 0)
        }), { supporting: 0, mentioning: 0, contrasting: 0, total: 0 });
    }, [papers]);

    const bibliometrics = useMemo(() => {
        const totalPapers = papers.length;
        const totalCitations = papers.reduce((sum, p) => sum + (p.citations || 0), 0);
        const avgCitations = totalPapers > 0 ? Math.round((totalCitations / totalPapers) * 10) / 10 : 0;
        const maxCitations = totalPapers > 0 ? Math.max(...papers.map(p => p.citations || 0)) : 0;

        const years = papers
            .map(p => p.year)
            .filter((y): y is number => typeof y === 'number' && Number.isFinite(y) && y > 0);
        const minYear = years.length > 0 ? Math.min(...years) : null;
        const maxYear = years.length > 0 ? Math.max(...years) : null;
        const yearRange = minYear && maxYear
            ? (minYear === maxYear ? `${minYear}` : `${minYear} – ${maxYear}`)
            : 'No year metadata';

        const yearCounts = new Map<number, number>();
        years.forEach(y => yearCounts.set(y, (yearCounts.get(y) || 0) + 1));
        const fallbackPublicationYears: PublicationYearData = Array.from(yearCounts.entries())
            .map(([year, count]) => ({ year, count }))
            .sort((a, b) => a.year - b.year);

        const sourceCounts = new Map<string, number>();
        papers.forEach(p => {
            if (p.enrichmentSource && p.enrichmentSource.trim()) {
                const src = p.enrichmentSource.trim();
                sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
            }
            if (p.isInDoaj) {
                sourceCounts.set('DOAJ', (sourceCounts.get('DOAJ') || 0) + 1);
            }
        });
        const indexCoverage = Array.from(sourceCounts.entries())
            .map(([source, count]) => ({ source, count }))
            .sort((a, b) => b.count - a.count);

        const venueMap = new Map<string, { venue: string; count: number; totalCitations: number }>();
        papers.forEach(p => {
            const venue = p.journal?.trim();
            if (!venue) return;
            const existing = venueMap.get(venue) || { venue, count: 0, totalCitations: 0 };
            existing.count += 1;
            existing.totalCitations += p.citations || 0;
            venueMap.set(venue, existing);
        });
        const topVenues = Array.from(venueMap.values())
            .sort((a, b) => b.count - a.count || b.totalCitations - a.totalCitations)
            .slice(0, 6);

        const doiCount = papers.filter(p => Boolean(p.doi?.trim())).length;
        const retractedCount = papers.filter(p => Boolean(p.isRetracted)).length;
        const openAccessCount = papers.filter(p => Boolean(p.isOpenAccess)).length;
        const registryHitsCount = papers.filter(p => p.registryStatus === 'verified').length;

        return {
            totalPapers,
            totalCitations,
            avgCitations,
            maxCitations,
            yearRange,
            datedCount: years.length,
            fallbackPublicationYears,
            indexCoverage,
            topVenues,
            uniqueVenueCount: venueMap.size,
            doiCount,
            retractedCount,
            openAccessCount,
            registryHitsCount
        };
    }, [papers]);

    const publicationYearsData = (analysis?.publicationYears && analysis.publicationYears.length > 0)
        ? analysis.publicationYears
        : bibliometrics.fallbackPublicationYears;

    const hasBibliometricContent = isAnalysisLoading
        || papers.length > 0
        || (analysis && ((analysis.publicationYears?.length > 0) || (analysis.topAuthors?.length > 0)));

  return (
    <div className="space-y-6">
        {/* AI Summary Section */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm transition-all">
            <button 
                onClick={() => setIsSummaryExpanded(!isSummaryExpanded)}
                className="flex items-center justify-between w-full text-left font-semibold focus:outline-none"
            >
                <div className="flex items-center gap-2 flex-wrap">
                    <SparklesIcon className="w-5 h-5 text-indigo-600" />
                    <h3 className="text-sm font-extrabold uppercase tracking-widest text-slate-900">Search Intelligence</h3>
                    {scopeLabel && (
                        <span className="px-2 py-0.5 bg-slate-100 text-slate-600 text-[9px] font-bold uppercase tracking-wider rounded-md border border-slate-200">
                            {scopeLabel}
                        </span>
                    )}
                    {analysis?.domain && analysis.domain !== 'all' && (
                        <span className="px-2 py-0.5 bg-indigo-50 text-indigo-600 text-[9px] font-black uppercase tracking-widest rounded-md border border-indigo-100 italic">
                            {analysis.domain.replace('_', ' ')}
                        </span>
                    )}
                </div>
                {isSummaryExpanded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
            </button>
            
            {isSummaryExpanded && (
                <div className="mt-4 pt-4 border-t border-slate-100">
                    {isSummaryLoading ? (
                        isSynthesisTakingLong ? (
                            <div className="bg-amber-50/70 border border-amber-200 p-4 rounded-xl flex items-center justify-between gap-3 text-xs text-amber-900">
                                <span className="font-medium">Taking longer than usual</span>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsSynthesisTakingLong(false);
                                        if (onRetrySynthesis) {
                                            onRetrySynthesis();
                                        } else if (typeof window !== 'undefined') {
                                            window.dispatchEvent(new CustomEvent('scholar:retry-synthesis'));
                                        }
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-semibold transition-colors shadow-2xs"
                                >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>Retry</span>
                                </button>
                            </div>
                        ) : (
                            <div className="bg-slate-50 border border-slate-100 p-6 rounded-xl animate-pulse space-y-3">
                                <div className="text-xs font-medium text-indigo-600 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping" />
                                    <span>Synthesizing…</span>
                                </div>
                                <div className="space-y-3">
                                    <div className="h-4 bg-slate-200/60 rounded w-full"></div>
                                    <div className="h-4 bg-slate-200/60 rounded w-5/6"></div>
                                    <div className="h-4 bg-slate-200/60 rounded w-4/6"></div>
                                </div>
                            </div>
                        )
                    ) : summary ? (
                        <div className="space-y-4">
                            <div className="bg-white border border-slate-200 p-6 rounded-2xl shadow-sm relative overflow-hidden group">
                                <div className="absolute top-0 left-0 w-1 h-full bg-slate-900"></div>
                                <div className="prose prose-slate prose-sm max-w-none">
                                    <FormattedSummary text={summary} />
                                </div>
                            </div>
                            {bibliometrics.totalPapers > 0 && (
                                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-4 py-2.5">
                                    <span className="font-semibold text-slate-800">Citation &amp; Metadata Validity:</span>
                                    <span>{bibliometrics.doiCount}/{bibliometrics.totalPapers} DOI-verified</span>
                                    <span className="text-slate-300">•</span>
                                    <span>{bibliometrics.openAccessCount}/{bibliometrics.totalPapers} Open Access</span>
                                    <span className="text-slate-300">•</span>
                                    <span className={bibliometrics.retractedCount > 0 ? 'text-rose-600 font-semibold' : 'text-emerald-700 font-medium'}>
                                        {bibliometrics.retractedCount > 0 ? `${bibliometrics.retractedCount} retracted flagged` : '0 retractions flagged'}
                                    </span>
                                    <span className="text-slate-300">•</span>
                                    <span className="text-indigo-700 font-semibold">
                                        Registry Hit Rate: {bibliometrics.registryHitsCount} of {bibliometrics.totalPapers} papers loaded from Verified Registry — API &amp; token calls skipped
                                    </span>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="bg-slate-50 border border-slate-200/80 p-5 rounded-xl flex items-center justify-between gap-4 flex-wrap">
                            <div className="space-y-0.5">
                                <p className="text-xs font-semibold text-slate-800">AI Synthesis Not Yet Generated</p>
                                <p className="text-xs text-slate-500">
                                    {bibliometrics.totalPapers > 0
                                        ? `Synthesize key findings across ${bibliometrics.totalPapers} ${bibliometrics.totalPapers === 1 ? 'paper' : 'papers'}.`
                                        : 'Stage papers to generate an AI synthesis.'}
                                </p>
                            </div>
                            {onRetrySynthesis && bibliometrics.totalPapers > 0 && (
                                <button
                                    type="button"
                                    onClick={onRetrySynthesis}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
                                >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>Generate Synthesis</span>
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </section>
        
        {/* Scite Verification Section */}
        {sciteAggregate && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm transition-all">
                <button
                    onClick={() => setIsSciteExpanded(!isSciteExpanded)}
                    className="flex items-center justify-between w-full text-left font-semibold focus:outline-none"
                >
                    <div className="flex items-center gap-2">
                        <ShieldCheck className="w-5 h-5 text-emerald-600" />
                        <h3 className="text-sm font-extrabold uppercase tracking-widest text-slate-900">Scite Verification</h3>
                    </div>
                    {isSciteExpanded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                </button>
                
                {isSciteExpanded && (
                    <div className="mt-4 pt-4 border-t border-slate-100">
                        <div className="bg-slate-900 rounded-2xl p-6 text-white shadow-xl relative overflow-hidden">
                            <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full -translate-y-1/2 translate-x-1/2 blur-2xl"></div>
                            <p className="text-xs text-slate-400 mb-4 uppercase tracking-widest font-bold">Aggregate Smart Citations</p>
                            <div className="grid grid-cols-3 gap-4">
                                <div className="space-y-1">
                                    <div className="flex items-center gap-2 text-emerald-400">
                                        <ThumbsUp className="w-4 h-4" />
                                        <span className="text-2xl font-extrabold tracking-tight font-bold leading-none">{sciteAggregate.supporting}</span>
                                    </div>
                                    <p className="text-[10px] text-slate-500 font-bold uppercase tracking-tight">Supporting</p>
                                </div>
                                <div className="space-y-1">
                                    <div className="flex items-center gap-2 text-slate-300">
                                        <MessageSquare className="w-4 h-4" />
                                        <span className="text-2xl font-extrabold tracking-tight font-bold leading-none">{sciteAggregate.mentioning}</span>
                                    </div>
                                    <p className="text-[10px] text-slate-500 font-bold uppercase tracking-tight">Mentioning</p>
                                </div>
                                <div className="space-y-1">
                                    <div className="flex items-center gap-2 text-rose-400">
                                        <ThumbsDown className="w-4 h-4" />
                                        <span className="text-2xl font-extrabold tracking-tight font-bold leading-none">{sciteAggregate.contrasting}</span>
                                    </div>
                                    <p className="text-[10px] text-slate-500 font-bold uppercase tracking-tight">Contrasting</p>
                                </div>
                            </div>
                            <div className="mt-6 pt-6 border-t border-white/10 flex items-center justify-between">
                                <div className="text-[10px] text-slate-400">
                                    Verified via <span className="text-white font-bold">scite.ai</span> Smart Citations
                                </div>
                                <div className="text-xs font-bold text-slate-300">
                                    {((sciteAggregate.supporting / (sciteAggregate.supporting + sciteAggregate.contrasting || 1)) * 100).toFixed(1)}% Support Ratio
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </section>
        )}

        {/* Thematic Clusters Section */}
        {(isAnalysisLoading || (analysis && analysis.clusters?.length > 0)) && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm transition-all">
                <button
                    onClick={() => setIsThematicExpanded(!isThematicExpanded)}
                    className="flex items-center justify-between w-full text-left font-semibold focus:outline-none"
                >
                    <div className="flex items-center gap-2">
                        <div className="w-5 h-5 flex items-center justify-center">
                            <div className="w-2 h-2 bg-indigo-600 rounded-full animate-pulse"></div>
                        </div>
                        <h3 className="text-sm font-extrabold uppercase tracking-widest text-slate-900">Thematic Landscape</h3>
                    </div>
                    {isThematicExpanded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                </button>
                
                {isThematicExpanded && (
                    <div className="mt-4 pt-4 border-t border-slate-100">
                        {isAnalysisLoading ? (
                            <div className="grid grid-cols-1 gap-4">
                                {[1, 2].map(i => (
                                    <div key={i} className="bg-white border border-slate-200 p-5 rounded-2xl animate-pulse space-y-3">
                                        <div className="h-5 bg-slate-100 rounded w-1/3"></div>
                                        <div className="h-3 bg-slate-100 rounded w-full"></div>
                                        <div className="h-3 bg-slate-100 rounded w-5/6"></div>
                                        <div className="flex gap-2 mt-2">
                                            <div className="h-4 bg-slate-50 rounded w-16"></div>
                                            <div className="h-4 bg-slate-50 rounded w-20"></div>
                                        </div>
                                    </div>
                                ))}
                                <div className="text-center py-4">
                                    <p className="text-xs text-slate-400 animate-bounce">AI is clustering research themes...</p>
                                </div>
                            </div>
                        ) : analysis && (
                            <div className="grid grid-cols-1 gap-4">
                                {analysis.clusters.map(cluster => (
                                    <div key={cluster.clusterName} className="group bg-slate-50 border border-slate-100 p-5 rounded-2xl transition-all hover:border-slate-200 hover:bg-white hover:shadow-sm">
                                        <h4 className="font-extrabold tracking-tight font-bold text-lg text-slate-900 mb-1">{cluster.clusterName}</h4>
                                        <p className="text-sm text-slate-500 mb-4 leading-relaxed">{cluster.description}</p>
                                        
                                        {cluster.keywords && cluster.keywords.length > 0 && (
                                            <div className="flex flex-wrap gap-2">
                                                {cluster.keywords.map(keyword => (
                                                    <span key={keyword} className="px-2.5 py-1 bg-white text-slate-600 text-[10px] font-bold uppercase tracking-wider rounded-md border border-slate-100 group-hover:bg-slate-50 group-hover:border-slate-200 transition-colors">
                                                        {keyword}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </section>
        )}
        
        {/* Bibliometric Insights Section */}
        {hasBibliometricContent && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm transition-all">
                <button
                    onClick={() => setIsBibliometricExpanded(!isBibliometricExpanded)}
                    className="flex items-center justify-between w-full text-left font-semibold focus:outline-none"
                >
                    <div className="flex items-center gap-2">
                        <div className="w-5 h-5 flex items-center justify-center">
                            <div className="w-2 h-2 border-2 border-indigo-600 rounded-full"></div>
                        </div>
                        <h3 className="text-sm font-extrabold uppercase tracking-widest text-slate-900">Bibliometric Data</h3>
                    </div>
                    {isBibliometricExpanded ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                </button>
                
                {isBibliometricExpanded && (
                    <div className="mt-4 pt-4 border-t border-slate-100">
                        {isAnalysisLoading ? (
                            <div className="bg-white border border-slate-200 p-6 rounded-2xl animate-pulse space-y-8">
                                <div className="h-32 bg-slate-50 rounded-xl"></div>
                                <div className="h-32 bg-slate-50 rounded-xl"></div>
                            </div>
                        ) : (
                            <div className="space-y-6 bg-white border border-slate-200 p-6 rounded-2xl shadow-sm">
                                {/* Dynamic Metadata Summary Cards */}
                                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                                    <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1">
                                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                            <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                                            <span>Publication Years</span>
                                        </div>
                                        <p className="text-lg font-bold text-slate-900">{bibliometrics.yearRange}</p>
                                        <span className="text-[11px] text-slate-500">
                                            {bibliometrics.datedCount} of {bibliometrics.totalPapers} dated
                                        </span>
                                    </div>

                                    <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1">
                                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                            <Database className="w-3.5 h-3.5 text-emerald-600" />
                                            <span>Index Coverage</span>
                                        </div>
                                        <p className="text-lg font-bold text-slate-900">
                                            {bibliometrics.indexCoverage.length} {bibliometrics.indexCoverage.length === 1 ? 'Index' : 'Indices'}
                                        </p>
                                        <span className="text-[11px] text-slate-500 truncate block">
                                            {bibliometrics.indexCoverage.length > 0
                                                ? bibliometrics.indexCoverage.map(i => i.source).slice(0, 2).join(', ')
                                                : 'No source tags'}
                                        </span>
                                    </div>

                                    <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1">
                                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                            <BookOpen className="w-3.5 h-3.5 text-amber-600" />
                                            <span>Top Venues</span>
                                        </div>
                                        <p className="text-lg font-bold text-slate-900">
                                            {bibliometrics.uniqueVenueCount} {bibliometrics.uniqueVenueCount === 1 ? 'Venue' : 'Venues'}
                                        </p>
                                        <span className="text-[11px] text-slate-500 truncate block" title={bibliometrics.topVenues[0]?.venue}>
                                            {bibliometrics.topVenues[0]?.venue || 'No venue metadata'}
                                        </span>
                                    </div>

                                    <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1">
                                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                            <Quote className="w-3.5 h-3.5 text-slate-600" />
                                            <span>Citation Counts</span>
                                        </div>
                                        <p className="text-lg font-bold text-slate-900">{bibliometrics.totalCitations.toLocaleString()}</p>
                                        <span className="text-[11px] text-slate-500">
                                            Avg {bibliometrics.avgCitations} • Max {bibliometrics.maxCitations.toLocaleString()}
                                        </span>
                                    </div>
                                </div>

                                {/* Index Coverage & Top Venues Breakdown */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                                    <div className="p-4 bg-slate-50/70 border border-slate-200/80 rounded-xl space-y-2.5">
                                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">Index &amp; Source Distribution</h4>
                                        {bibliometrics.indexCoverage.length > 0 ? (
                                            <div className="flex flex-wrap gap-2">
                                                {bibliometrics.indexCoverage.map(({ source, count }) => (
                                                    <span
                                                        key={source}
                                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
                                                    >
                                                        <span>{source}</span>
                                                        <span className="px-1.5 py-0.2 rounded bg-slate-100 text-[10px] font-bold text-slate-600">{count}</span>
                                                    </span>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="text-xs text-slate-400 italic">No index source metadata recorded for these papers.</p>
                                        )}
                                    </div>

                                    <div className="p-4 bg-slate-50/70 border border-slate-200/80 rounded-xl space-y-2.5">
                                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">Top Publication Venues</h4>
                                        {bibliometrics.topVenues.length > 0 ? (
                                            <ul className="space-y-1.5">
                                                {bibliometrics.topVenues.map(({ venue, count, totalCitations }) => (
                                                    <li key={venue} className="flex items-center justify-between gap-2 text-xs">
                                                        <span className="text-slate-700 font-medium truncate" title={venue}>{venue}</span>
                                                        <span className="text-slate-500 shrink-0 font-mono text-[11px]">
                                                            {count} {count === 1 ? 'paper' : 'papers'} • {totalCitations.toLocaleString()} cit.
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        ) : (
                                            <p className="text-xs text-slate-400 italic">No journal or venue metadata recorded for these papers.</p>
                                        )}
                                    </div>
                                </div>

                                <div className="pt-4 border-t border-slate-100 space-y-4">
                                    <h4 className="text-sm font-bold text-slate-900">Publication Velocity</h4>
                                    <PublicationYearChart data={publicationYearsData} />
                                </div>
                                
                                {analysis?.topAuthors && (
                                    <div className="pt-6 border-t border-slate-100 space-y-4">
                                        <h4 className="text-sm font-bold text-slate-900">Prominent Contributors</h4>
                                        <TopAuthorsChart data={analysis.topAuthors} />
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </section>
        )}
    </div>
  );
};
