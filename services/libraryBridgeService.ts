/**
 * Two-way Reference Manager Bridge (Zotero, Mendeley, EndNote) and
 * Obsidian Vault Import-to-S3A Verification On-Ramp.
 *
 * Privacy boundary:
 * - Private Obsidian Markdown note bodies are parsed locally in-browser and NEVER
 *   sent to or stored in the shared GCP Verified Paper Registry.
 * - Zotero API credentials are forwarded only to the user-scoped server proxy
 *   (/api/bridge/zotero/*) and are never persisted in the shared Registry.
 */
import { strFromU8, unzipSync } from 'fflate';
import type { ResearchPaper } from '../types';
import { exportToBibTeX, exportToRIS, authorNames } from '../utils/sourceExport';
import { normalizeArxivId, normalizeDoi, withWorkId } from '../utils/workIds';
import { hydrateFromRegistry } from './registryService';
import { fetchWorkByDoi, mapCrossrefItemToPaper } from './crossrefService';
import { csrfHeaders } from './csrf';

export type ReferenceImportSource = 'zotero' | 'mendeley' | 'endnote' | 'reference-file' | 'obsidian';

export interface BridgeImportResult {
  papers: ResearchPaper[];
  totalParsed: number;
  registryHits: number;
  duplicatesSkipped: number;
  format: 'ris' | 'bib' | 'csl-json' | 'zotero-api';
}

export interface ObsidianVaultItemResult {
  paper: ResearchPaper;
  noteFilename: string;
  citekey?: string;
  status: 'registry_verified' | 'newly_verified' | 'missing_doi' | 'retracted_or_flagged';
  detail: string;
}

export interface ObsidianVaultVerificationSummary {
  totalNotesScanned: number;
  totalReferences: number;
  registryVerifiedCount: number;
  newlyCheckedCount: number;
  flaggedOrMissingDoiCount: number;
  items: ObsidianVaultItemResult[];
}

export interface ZoteroCollectionInfo {
  key: string;
  name: string;
  numItems?: number;
}

export function canonicalBridgeKey(paper: Pick<ResearchPaper, 'doi' | 'title' | 'year' | 'authors'>): string {
  const doi = normalizeDoi(paper.doi);
  if (doi) return `doi:${doi}`;
  const normTitle = (paper.title || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const year = paper.year && Number.isFinite(paper.year) ? String(paper.year) : '';
  const firstAuthor = (paper.authors || '').split(/[,;]| and /i)[0]?.trim().toLowerCase().split(/\s+/).pop() || '';
  return `meta:${normTitle}|${year}|${firstAuthor}`;
}

export function deduplicateAgainstExisting(
  candidates: ResearchPaper[],
  existingPapers: ResearchPaper[],
): { unique: ResearchPaper[]; duplicatesSkipped: number } {
  const seen = new Set<string>(existingPapers.map((p) => canonicalBridgeKey(p)));
  const unique: ResearchPaper[] = [];
  let duplicatesSkipped = 0;

  for (const candidate of candidates) {
    const key = canonicalBridgeKey(candidate);
    if (seen.has(key)) {
      duplicatesSkipped += 1;
      continue;
    }
    seen.add(key);
    unique.push(candidate);
  }

  return { unique, duplicatesSkipped };
}

function makePaper(
  fields: {
    title: string;
    authors?: string;
    year?: number;
    doi?: string;
    arxivId?: string;
    journal?: string;
    abstract?: string;
    url?: string;
    scholarKey?: string;
  },
  importSource: ReferenceImportSource,
  importOriginLabel: string,
): ResearchPaper {
  const doi = normalizeDoi(fields.doi) || undefined;
  const arxivId = normalizeArxivId(fields.arxivId) || undefined;
  const base: ResearchPaper = {
    id: doi ? `doi:${doi}` : arxivId ? `arxiv:${arxivId}` : '',
    title: (fields.title || 'Untitled Reference').trim(),
    authors: (fields.authors || '').trim(),
    year: fields.year && Number.isFinite(fields.year) ? fields.year : undefined,
    abstract: (fields.abstract || '').trim(),
    doi,
    arxivId,
    journal: fields.journal?.trim() || undefined,
    sourceURL: fields.url?.trim() || (doi ? `https://doi.org/${doi}` : arxivId ? `https://arxiv.org/abs/${arxivId}` : undefined),
    scholarKey: fields.scholarKey,
    importSource,
    importOriginLabel,
    enrichmentSource:
      importSource === 'obsidian'
        ? 'Obsidian Vault'
        : importSource === 'zotero'
          ? 'Zotero'
          : importSource === 'mendeley'
            ? 'Mendeley'
            : importSource === 'endnote'
              ? 'EndNote'
              : 'Reference Library',
  };
  return withWorkId(base);
}

// ---------------------------------------------------------------------------
// 1. Parsers: RIS, BibTeX, CSL-JSON (with @citation-js/* + deterministic fallback)
// ---------------------------------------------------------------------------

export function parseRisContent(
  text: string,
  importSource: ReferenceImportSource = 'reference-file',
  originLabel = 'import.ris',
): ResearchPaper[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const papers: ResearchPaper[] = [];
  let current: {
    title?: string;
    authors: string[];
    year?: number;
    journal?: string;
    doi?: string;
    abstract?: string;
    url?: string;
  } | null = null;
  let lastTag = '';

  const flush = () => {
    if (!current) return;
    if (current.title || current.doi) {
      papers.push(
        makePaper(
          {
            title: current.title || `DOI ${current.doi}`,
            authors: current.authors.join(', '),
            year: current.year,
            journal: current.journal,
            doi: current.doi,
            abstract: current.abstract,
            url: current.url,
          },
          importSource,
          originLabel,
        ),
      );
    }
    current = null;
    lastTag = '';
  };

  for (const rawLine of lines) {
    const match = rawLine.match(/^([A-Z0-9]{2})\s{1,2}-\s?(.*)$/);
    if (match) {
      const [, tag, val] = match;
      const value = val.trim();
      lastTag = tag;
      if (tag === 'TY') {
        flush();
        current = { authors: [] };
        continue;
      }
      if (!current) current = { authors: [] };
      if (tag === 'ER') {
        flush();
        continue;
      }
      if ((tag === 'TI' || tag === 'T1') && !current.title) {
        current.title = value;
      } else if (tag === 'AU' || tag === 'A1') {
        if (value) current.authors.push(value);
      } else if (tag === 'PY' || tag === 'Y1') {
        const y = parseInt(value.slice(0, 4), 10);
        if (Number.isFinite(y) && y > 1000 && y < 3000) current.year = y;
      } else if ((tag === 'JO' || tag === 'JF' || tag === 'T2') && !current.journal) {
        current.journal = value;
      } else if (tag === 'DO' && !current.doi) {
        current.doi = value;
      } else if (tag === 'AB' || tag === 'N2') {
        current.abstract = current.abstract ? `${current.abstract} ${value}` : value;
      } else if (tag === 'UR' && !current.url) {
        current.url = value;
      }
    } else if (current && lastTag === 'AB' && rawLine.trim()) {
      current.abstract = `${current.abstract || ''} ${rawLine.trim()}`.trim();
    }
  }
  flush();
  return papers;
}

function splitBibtexEntries(text: string): string[] {
  const entries: string[] = [];
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('@', i);
    if (at === -1) break;
    const braceStart = text.indexOf('{', at);
    if (braceStart === -1) break;
    let depth = 0;
    let j = braceStart;
    for (; j < text.length; j += 1) {
      if (text[j] === '{') depth += 1;
      else if (text[j] === '}') {
        depth -= 1;
        if (depth === 0) {
          entries.push(text.slice(at, j + 1));
          break;
        }
      }
    }
    i = j + 1;
  }
  return entries;
}

function parseBibtexFields(entry: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const firstComma = entry.indexOf(',');
  if (firstComma === -1) return fields;
  const body = entry.slice(firstComma + 1, entry.lastIndexOf('}'));

  let idx = 0;
  while (idx < body.length) {
    while (idx < body.length && /[\s,]/.test(body[idx])) idx += 1;
    if (idx >= body.length) break;
    const eq = body.indexOf('=', idx);
    if (eq === -1) break;
    const key = body.slice(idx, eq).trim().toLowerCase();
    idx = eq + 1;
    while (idx < body.length && /\s/.test(body[idx])) idx += 1;
    if (idx >= body.length) break;

    let value = '';
    if (body[idx] === '{') {
      let depth = 0;
      const start = idx + 1;
      for (; idx < body.length; idx += 1) {
        if (body[idx] === '{') depth += 1;
        else if (body[idx] === '}') {
          depth -= 1;
          if (depth === 0) {
            value = body.slice(start, idx);
            idx += 1;
            break;
          }
        }
      }
    } else if (body[idx] === '"') {
      const start = idx + 1;
      idx += 1;
      while (idx < body.length && !(body[idx] === '"' && body[idx - 1] !== '\\')) idx += 1;
      value = body.slice(start, idx);
      idx += 1;
    } else {
      const start = idx;
      while (idx < body.length && body[idx] !== ',') idx += 1;
      value = body.slice(start, idx);
    }
    if (key) {
      fields[key] = value.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
    }
  }
  return fields;
}

export function parseBibtexContent(
  text: string,
  importSource: ReferenceImportSource = 'reference-file',
  originLabel = 'import.bib',
): ResearchPaper[] {
  const entries = splitBibtexEntries(text);
  const papers: ResearchPaper[] = [];

  for (const entry of entries) {
    if (/^@(string|preamble|comment)\b/i.test(entry)) continue;
    const fields = parseBibtexFields(entry);
    if (!fields.title && !fields.doi) continue;
    const year = fields.year ? parseInt(fields.year.slice(0, 4), 10) : undefined;
    const authors = fields.author
      ? fields.author
          .split(/\s+and\s+/i)
          .map((a) => a.trim())
          .filter(Boolean)
          .join(', ')
      : '';
    papers.push(
      makePaper(
        {
          title: fields.title || `DOI ${fields.doi}`,
          authors,
          year: year && Number.isFinite(year) ? year : undefined,
          journal: fields.journal || fields.booktitle || fields.publisher,
          doi: fields.doi,
          arxivId: fields.eprint,
          abstract: fields.abstract,
          url: fields.url,
        },
        importSource,
        originLabel,
      ),
    );
  }
  return papers;
}

export function parseCslJsonContent(
  text: string,
  importSource: ReferenceImportSource = 'reference-file',
  originLabel = 'import.json',
): ResearchPaper[] {
  const parsed = JSON.parse(text);
  const items: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : parsed && typeof parsed === 'object'
        ? [parsed]
        : [];

  return items
    .filter((item) => item && (item.title || item.DOI || item.doi))
    .map((item) => {
      const authors = Array.isArray(item.author)
        ? item.author
            .map((a: any) =>
              a?.literal ? a.literal : [a?.given, a?.family].filter(Boolean).join(' ').trim(),
            )
            .filter(Boolean)
            .join(', ')
        : typeof item.author === 'string'
          ? item.author
          : '';
      const rawYear =
        item?.issued?.['date-parts']?.[0]?.[0] ??
        item?.published?.['date-parts']?.[0]?.[0] ??
        item?.year;
      const year = typeof rawYear === 'number' ? rawYear : parseInt(String(rawYear || ''), 10);
      return makePaper(
        {
          title: String(item.title || `DOI ${item.DOI || item.doi}`),
          authors,
          year: Number.isFinite(year) && year > 1000 ? year : undefined,
          journal: item['container-title'] || item.journal,
          doi: item.DOI || item.doi,
          abstract: item.abstract,
          url: item.URL || item.url,
        },
        importSource,
        originLabel,
      );
    });
}

async function tryParseRisWithCitationJs(
  text: string,
  importSource: ReferenceImportSource,
  originLabel: string,
): Promise<ResearchPaper[] | null> {
  try {
    const core: any = await import('@citation-js/core');
    await import('@citation-js/plugin-ris');
    const cite = new core.Cite(text);
    const data = cite?.data;
    if (Array.isArray(data) && data.length > 0) {
      return parseCslJsonContent(JSON.stringify(data), importSource, originLabel);
    }
  } catch {
    // Fall back to deterministic parser below
  }
  return null;
}

export async function importReferenceFile(
  file: File,
  existingPapers: ResearchPaper[],
  importSource: ReferenceImportSource = 'reference-file',
): Promise<BridgeImportResult> {
  const text = await file.text();
  const lower = file.name.toLowerCase();
  const trimmed = text.trim();

  let format: 'ris' | 'bib' | 'csl-json' = 'ris';
  let parsed: ResearchPaper[] = [];

  if (lower.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    format = 'csl-json';
    parsed = parseCslJsonContent(text, importSource, file.name);
  } else if (lower.endsWith('.bib') || /^@\w+\s*\{/m.test(trimmed)) {
    format = 'bib';
    parsed = parseBibtexContent(text, importSource, file.name);
  } else {
    format = 'ris';
    parsed =
      (await tryParseRisWithCitationJs(text, importSource, file.name)) ||
      parseRisContent(text, importSource, file.name);
  }

  const { papers: hydrated, hitCount } = await hydrateFromRegistry(parsed);
  const { unique, duplicatesSkipped } = deduplicateAgainstExisting(hydrated, existingPapers);

  return {
    papers: unique,
    totalParsed: parsed.length,
    registryHits: hitCount,
    duplicatesSkipped,
    format,
  };
}

// ---------------------------------------------------------------------------
// 2. Exporters: RIS, BibTeX, CSL-JSON
// ---------------------------------------------------------------------------

export function exportToCslJson(papers: ResearchPaper[]): string {
  const csl = papers.map((p) => {
    const w = withWorkId(p);
    const authors = authorNames(w).map((name) => {
      const parts = name.trim().split(/\s+/);
      if (parts.length >= 2) {
        const family = parts.pop()!;
        return { given: parts.join(' '), family };
      }
      return { literal: name };
    });
    const entry: Record<string, unknown> = {
      id: w.id,
      type: 'article-journal',
      title: w.title,
    };
    if (authors.length > 0) entry.author = authors;
    if (w.year && Number.isFinite(w.year)) entry.issued = { 'date-parts': [[w.year]] };
    if (w.journal) entry['container-title'] = w.journal;
    if (w.doi) entry.DOI = w.doi;
    if (w.sourceURL) entry.URL = w.sourceURL;
    if (w.abstract) entry.abstract = w.abstract;
    return entry;
  });
  return JSON.stringify(csl, null, 2);
}

export function exportPapersByFormat(
  papers: ResearchPaper[],
  format: 'ris' | 'bib' | 'csl-json',
): { content: string; filename: string; mimeType: string } {
  const dateStamp = new Date().toISOString().slice(0, 10);
  if (format === 'bib') {
    return {
      content: exportToBibTeX(papers),
      filename: `s3a-verified-references-${dateStamp}.bib`,
      mimeType: 'application/x-bibtex;charset=utf-8',
    };
  }
  if (format === 'csl-json') {
    return {
      content: exportToCslJson(papers),
      filename: `s3a-verified-references-${dateStamp}.json`,
      mimeType: 'application/json;charset=utf-8',
    };
  }
  return {
    content: exportToRIS(papers),
    filename: `s3a-verified-references-${dateStamp}.ris`,
    mimeType: 'application/x-research-info-systems;charset=utf-8',
  };
}

export function triggerBridgeDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// 3. Obsidian Vault Import -> S3A Verification On-Ramp (Import-Only)
// ---------------------------------------------------------------------------

interface ParsedObsidianNote {
  filename: string;
  title?: string;
  authors?: string;
  year?: number;
  doi?: string;
  arxivId?: string;
  citekey?: string;
  journal?: string;
  url?: string;
  inlineDois: string[];
  inlineArxivIds: string[];
}

function stripYamlQuotes(v: string): string {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function parseObsidianMarkdownNote(markdown: string, filename: string): ParsedObsidianNote {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  let body = normalized;
  const frontmatter: Record<string, string | string[]> = {};

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fmMatch) {
    const rawFm = fmMatch[1];
    body = normalized.slice(fmMatch[0].length);
    const fmLines = rawFm.split('\n');
    let activeListKey: string | null = null;

    for (const line of fmLines) {
      const listItem = line.match(/^\s*-\s+(.*)$/);
      if (listItem && activeListKey) {
        const prev = frontmatter[activeListKey];
        const arr = Array.isArray(prev) ? prev : [];
        arr.push(stripYamlQuotes(listItem[1]));
        frontmatter[activeListKey] = arr;
        continue;
      }

      const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) {
        activeListKey = null;
        continue;
      }
      const key = kv[1].toLowerCase();
      const val = kv[2].trim();
      if (!val) {
        activeListKey = key;
        frontmatter[key] = [];
      } else if (val.startsWith('[') && val.endsWith(']')) {
        activeListKey = null;
        frontmatter[key] = val
          .slice(1, -1)
          .split(',')
          .map((x) => stripYamlQuotes(x))
          .filter(Boolean);
      } else {
        activeListKey = null;
        frontmatter[key] = stripYamlQuotes(val);
      }
    }
  }

  const getStr = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = frontmatter[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (Array.isArray(v) && v.length > 0) return v.join(', ');
    }
    return undefined;
  };

  const rawYear = getStr('year', 'date', 'published');
  const yearMatch = rawYear?.match(/\b(19|20)\d{2}\b/);
  const year = yearMatch ? parseInt(yearMatch[0], 10) : undefined;

  const fmDoi = normalizeDoi(getStr('doi')) || undefined;
  const fmArxiv = normalizeArxivId(getStr('arxiv', 'arxiv_id')) || undefined;

  const inlineDois = new Set<string>();
  const doiRegex = /(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)(10\.\d{4,9}\/[^\s\]\)"'>,;]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = doiRegex.exec(body)) !== null) {
    const d = normalizeDoi(m[1]);
    if (d) inlineDois.add(d);
  }
  if (fmDoi) inlineDois.delete(fmDoi);

  const inlineArxivIds = new Set<string>();
  const arxivRegex = /(?:https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*)(\d{4}\.\d{4,5}|[a-z][a-z.-]+\/\d{7})(?:v\d+)?(?:\.pdf)?/gi;
  while ((m = arxivRegex.exec(body)) !== null) {
    const a = normalizeArxivId(m[1]);
    if (a) inlineArxivIds.add(a);
  }
  if (fmArxiv) inlineArxivIds.delete(fmArxiv);

  const fallbackTitle = filename.replace(/^.*\//, '').replace(/\.md$/i, '');

  return {
    filename,
    title: getStr('title') || fallbackTitle,
    authors: getStr('authors', 'author'),
    year,
    doi: fmDoi,
    arxivId: fmArxiv,
    citekey: getStr('citekey', 'citation_key', 'bibtex_key'),
    journal: getStr('journal', 'venue', 'publication'),
    url: getStr('url'),
    inlineDois: Array.from(inlineDois),
    inlineArxivIds: Array.from(inlineArxivIds),
  };
}

export async function extractObsidianNotesFromFiles(
  files: File[],
): Promise<Array<{ filename: string; content: string }>> {
  const notes: Array<{ filename: string; content: string }> = [];

  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.md')) {
      notes.push({ filename: file.name, content: await file.text() });
    } else if (lower.endsWith('.zip')) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const unzipped = unzipSync(buf);
      for (const [entryPath, data] of Object.entries(unzipped)) {
        if (
          entryPath.toLowerCase().endsWith('.md') &&
          !entryPath.includes('__MACOSX') &&
          !entryPath.split('/').some((seg) => seg.startsWith('.'))
        ) {
          notes.push({ filename: entryPath, content: strFromU8(data) });
        }
      }
    }
  }

  return notes;
}

export async function verifyObsidianVaultFiles(
  files: File[],
  existingPapers: ResearchPaper[],
): Promise<ObsidianVaultVerificationSummary> {
  const notes = await extractObsidianNotesFromFiles(files);
  const candidates: Array<{ paper: ResearchPaper; noteFilename: string; citekey?: string }> = [];
  const seenKeys = new Set<string>();

  for (const note of notes) {
    const parsed = parseObsidianMarkdownNote(note.content, note.filename);

    const primaryPaper = makePaper(
      {
        title: parsed.title || note.filename,
        authors: parsed.authors,
        year: parsed.year,
        doi: parsed.doi,
        arxivId: parsed.arxivId,
        journal: parsed.journal,
        url: parsed.url,
      },
      'obsidian',
      note.filename,
    );
    const primaryKey = canonicalBridgeKey(primaryPaper);
    if (!seenKeys.has(primaryKey)) {
      seenKeys.add(primaryKey);
      candidates.push({ paper: primaryPaper, noteFilename: note.filename, citekey: parsed.citekey });
    }

    for (const extraDoi of parsed.inlineDois) {
      const extra = makePaper({ title: `DOI ${extraDoi}`, doi: extraDoi }, 'obsidian', note.filename);
      const k = canonicalBridgeKey(extra);
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        candidates.push({ paper: extra, noteFilename: note.filename });
      }
    }

    for (const extraArxiv of parsed.inlineArxivIds) {
      const extra = makePaper({ title: `arXiv:${extraArxiv}`, arxivId: extraArxiv }, 'obsidian', note.filename);
      const k = canonicalBridgeKey(extra);
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        candidates.push({ paper: extra, noteFilename: note.filename });
      }
    }
  }

  const { papers: hydrated } = await hydrateFromRegistry(candidates.map((c) => c.paper));

  let registryVerifiedCount = 0;
  let newlyCheckedCount = 0;
  let flaggedOrMissingDoiCount = 0;
  const items: ObsidianVaultItemResult[] = [];
  const existingKeys = new Set(existingPapers.map((p) => canonicalBridgeKey(p)));

  for (let i = 0; i < hydrated.length; i += 1) {
    const paper = hydrated[i];
    const meta = candidates[i];
    const alreadyStaged = existingKeys.has(canonicalBridgeKey(paper));

    if (paper.isRetracted || paper.registryStatus === 'retracted' || paper.registryStatus === 'withdrawn') {
      flaggedOrMissingDoiCount += 1;
      items.push({
        paper,
        noteFilename: meta.noteFilename,
        citekey: meta.citekey,
        status: 'retracted_or_flagged',
        detail: `Flagged as ${paper.registryStatus || 'retracted'} in Verified Registry${alreadyStaged ? ' (already staged)' : ''}`,
      });
      continue;
    }

    if (paper.registryStatus === 'verified') {
      registryVerifiedCount += 1;
      items.push({
        paper,
        noteFilename: meta.noteFilename,
        citekey: meta.citekey,
        status: 'registry_verified',
        detail: `Registry Verified (${paper.registrySource || 'GCP Registry'})${alreadyStaged ? ' • already staged' : ''}`,
      });
      continue;
    }

    if (paper.doi) {
      try {
        const work = await fetchWorkByDoi(paper.doi);
        if (work) {
          const mapped = mapCrossrefItemToPaper(work);
          const isRetracted = Boolean(
            (work as any)['update-to']?.some?.((u: any) => /retract/i.test(String(u?.type || ''))) ||
              /\bretracted\b/i.test(mapped.title || ''),
          );
          newlyCheckedCount += 1;
          const enriched: ResearchPaper = {
            ...paper,
            title: mapped.title || paper.title,
            authors: mapped.authors || paper.authors,
            year: mapped.year || paper.year,
            journal: mapped.journal || paper.journal,
            abstract: mapped.abstract || paper.abstract,
            sourceURL: mapped.sourceURL || paper.sourceURL,
            isRetracted: isRetracted || paper.isRetracted,
          };
          if (enriched.isRetracted) {
            flaggedOrMissingDoiCount += 1;
            items.push({
              paper: enriched,
              noteFilename: meta.noteFilename,
              citekey: meta.citekey,
              status: 'retracted_or_flagged',
              detail: 'Crossref retraction notice detected',
            });
          } else {
            items.push({
              paper: enriched,
              noteFilename: meta.noteFilename,
              citekey: meta.citekey,
              status: 'newly_verified',
              detail: 'Verified via Crossref DOI lookup',
            });
          }
          continue;
        }
      } catch {
        // Fall through to missing/unverified DOI flag
      }
    }

    flaggedOrMissingDoiCount += 1;
    items.push({
      paper,
      noteFilename: meta.noteFilename,
      citekey: meta.citekey,
      status: 'missing_doi',
      detail: paper.doi ? 'DOI could not be verified' : 'Missing DOI (metadata only)',
    });
  }

  return {
    totalNotesScanned: notes.length,
    totalReferences: items.length,
    registryVerifiedCount,
    newlyCheckedCount,
    flaggedOrMissingDoiCount,
    items,
  };
}

// ---------------------------------------------------------------------------
// 4. Optional Zotero Collection Sync (via server.ts /api/bridge/zotero/* proxy)
// ---------------------------------------------------------------------------

export interface ZoteroCredentials {
  userId: string;
  apiKey: string;
  libraryType: 'users' | 'groups';
}

function zoteroHeaders(creds: ZoteroCredentials): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-zotero-user-id': creds.userId.trim(),
    'x-zotero-api-key': creds.apiKey.trim(),
    'x-zotero-library-type': creds.libraryType,
  };
}

export async function listZoteroCollections(creds: ZoteroCredentials): Promise<ZoteroCollectionInfo[]> {
  const resp = await fetch('/api/bridge/zotero/collections', {
    method: 'GET',
    credentials: 'same-origin',
    headers: zoteroHeaders(creds),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `Zotero API error (${resp.status})`);
  }
  return Array.isArray(data.collections) ? data.collections : [];
}

export async function pullZoteroCollection(
  creds: ZoteroCredentials,
  collectionKey: string,
  collectionName: string,
  existingPapers: ResearchPaper[],
): Promise<BridgeImportResult> {
  const resp = await fetch('/api/bridge/zotero/pull', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { ...zoteroHeaders(creds), ...(await csrfHeaders()) },
    body: JSON.stringify({ collectionKey }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `Zotero pull failed (${resp.status})`);
  }

  const rawItems: any[] = Array.isArray(data.items) ? data.items : [];
  const parsed = rawItems.map((item) =>
    makePaper(
      {
        title: item.title || 'Untitled Zotero Item',
        authors: item.authors || '',
        year: item.year,
        doi: item.doi,
        journal: item.journal,
        abstract: item.abstract,
        url: item.url,
        scholarKey: item.key,
      },
      'zotero',
      collectionName || collectionKey,
    ),
  );

  const { papers: hydrated, hitCount } = await hydrateFromRegistry(parsed);
  const { unique, duplicatesSkipped } = deduplicateAgainstExisting(hydrated, existingPapers);

  return {
    papers: unique,
    totalParsed: parsed.length,
    registryHits: hitCount,
    duplicatesSkipped,
    format: 'zotero-api',
  };
}

export async function pushPapersToZoteroCollection(
  creds: ZoteroCredentials,
  collectionKey: string,
  papers: ResearchPaper[],
): Promise<{ createdCount: number; message: string }> {
  // Privacy boundary: only public bibliographic metadata is sent to Zotero
  const payload = papers.map((p) => ({
    title: p.title,
    authors: authorNames(p),
    year: p.year,
    doi: p.doi,
    journal: p.journal,
    url: p.sourceURL,
    abstract: p.abstract,
  }));

  const resp = await fetch('/api/bridge/zotero/push', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { ...zoteroHeaders(creds), ...(await csrfHeaders()) },
    body: JSON.stringify({ collectionKey, papers: payload }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `Zotero push failed (${resp.status})`);
  }
  return {
    createdCount: typeof data.createdCount === 'number' ? data.createdCount : payload.length,
    message: data.message || 'Pushed papers to Zotero collection.',
  };
}
