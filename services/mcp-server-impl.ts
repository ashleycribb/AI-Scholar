
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { 
  CallToolRequestSchema, 
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListResourceTemplatesRequestSchema
} from "@modelcontextprotocol/sdk/types.js";
import express from "express";
import path from "path";
import fs from "fs";
import { 
  registerCapabilityPackInRegistry, 
  getCapabilitiesSince, 
  getPackById 
} from "./marketplaceService.js";
import { registerCapabilityToolInAgent } from "./agentService.js";
import { recordClaim, linkClaimEvidence, getClaimProvenance, getResearchGraph } from "../server/provenanceDatabase.js";

/**
 * Scholar Explorer Workspace MCP Server
 * This server acts as a bridge between the local researcher's environment 
 * and the cloud-based platform.
 */
export class WorkspaceMcpServer {
  private server: Server;
  
  // Papers ingested in this server session (starts empty: no demo entries).
  private localLibrary: Array<{ id: string; title: string; author?: string; year?: number; ingestedAt?: string; status: string }> = [];

  constructor() {
    this.server = new Server(
      {
        name: "scholar-explorer-workspace",
        version: "1.0.0",
      },
      {
        capabilities: {
          tools: {},
          resources: {},
          logging: {}
        },
      }
    );

    this.setupHandlers();
  }

  private setupHandlers() {
    // 1. List available tools
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "search_local_library",
          description: "Search the researcher's local paper collection",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string" }
            },
            required: ["query"]
          }
        },
        {
          name: "publish_capability_pack",
          description: "Publish or update an ontological Capability Pack to the central Scholar Explorer Capability Marketplace.",
          inputSchema: {
            type: "object",
            properties: {
              pack: {
                type: "object",
                description: "Capability Pack payload including manifest, ontology_content (.ttl), xapi_content, tools_content, workflow_content, and trust_card_content.",
                properties: {
                  manifest: { type: "object" },
                  ontology_content: { type: "string" },
                  xapi_content: { type: "string" },
                  tools_content: { type: "string" },
                  workflow_content: { type: "string" },
                  trust_card_content: { type: "string" },
                  domain: { type: "string" }
                },
                required: ["manifest", "ontology_content", "xapi_content"]
              },
              author: { type: "string", description: "Researcher or lab identifier submitting the pack." }
            },
            required: ["pack"]
          }
        },
        {
          name: "list_new_capabilities",
          description: "Fetch capability packs published or updated since a given timestamp from the central Scholar Explorer marketplace.",
          inputSchema: {
            type: "object",
            properties: {
              since: { type: "string", description: "ISO 8601 timestamp or millisecond timestamp string." }
            }
          }
        },
        {
          name: "record_research_claim",
          description: "Record an atomic scholarly claim in the Scholar Explorer provenance graph. Use before attaching evidence or synthesizing a literature review.",
          inputSchema: { type: "object", properties: { sessionUuid: {type:"string"}, workspaceId:{type:"string"}, claimText:{type:"string"}, status:{type:"string"}, confidence:{type:"number"}, createdBy:{type:"string"} }, required:["sessionUuid","claimText"] }
        },
        {
          name: "link_claim_evidence",
          description: "Link a DOI, OpenAlex work, PMID, arXiv record, dataset, or other scholarly source to a claim as supporting, contradicting, inconclusive, or contextual evidence.",
          inputSchema: { type: "object", properties: { claimId:{type:"string"}, sourceId:{type:"string"}, sourceType:{type:"string"}, relation:{type:"string",enum:["supports","contradicts","inconclusive","contextual"]}, strength:{type:"number"}, evidenceNote:{type:"string"}, locator:{type:"string"}, verified:{type:"boolean"} }, required:["claimId","sourceId","relation"] }
        },
        {
          name: "get_claim_provenance",
          description: "Retrieve a claim and every linked evidence record so an agent or reviewer can reconstruct why the claim is supported or challenged.",
          inputSchema: { type:"object", properties:{ claimId:{type:"string"} }, required:["claimId"] }
        },
        {
          name: "export_research_graph",
          description: "Export the claim-level evidence graph for one research session for review, audit, or literature-review synthesis.",
          inputSchema: { type:"object", properties:{ sessionUuid:{type:"string"} }, required:["sessionUuid"] }
        },
        {
          name: "learnmcp_get_status",
          description: "Retrieve health, statement metrics, and database engine statuses for Yet SQL LRS and DuckDB Vertical LRS.",
          inputSchema: {
            type: "object",
            properties: {}
          }
        }
      ]
    }));

    // 2. Handle tool calls
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      if (name === "record_research_claim") {
        try { return { content: [{ type: "text", text: JSON.stringify(recordClaim(args || {}), null, 2) }] }; }
        catch (err: any) { return { isError: true, content: [{ type: "text", text: err.message }] }; }
      }
      if (name === "link_claim_evidence") {
        try { return { content: [{ type: "text", text: JSON.stringify(linkClaimEvidence(args || {}), null, 2) }] }; }
        catch (err: any) { return { isError: true, content: [{ type: "text", text: err.message }] }; }
      }
      if (name === "get_claim_provenance") {
        const result = getClaimProvenance(String((args as any)?.claimId || ""));
        return { content: [{ type: "text", text: JSON.stringify(result || { error: "Claim not found" }, null, 2) }] };
      }
      if (name === "export_research_graph") {
        return { content: [{ type: "text", text: JSON.stringify(getResearchGraph(String((args as any)?.sessionUuid || "")), null, 2) }] };
      }
      if (name === "publish_capability_pack") {
        try {
          const rawArgs = args as any;
          const packPayload = rawArgs?.pack_data || rawArgs?.pack || rawArgs;
          const author = rawArgs?.author || packPayload?.author || "Local Lab MCP Agent";

          const registeredPack = registerCapabilityPackInRegistry(packPayload, author);
          registerCapabilityToolInAgent(registeredPack);

          return {
            content: [{
              type: "text",
              text: JSON.stringify({
                status: "success",
                pack_id: registeredPack.manifest.id,
                registered_at: registeredPack.published_at,
                author: registeredPack.author,
                message: `Capability Pack "${registeredPack.manifest.name}" [${registeredPack.manifest.id}] successfully registered to Scholar Explorer central marketplace via MCP.`
              }, null, 2)
            }]
          };
        } catch (err: any) {
          return {
            isError: true,
            content: [{ type: "text", text: `MCP Capability Publish Error: ${err.message}` }]
          };
        }
      }

      if (name === "list_new_capabilities") {
        const rawArgs = (args || {}) as any;
        const sinceVal = rawArgs?.since_timestamp || rawArgs?.since;
        const newPacks = getCapabilitiesSince(sinceVal);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              schema: "scholar-explorer-marketplace-catalog@0.1.0",
              generated_at: new Date().toISOString(),
              count: newPacks.length,
              packs: newPacks
            }, null, 2)
          }]
        };
      }

      if (name === "search_local_library") {
        const query = (args?.query as string || "").toLowerCase();
        const results = this.localLibrary.filter(p => 
          p.title.toLowerCase().includes(query) || 
          (p.author ?? "").toLowerCase().includes(query)
        );
        return {
          content: [{ type: "text", text: JSON.stringify(results, null, 2) }]
        };
      }

      throw new Error(`Tool not found: ${name}`);
    });

    // 3. List resources & templates
    this.server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
      resourceTemplates: [
        {
          uriTemplate: "capability://{pack_id}",
          name: "Scholar Explorer Capability Pack Template",
          description: "Fetches complete ontological Capability Pack manifest, ontology.ttl, xAPI profile, and tools policy by pack_id",
          mimeType: "application/json"
        }
      ]
    }));

    this.server.setRequestHandler(ListResourcesRequestSchema, async () => {
      const allPacks = getCapabilitiesSince(0);
      const capabilityResources = allPacks.map(p => ({
        uri: `capability://${p.manifest.id}`,
        name: `Capability Pack: ${p.manifest.name} (v${p.manifest.version})`,
        description: p.manifest.summary,
        mimeType: "application/json"
      }));

      return {
        resources: [
          {
            uri: "workspace://notes/current_project",
            name: "Current Project Research Notes",
            mimeType: "text/plain"
          },
          ...capabilityResources
        ]
      };
    });

    // 4. Read resources
    this.server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const uri = request.params.uri;

      if (uri === "workspace://notes/current_project") {
        return {
          contents: [{
            uri,
            mimeType: "text/plain",
            text: "Researcher Notes: Focusing on transformer architecture and its impact on citation networks. Need to verify recent citations."
          }]
        };
      }

      if (uri.startsWith("capability://")) {
        const packId = uri.replace("capability://", "").trim();
        const pack = await getPackById(packId);

        if (pack) {
          return {
            contents: [{
              uri,
              mimeType: "application/json",
              text: JSON.stringify(pack, null, 2)
            }]
          };
        }
        throw new Error(`Capability Pack not found for ID: ${packId}`);
      }

      throw new Error(`Resource not found: ${uri}`);
    });
  }

  /**
   * Mounts the MCP server onto an Express application using SSE.
   */
  public mount(app: express.Application, basePath: string) {
    const transports = new Map<string, SSEServerTransport>();

    app.get(basePath, async (req, res) => {
      console.log("[MCP] SSE connection received");
      
      // Prevent buffering by proxies
      res.setHeader('X-Accel-Buffering', 'no');
      
      const transport = new SSEServerTransport(`${basePath}/messages`, res);
      const sessionId = transport.sessionId;
      transports.set(sessionId, transport);
      
      console.log(`[MCP] New session created: ${sessionId}`);

      // When the client closes the SSE connection, clean up the transport
      req.on('close', () => {
        console.log(`[MCP] Session ${sessionId} closed`);
        transports.delete(sessionId);
      });

      await this.server.connect(transport);
    });

    app.post(`${basePath}/messages`, async (req, res) => {
      const sessionId = req.query.sessionId as string;
      console.log(`[MCP] POST message received for session: ${sessionId}`);
      
      const transport = transports.get(sessionId);
      if (transport) {
        await transport.handlePostMessage(req, res);
      } else {
        console.error(`[MCP] No active SSE transport for session: ${sessionId}`);
        res.status(400).send("No active SSE transport for this session");
      }
    });
  }
}
