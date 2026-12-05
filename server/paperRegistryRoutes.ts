/**
 * Server-side proxy & local-cache bridge for the GCP Verified Paper Registry.
 * Keeps GCP_REGISTRY_URL and GCP_REGISTRY_TOKEN strictly on the server (never in client bundle)
 * and enforces the public-scholarly-data-only privacy boundary on writes.
 */
import type { Express, Request, Response } from "express";
import fs from "fs";
import { dataFile } from "./dataDir";
import { allowlistedRequest, createHostAllowlist, hostsOfUrls } from "./safeFetch";

function registryHosts(baseUrl: string) {
  return createHostAllowlist(hostsOfUrls([baseUrl]));
}

export interface ServerRegistryEntry {
  canonical_id: string;
  version_tag: string;
  content_sha256: string;
  status: "verified" | "superseded" | "corrected" | "retracted" | "withdrawn";
  status_checked_at: string;
  superseded_by_id: string | null;
  title: string;
  authors: string[];
  year: number;
  abstract: string;
  topic_keywords: string[];
  url?: string;
  pdf_url?: string;
  journal?: string;
  citations?: number;
  cached_citations?: Record<string, string>;
  summary?: string;
  verified_by: {
    existence_source: string;
    three_pass_verified: boolean;
    human_confirmed: boolean;
    human_actor: string;
    verified_at: string;
  };
}

const CACHE_FILENAME = "verified_paper_registry.json";

function getGcpConfig() {
  const baseUrl = (
    process.env.GCP_REGISTRY_URL ||
    process.env.S3A_REGISTRY_URL ||
    process.env.VITE_S3A_REGISTRY_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const token = (process.env.GCP_REGISTRY_TOKEN || process.env.S3A_REGISTRY_TOKEN || "").trim();
  return { baseUrl: baseUrl || null, token: token || null };
}

function authHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

function readLocalCache(): ServerRegistryEntry[] {
  try {
    const file = dataFile(CACHE_FILENAME);
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalCache(entries: ServerRegistryEntry[]): void {
  try {
    const file = dataFile(CACHE_FILENAME);
    fs.writeFileSync(file, JSON.stringify(entries, null, 2), "utf8");
  } catch {
    // Non-fatal in read-only test environments
  }
}

export function normalizeDoi(doi?: string | null): string | null {
  if (!doi || typeof doi !== "string") return null;
  const cleaned = doi
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .trim()
    .toLowerCase();
  return cleaned || null;
}

export function canonicalKeyFromFields(fields: {
  doi?: string | null;
  title?: string | null;
  year?: number | string | null;
  firstAuthor?: string | null;
}): string {
  const normDoi = normalizeDoi(fields.doi);
  if (normDoi) return normDoi;
  const normTitle = String(fields.title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const normYear = String(fields.year || "").trim();
  const normAuthor = String(fields.firstAuthor || "")
    .toLowerCase()
    .split(",")[0]
    .trim()
    .split(/\s+/)
    .pop() || "";
  return `${normTitle}::${normYear}::${normAuthor}`;
}

/** Strictly allowlist public scholarly fields — never store private notes, questions, or IRB/committee comments. */
function sanitizePublicEntry(raw: any): ServerRegistryEntry | null {
  if (!raw || typeof raw !== "object" || !raw.canonical_id || !raw.title) return null;
  const vb = raw.verified_by || {};
  return {
    canonical_id: String(raw.canonical_id).trim(),
    version_tag: String(raw.version_tag || "v1.0.0"),
    content_sha256: String(raw.content_sha256 || ""),
    status: ["verified", "superseded", "corrected", "retracted", "withdrawn"].includes(raw.status)
      ? raw.status
      : "verified",
    status_checked_at: String(raw.status_checked_at || new Date().toISOString()),
    superseded_by_id: raw.superseded_by_id ? String(raw.superseded_by_id) : null,
    title: String(raw.title).trim(),
    authors: Array.isArray(raw.authors) ? raw.authors.map((a: any) => String(a).trim()).filter(Boolean) : [],
    year: Number(raw.year) || 0,
    abstract: String(raw.abstract || ""),
    topic_keywords: Array.isArray(raw.topic_keywords)
      ? raw.topic_keywords.map((k: any) => String(k).trim()).filter(Boolean)
      : [],
    ...(raw.url ? { url: String(raw.url) } : {}),
    ...(raw.pdf_url ? { pdf_url: String(raw.pdf_url) } : {}),
    ...(raw.journal ? { journal: String(raw.journal) } : {}),
    ...(typeof raw.citations === "number" ? { citations: raw.citations } : {}),
    ...(raw.cached_citations && typeof raw.cached_citations === "object"
      ? { cached_citations: raw.cached_citations }
      : {}),
    ...(raw.summary ? { summary: String(raw.summary) } : {}),
    verified_by: {
      existence_source: String(vb.existence_source || "scholar-explorer"),
      three_pass_verified: Boolean(vb.three_pass_verified),
      human_confirmed: Boolean(vb.human_confirmed),
      human_actor: String(vb.human_actor || "researcher"),
      verified_at: String(vb.verified_at || new Date().toISOString()),
    },
  };
}

export function registerPaperRegistryRoutes(app: Express): void {
  // Search verified registry (remote GCP first, local server cache fallback)
  app.get("/api/registry/search", async (req: Request, res: Response) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const { baseUrl, token } = getGcpConfig();

    if (baseUrl) {
      try {
        const resp = await allowlistedRequest(
          `${baseUrl}/api/v1/registry/search?q=${encodeURIComponent(q)}&limit=${limit}`,
          registryHosts(baseUrl),
          { headers: authHeaders(token), timeoutMs: 4000 }
        );
        if (resp.ok) {
          const data = (await resp.json()) as { hits?: ServerRegistryEntry[] };
          return res.json({ hits: data.hits ?? [], remote: true });
        }
      } catch {
        // Graceful fallback to local server cache
      }
    }

    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const entries = readLocalCache();
    const hits = entries
      .filter((e) => {
        if (terms.length === 0) return true;
        const hay = `${e.canonical_id} ${e.title} ${e.authors.join(" ")} ${e.abstract} ${e.topic_keywords.join(" ")}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, limit);

    res.json({ hits, remote: false });
  });

  // Batch canonical lookup by DOI or normalized title+year+firstAuthor
  app.post("/api/registry/lookup", async (req: Request, res: Response) => {
    const items = Array.isArray(req.body?.papers) ? req.body.papers : [];
    const { baseUrl, token } = getGcpConfig();

    if (baseUrl) {
      try {
        const resp = await allowlistedRequest(`${baseUrl}/api/v1/registry/lookup`, registryHosts(baseUrl), {
          method: "POST",
          headers: authHeaders(token),
          body: JSON.stringify({ papers: items }),
          timeoutMs: 4000,
        });
        if (resp.ok) {
          const data = (await resp.json()) as { matches?: Record<string, ServerRegistryEntry> };
          return res.json({ matches: data.matches ?? {}, remote: true });
        }
      } catch {
        // Fall through to local server cache
      }
    }

    const entries = readLocalCache();
    const byKey = new Map<string, ServerRegistryEntry>();
    for (const entry of entries) {
      const doiKey = normalizeDoi(entry.canonical_id);
      if (doiKey) byKey.set(doiKey, entry);
      const fallbackKey = canonicalKeyFromFields({
        title: entry.title,
        year: entry.year,
        firstAuthor: entry.authors?.[0],
      });
      byKey.set(fallbackKey, entry);
    }

    const matches: Record<string, ServerRegistryEntry> = {};
    for (const item of items) {
      const doiKey = normalizeDoi(item?.doi);
      const fallbackKey = canonicalKeyFromFields(item || {});
      const hit = (doiKey && byKey.get(doiKey)) || byKey.get(fallbackKey);
      if (hit) {
        matches[String(item.id || doiKey || fallbackKey)] = hit;
      }
    }

    res.json({ matches, remote: false });
  });

  // Write-through promotion of public verified paper record
  app.post("/api/registry/upsert", async (req: Request, res: Response) => {
    const sanitized = sanitizePublicEntry(req.body?.entry ?? req.body);
    if (!sanitized) {
      return res.status(400).json({ error: "Invalid public paper registry entry." });
    }

    // Update local server cache first
    const existing = readLocalCache().filter((e) => e.canonical_id !== sanitized.canonical_id);
    existing.unshift(sanitized);
    writeLocalCache(existing);

    const { baseUrl, token } = getGcpConfig();
    let remoteSynced = false;
    if (baseUrl) {
      try {
        const resp = await allowlistedRequest(`${baseUrl}/api/v1/registry/upsert`, registryHosts(baseUrl), {
          method: "POST",
          headers: authHeaders(token),
          body: JSON.stringify(sanitized),
          timeoutMs: 5000,
        });
        remoteSynced = resp.ok;
      } catch {
        remoteSynced = false;
      }
    }

    res.json({ ok: true, entry: sanitized, remote: remoteSynced });
  });

  // Alerts proxy
  app.get("/api/registry/alerts", async (req: Request, res: Response) => {
    const workspaceId = typeof req.query.workspace_id === "string" ? req.query.workspace_id : "";
    const { baseUrl, token } = getGcpConfig();
    if (baseUrl) {
      try {
        const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : "";
        const resp = await allowlistedRequest(`${baseUrl}/api/v1/registry/alerts${qs}`, registryHosts(baseUrl), {
          headers: authHeaders(token),
          timeoutMs: 4000,
        });
        if (resp.ok) {
          const data = (await resp.json()) as { alerts?: any[] };
          return res.json({ alerts: data.alerts ?? [], remote: true });
        }
      } catch {
        // Fallback to empty
      }
    }
    res.json({ alerts: [], remote: false });
  });
}
