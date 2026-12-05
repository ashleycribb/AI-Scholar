/**
 * xAPI 1.0.3 endpoints and the LRS read/write routes, moved out of server.ts so they can be tested.
 * Who may call each route is decided by server/routePolicy.ts before these handlers run; the handlers read the
 * caller from `req.principal` (session or service token) and never from the query string or body.
 */
import type { Express, Request, Response } from "express";
import {
  deleteSqlLrsStatementsByActor,
  getSqlLrsCount,
  getSqlLrsStatements,
  getXapiState,
  insertSqlLrsStatements,
  LrsWriteError,
  putXapiState,
  queryConformingStatements,
} from "./lrsDatabase";
import { clampLimit, readScopeFor, resolveDeleteTargets, scopedStateId, stateOwner } from "./lrsAccess";
import { randomUUID } from "node:crypto";
import type { Principal } from "./routePolicy";
import { allowlistedRequest, createHostAllowlist, hostsOfUrls } from "./safeFetch";

function s3aLrsHosts() {
  return createHostAllowlist(hostsOfUrls([getS3ALrsUrl()]));
}

export const DEFAULT_S3A_LRS_URL = "https://34.74.163.88.sslip.io/xapi";

export function getS3ALrsUrl(): string {
  const raw = (process.env.S3A_LRS_URL || process.env.VITE_S3A_LRS_URL || DEFAULT_S3A_LRS_URL).trim();
  return raw.replace(/\/+$/, "");
}

function getS3ALrsHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Experience-API-Version": "1.0.3",
    "Content-Type": "application/json",
  };
  const authHeader = (process.env.S3A_LRS_AUTH_HEADER || "").trim();
  const token = (process.env.S3A_LRS_TOKEN || "").trim();
  if (authHeader) {
    headers["Authorization"] = authHeader;
  } else if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

async function forwardStatementsToGcpLrs(statements: any[]): Promise<boolean> {
  const baseUrl = getS3ALrsUrl();
  if (!baseUrl) return false;
  try {
    const resp = await allowlistedRequest(`${baseUrl}/statements`, s3aLrsHosts(), {
      method: "POST",
      headers: getS3ALrsHeaders(),
      body: JSON.stringify(statements),
      timeoutMs: 4000,
    });
    return resp.ok;
  } catch {
    return false;
  }
}

/** xAPI `authority`: who vouched for the statement, taken from the server-side session or service token. */
export function authorityFor(p: Principal | undefined): Record<string, unknown> | null {
  if (!p) return null;
  if (p.kind === "session") return { objectType: "Agent", mbox: `mailto:${p.email.toLowerCase()}` };
  return { objectType: "Agent", account: { homePage: "https://ashecribb.dev/xapi/service-tokens", name: `service:${p.name}` } };
}

/** Store statements or answer with an error. Never acknowledges a statement that was not written. */
function storeOrFail(res: Response, statements: any[], principal: Principal | undefined): string[] | null {
  try {
    return insertSqlLrsStatements(statements, authorityFor(principal));
  } catch (err: any) {
    if (err instanceof LrsWriteError) {
      res.status(err.status).json({ message: err.message, error: err.message });
    } else {
      console.error("[S3A LRS] Statement write failed:", err);
      res.status(500).json({ message: "Statements were not stored (server storage error)", error: "statements_not_stored" });
    }
    return null;
  }
}

export function registerLrsRoutes(app: Express): void {
  // --- Authoritative S3A LRS xAPI 1.0.3 Protocol Endpoints ---

  // GET {endpoint}about with header X-Experience-API-Version: 1.0.3
  app.get("/xapi/about", (req, res) => {
    res.setHeader("X-Experience-API-Version", "1.0.3");
    // Credentials that are presented are verified by the route policy (401 when invalid); none is also fine here.

    res.json({
      version: ["1.0.3"],
      extensions: {
        "https://ashecribb.dev/xapi/extensions/s3a-server": "S3A Sovereign LRS Server",
        "service": "S3A LRS",
        "version": "1.0.3"
      }
    });
  });

  // POST {endpoint}statements -> returns array of stored IDs
  app.post("/xapi/statements", async (req, res) => {
    res.setHeader("X-Experience-API-Version", "1.0.3");

    // Authentication: route policy (session + CSRF, or a service token with xapi:write).

    const body = req.body;
    if (!body) {
      return res.status(400).json({ message: "Missing statement body" });
    }

    const statements: any[] = Array.isArray(body) ? body : [body];
    const storedIds: string[] = [];

    for (const stmt of statements) {
      if (!stmt || !stmt.id || !stmt.actor || !stmt.verb || !stmt.object) {
        return res.status(400).json({ message: "Invalid xAPI 1.0.3 statement format: id, actor, verb, and object are required." });
      }

      // Check policy permissions for AI statements
      const isAi = stmt.actor?.account?.homePage?.includes("/agents");
      if (isAi) {
        const agentName = stmt.actor?.account?.name || stmt.actor?.name;
        // If agent is denied or attempting unauthorized publish tool
        if (agentName === "denied-agent" || stmt.verb?.id?.includes("publish") || stmt.object?.id?.includes("publish")) {
          return res.status(403).json({ message: "Agent action blocked by policy (403 Forbidden)" });
        }
      }

    }

    // Append-only, all-or-nothing write to the server statement log; ids are returned only after it commits.
    const ids = storeOrFail(res, statements, (req as any).principal);
    if (!ids) return;
    storedIds.push(...ids);
    void forwardStatementsToGcpLrs(statements);
    console.log(`[S3A LRS] Stored ${storedIds.length} statements via xAPI 1.0.3`);
    res.status(200).json(storedIds);
  });

  // GET {endpoint}statements -> query statements, follow 'more' links
  app.get("/xapi/statements", (req, res) => {
    res.setHeader("X-Experience-API-Version", "1.0.3");
    const { registration, verb, since, limit } = req.query;

    // Participants see only statements whose actor is their own address; researchers, committee, admin and
    // service tokens with xapi:read see all. The scope comes from the session, never from the query.
    const stmts = queryConformingStatements({
      registration: typeof registration === "string" ? registration : undefined,
      verb: typeof verb === "string" ? verb : undefined,
      since: typeof since === "string" ? since : undefined,
      limit: clampLimit(limit, 500, 1000),
      scope: readScopeFor((req as any).principal)
    });

    res.json({
      statements: stmts,
      more: ""
    });
  });

  // GET {endpoint}activities/state -> retrieve workspace document
  app.get("/xapi/activities/state", (req, res) => {
    res.setHeader("X-Experience-API-Version", "1.0.3");
    const { activityId, stateId } = req.query;
    if (!activityId || !stateId) {
      return res.status(400).json({ message: "activityId and stateId are required" });
    }

    const owner = stateOwner((req as any).principal);
    if (!owner || typeof activityId !== "string" || typeof stateId !== "string") {
      return res.status(400).json({ message: "activityId and stateId are required" });
    }
    const state = getXapiState(activityId, scopedStateId(owner, stateId));
    if (!state) {
      return res.status(404).json({ message: "State document not found" });
    }

    res.setHeader("ETag", state.etag);
    res.json(state.data);
  });

  // PUT {endpoint}activities/state -> save workspace document with ETag/If-Match
  app.put("/xapi/activities/state", (req, res) => {
    res.setHeader("X-Experience-API-Version", "1.0.3");
    const { activityId, stateId } = req.query;
    if (!activityId || !stateId) {
      return res.status(400).json({ message: "activityId and stateId are required" });
    }

    const owner = stateOwner((req as any).principal);
    if (!owner || typeof activityId !== "string" || typeof stateId !== "string") {
      return res.status(400).json({ message: "activityId and stateId are required" });
    }
    // State documents are per user: one signed-in user cannot read or overwrite another's.
    const ifMatch = req.headers["if-match"] as string | undefined;
    let result: { etag: string; conflict?: boolean };
    try {
      result = putXapiState(activityId, scopedStateId(owner, stateId), req.body, ifMatch);
    } catch (err) {
      console.error("[xAPI State] Save failed:", err);
      return res.status(500).json({ message: "State document was not saved (server storage error)", error: "state_not_saved" });
    }

    if (result.conflict) {
      return res.status(409).json({ message: "State conflict: ETag mismatch" });
    }

    res.setHeader("ETag", result.etag);
    res.status(204).end();
  });

  // DELETE {endpoint}statements/by-actor or DELETE {endpoint}actors/:actorId -> "Delete my data" endpoint
  const handleDeleteByActor = (req: Request, res: Response) => {
    res.setHeader("X-Experience-API-Version", "1.0.3");
    const requested = req.query.actor ?? req.query.agent ?? req.query.name ?? req.body?.actor ?? req.params?.actorId;
    // Participants: bound to their own session address (a different actor is refused). Researchers/admin: any actor,
    // matched exactly. The route policy already refused committee members and service tokens.
    const decision = resolveDeleteTargets((req as any).principal, requested);
    if ("status" in decision) {
      return res.status(decision.status).json({ message: decision.error });
    }

    const deletedCount = deleteSqlLrsStatementsByActor(decision.actors);
    console.log(`[S3A LRS] Data deletion requested (${deletedCount} statements removed)`);
    res.status(200).json({
      success: true,
      message: "Deleted statements for the requested actor",
      deletedCount
    });
  };

  app.delete("/xapi/statements/by-actor", handleDeleteByActor);
  app.post("/xapi/statements/delete-by-actor", handleDeleteByActor);
  app.delete("/xapi/statements", (req, res, next) => {
    if (req.query.actor || req.query.agent) {
      return handleDeleteByActor(req, res);
    }
    next();
  });
  app.delete("/xapi/actors/:actorId", handleDeleteByActor);
  app.delete("/api/lrs/actors/:actorId", handleDeleteByActor);

  // --- Hosted GCP S3A LRS Proxy (/api/xapi/* -> ${S3A_LRS_URL}/*) ---

  app.get("/api/xapi/about", async (_req, res) => {
    const baseUrl = getS3ALrsUrl();
    try {
      const resp = await allowlistedRequest(`${baseUrl}/about`, s3aLrsHosts(), {
        method: "GET",
        headers: getS3ALrsHeaders(),
        timeoutMs: 4000,
      });
      if (resp.ok) {
        const about = await resp.json().catch(() => ({ version: ["1.0.3"] }));
        return res.json({ online: true, endpoint: baseUrl, about });
      }
      return res.json({ online: false, endpoint: baseUrl, status: resp.status });
    } catch {
      return res.json({ online: false, endpoint: baseUrl });
    }
  });

  app.all("/api/xapi/*splat", async (req, res) => {
    const baseUrl = getS3ALrsUrl();
    const rawSplat = (req.params as Record<string, string | string[] | undefined>).splat;
    const segments = Array.isArray(rawSplat)
      ? rawSplat
      : typeof rawSplat === "string" && rawSplat.length > 0
        ? rawSplat.split("/")
        : [];
    if (segments.some((s) => s === "." || s === ".." || s.includes("\\"))) {
      return res.status(400).json({ error: "Invalid xAPI path" });
    }
    const subPath = segments.length > 0 ? `/${segments.join("/")}` : "";
    const qsIdx = req.originalUrl.indexOf("?");
    const qs = qsIdx >= 0 ? req.originalUrl.slice(qsIdx) : "";
    let targetUrl: string;
    try {
      const baseParsed = new URL(baseUrl);
      const targetParsed = new URL(`${baseUrl}${subPath}${qs}`);
      const basePrefix = baseParsed.pathname.endsWith("/") ? baseParsed.pathname : `${baseParsed.pathname}/`;
      if (
        targetParsed.origin !== baseParsed.origin ||
        (targetParsed.pathname !== baseParsed.pathname && !targetParsed.pathname.startsWith(basePrefix))
      ) {
        return res.status(400).json({ error: "Invalid xAPI target path" });
      }
      targetUrl = targetParsed.toString();
    } catch {
      return res.status(400).json({ error: "Invalid xAPI URL" });
    }

    try {
      const resp = await allowlistedRequest(targetUrl, s3aLrsHosts(), {
        method: req.method,
        headers: getS3ALrsHeaders(),
        body: req.method !== "GET" && req.method !== "HEAD" ? JSON.stringify(req.body ?? {}) : undefined,
        timeoutMs: 6000,
      });
      res.setHeader("X-Experience-API-Version", "1.0.3");
      const text = await resp.text();
      res.status(resp.status);
      try {
        return res.json(JSON.parse(text));
      } catch {
        return res.send(text);
      }
    } catch {
      // Graceful offline fallback for /statements reads/writes
      if (subPath === "/statements" && req.method === "GET") {
        const stmts = queryConformingStatements({
          registration: typeof req.query.registration === "string" ? req.query.registration : undefined,
          verb: typeof req.query.verb === "string" ? req.query.verb : undefined,
          since: typeof req.query.since === "string" ? req.query.since : undefined,
          limit: clampLimit(req.query.limit, 500, 1000),
          scope: readScopeFor((req as any).principal),
        });
        return res.json({ statements: stmts, more: "", fallback: "local-cache" });
      }
      if (subPath === "/statements" && req.method === "POST") {
        const stmts = Array.isArray(req.body) ? req.body : [req.body];
        const ids = storeOrFail(res, stmts, (req as any).principal);
        if (!ids) return;
        return res.status(200).json(ids);
      }
      return res.status(503).json({ error: "S3A LRS Server unreachable", endpoint: baseUrl });
    }
  });

  // --- LRS & xAPI Traceability Engines (S3A LRS Server + Local Statement Log) ---

  app.get("/api/lrs/status", async (_req, res) => {
    const baseUrl = getS3ALrsUrl();
    let s3aOnline = false;
    try {
      const probe = await allowlistedRequest(`${baseUrl}/about`, s3aLrsHosts(), {
        method: "GET",
        headers: getS3ALrsHeaders(),
        timeoutMs: 2500,
      });
      s3aOnline = probe.ok;
    } catch {
      s3aOnline = false;
    }

    try {
      const sqlCount = getSqlLrsCount();

      res.json({
        s3aLrs: {
          status: s3aOnline ? "active" : "offline",
          totalStatements: sqlCount,
          dbEngine: "S3A LRS Server (xAPI 1.0.3)",
          endpoint: "/api/xapi/statements",
          aboutEndpoint: "/api/xapi/about",
          remoteUrl: baseUrl
        },
        yetSqlLrs: {
          status: "active",
          totalStatements: sqlCount,
          dbEngine: "S3A LRS Server (xAPI 1.0.3)",
          endpoint: "/api/xapi/statements"
        }
      });
    } catch (err: any) {
      console.error("[LRS Status] Error fetching stats:", err);
      res.status(500).json({ error: "Failed to retrieve LRS status" });
    }
  });

  // Yet SQL LRS Endpoints (Human User Actions stored in SQLite)
  app.get("/api/lrs/sql-lrs/statements", (req, res) => {
    // Access scope comes from the signed-in session. ?role= and ?userName= are ignored.
    const { limit, actor } = req.query;
    const scope = readScopeFor((req as any).principal);
    const isFull = scope.kind === 'all';

    const statements = getSqlLrsStatements({
      limit: clampLimit(limit, 100, 1000),
      actor: typeof actor === "string" ? actor : undefined,
      scope
    });

    res.json({
      lrsEngine: "yet-sql-lrs",
      accessScope: isFull ? "researcher-full-system" : "participant-privacy-scoped",
      count: statements.length,
      statements
    });
  });

  app.post("/api/lrs/sql-lrs/statements", (req, res) => {
    const stmt = req.body;
    if (!stmt || !stmt.actor || !stmt.verb || !stmt.object) {
      return res.status(400).json({ error: "Invalid xAPI statement format." });
    }
    // Same append-only log as POST /xapi/statements; the LRS assigns an id when the client sent none (xAPI allows this).
    const ids = storeOrFail(res, [{ ...stmt, id: stmt.id || randomUUID() }], (req as any).principal);
    if (!ids) return;
    res.status(201).json({ status: "stored", id: ids[0], lrs: "sql-lrs" });
  });

}
