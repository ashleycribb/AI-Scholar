
import React, { useState, useEffect, useCallback } from 'react';
import type { ResearchPaper, CitationStyle, ModelDefinition } from '../types';
import * as citationService from '../services/citationService';
import { trackExplorerExport } from '../services/explorerTrackingService';
import { ErrorMessage } from './ErrorMessage';
import { SafeHTML } from './SafeHTML';
import { LoadingSpinner } from './LoadingSpinner';
import { CitationIcon } from './icons/CitationIcon';
import { CopyIcon } from './icons/CopyIcon';
import { Library, Download } from 'lucide-react';
import { CustomDropdown } from './CustomDropdown';

interface CitationModalProps {
  isOpen: boolean;
  onClose: () => void;
  paper: ResearchPaper | null;
  model: ModelDefinition;
  initialStyle?: CitationStyle;
}

const citationStyles: { id: CitationStyle; name: string }[] = [
    { id: 'apa', name: 'APA 7' },
    { id: 'mla', name: 'MLA 9' },
    { id: 'chicago', name: 'Chicago 17' },
    { id: 'harvard', name: 'Harvard' },
    { id: 'ieee', name: 'IEEE' },
    { id: 'vancouver', name: 'Vancouver' },
    { id: 'bibtex', name: 'BibTeX' },
];

export const CitationModal: React.FC<CitationModalProps> = ({ isOpen, onClose, paper, model, initialStyle }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [citation, setCitation] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [citationStyle, setCitationStyle] = useState<CitationStyle>(initialStyle || 'apa');
  const [copied, setCopied] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const handleGenerate = useCallback(async (style: CitationStyle, isCancelled?: () => boolean) => {
    if (!paper) return;
    setIsLoading(true);
    setError(null);
    setCitation(null);

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Citation generation timed out.')), 7000);
    });

    try {
      const result = await Promise.race([
        citationService.generateCitations([paper], style, model),
        timeoutPromise
      ]);
      if (isCancelled?.()) return;
      const generated = result[0]?.trim();
      if (generated) {
        setCitation(generated);
      } else {
        setCitation(citationService.formatInstantCitation(paper, style));
      }
    } catch (err) {
      if (isCancelled?.()) return;
      const fallback = citationService.formatInstantCitation(paper, style);
      if (fallback) {
        setCitation(fallback);
        setError('Live CSL/AI formatter unavailable; showing metadata-based citation.');
      } else {
        const errorMessage = err instanceof Error ? err.message : 'An unknown error occurred.';
        setError(errorMessage);
      }
    } finally {
      if (!isCancelled?.()) {
        setIsLoading(false);
      }
    }
  }, [paper, model]);

  useEffect(() => {
    if (isOpen && initialStyle) {
      setCitationStyle(initialStyle);
    }
  }, [isOpen, initialStyle]);

  useEffect(() => {
    if (!isOpen || !paper) return;
    let cancelled = false;
    handleGenerate(citationStyle, () => cancelled);
    return () => { cancelled = true; };
  }, [isOpen, paper, citationStyle, handleGenerate]);

  const handleCopy = async () => {
    if (!citation) return;
    const plainText = citation.replace(/<[^>]*>?/gm, '').trim();
    try {
      await navigator.clipboard.writeText(plainText);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = plainText;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleExportRIS = async () => {
    if (!paper) return;
    setIsExporting(true);
    try {
        const risString = await citationService.generateRIS([paper], model);
        const blob = new Blob([risString], { type: 'application/x-research-info-systems' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${paper.title.substring(0, 20).replace(/\s/g, '_')}.ris`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    } catch (err) {
        alert("Failed to generate file for Scholar Bridge. Please try again.");
    } finally {
        setIsExporting(false);
    }
  };
  
  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 bg-background/80 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="citation-modal-title"
    >
      <div
        className="bg-card rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col transform border"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="p-5 border-b border-border flex justify-between items-center sticky top-0 bg-card rounded-t-xl z-10">
           <div className="flex items-center gap-3">
             <div className="flex-shrink-0 bg-blue-100 text-blue-600 p-2 rounded-full">
                <CitationIcon className="w-6 h-6" />
             </div>
             <div>
                <h2 id="citation-modal-title" className="text-xl font-bold text-foreground">
                    Generate Citation
                </h2>
                {paper && <p className="text-sm text-muted-foreground mt-1 truncate">{paper.title}</p>}
             </div>
           </div>
           <button onClick={onClose} className="p-2 text-muted-foreground hover:bg-accent rounded-full">
             <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
           </button>
        </header>

        <main className="p-6 overflow-y-auto">
            <div className="flex flex-col sm:flex-row items-center gap-4 mb-6">
                <label className="text-sm font-medium text-foreground flex-shrink-0">Citation Style</label>
                <CustomDropdown
                    value={citationStyle}
                    options={citationStyles.map(s => ({ id: s.id, name: s.name }))}
                    onChange={(val) => setCitationStyle(val as CitationStyle)}
                    formatLabel={(n) => n}
                    className="w-full"
                    triggerClassName="w-full h-10 px-4 bg-background border border-border rounded-md justify-between"
                />
            </div>

            <div className="min-h-[120px] space-y-3">
                {isLoading && <LoadingSpinner message="Generating citation..." />}
                {error && !isLoading && (
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex-1">
                            <ErrorMessage message={error} />
                        </div>
                        <button
                            type="button"
                            onClick={() => handleGenerate(citationStyle)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-md border border-border bg-background hover:bg-accent text-foreground shrink-0"
                        >
                            Retry
                        </button>
                    </div>
                )}
                {citation && !isLoading && (
                    citationStyle === 'bibtex' ? (
                        <pre className="p-4 bg-muted/50 border border-border rounded-md text-xs font-mono text-foreground leading-relaxed overflow-x-auto whitespace-pre-wrap">
                            {citation}
                        </pre>
                    ) : (
                        <SafeHTML
                            html={citation}
                            className="p-4 bg-muted/50 border border-border rounded-md text-sm text-foreground leading-relaxed prose max-w-none"
                        />
                    )
                )}
            </div>
        </main>
        
        <footer className="p-4 border-t border-border bg-muted/50 rounded-b-xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs">
                <span className="text-muted-foreground mr-1">Export Metadata:</span>
                <button
                    type="button"
                    onClick={() => {
                        if (!paper) return;
                        citationService.downloadMetadataExport([paper], 'bibtex');
                        trackExplorerExport('bibtex', [{ id: paper.openalex_id || paper.id, title: paper.title }]);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold rounded-md border border-border bg-background hover:bg-accent text-foreground transition-colors"
                >
                    .bib
                </button>
                <button
                    type="button"
                    onClick={() => {
                        if (!paper) return;
                        citationService.downloadMetadataExport([paper], 'ris');
                        trackExplorerExport('ris', [{ id: paper.openalex_id || paper.id, title: paper.title }]);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold rounded-md border border-border bg-background hover:bg-accent text-foreground transition-colors"
                >
                    .ris
                </button>
                <button
                    type="button"
                    onClick={() => {
                        if (!paper) return;
                        citationService.downloadMetadataExport([paper], 'csv');
                        trackExplorerExport('csv', [{ id: paper.openalex_id || paper.id, title: paper.title }]);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold rounded-md border border-border bg-background hover:bg-accent text-foreground transition-colors"
                >
                    .csv
                </button>
            </div>

            <div className="flex items-center gap-2">
                <button
                    onClick={handleCopy}
                    disabled={!citation}
                    className="h-9 w-28 text-sm font-semibold rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 flex items-center justify-center gap-2 shadow-xs"
                >
                    <CopyIcon className="w-4 h-4" />
                    <span>{copied ? 'Copied!' : 'Copy'}</span>
                </button>
            </div>
        </footer>
      </div>
    </div>
  );
};
