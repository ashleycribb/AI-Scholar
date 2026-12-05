/**
 * Lightweight user-scoped Zotero Web API v3 proxy (/api/bridge/zotero/*).
 * Credentials are passed per-request in headers and forwarded directly to
 * api.zotero.org without ever storing them on disk or in the shared Registry.
 */
import type { Express, Request, Response } from "express";
import { allowlistedRequest, createHostAllowlist } from "./safeFetch";

const ZOTERO_HOSTS = createHostAllowlist(["api.zotero.org"]);

interface ZoteroHeaderCreds {
  userId: string;
  apiKey: string;
  libraryType: "users" | "groups";
}

function parseZoteroHeaders(req: Request, res: Response): ZoteroHeaderCreds | null {
  const userId = String(req.header("x-zotero-user-id") || "").trim();
  const apiKey = String(req.header("x-zotero-api-key") || "").trim();
  const rawType = String(req.header("x-zotero-library-type") || "users").trim().toLowerCase();
  const libraryType: "users" | "groups" = rawType === "groups" ? "groups" : "users";

  if (!userId || !/^[A-Za-z0-9_-]+$/.test(userId)) {
    res.status(400).json({ error: "Valid Zotero User or Group ID is required." });
    return null;
  }
  if (!apiKey) {
    res.status(400).json({ error: "Zotero API key is required." });
    return null;
  }
  return { userId, apiKey, libraryType };
}

export function registerZoteroBridgeRoutes(app: Express): void {
  app.get("/api/bridge/zotero/collections", async (req: Request, res: Response) => {
    const creds = parseZoteroHeaders(req, res);
    if (!creds) return;

    try {
      const upstream = await allowlistedRequest(
        `https://api.zotero.org/${creds.libraryType}/${creds.userId}/collections?limit=100`,
        ZOTERO_HOSTS,
        {
          headers: {
            "Zotero-API-Version": "3",
            "Zotero-API-Key": creds.apiKey,
          },
          timeoutMs: 10000,
        },
      );
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => "");
        return res.status(upstream.status).json({
          error: `Zotero API returned ${upstream.status}${text ? `: ${text.slice(0, 160)}` : ""}`,
        });
      }
      const raw = (await upstream.json()) as Array<{
        key: string;
        data?: { name?: string };
        meta?: { numItems?: number };
      }>;
      const collections = (Array.isArray(raw) ? raw : []).map((c) => ({
        key: c.key,
        name: c.data?.name || c.key,
        numItems: c.meta?.numItems,
      }));
      return res.json({ collections });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || "Failed to reach Zotero API." });
    }
  });

  app.post("/api/bridge/zotero/pull", async (req: Request, res: Response) => {
    const creds = parseZoteroHeaders(req, res);
    if (!creds) return;

    const collectionKey = String(req.body?.collectionKey || "all").trim();
    if (collectionKey !== "all" && !/^[A-Za-z0-9_-]+$/.test(collectionKey)) {
      return res.status(400).json({ error: "Invalid Zotero collection key." });
    }

    const endpoint =
      collectionKey === "all"
        ? `https://api.zotero.org/${creds.libraryType}/${creds.userId}/items/top?limit=100`
        : `https://api.zotero.org/${creds.libraryType}/${creds.userId}/collections/${collectionKey}/items/top?limit=100`;

    try {
      const upstream = await allowlistedRequest(endpoint, ZOTERO_HOSTS, {
        headers: {
          "Zotero-API-Version": "3",
          "Zotero-API-Key": creds.apiKey,
        },
        timeoutMs: 12000,
      });
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => "");
        return res.status(upstream.status).json({
          error: `Zotero pull failed (${upstream.status})${text ? `: ${text.slice(0, 160)}` : ""}`,
        });
      }
      const raw = (await upstream.json()) as Array<{ key: string; data?: Record<string, any> }>;
      const items = (Array.isArray(raw) ? raw : [])
        .filter((entry) => entry?.data && entry.data.itemType !== "attachment" && entry.data.itemType !== "note")
        .map((entry) => {
          const d = entry.data!;
          const creators = Array.isArray(d.creators)
            ? d.creators
                .map((c: any) =>
                  c?.name ? String(c.name) : [c?.firstName, c?.lastName].filter(Boolean).join(" ").trim(),
                )
                .filter(Boolean)
                .join(", ")
            : "";
          const yearMatch = String(d.date || "").match(/\b(19|20)\d{2}\b/);
          return {
            key: entry.key,
            title: String(d.title || "Untitled Zotero Item"),
            authors: creators,
            year: yearMatch ? parseInt(yearMatch[0], 10) : undefined,
            doi: d.DOI ? String(d.DOI) : undefined,
            journal: d.publicationTitle || d.bookTitle || d.proceedingsTitle || undefined,
            abstract: d.abstractNote ? String(d.abstractNote) : undefined,
            url: d.url ? String(d.url) : undefined,
          };
        });

      return res.json({ items });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || "Failed to pull from Zotero API." });
    }
  });

  app.post("/api/bridge/zotero/push", async (req: Request, res: Response) => {
    const creds = parseZoteroHeaders(req, res);
    if (!creds) return;

    const collectionKey = String(req.body?.collectionKey || "").trim();
    if (collectionKey && collectionKey !== "all" && !/^[A-Za-z0-9_-]+$/.test(collectionKey)) {
      return res.status(400).json({ error: "Invalid Zotero collection key." });
    }

    const papers = Array.isArray(req.body?.papers) ? req.body.papers : [];
    if (papers.length === 0) {
      return res.status(400).json({ error: "No papers provided to push." });
    }

    const zoteroItems = papers.slice(0, 50).map((p: any) => {
      const authors = Array.isArray(p.authors) ? p.authors : [];
      const creators = authors.map((name: string) => {
        const parts = String(name).trim().split(/\s+/);
        if (parts.length >= 2) {
          const lastName = parts.pop()!;
          return { creatorType: "author", firstName: parts.join(" "), lastName };
        }
        return { creatorType: "author", name: String(name).trim() };
      });
      return {
        itemType: "journalArticle",
        title: String(p.title || "Untitled"),
        creators,
        date: p.year ? String(p.year) : "",
        DOI: p.doi ? String(p.doi) : "",
        publicationTitle: p.journal ? String(p.journal) : "",
        url: p.url ? String(p.url) : "",
        abstractNote: p.abstract ? String(p.abstract) : "",
        ...(collectionKey && collectionKey !== "all" ? { collections: [collectionKey] } : {}),
      };
    });

    try {
      const upstream = await allowlistedRequest(
        `https://api.zotero.org/${creds.libraryType}/${creds.userId}/items`,
        ZOTERO_HOSTS,
        {
          method: "POST",
          headers: {
            "Zotero-API-Version": "3",
            "Zotero-API-Key": creds.apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(zoteroItems),
          timeoutMs: 12000,
        },
      );
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => "");
        return res.status(upstream.status).json({
          error: `Zotero push failed (${upstream.status})${text ? `: ${text.slice(0, 160)}` : ""}`,
        });
      }
      const result = (await upstream.json().catch(() => ({}))) as {
        successful?: Record<string, unknown>;
      };
      const createdCount = result?.successful ? Object.keys(result.successful).length : zoteroItems.length;
      return res.json({
        createdCount,
        message: `Pushed ${createdCount} verified paper(s) to Zotero.`,
      });
    } catch (error: any) {
      return res.status(502).json({ error: error?.message || "Failed to push to Zotero API." });
    }
  });
}
