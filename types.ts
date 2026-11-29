
export type SummaryLength = 'short' | 'medium' | 'detailed';
export type SummaryStyle = 'paragraph' | 'bullets' | 'qa';
export type CitationStyle = 'apa' | 'mla' | 'chicago' | 'harvard' | 'ieee' | 'vancouver' | 'bibtex';
export type AppMode = 'search' | 'dashboard' | 'evaluation';
export type UserRole = 'participant' | 'pi_researcher' | 'committee_member' | 'guest';

export interface UserSession {
  userId: string;         // De-identified UUID for students; ID for researchers
  displayName: string;    // e.g., "Participant #88A" or "Dr. Young Baek (Committee)"
  role: UserRole;
  sessionId: string;      // Shared interactionSessionId for xAPI telemetry
  actor_uuid?: string;    // Dual UUIDv7: Human Student Actor
  agent_uuid?: string;    // Dual UUIDv7: AI Assistant Instance
  inviteCode?: string;    // Associated study invite token (legacy; the invite link only captures a study id now)
  createdAt: string;
  /** Address the server signed this session in with. In memory only; never stored in the browser or put in telemetry. */
  email?: string;
  /** Role exactly as the server reported it (researcher, committee, participant, admin). `role` is derived from it. */
  serverRole?: 'participant' | 'researcher' | 'committee' | 'admin';
  /** When the server session expires (ms since epoch). */
  expiresAt?: number;

  // Backwards-compatible aliases
  id?: string;
  name?: string;
}

export type User = UserSession;

export interface UserSettings {
  institutionalProxy?: string;
  institutionName?: string;
  ssoProvider?: string;
  ssoTenant?: string;
  isSsoEnabled?: boolean;
  oaiEndpoint?: string;
  isOaiEnabled?: boolean;
  mcpServerUrl?: string;
  isMcpEnabled?: boolean;
  isHarvardLibraryEnabled?: boolean;
  // Scholar Bridge Integration (Reference Manager)
  scholarBridgeApiKey?: string;
  scholarBridgeUserId?: string;
  isScholarBridgeEnabled?: boolean;
  // S3A Local Research Lab Bridge
  s3aDaemonUrl?: string;
  s3aTargetDb?: string;
  isS3AAutoSyncEnabled?: boolean;
  // Google Scholar (SerpApi) Integration
  serpApiKey?: string;
  isSerpApiEnabled?: boolean;
  // Snapshot Save Settings
  autoSaveSnapshot?: boolean;
  // Search scoring: expand the query with a Gemini-written hypothetical abstract (HyDE) after the first
  // scores are on screen. Off by default; never blocks scoring.
  enableHydeQueryExpansion?: boolean;
  // Institutional & ORCID Researcher Identity
  orcidId?: string;
  departmentName?: string;
  advisorName?: string;
  grantAwardNumber?: string;
}

export interface AdvancedSearchOptions {
  startYear?: string;
  endYear?: string;
  authors?: string;
  excludeKeywords?: string;
  inclusionCriteria?: string;
  exclusionCriteria?: string;
  studyDesign?: string;
  journal?: string;
  minCitations?: string;
  titleKeywords?: string;
  abstractKeywords?: string;
  isOpenAccess?: boolean;
  doi?: string;
  institutionName?: string;
  institutionId?: string;
  authorId?: string;
  domain?: string;
}

export interface AuthorProfile {
  id?: string;
  name: string;
  orcid?: string;
}

export interface SemanticSpan {
    text: string;
    score: number;
}

export interface MatchedTermLocation {
    term: string;
    locations: ('title' | 'abstract' | 'passage')[];
}

export interface ScoreInputItem {
    label: string;
    value: string;
    weight: string;
    isLoading?: boolean;
}

export interface ScoreExplanation {
    method: string; // e.g., "Embedding similarity + keyword boost"
    matchedTerms: MatchedTermLocation[];
    topPassage?: string;
    topPassageScore?: number;
    inputs?: ScoreInputItem[];
}

export interface SciteTally {
    doi: string;
    supporting: number;
    mentioning: number;
    contrasting: number;
    total: number;
}

export interface PaperReference {
  id?: string;
  doi?: string;
  title: string;
  authors?: string;
  year?: number;
  openalex_id?: string;
  sourceURL?: string;
  citations?: number;
}

export interface ResearchPaper {
  /** Permanent work id from utils/workIds.ts (doi:…, openalex:W…, arxiv:…, pmid:…, a stable source id, or fp:…). */
  id: string;
  /** The id the source that returned this record used for it, when different from `id`. */
  sourceId?: string;
  /** Every normalized identifier known for this work (alias table). */
  aliases?: { scheme: 'doi' | 'openalex' | 'arxiv' | 'pmid' | 'pmcid' | 'source' | 'fingerprint'; value: string }[];
  arxivId?: string;
  pmid?: string;
  pmcid?: string;
  title: string;
  authors: string;
  year?: number;
  abstract: string;
  sourceURL?: string;
  pdfURL?: string;
  openalex_id?: string;
  citations?: number;
  semanticScore?: number; // 0-100 match to the search term (keyword match first, upgraded to meaning + keyword match). Never a quality rating.
  scoreSource?: 'keyword' | 'semantic'; // which stage produced semanticScore
  scoreModel?: string; // embedding model the server reported for a meaning match (absent for keyword-only scores)
  keywordMatch?: number; // 0-100 BM25+ keyword match to the search term
  rawSemanticSimilarity?: number; // 0-100 calibrated embedding (meaning) match to the search term
  rawKeywordScore?: number; // 0-9 keyword/phrase/proximity/title points
  rawRecencyScore?: number; // 0-1 recency points
  semanticHighlights?: SemanticSpan[]; // Top matching passages
  scoreExplanation?: ScoreExplanation;
  researcherScoreDecision?: 'keep' | 'drop';
  
  // Extended metadata
  doi?: string;
  journal?: string;
  authorList?: AuthorProfile[];
  influentialCitationCount?: number;
  isOpenAccess?: boolean;
  isRetracted?: boolean;
  isInDoaj?: boolean;
  enrichmentSource?: string;

  // Verified Paper Registry (Record of Truth)
  registryStatus?: 'verified' | 'superseded' | 'corrected' | 'retracted' | 'withdrawn' | 'unverified';
  verifiedAt?: string;
  registrySource?: string;
  cachedCitations?: Partial<Record<CitationStyle, string>>;
  
  // Scholar Bridge Sync Status
  scholarKey?: string; // The item key in the library if synced
  scholarStatus?: 'synced' | 'pending' | 'error';

  // Reference Manager & Obsidian Bridge Provenance
  importSource?: 'zotero' | 'mendeley' | 'endnote' | 'reference-file' | 'obsidian';
  importOriginLabel?: string; // e.g., filename, Zotero collection, or Obsidian note title

  // Analysis & Validation
  validation?: ValidationResult;
  savedAnalysis?: PaperAnalysis;
  keyConcepts?: string[];
  keyConceptsState?: 'idle' | 'loading' | 'loaded' | 'error';
  highlights?: { category: string; text: string }[];
  knowledgeGraph?: KnowledgeGraph;
  knowledgeGraphState?: 'idle' | 'loading' | 'loaded' | 'error';
  verificationResult?: VerificationResult;
  doiState?: 'idle' | 'loading' | 'loaded' | 'error';
  
  // Integration specific
  coreId?: string;
  repositoryURL?: string;
  openAccessPdfUrl?: string;
  sciteTally?: SciteTally;
  sciteTallyState?: 'idle' | 'loading' | 'loaded' | 'error';
  laymanSummary?: string;
  laymanSummaryModel?: string; // model that actually wrote laymanSummary (from the server response)
  isLaymanLoading?: boolean;

  // Reference lists & citations
  references?: (PaperReference | ResearchPaper | string | { id?: string; title?: string; doi?: string; openalex_id?: string; year?: number })[];
  referenceList?: (PaperReference | ResearchPaper | string)[];
  referenced_works?: string[];
  // Extracted content & structure for Scholar pack representation (Tile 12 / Tile 13)
  sections?: Array<{ id?: string; title?: string; heading?: string; content?: string; text?: string }>;
  figures?: Array<{ id?: string; caption?: string; label?: string; url?: string }>;
  tables?: Array<{ id?: string; caption?: string; label?: string; content?: string }>;
}

export type PublicationYearData = { year: number; count: number }[];
export type AuthorFrequencyData = { author: string; count: number; totalCitations: number }[];

export interface Cluster {
  clusterName: string;
  description: string;
  paperTitles: string[];
  keywords?: string[];
}

export interface GraphNode {
  id: string;
  year?: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface AnalysisResult {
  clusters: Cluster[];
  publicationYears: PublicationYearData;
  topAuthors: AuthorFrequencyData;
  domain?: string;
  graph?: {
      nodes: GraphNode[];
      edges: GraphEdge[];
  };
}

export interface ChatMessage {
  role: 'user' | 'model' | 'tool';
  text?: string;
  parts?: Array<{ text?: string; toolCall?: any; toolResponse?: any }>;
  sources?: GroundingSource[];
}

export interface GroundingSource {
  uri: string;
  title: string;
}

export type SortKey = 'relevance' | 'year' | 'citations';
export type SortDirection = 'asc' | 'desc';

export interface SortConfig {
  key: SortKey;
  direction: SortDirection;
}

export interface ModelDefinition {
  id: string;
  name: string;
}

export interface ConnectedPaper {
  title: string;
  authors: string;
  year?: number;
  connection: string;
  summary: string;
  sourceURL?: string;
}

export interface SearchSourceInfo {
  id: string;
  name: string;
  description: string;
  isCustomApproved?: boolean;
  officialUrl?: string;
  endpointUrl?: string;
  recordCount?: string;
  badge?: string;
}

export interface DiscoveredSource {
  id: string;
  name: string;
  description: string;
  category: 'dissertations' | 'biomedical' | 'cs_tech' | 'social_edu' | 'multidisciplinary' | 'open_data' | 'institutional_repo';
  categoryLabel: string;
  endpointUrl: string;
  protocol: 'REST' | 'OAI-PMH' | 'SPARQL' | 'GraphQL' | 'OpenSearch';
  license: string;
  recordCount: string;
  officialUrl: string;
  status: 'discovered' | 'proposed' | 'approved_active' | 'rejected';
  proposedAt?: string;
  approvedAt?: string;
  pingStatus?: 'online' | 'unverified' | 'offline';
  pingLatencyMs?: number;
  sampleQueryUrl?: string;
  emailRecipient?: string;
  notes?: string;
  /** @deprecated clear-text token from earlier versions; never read, removed on the next proposal/approval. */
  approvalToken?: string;
  /** SHA-256 digest of the live one-click approval token (server only; stripped from API responses). */
  approvalTokenHash?: string;
  approvalTokenExpiresAt?: string;
}

export interface SourceProposalResult {
  success: boolean;
  source: DiscoveredSource;
  emailRecipient: string;
  emailSubject: string;
  emailHtml: string;
  emailText: string;
  mailtoUrl: string;
  approvalUrl: string;
  message: string;
}

export interface LibraryMcpProspectusConfig {
  institutionName: string;
  libraryName: string;
  deanName: string;
  deanEmail: string;
  discoveryPlatform: 'alma_primo' | 'ebsco_eds' | 'oclc_worldcat' | 'openathens' | 'ezproxy_custom';
  ezproxyPrefix: string;
  targetDatabases: string[];
  mcpTransport: 'sse' | 'stdio';
  authType: 'sso_saml' | 'ip_restricted' | 'api_key_readonly';
  investigatorName?: string;
  investigatorEmail?: string;
  doctoralInstitution?: string;
  employmentInstitution?: string;
  proposalPreset?: 'blank_template' | 'uncw_staff' | 'boise_state' | 'custom';
  includeIntakeForm?: boolean;
}

export interface PaperAnalysis {
  researchQuestion: string;
  methodology: string;
  keyFindings: string[];
  limitations: string[];
}

export interface SynthesisResult extends Array<{
  title: string;
  mainFinding: string;
  methodology: string;
  context: string;
}> {}

export interface SuggestionsResult {
  seedPaper: ResearchPaper;
  suggestions: string[];
}

export interface ValidationResult {
  score: number;
  status: string;
  checks: {
      crossref_match: boolean;
      title_match: boolean;
      author_match: boolean;
      open_access: boolean;
      doaj_indexed: boolean;
      source_enriched: boolean;
      has_citations: boolean;
  };
  log?: string[];
  vacs?: number;
  verdict?: Verdict;
  breakdown?: {
      credibility: number;
      evidence: number;
      reproducibility: number;
      citations: number;
      temporal: number;
  };
  evidence?: EvidenceSpan[];
  rationale?: string[];
}

export type Verdict = 'Verified' | 'Inconclusive' | 'Questionable' | 'Refuted' | 'Correct' | 'Incorrect';

export interface VerificationResult {
    doi?: string;
    title: string;
    /** Null when no scored components were available (nothing to compute from). */
    vacs: number | null;
    verdict: Verdict;
    breakdown: {
        credibility: number | null;
        evidence: number | null;
        reproducibility: number | null;
        citations: number | null;
        temporal: number | null;
    };
    evidence: EvidenceSpan[];
    rationale: string[];
}

export interface EvidenceSpan {
  source: string;
  passage: string;
  score?: number;
}

export type CitationIntentSource = 'scite' | 'unavailable';

export interface CitationStats {
  /** Total citation count when a source reported one; null if unknown. */
  total: number | null;
  /** Supporting / contrasting counts only when a real citation-intent source supplied them. */
  supportCount: number | null;
  contradictCount: number | null;
  supportRatio: number | null;
  /** Names the check that produced the intent counts, or 'unavailable' when none ran. */
  source: CitationIntentSource;
}

export interface Metadata {
  doi?: string;
  title: string;
  authors: string[];
  journal?: string;
  year?: number;
  citations?: number;
  isRetracted?: boolean;
  isOpenAccess?: boolean;
  hasData?: boolean;
  hasCode?: boolean;
  temporalScore?: number;
  credibilityScore?: number;
  reproducibilityScore?: number;
  abstract?: string;
  pdfURL?: string;
}

export interface GoldStandardPaper {
  paper_id: string;
  title: string;
  abstract: string;
  authors: string;
  year?: number;
  source?: string;
  crossref_verified: boolean;
  peer_reviewed: boolean;
  open_access: boolean;
  author_verified: boolean;
  factual_accuracy_score: number;
  notes: string;
  label: 'verified' | 'inconclusive' | 'refuted';
}

export interface UserStudyData {
  participantId: string;
  task: {
      paper: ResearchPaper;
      claim: string;
  };
  group: 'A' | 'B';
  vacsResult?: VerificationResult;
  userVerdict: 'Correct' | 'Incorrect' | null;
  isAdequate: 'Yes' | 'No' | null;
  usefulness: number;
  timeToVerify: number;
}

export interface TestHarnessResult {
  isCorrect: boolean;
}

export interface Project {
  id: string;
  name: string;
  color?: string;
}

export type EntityType = 'Concept' | 'Methodology' | 'Finding' | 'Context';

export interface Entity {
  id: string;
  type: EntityType;
  label: string;
  description: string;
}

export interface Relationship {
  source: string;
  target: string;
  label: string;
  description: string;
}

export interface KnowledgeGraph {
  entities: Entity[];
  relationships: Relationship[];
}

export interface JournalRecommendation {
  name: string;
  publisher?: string;
  fitScore: number;
  impactFactorEstimate?: number;
  matchRationale: string;
  scopeMatch: string;
}

export interface Organization {
  id: string;
  name: string;
  country: string;
  types?: string[];
}

export interface LiteratureReviewDraft {
  title: string;
  sections: { heading: string; content: string }[];
}

export interface ResearchIdea {
  title: string;
  description: string;
  novelty: string;
  potentialImpact: string;
  feasibility: string;
}

export interface ScientificHypothesis {
  hypothesis: string;
  rationale: string;
  proposedExperiment: string;
  expectedOutcome: string;
}

export interface InnovationResult {
  ideas: ResearchIdea[];
  hypotheses: ScientificHypothesis[];
  interdisciplinaryConnections: {
      domains: string[];
      connection: string;
      potential: string;
  }[];
}

export interface DeepResearchStep {
  id: string;
  query: string;
  status: 'pending' | 'searching' | 'completed' | 'error';
  papersFound: number;
  rationale?: string; // Why was this step created?
}

export interface VerifiedClaim {
    text: string;
    citationIds: string[];
    confidence: number;
}

export interface DeepResearchReport {
  title: string;
  summary: string;
  sections: { 
      heading: string; 
      content: string; 
      claims?: VerifiedClaim[]; 
  }[];
  references: ResearchPaper[];
}

export interface DeepResearchReflection {
    isSufficient: boolean;
    missingInformation: string;
    nextQuery: string;
    reasoning: string;
}

export interface LocalLibraryMetadata {
  paperCount: number;
  collectionCount: number;
}

export interface McpStatus {
  isConnected: boolean;
  serverUrl: string;
  version?: string;
  capabilities: string[];
  /** True when the bridge was not attempted because there is no signed-in researcher session. */
  authRequired?: boolean;
}

export interface StudyTask {
  id: string;
  title: string;
  description: string;
  targetQuery?: string;
  status: 'pending' | 'completed';
  type?: 'external' | 'internal';
}

export interface SurveyResponse {
  easeOfUse: string;
  helpfulness: string;
  comments: string;
}

export interface RagStatus {
  indexedCount: number;
  isIndexing: boolean;
}

export interface CrossrefWork {
  title?: string[];
  author?: any[];
  URL?: string;
  DOI: string;
  abstract?: string;
  published?: any;
  created?: any;
  resource?: any;
  publisher?: string;
  is_referenced_by_count?: number;
  [key: string]: any;
}

export interface ProjectReport {
    title: string;
    summary: string;
    performanceMetrics: {
        label: string;
        value: string | number;
        description: string;
    }[];
    futureProofing: {
        category: string;
        recommendations: string[];
    }[];
    technicalAlternatives: {
        name: string;
        description: string;
        pros: string[];
        cons: string[];
    }[];
    sourcePapers: ResearchPaper[];
}

export interface MarketplacePack {
  id: string;
  name: string;
  version: string;
  status: 'draft' | 'review' | 'approved' | 'deprecated';
  summary: string;
  trust_tier: 'experimental' | 'local-reviewed' | 'maintainer-approved';
  risk_level: 'low' | 'medium' | 'high';
  runtime_targets: string[];
  ontology_url: string;
  xapi_profile_url: string;
  tools_url: string;
  workflow_url: string;
  trust_card_url: string;
  download_url: string;
  sha256: string;
}

export interface MarketplaceCatalog {
  schema: string;
  generated_at: string;
  source: string;
  packs: MarketplacePack[];
}

// --- Open Scholarly Registries & Infrastructure Types ---

export interface DataCiteWork {
  id: string;
  doi: string;
  title: string;
  description?: string;
  creators: { name: string; orcid?: string }[];
  publicationYear?: number;
  resourceTypeGeneral?: string; // Dataset, Software, Preprint, Instrument, Audiovisual, Text
  resourceType?: string;
  citationsCount?: number;
  viewsCount?: number;
  downloadsCount?: number;
  fundingReferences?: {
    funderName: string;
    funderIdentifier?: string;
    awardNumber?: string;
    awardTitle?: string;
  }[];
  license?: string;
  url?: string;
}

export interface OpenCitationsLink {
  citingDoi: string;
  citedDoi: string;
  creationDate?: string;
  timespan?: string;
  journalScind?: boolean;
  authorScind?: boolean;
}

export interface OpenAireProject {
  id: string;
  code: string; // Grant agreement ID
  title: string;
  acronym?: string;
  funder: string; // e.g., European Commission, NIH, Wellcome Trust, NSF
  fundingStream?: string; // Horizon Europe, FP7, ERC
  startDate?: string;
  endDate?: string;
  openAccessMandatePublications?: boolean;
  openAccessMandateDatasets?: boolean;
  participants?: string[];
  websiteUrl?: string;
  publicationsCount?: number;
  datasetsCount?: number;
}

export interface EuropePmcArticle {
  id: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title: string;
  authorString?: string;
  journalTitle?: string;
  pubYear: number;
  abstractText?: string;
  isOpenAccess: boolean;
  inEpmc: boolean;
  hasPDF: boolean;
  citedByCount?: number;
  meshTerms?: string[];
  grants?: { grantId?: string; agency?: string }[];
  fullTextUrl?: string;
}

export interface DblpPublication {
  id: string;
  key: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  type?: string; // Conference, Article, Book, Informational
  doi?: string;
  ee?: string; // Electronic edition link
  url?: string;
}

export interface RegistryOverview {
  id: string;
  name: string;
  category: 'PID & Metadata Registries' | 'Scholarly Knowledge Graphs' | 'Linked Data & Citation Graphs' | 'Domain-Specific Open Registries' | 'Doctoral & Academic Registries' | 'Research Data & Artifact Registries';
  primaryRole: string;
  strengths: string;
  interfaces: string[];
  license: string;
  officialUrl: string;
  apiDocsUrl: string;
  status: 'active' | 'operational' | 'degraded';
}
