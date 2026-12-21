export type HumanRolePreset = 'owner' | 'administrator' | 'contributor' | 'reviewer' | 'viewer';

export type Capability =
  | 'workspace:delete'
  | 'workspace:transfer'
  | 'workspace:manage_members'
  | 'workspace:manage_config'
  | 'connections:manage_shared'
  | 'connections:use_personal'
  | 'projects:create'
  | 'projects:edit'
  | 'projects:export'
  | 'runs:dispatch'
  | 'runs:cancel'
  | 'approvals:decide'
  | 'memory:write'
  | 'memory:delete'
  | 'runner:execute'
  | 'preview:access'
  | 'preview:publish'
  | 'audit:read';

export type ConnectionStatus =
  | 'pending'
  | 'active'
  | 'degraded'
  | 'invalid'
  | 'expired'
  | 'disconnected'
  | 'pending_reauthorization';

export type ErrorCategory =
  | 'invalid_credentials'
  | 'expired_authorization'
  | 'denied_model'
  | 'quota_exhausted'
  | 'rate_limit'
  | 'service_outage'
  | 'unsupported_feature'
  | 'context_overflow'
  | 'malformed_output'
  | 'transient_network'
  | 'runner_error'
  | 'policy_blocked'
  | 'application_error';

export type PricingCategory = 'free' | 'paid' | 'unknown';

export type PermissionMode = 'plan_readonly' | 'approval_required' | 'bounded_auto';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'cancelling'
  | 'cancelled'
  | 'failed'
  | 'stopped_at_limit'
  | 'finished';

export type ReviewStatus =
  | 'not_requested'
  | 'pending'
  | 'changes_requested'
  | 'approved'
  | 'stale_after_revision';

export type ExecutionStatus =
  | 'not_performed'
  | 'scheduled'
  | 'running'
  | 'tests_passed'
  | 'tests_failed'
  | 'no_tests_discovered'
  | 'command_failed'
  | 'timed_out';

export type IntegrationStatus =
  | 'draft'
  | 'awaiting_merge'
  | 'conflict'
  | 'merged'
  | 'verification_pending'
  | 'verified_integrated';

export type PreviewStatus =
  | 'not_applicable'
  | 'provisioning'
  | 'building'
  | 'starting'
  | 'ready'
  | 'unhealthy'
  | 'stopped'
  | 'unavailable';

export type TaskStatus =
  | 'proposed'
  | 'ready'
  | 'assigned'
  | 'running'
  | 'waiting_dependency'
  | 'waiting_tool'
  | 'waiting_approval'
  | 'submitted'
  | 'review_verification'
  | 'accepted'
  | 'revision_required'
  | 'integrated'
  | 'failed'
  | 'cancelled'
  | 'stopped_at_limit';

export type MemoryScope = 'agent_private' | 'run_shared' | 'project_persistent' | 'workspace_reusable';

export type MemoryType =
  | 'requirement'
  | 'approved_decision'
  | 'observation'
  | 'assumption'
  | 'unresolved_finding'
  | 'architecture_note'
  | 'preference'
  | 'lesson';

export interface ProviderConfig {
  id: string;
  name: string;
  adapterType: 'openai_compatible' | 'anthropic' | 'gemini';
  baseUrl: string;
  modelsPath: string;
  validatePath: string;
  authScheme: 'bearer' | 'x-api-key' | 'sdk';
  supportsLiveCatalog: boolean;
  supportsLivePricing: boolean;
  requiresEndpointInput?: boolean;
  docsUrl: string;
  prerequisites: string;
}

export interface AccountIntegrationInfo {
  id: string;
  name: string;
  availability: 'available' | 'unavailable_in_browser_host';
  authMethod: string;
  dependency: string;
  reason: string;
}

export interface RoleTemplate {
  id: string;
  name: string;
  description: string;
  defaultTools: string[];
  requiredCapabilities: string[];
  defaultPrompt: string;
}

export interface RecommendationSelectorConfig {
  label: string;
  description: string;
  weights: Record<string, number>;
}

export interface RuntimeProfile {
  id: string;
  name: string;
  manifestFiles: string[];
  extensions?: string[];
  requiredBinaries?: string[];
  buildCommand: string;
  testCommand: string;
  startCommand: string;
  defaultPort: number;
  previewType: 'web' | 'api' | 'cli' | 'library' | 'docs';
  verificationStatus: 'verified_in_container' | 'requires_external_runner';
  notes: string;
}

export interface BinaryProbeResult {
  available: boolean;
  path: string | null;
  version: string | null;
}

export interface RunnerCapabilities {
  localUnshareSupported: boolean;
  gitAvailable: boolean;
  dockerAvailable?: boolean;
  sandboxDriver?: 'docker' | 'subprocess' | 'remote';
  nodeVersion: string;
  pythonVersion: string | null;
  gccVersion: string | null;
  makeVersion: string | null;
  remoteRunnerConfigured: boolean;
  remoteRunnerUrl: string | null;
  isolationBoundaryNote: string;
  binaries: Record<string, BinaryProbeResult>;
  profileStatuses: Record<
    string,
    {
      status: 'verified_in_container' | 'remote_runner_ready' | 'requires_external_runner';
      missingBinaries: string[];
    }
  >;
}

export interface ModelCapabilities {
  tools: boolean;
  structuredOutput: boolean;
  reasoning: boolean;
  vision: boolean;
  streaming: boolean;
}

export interface ModelCatalogEntry {
  routeId: string;
  connectionId: string;
  connectionLabel: string;
  providerId: string;
  providerModelId: string;
  displayName: string;
  developer: string;
  description: string;
  contextLength: number | null;
  inputPricePerM: string | null; // exact decimal string per 1M tokens
  outputPricePerM: string | null; // exact decimal string per 1M tokens
  pricingCategory: PricingCategory;
  additionalFees: Record<string, string>;
  capabilities: ModelCapabilities;
  observedLatencyMs: number | null;
  available: boolean;
  fetchedAt: string;
  rawMeta?: Record<string, unknown>;
}

export interface RecommendationScore {
  routeId: string;
  score: number;
  confidenceLabel: 'Recommended' | 'Suggested' | 'Limited';
  reasons: string[];
  evidenceBasis: 'catalog_and_observed' | 'catalog_capabilities_only' | 'weak_metadata';
  incompatibilities: string[];
}

export interface TeamAgent {
  id: string;
  teamId: string;
  name: string;
  roleIds: string[];
  modelRouteId: string;
  systemPromptOverride: string;
  tools: string[];
  workspacePolicy: string;
  costHint: string;
  isCoordinator: boolean;
  orderIndex: number;
}

export interface TaskNode {
  id: string;
  runId: string;
  title: string;
  description: string;
  acceptanceCriteria: string;
  roleId: string;
  assignedAgentId: string;
  branchName: string;
  baseRevisionId: string | null;
  outputRevisionId: string | null;
  dependencies: string[];
  status: TaskStatus;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  attemptCount: number;
  idempotencyKey: string;
  contextManifest: ContextManifest | null;
  resultSummary: string;
  unresolvedIssues: string[];
}

export interface ContextManifest {
  baseRevisionId: string | null;
  suppliedPaths: string[];
  retrievedMemoryIds: string[];
  coverageGaps: string[];
  estimatedTokens: number;
  tokenBudget: number;
}

export interface MemoryItem {
  id: string;
  workspaceId: string;
  projectId: string | null;
  runId: string | null;
  agentId: string | null;
  scope: MemoryScope;
  type: MemoryType;
  title: string;
  content: string;
  sourceType: 'user' | 'agent_inference' | 'tool_evidence' | 'review_finding' | 'import';
  sourceRef: string;
  sourceRevisionId: string | null;
  confidence: number;
  verified: boolean;
  pinned: boolean;
  archived: boolean;
  supersededBy: string | null;
  tags: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewRecord {
  id: string;
  runId: string;
  taskId: string;
  revisionId: string;
  reviewerAgentId: string;
  decision: 'approved' | 'changes_requested';
  summary: string;
  evidence: string[];
  isStale: boolean;
  createdAt: string;
}

export interface TestEvidence {
  exitCode: number;
  testsDiscovered: number;
  testsPassed: number;
  testsFailed: number;
  timedOut: boolean;
  command: string;
  outputExcerpt: string;
}

export type SyncMessageKind = 'contract' | 'handoff' | 'question' | 'conflict_notice' | 'status';

export interface RunSyncMessage {
  id: string;
  runId: string;
  taskId: string | null;
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string | null;
  kind: SyncMessageKind;
  title: string;
  content: string;
  artifacts: string[];
  revisionId: string | null;
  createdAt: string;
}

export interface ProviderDiscoveryRule {
  excludedPrefixes?: string[];
  excludedSubstrings?: string[];
  excludedDescriptionMarkers?: string[];
  preferredOrderPrefixes?: string[];
}

export type ModelDiscoveryRules = Record<string, ProviderDiscoveryRule>;

export interface PromptSuggestion {
  id: string;
  label: string;
  prompt: string;
}

export type ExecutionDiscipline = 'strict_adhesion' | 'ai_reasoning' | 'both';

export interface OrchestrationConfig {
  coordinatorPlanningGuidance: string;
  workerSyncGuidance: string;
  reviewSyncGuidance: string;
  enableModelFallback: boolean;
  maxModelRetries: number;
  retryBaseDelayMs: number;
  enableAiSuggestions: boolean;
  maxAiSuggestions: number;
  executionDiscipline?: ExecutionDiscipline;
  continuousRunRecovery?: boolean;
}

export interface ProjectMessage {
  id: string;
  projectId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  mode: 'chat' | 'build' | 'plan' | 'arena';
  runId: string | null;
  modelId: string | null;
  createdAt: string;
}

export interface ModelTelemetryRow {
  routeId: string;
  providerId: string;
  providerModelId: string;
  displayName: string;
  connectionLabel: string;
  totalCalls: number;
  successCalls: number;
  failedCalls: number;
  successRate: number;
  avgLatencyMs: number | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  lastErrorCategory: string | null;
  lastUsedAt: string | null;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerConfig {
  id: string;
  workspaceId: string;
  name: string;
  url: string;
  transport: 'http_sse' | 'streamable_http';
  description: string;
  status: 'active' | 'disabled' | 'unreachable';
  tools: McpToolInfo[];
  lastError: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface ArenaEntry {
  id: string;
  batchId: string;
  routeId: string;
  providerId: string;
  providerModelId: string;
  modelDisplayName: string;
  connectionLabel: string;
  status: 'running' | 'finished' | 'failed';
  revisionId: string | null;
  summary: string;
  diffCount: number;
  executionStatus: ExecutionStatus;
  testsDiscovered: number;
  testsPassed: number;
  testsFailed: number;
  latencyMs: number | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  errorMessage: string | null;
}

export interface ArenaBatch {
  id: string;
  projectId: string;
  prompt: string;
  status: 'running' | 'finished' | 'failed';
  winnerEntryId: string | null;
  createdAt: string;
  finishedAt: string | null;
  entries: ArenaEntry[];
}

export interface DeploymentAuditIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  filePath?: string;
}

export interface DeploymentRecord {
  id: string;
  projectId: string;
  revisionId: string | null;
  target: 'hosted_snapshot' | 'webhook' | 'github' | 'vercel' | 'bundle_export';
  status: 'building' | 'live' | 'failed';
  hostedUrl: string | null;
  webhookUrl: string | null;
  buildCommand: string | null;
  buildLog: string;
  auditIssues: DeploymentAuditIssue[];
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  base64Data: string;
  sizeBytes: number;
}

export interface BrowserQaCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export type ExternalDbEngine = 'sqlite' | 'postgres' | 'mysql';

export type SaasOAuthProviderId = 'github' | 'supabase' | 'stripe' | 'vercel';

export type SaasConnectorId = SaasOAuthProviderId | 'neon';

export interface SaasConnectorRecord {
  id: string;
  workspaceId: string;
  provider: SaasConnectorId;
  accountLabel: string;
  externalAccountId: string | null;
  scope: string;
  status: 'active' | 'expired' | 'disconnected';
  meta: Record<string, unknown>;
  connectedAt: string;
  updatedAt: string;
}

export interface SaasProviderReadiness {
  provider: SaasOAuthProviderId;
  name: string;
  description: string;
  configured: boolean;
  envClientIdKey: string;
  envClientSecretKey: string;
  scopes: string[];
  callbackPaths: string[];
}

export type ProjectJobActionType = 'sandbox_command' | 'hosted_http' | 'external_webhook';

export interface ProjectJobRecord {
  id: string;
  projectId: string;
  workspaceId: string;
  name: string;
  cronExpr: string;
  actionType: ProjectJobActionType;
  actionConfig: {
    command?: string;
    path?: string;
    method?: string;
    url?: string;
    body?: string;
  };
  enabled: boolean;
  triggerHint: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: 'never' | 'running' | 'succeeded' | 'failed';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectJobRunRecord {
  id: string;
  jobId: string;
  projectId: string;
  triggerSource: 'schedule' | 'manual' | 'webhook';
  status: 'running' | 'succeeded' | 'failed';
  exitCode: number | null;
  httpStatus: number | null;
  outputExcerpt: string;
  durationMs: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface CloudPersistenceStatus {
  configured: boolean;
  driver: 'postgres' | 'local_disk_only';
  lastSyncedAt: string | null;
  lastHydratedAt: string | null;
  lastError: string | null;
  snapshotBytes: number | null;
  blobCount: number | null;
}

export interface PlatformTopology {
  checkedAt: string;
  requestHost: string;
  isLocalhost: boolean;
  workspaceStorage: {
    driver: 'postgres' | 'local_disk_only';
    configured: boolean;
    ephemeralWarning: boolean;
    lastSyncedAt: string | null;
    lastError: string | null;
  };
  sandboxExecution: {
    driver: 'docker' | 'subprocess' | 'remote';
    dockerAvailable: boolean;
    remoteRunnerConfigured: boolean;
    gitAvailable: boolean;
    isolationSummary: string;
  };
  previewRuntime: {
    mode: 'authenticated_localhost_proxy';
    ttlMinutes: number;
    note: string;
  };
  cronExecution: {
    driver: 'server_poller_15s_and_webhook';
    stopsWhenContainerSleeps: boolean;
    note: string;
  };
  hosting: {
    builtInPathTemplate: string;
    customDomainReady: boolean;
    customDomainNote: string;
  };
  integrations: {
    emailConfigured: boolean;
    oauthProvidersConfigured: string[];
    oauthProvidersUnconfigured: string[];
  };
  appPort?: number;
  sandboxDefaultPort?: number;
}

export interface SandboxTakeoverState {
  active: boolean;
  sandboxId: string | null;
  userId: string | null;
  at: string | null;
}

export type ExperienceMode = 'non_coder' | 'coder' | 'adaptive';

export interface ExperienceModeProfile {
  id: ExperienceMode;
  label: string;
  shortLabel: string;
  badgeText: string;
  description: string;
  defaultComposerMode: 'chat' | 'build' | 'plan';
  visibleNavIds: string[];
  showTechnicalMetadata: boolean;
  showCodeTabsInTemplates: boolean;
  heroHeadline: string;
  heroSubtitle: string;
  composerPlaceholder: string;
  templateSectionTitle: string;
  templateSectionSubtitle: string;
}

export interface SystemAiConfig {
  enabled: boolean;
  modelRouteId: string;
  autoAdaptUi: boolean;
  smartEscalationPrompt: boolean;
  autoRecommendSetup: boolean;
  defaultExperienceMode: ExperienceMode;
}

export interface SystemAiStarterPrompt {
  id: string;
  label: string;
  prompt: string;
  recommendedMode: 'template' | 'build' | 'chat';
}

export interface SystemAiAdaptation {
  generatedAt: string;
  source: 'system_ai' | 'workspace_config';
  modelRouteId: string | null;
  modelDisplayName: string | null;
  effectiveMode: 'non_coder' | 'coder';
  heroHeadline: string;
  heroSubtitle: string;
  composerPlaceholder: string;
  templateSectionTitle: string;
  templateSectionSubtitle: string;
  recommendedModeSuggestion: {
    mode: ExperienceMode;
    reason: string;
  } | null;
  recommendedAction: {
    label: string;
    targetView: string;
    reason: string;
  } | null;
  starterPrompts: SystemAiStarterPrompt[];
}

export interface SystemAiPromptAnalysis {
  source: 'system_ai' | 'structural_check';
  modelDisplayName: string | null;
  verdict: 'template_ok' | 'borderline_confirm' | 'advanced_app_blocked';
  reason: string;
  detectedSignals: string[];
  simplifiedPromptHint: string;
  recommendedTarget: 'template' | 'build';
}

export interface SystemAiRecommendation {
  generatedAt: string;
  modelDisplayName: string | null;
  recommendedSystemRouteId: string | null;
  recommendedSystemModelName: string | null;
  recommendedExperienceMode: ExperienceMode;
  summary: string;
  suggestions: Array<{
    title: string;
    detail: string;
    actionType: 'switch_mode' | 'set_system_model' | 'assemble_team' | 'connect_provider' | 'none';
    actionValue?: string;
  }>;
}

