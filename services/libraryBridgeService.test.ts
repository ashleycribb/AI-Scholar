import { describe, expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import {
  canonicalBridgeKey,
  deduplicateAgainstExisting,
  exportPapersByFormat,
  extractObsidianNotesFromFiles,
  parseBibtexContent,
  parseCslJsonContent,
  parseObsidianMarkdownNote,
  parseRisContent,
} from './libraryBridgeService';
import type { ResearchPaper } from '../types';

describe('libraryBridgeService', () => {
  test('parseRisContent parses RIS records and tags importSource', () => {
    const ris = [
      'TY  - JOUR',
      'TI  - Attention Is All You Need',
      'AU  - Vaswani, Ashish',
      'AU  - Shazeer, Noam',
      'PY  - 2017',
      'JO  - NeurIPS',
      'DO  - 10.48550/arXiv.1706.03762',
      'AB  - Transformer architecture.',
      'ER  -',
    ].join('\n');

    const papers = parseRisContent(ris, 'zotero', 'refs.ris');
    expect(papers).toHaveLength(1);
    expect(papers[0].title).toBe('Attention Is All You Need');
    expect(papers[0].authors).toContain('Vaswani, Ashish');
    expect(papers[0].year).toBe(2017);
    expect(papers[0].doi).toBe('10.48550/arxiv.1706.03762');
    expect(papers[0].importSource).toBe('zotero');
    expect(papers[0].importOriginLabel).toBe('refs.ris');
  });

  test('parseBibtexContent parses BibTeX entries with nested braces and arXiv eprint', () => {
    const bib = `@article{vaswani2017,
      title = {{Attention} Is All You Need},
      author = {Ashish Vaswani and Noam Shazeer},
      year = {2017},
      journal = {NeurIPS},
      doi = {10.5555/3295222.3295349},
      eprint = {1706.03762}
    }`;

    const papers = parseBibtexContent(bib, 'mendeley', 'library.bib');
    expect(papers).toHaveLength(1);
    expect(papers[0].title).toBe('Attention Is All You Need');
    expect(papers[0].authors).toBe('Ashish Vaswani, Noam Shazeer');
    expect(papers[0].year).toBe(2017);
    expect(papers[0].doi).toBe('10.5555/3295222.3295349');
    expect(papers[0].arxivId).toBe('1706.03762');
    expect(papers[0].importSource).toBe('mendeley');
  });

  test('parseCslJsonContent and exportPapersByFormat round-trip CSL-JSON, RIS, and BibTeX', () => {
    const csl = JSON.stringify([
      {
        title: 'Deep Learning for Evidence Synthesis',
        author: [{ given: 'Jane', family: 'Doe' }],
        issued: { 'date-parts': [[2024]] },
        'container-title': 'Journal of Synthesis',
        DOI: '10.1000/j.synth.2024.01',
      },
    ]);

    const parsed = parseCslJsonContent(csl, 'endnote', 'endnote.json');
    expect(parsed).toHaveLength(1);
    expect(parsed[0].authors).toBe('Jane Doe');
    expect(parsed[0].importSource).toBe('endnote');

    const risOut = exportPapersByFormat(parsed, 'ris');
    expect(risOut.content).toContain('TI  - Deep Learning for Evidence Synthesis');
    expect(risOut.content).toContain('DO  - 10.1000/j.synth.2024.01');

    const bibOut = exportPapersByFormat(parsed, 'bib');
    expect(bibOut.content).toContain('title = {Deep Learning for Evidence Synthesis}');

    const jsonOut = exportPapersByFormat(parsed, 'csl-json');
    const reparsed = parseCslJsonContent(jsonOut.content);
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0].doi).toBe('10.1000/j.synth.2024.01');
  });

  test('deduplicateAgainstExisting deduplicates by DOI first, then title+year+author', () => {
    const existing: ResearchPaper[] = [
      {
        id: 'doi:10.1000/abc',
        title: 'Paper One',
        authors: 'Alice Smith',
        year: 2023,
        abstract: '',
        doi: '10.1000/abc',
      },
      {
        id: 'fp:x',
        title: 'Qualitative Methods in Education',
        authors: 'Bob Jones',
        year: 2021,
        abstract: '',
      },
    ];

    const candidates: ResearchPaper[] = [
      {
        id: 'other',
        title: 'Paper One (Different Title)',
        authors: 'Alice Smith',
        year: 2023,
        abstract: '',
        doi: 'https://doi.org/10.1000/ABC',
      },
      {
        id: 'other2',
        title: 'Qualitative Methods in Education!',
        authors: 'Bob Jones, Carol Lee',
        year: 2021,
        abstract: '',
      },
      {
        id: 'new1',
        title: 'Brand New Paper',
        authors: 'Dana White',
        year: 2025,
        abstract: '',
        doi: '10.1000/new',
      },
    ];

    const { unique, duplicatesSkipped } = deduplicateAgainstExisting(candidates, existing);
    expect(duplicatesSkipped).toBe(2);
    expect(unique).toHaveLength(1);
    expect(unique[0].title).toBe('Brand New Paper');
    expect(canonicalBridgeKey(candidates[0])).toBe('doi:10.1000/abc');
  });

  test('parseObsidianMarkdownNote extracts YAML frontmatter and inline DOI/arXiv links without leaking body text', () => {
    const md = [
      '---',
      'title: "Retrieval-Augmented Generation"',
      'authors: [Patrick Lewis, Ethan Perez]',
      'year: 2020',
      'doi: 10.48550/arXiv.2005.11401',
      'citekey: lewis2020rag',
      '---',
      '# My Private Literature Notes',
      'Private thoughts that must stay local. See also https://doi.org/10.1038/s41586-021-03819-2 and https://arxiv.org/abs/2303.08774.',
    ].join('\n');

    const parsed = parseObsidianMarkdownNote(md, 'RAG-Note.md');
    expect(parsed.title).toBe('Retrieval-Augmented Generation');
    expect(parsed.authors).toBe('Patrick Lewis, Ethan Perez');
    expect(parsed.year).toBe(2020);
    expect(parsed.doi).toBe('10.48550/arxiv.2005.11401');
    expect(parsed.citekey).toBe('lewis2020rag');
    expect(parsed.inlineDois).toEqual(['10.1038/s41586-021-03819-2']);
    expect(parsed.inlineArxivIds).toEqual(['2303.08774']);
  });

  test('extractObsidianNotesFromFiles unpacks .zip vaults using fflate and skips hidden files', async () => {
    const zipped = zipSync({
      'vault/Note1.md': strToU8('---\ntitle: Note One\ndoi: 10.1000/one\n---\nBody'),
      'vault/.obsidian/workspace.md': strToU8('hidden'),
      '__MACOSX/._Note1.md': strToU8('junk'),
    });
    const zipFile = new File([zipped], 'vault.zip', { type: 'application/zip' });
    const notes = await extractObsidianNotesFromFiles([zipFile]);
    expect(notes).toHaveLength(1);
    expect(notes[0].filename).toBe('vault/Note1.md');
    expect(notes[0].content).toContain('10.1000/one');
  });
});
