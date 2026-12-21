import fs from 'node:fs';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { analyzeQuotaLimitError, formatUpstreamErrorMessage, isModelEligibleForAgentCatalog } from '../src/core/catalog';
import {
  applySurgicalEdit,
  assembleContextManifest,
  autoSelectDreamTeamRoutes,
  buildExecutionDisciplineDirectives,
  buildRepoOutline,
  buildSessionStateCheckpoint,
  classifyTestExecution,
  computeTaskCheckoutRevision,
  computeTaskRecoveryResetStatus,
  detectIntegrationConflict,
  evaluateBuildToolEnforcement,
  extractAgentInstructions,
  extractSymbolsForFile,
  findBlockedDependentTasks,
  formatNumberedLines,
  getDispatchableTasks,
  nextCancelStage,
  normalizeExecutionDiscipline,
  parseContextMentions,
  resolveDisciplineModelSettings,
  resolveVerificationCommandForFiles,
  searchFileLines,
  threeWayMergeText,
  validateTaskGraph,
  type CancelStage,
} from '../src/core/orchestration';
import { detectTruncatedOutput, evaluatePreviewResponsiveness } from '../src/core/deploy';
import { searchCodebaseRanked } from '../src/core/search';
import { filterAuthorizedMemories, redactSecrets, resolveSafePath } from '../src/core/security';
import type {
  ErrorCategory,
  ExecutionDiscipline,
  ExecutionStatus,
  ImageAttachment,
  MemoryItem,
  ModelCatalogEntry,
  ModelDiscoveryRules,
  OrchestrationConfig,
  PermissionMode,
  RecommendationSelectorConfig,
  RoleTemplate,
  RunStatus,
  RunSyncMessage,
  RuntimeProfile,
  TaskNode,
  TeamAgent,
} from '../src/core/types';
import { newId } from './crypto';
import { getConfigSection, getDb, safeJsonParse } from './db';
import { invokeModelTurn, isRouteRecentlyDegraded, resolveHealthyFallbackRoute, type AgentMessage, type AgentToolDef } from './providers';
import {
  collectFilesFromDir,
  createRevisionFromFiles,
  detectProjectLanguagesForWorkspace,
  diffRevisions,
  executeInSandbox,
  getProjectTakeoverState,
  getRevisionFiles,
  isAllowedSandboxArtifact,
  killSandboxProcess,
  probeRunnerCapabilities,
  provisionSandbox,
  resolveProfileManifestDirs,
  syncGitRepoForProject,
} from './runner';
import { inspectPreviewInBrowser, startPreviewSession, stopPreviewSession } from './preview';
import { buildMcpToolAlias, callMcpServerTool, syncMcpServerRecord } from './mcp';

const runSubscribers = new Map<string, Set<WebSocket>>();
const activeRunAbort = new Map<string, AbortController>();

function reassignRunAgentRoute(runId: string, agentId: string, newRouteId: string): void {
  if (!newRouteId) return;
  try {
    const db = getDb();
    const row = db
      .prepare('SELECT team_snapshot_json, coordinator_agent_id, coordinator_route_id FROM runs WHERE id = ?')
      .get(runId) as
      | { team_snapshot_json: string; coordinator_agent_id: string | null; coordinator_route_id: string | null }
      | undefined;
    if (!row) return;
    const snap = safeJsonParse<Record<string, unknown> & { agents?: TeamAgent[] }>(row.team_snapshot_json, {});
    if (!Array.isArray(snap.agents)) return;
    let changed = false;
    const updatedAgents = snap.agents.map((ag) => {
      if (ag.id === agentId && ag.modelRouteId !== newRouteId) {
        changed = true;
        return { ...ag, modelRouteId: newRouteId };
      }
      return ag;
    });
    if (!changed) return;
    const nextCoordRouteId =
      row.coordinator_agent_id === agentId ? newRouteId : row.coordinator_route_id;
    db.prepare('UPDATE runs SET team_snapshot_json = ?, coordinator_route_id = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify({ ...snap, agents: updatedAgents }),
      nextCoordRouteId,
      new Date().toISOString(),
      runId
    );
  } catch {
    // Non-fatal persistence best effort
  }
}

function healRunSnapshotRoutes(runId: string, workspaceId: string): void {
  try {
    const db = getDb();
    const row = db
      .prepare('SELECT team_snapshot_json, coordinator_agent_id, coordinator_route_id FROM runs WHERE id = ?')
      .get(runId) as
      | { team_snapshot_json: string; coordinator_agent_id: string | null; coordinator_route_id: string | null }
      | undefined;
    if (!row) return;
    const snap = safeJsonParse<Record<string, unknown> & { agents?: TeamAgent[] }>(row.team_snapshot_json, {});
    if (!Array.isArray(snap.agents) || snap.agents.length === 0) return;
    let changed = false;
    let nextCoordRouteId = row.coordinator_route_id;
    const healedAgents = snap.agents.map((ag) => {
      const roles = Array.isArray(ag.roleIds) ? ag.roleIds : [];
      const hasBuilderRole = roles.some((r) => !['coordinator', 'review', 'security'].includes(r));
      const isReviewOrCoord =
        ag.isCoordinator || roles.includes('coordinator') || roles.includes('review') || roles.includes('security');
      const replacement = resolveHealthyFallbackRoute({
        workspaceId,
        currentRouteId: ag.modelRouteId,
        requireTools: hasBuilderRole || !isReviewOrCoord,
        requireStructuredOutput: isReviewOrCoord,
      });
      if (replacement && replacement.routeId !== ag.modelRouteId) {
        changed = true;
        if (row.coordinator_agent_id === ag.id || ag.isCoordinator) {
          nextCoordRouteId = replacement.routeId;
        }
        emitRunEvent({
          runId,
          actorType: 'system',
          actorId: 'orchestrator',
          eventType: 'model_fallback',
          payload: {
            role: isReviewOrCoord ? 'coordinator' : 'agent',
            agentName: ag.name,
            reassignedAgentId: ag.id,
            fromModel: ag.modelRouteId,
            toModel: replacement.providerModelId,
            toConnection: replacement.connectionLabel,
            toRouteId: replacement.routeId,
            summary: `Reassigned ${ag.name} to healthy key ${replacement.connectionLabel} (${replacement.providerModelId}) on resume.`,
            reason: 'Previous key or route was unavailable or exhausted.',
          },
        });
        return { ...ag, modelRouteId: replacement.routeId };
      }
      return ag;
    });
    if (changed) {
      db.prepare('UPDATE runs SET team_snapshot_json = ?, coordinator_route_id = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify({ ...snap, agents: healedAgents }),
        nextCoordRouteId,
        new Date().toISOString(),
        runId
      );
    }
  } catch {
    // Non-fatal
  }
}

export function subscribeRunSocket(runId: string, ws: WebSocket, afterSeq = 0): void {
  let set = runSubscribers.get(runId);
  if (!set) {
    set = new Set();
    runSubscribers.set(runId, set);
  }
  set.add(ws);

  // Replay persisted events after cursor `afterSeq`
  const db = getDb();
  const events = db
    .prepare('SELECT * FROM run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT 500')
    .all(runId, afterSeq) as Array<{
      seq: number;
      id: string;
      run_id: string;
      task_id: string | null;
      actor_type: string;
      actor_id: string;
      event_type: string;
      payload_json: string;
      created_at: string;
    }>;

  for (const ev of events) {
    if (ws.readyState === ws.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'run_event',
          event: {
            seq: ev.seq,
            id: ev.id,
            runId: ev.run_id,
            taskId: ev.task_id,
            actorType: ev.actor_type,
            actorId: ev.actor_id,
            eventType: ev.event_type,
            payload: safeJsonParse(ev.payload_json, {}),
            createdAt: ev.created_at,
          },
        })
      );
    }
  }

  ws.on('close', () => {
    set?.delete(ws);
    if (set && set.size === 0) runSubscribers.delete(runId);
  });
}

export function emitRunEvent(params: {
  runId: string;
  taskId?: string | null;
  actorType: 'user' | 'coordinator' | 'agent' | 'reviewer' | 'system';
  actorId: string;
  eventType: string;
  payload: Record<string, unknown>;
}): void {
  const db = getDb();
  const id = newId('evt');
  const now = new Date().toISOString();
  const payloadStr = redactSecrets(JSON.stringify(params.payload));
  const info = db
    .prepare(`
      INSERT INTO run_events (id, run_id, task_id, actor_type, actor_id, event_type, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(id, params.runId, params.taskId ?? null, params.actorType, params.actorId, params.eventType, payloadStr, now);

  const seq = Number(info.lastInsertRowid);
  const subs = runSubscribers.get(params.runId);
  if (subs) {
    const packet = JSON.stringify({
      type: 'run_event',
      event: {
        seq,
        id,
        runId: params.runId,
        taskId: params.taskId ?? null,
        actorType: params.actorType,
        actorId: params.actorId,
        eventType: params.eventType,
        payload: safeJsonParse(payloadStr, {}),
        createdAt: now,
      },
    });
    for (const ws of subs) {
      if (ws.readyState === ws.OPEN) ws.send(packet);
    }
  }
}

export function emitRunStreamDelta(params: {
  runId: string;
  taskId: string;
  agentId: string;
  agentName: string;
  delta?: string;
  reset?: boolean;
}): void {
  const subs = runSubscribers.get(params.runId);
  if (!subs || subs.size === 0) return;
  const packet = JSON.stringify({
    type: 'stream_delta',
    taskId: params.taskId,
    agentId: params.agentId,
    agentName: params.agentName,
    delta: params.delta ?? '',
    reset: Boolean(params.reset),
  });
  for (const ws of subs) {
    if (ws.readyState === ws.OPEN) ws.send(packet);
  }
}

export function insertProjectMessage(params: {
  projectId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  mode: 'chat' | 'build' | 'plan' | 'arena';
  runId?: string | null;
  modelId?: string | null;
}): {
  id: string;
  projectId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  mode: 'chat' | 'build' | 'plan' | 'arena';
  runId: string | null;
  modelId: string | null;
  createdAt: string;
} {
  const db = getDb();
  const id = newId('msg');
  const createdAt = new Date().toISOString();
  const safeContent = redactSecrets(params.content);
  db.prepare(`
    INSERT INTO project_messages (id, project_id, role, content, mode, run_id, model_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, params.projectId, params.role, safeContent, params.mode, params.runId ?? null, params.modelId ?? null, createdAt);
  return {
    id,
    projectId: params.projectId,
    role: params.role,
    content: safeContent,
    mode: params.mode,
    runId: params.runId ?? null,
    modelId: params.modelId ?? null,
    createdAt,
  };
}

function loadProjectMemories(workspaceId: string, projectId: string, runId: string, agentId: string | null): MemoryItem[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM memory_items WHERE workspace_id = ? AND archived = 0')
    .all(workspaceId) as Array<{
      id: string;
      workspace_id: string;
      project_id: string | null;
      run_id: string | null;
      agent_id: string | null;
      scope: MemoryItem['scope'];
      type: MemoryItem['type'];
      title: string;
      content: string;
      source_type: MemoryItem['sourceType'];
      source_ref: string;
      source_revision_id: string | null;
      confidence: number;
      verified: number;
      pinned: number;
      archived: number;
      superseded_by: string | null;
      tags_json: string;
      created_by: string;
      created_at: string;
      updated_at: string;
    }>;

  const mapped: MemoryItem[] = rows.map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    projectId: r.project_id,
    runId: r.run_id,
    agentId: r.agent_id,
    scope: r.scope,
    type: r.type,
    title: r.title,
    content: r.content,
    sourceType: r.source_type,
    sourceRef: r.source_ref,
    sourceRevisionId: r.source_revision_id,
    confidence: r.confidence,
    verified: Boolean(r.verified),
    pinned: Boolean(r.pinned),
    archived: Boolean(r.archived),
    supersededBy: r.superseded_by,
    tags: safeJsonParse<string[]>(r.tags_json, []),
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  return filterAuthorizedMemories(mapped, {
    workspaceId,
    projectId,
    runId,
    agentId,
    includeWorkspaceReusable: true,
  });
}

function recordSyncMessage(params: {
  runId: string;
  taskId?: string | null;
  fromAgentId: string;
  fromAgentName: string;
  toAgentId?: string | null;
  kind: RunSyncMessage['kind'];
  title: string;
  content: string;
  artifacts?: string[];
  revisionId?: string | null;
}): RunSyncMessage {
  const db = getDb();
  const id = newId('syn');
  const now = new Date().toISOString();
  const safeContent = redactSecrets(params.content);
  const artifacts = params.artifacts ?? [];
  db.prepare(`
    INSERT INTO run_sync_messages (id, run_id, task_id, from_agent_id, from_agent_name, to_agent_id, kind, title, content, artifacts_json, revision_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.runId,
    params.taskId ?? null,
    params.fromAgentId,
    params.fromAgentName,
    params.toAgentId ?? null,
    params.kind,
    params.title,
    safeContent,
    JSON.stringify(artifacts),
    params.revisionId ?? null,
    now
  );
  return {
    id,
    runId: params.runId,
    taskId: params.taskId ?? null,
    fromAgentId: params.fromAgentId,
    fromAgentName: params.fromAgentName,
    toAgentId: params.toAgentId ?? null,
    kind: params.kind,
    title: params.title,
    content: safeContent,
    artifacts,
    revisionId: params.revisionId ?? null,
    createdAt: now,
  };
}

function loadRunSyncMessages(runId: string): RunSyncMessage[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM run_sync_messages WHERE run_id = ? ORDER BY created_at ASC')
    .all(runId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    runId: String(r.run_id),
    taskId: r.task_id ? String(r.task_id) : null,
    fromAgentId: String(r.from_agent_id),
    fromAgentName: String(r.from_agent_name),
    toAgentId: r.to_agent_id ? String(r.to_agent_id) : null,
    kind: r.kind as RunSyncMessage['kind'],
    title: String(r.title),
    content: String(r.content),
    artifacts: safeJsonParse<string[]>(String(r.artifacts_json || '[]'), []),
    revisionId: r.revision_id ? String(r.revision_id) : null,
    createdAt: String(r.created_at),
  }));
}

function getToolDefinitions(allowedTools: string[]): AgentToolDef[] {
  const catalog: Record<string, AgentToolDef> = {
    list_files: {
      name: 'list_files',
      description: 'List all files in your isolated workspace.',
      parameters: { type: 'object', properties: {} },
    },
    repo_map: {
      name: 'repo_map',
      description: 'Return a structural outline (file paths, line counts, functions, classes, types, routes) across the workspace.',
      parameters: { type: 'object', properties: {} },
    },
    read_file: {
      name: 'read_file',
      description: 'Read numbered lines from a file in your isolated workspace. Supports optional startLine (1-based) and limit.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path' },
          startLine: { type: 'integer', description: 'Optional 1-based start line (default 1)' },
          limit: { type: 'integer', description: 'Optional max lines to return (default 250)' },
        },
        required: ['path'],
      },
    },
    edit_file: {
      name: 'edit_file',
      description: 'Apply a surgical exact-match replacement inside an existing file without rewriting the whole file. Fails safely if oldText is missing or ambiguous.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path' },
          oldText: { type: 'string', description: 'Exact verbatim snippet to replace (include surrounding lines if needed for uniqueness)' },
          newText: { type: 'string', description: 'Replacement text' },
          replaceAll: { type: 'boolean', description: 'Set true to replace all exact occurrences' },
        },
        required: ['path', 'oldText', 'newText'],
      },
    },
    write_file: {
      name: 'write_file',
      description: 'Create a new file or completely replace a file inside your isolated workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path' },
          content: { type: 'string', description: 'Complete file content' },
        },
        required: ['path', 'content'],
      },
    },
    grep_search: {
      name: 'grep_search',
      description: 'Search across workspace files and return exact file path, line number, and matching line text.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search substring or regex pattern' },
          isRegex: { type: 'boolean', description: 'Interpret query as case-insensitive RegExp' },
          pathFilter: { type: 'string', description: 'Optional path substring filter' },
        },
        required: ['query'],
      },
    },
    search_files: {
      name: 'search_files',
      description: 'Search text across files in your isolated workspace and return matching file paths and line hits.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Search substring or term' } },
        required: ['query'],
      },
    },
    semantic_search: {
      name: 'semantic_search',
      description: 'BM25 & identifier/symbol-weighted code search across the repository returning ranked files, matched symbols, and line excerpts.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Natural language or identifier concept query' },
          topK: { type: 'integer', description: 'Number of top matching files to return (default 6)' },
        },
        required: ['query'],
      },
    },
    run_command: {
      name: 'run_command',
      description: 'Execute a command (build, test, lint, make, python, node, etc.) inside your isolated sandbox.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string', description: 'Shell command to execute' } },
        required: ['command'],
      },
    },
    propose_memory: {
      name: 'propose_memory',
      description: 'Record a project decision, requirement, architecture note, or private agent observation.',
      parameters: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['agent_private', 'run_shared', 'project_persistent'] },
          type: { type: 'string', enum: ['approved_decision', 'observation', 'assumption', 'architecture_note', 'lesson'] },
          title: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['scope', 'type', 'title', 'content'],
      },
    },
    publish_contract: {
      name: 'publish_contract',
      description: 'Publish a shared interface contract (API routes, JSON schemas, CLI flags, C headers, or module exports) so all teammates build in sync.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short contract name (e.g. REST API v1, Native Math ABI)' },
          content: { type: 'string', description: 'Exact interface contract details, endpoints, types, or signatures' },
          artifacts: { type: 'array', items: { type: 'string' }, description: 'Related file paths' },
        },
        required: ['title', 'content'],
      },
    },
    send_agent_message: {
      name: 'send_agent_message',
      description: 'Send a direct handoff or coordination message to a specific teammate agent ID or broadcast to all.',
      parameters: {
        type: 'object',
        properties: {
          toAgentId: { type: 'string', description: 'Recipient agent ID, or omit to broadcast to team' },
          title: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['title', 'content'],
      },
    },
    read_sync_updates: {
      name: 'read_sync_updates',
      description: 'Read all published team contracts, agent handoffs, and recent task integration updates for this run.',
      parameters: { type: 'object', properties: {} },
    },
    browser_inspect: {
      name: 'browser_inspect',
      description: 'Open the running preview service in an isolated browser session and inspect rendered content and console errors.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'URL path to inspect, e.g. /' } },
      },
    },
    submit_task: {
      name: 'submit_task',
      description: 'Submit your completed work, changed files summary, evidence, and any unresolved issues.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          assumptions: { type: 'array', items: { type: 'string' } },
          unresolvedIssues: { type: 'array', items: { type: 'string' } },
        },
        required: ['summary'],
      },
    },
  };

  return allowedTools.map((name) => catalog[name]).filter(Boolean);
}

function resolveRouteProviderModelId(routeId: string): string {
  const row = getDb()
    .prepare('SELECT provider_model_id FROM model_catalog WHERE route_id = ?')
    .get(routeId) as { provider_model_id: string } | undefined;
  return row?.provider_model_id || routeId;
}

const runAttachmentsCache = new Map<string, ImageAttachment[]>();

export async function startOrchestrationRun(params: {
  projectId: string;
  teamId: string;
  prompt: string;
  mode: 'plan' | 'build';
  permissionMode: PermissionMode;
  maxConcurrency: number;
  userId: string;
  crossModelAdversarial?: boolean;
  executionDiscipline?: ExecutionDiscipline;
  continuousRunRecovery?: boolean;
  displayPrompt?: string;
  attachments?: ImageAttachment[];
}): Promise<{ runId: string; status: RunStatus }> {
  const db = getDb();
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(params.projectId) as {
    id: string;
    workspace_id: string;
    name: string;
    goal: string;
    acceptance_criteria: string;
    stack_profile_id: string;
    instructions: string;
    active_revision_id: string | null;
    budget_json: string;
  } | undefined;
  if (!project) throw new Error('Project not found.');

  const team = db.prepare('SELECT * FROM teams WHERE id = ? AND workspace_id = ?').get(params.teamId, project.workspace_id) as {
    id: string;
    name: string;
    confirmed_at: string | null;
    config_version: number;
  } | undefined;
  if (!team) throw new Error('Selected team not found in workspace.');

  const agentRows = db
    .prepare('SELECT * FROM team_agents WHERE team_id = ? ORDER BY order_index ASC')
    .all(team.id) as Array<{
      id: string;
      team_id: string;
      name: string;
      role_ids_json: string;
      model_route_id: string;
      system_prompt_override: string;
      tools_json: string;
      workspace_policy: string;
      cost_hint: string;
      is_coordinator: number;
      order_index: number;
    }>;

  if (agentRows.length === 0) {
    throw new Error('Selected team has no agents configured.');
  }

  const agents: TeamAgent[] = agentRows.map((a) => ({
    id: a.id,
    teamId: a.team_id,
    name: a.name,
    roleIds: safeJsonParse<string[]>(a.role_ids_json, []),
    modelRouteId: a.model_route_id,
    systemPromptOverride: a.system_prompt_override,
    tools: safeJsonParse<string[]>(a.tools_json, []),
    workspacePolicy: a.workspace_policy,
    costHint: a.cost_hint,
    isCoordinator: Boolean(a.is_coordinator),
    orderIndex: a.order_index,
  }));

  const coordinator = agents.find((a) => a.isCoordinator) ?? agents[0];

  // Ensure baseline revision exists
  let baseRevId = project.active_revision_id;
  if (!baseRevId) {
    const init = createRevisionFromFiles({
      projectId: project.id,
      parentRevisionId: null,
      branchName: 'main',
      authorType: 'system',
      authorId: params.userId,
      summary: 'Initial baseline snapshot',
      files: [
        {
          path: 'README.md',
          content: `# ${project.name}\n\nGoal: ${project.goal}\n`,
        },
      ],
    });
    baseRevId = init.revisionId;
    db.prepare('UPDATE projects SET active_revision_id = ? WHERE id = ?').run(baseRevId, project.id);
  }

  const runId = newId('run');
  const now = new Date().toISOString();
  const quotas = getConfigSection<Record<string, number>>('quotasAndBudgets', project.workspace_id);
  const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', project.workspace_id);
  const projectBudget = safeJsonParse<Record<string, unknown>>(project.budget_json, {});
  const effectiveDiscipline = normalizeExecutionDiscipline(
    params.executionDiscipline ?? projectBudget.executionDiscipline ?? orchConfig?.executionDiscipline
  );
  const effectiveRecovery =
    params.continuousRunRecovery ??
    (typeof projectBudget.continuousRunRecovery === 'boolean'
      ? projectBudget.continuousRunRecovery
      : orchConfig?.continuousRunRecovery !== false);
  const effectiveBudget = {
    maxSpendUsd: Number(projectBudget.maxSpendUsd ?? quotas.defaultRunBudgetUsd ?? 5.0),
    maxRevisions: Number(projectBudget.maxRevisions ?? quotas.defaultMaxRevisions ?? 4),
    maxTurnsPerTask: quotas.defaultMaxAgentTurns ?? 30,
    crossModelAdversarial: params.crossModelAdversarial !== false,
    executionDiscipline: effectiveDiscipline,
    continuousRunRecovery: effectiveRecovery,
  };

  db.prepare(`
    INSERT INTO runs (
      id, project_id, team_id, team_snapshot_json, coordinator_route_id, coordinator_agent_id,
      mode, permission_mode, max_concurrency, budget_json, usage_json,
      status, review_status, execution_status, integration_status, preview_status,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', 'not_requested', 'not_performed', 'draft', 'not_applicable', ?, ?, ?)
  `).run(
    runId,
    project.id,
    team.id,
    JSON.stringify({ teamName: team.name, configVersion: team.config_version, agents }),
    coordinator.modelRouteId,
    coordinator.id,
    params.mode,
    params.permissionMode,
    Math.max(1, params.maxConcurrency),
    JSON.stringify(effectiveBudget),
    JSON.stringify({ inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, modelCalls: 0 }),
    params.userId,
    now,
    now
  );

  if (Array.isArray(params.attachments) && params.attachments.length > 0) {
    runAttachmentsCache.set(runId, params.attachments);
  }

  emitRunEvent({
    runId,
    actorType: 'user',
    actorId: params.userId,
    eventType: 'user_prompt',
    payload: {
      prompt: params.prompt,
      mode: params.mode,
      permissionMode: params.permissionMode,
      attachmentCount: params.attachments?.length ?? 0,
    },
  });

  const attLabel =
    params.attachments && params.attachments.length > 0
      ? `\n\n[Attached ${params.attachments.length} reference image${params.attachments.length > 1 ? 's' : ''}: ${params.attachments.map((a) => a.name).join(', ')}]`
      : '';

  insertProjectMessage({
    projectId: project.id,
    role: 'user',
    content: `${params.displayPrompt?.trim() || params.prompt}${attLabel}`,
    mode: params.mode,
    runId,
  });

  // Launch background coordinator & scheduler loop cleanly
  const abortCtrl = new AbortController();
  activeRunAbort.set(runId, abortCtrl);
  void executeRunLifecycle(runId, project, agents, coordinator, params.prompt, abortCtrl.signal);

  return { runId, status: 'running' };
}

async function executeRunLifecycle(
  runId: string,
  project: {
    id: string;
    workspace_id: string;
    name: string;
    goal: string;
    acceptance_criteria: string;
    stack_profile_id: string;
    instructions: string;
    active_revision_id: string | null;
  },
  agents: TeamAgent[],
  coordinator: TeamAgent,
  userPrompt: string,
  signal: AbortSignal
): Promise<void> {
  const db = getDb();

  try {
    // Phase 1: Coordinator proposes task dependency graph
    emitRunEvent({
      runId,
      actorType: 'coordinator',
      actorId: coordinator.id,
      eventType: 'coordinator_planning',
      payload: { agentName: coordinator.name, modelRouteId: coordinator.modelRouteId },
    });

    const roles = getConfigSection<RoleTemplate[]>('roleTemplates', project.workspace_id);
    const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', project.workspace_id);
    const runnerCaps = probeRunnerCapabilities(project.workspace_id);
    const activeFiles = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
    const detectedLangs = detectProjectLanguagesForWorkspace(activeFiles, project.workspace_id);
    const memories = loadProjectMemories(project.workspace_id, project.id, runId, coordinator.id);
    const { manifest } = assembleContextManifest({
      baseRevisionId: project.active_revision_id,
      files: activeFiles.map((f) => ({ path: f.path, content: f.content })),
      memories,
      tokenBudget: 16000,
      memoryTokenBudget: 3000,
    });

    const agentDirectory = agents
      .filter((a) => !a.isCoordinator || agents.length === 1)
      .map((a) => ({
        id: a.id,
        name: a.name,
        roles: a.roleIds.map((rid) => roles.find((r) => r.id === rid)?.name ?? rid),
      }));

    const availableProfilesSummary = Object.entries(runnerCaps.profileStatuses)
      .map(([id, st]) => `${id}: ${st.status}${st.missingBinaries.length ? ` (missing: ${st.missingBinaries.join(', ')})` : ''}`)
      .join('; ');

    const recentMessages = db
      .prepare('SELECT role, content FROM project_messages WHERE project_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(project.id) as Array<{ role: string; content: string }>;
    const conversationSnippet = recentMessages
      .slice()
      .reverse()
      .map((m) => `${m.role}: ${m.content.slice(0, 300)}`)
      .join('\n');

    const combinedInstructions = extractAgentInstructions(
      activeFiles.map((f) => ({ path: f.path, content: f.content })),
      project.instructions
    );
    const mcpServers = db
      .prepare("SELECT name, url, transport, description FROM mcp_servers WHERE workspace_id = ? AND status = 'active'")
      .all(project.workspace_id) as Array<{ name: string; url: string; transport: string; description: string }>;

    const mentions = parseContextMentions(userPrompt);
    const mentionedFileSnippets: string[] = [];
    for (const fp of mentions.filePaths.slice(0, 6)) {
      const f = activeFiles.find((af) => af.path === fp || af.path.endsWith(`/${fp}`));
      if (f && !f.isBinary) {
        mentionedFileSnippets.push(`--- @${f.path} ---\n${f.content.slice(0, 4000)}`);
      }
    }
    const symbolSearchHits =
      mentions.symbolNames.length > 0
        ? searchCodebaseRanked(
            activeFiles.filter((f) => !f.isBinary).map((f) => ({ path: f.path, content: f.content })),
            mentions.symbolNames.join(' '),
            5
          )
        : [];

    const runMeta = db.prepare('SELECT mode, permission_mode, budget_json FROM runs WHERE id = ?').get(runId) as {
      mode: string;
      permission_mode: PermissionMode;
      budget_json: string;
    };
    const runBudget = safeJsonParse<{ executionDiscipline?: ExecutionDiscipline; continuousRunRecovery?: boolean }>(
      runMeta.budget_json,
      {}
    );
    const discipline = normalizeExecutionDiscipline(runBudget.executionDiscipline ?? orchConfig?.executionDiscipline);
    const continuousRunRecovery =
      typeof runBudget.continuousRunRecovery === 'boolean'
        ? runBudget.continuousRunRecovery
        : orchConfig?.continuousRunRecovery !== false;
    const coordModelSettings = resolveDisciplineModelSettings(
      discipline,
      resolveRouteProviderModelId(coordinator.modelRouteId)
    );
    const coordBaseSystemPrompt =
      coordinator.systemPromptOverride ||
      roles.find((r) => r.id === 'coordinator')?.defaultPrompt ||
      'You are the Coordinator. Output valid JSON only.';
    const coordSystemPrompt = `${coordBaseSystemPrompt}\n\n${buildExecutionDisciplineDirectives(discipline, 'coordinator')}`;

    const planPrompt = [
      `Project: ${project.name}`,
      `Goal: ${project.goal}`,
      `Requested Mode: ${runMeta.mode}`,
      project.acceptance_criteria ? `Acceptance Criteria: ${project.acceptance_criteria}` : '',
      combinedInstructions ? `Project & Repo Instructions:\n${combinedInstructions}` : '',
      mcpServers.length > 0
        ? `Connected MCP Context Endpoints:\n${mcpServers.map((m) => `- ${m.name} (${m.transport}): ${m.description || m.url}`).join('\n')}`
        : '',
      conversationSnippet ? `Recent Conversation:\n${conversationSnippet}` : '',
      `User Request: ${mentions.cleanedPrompt}`,
      mentionedFileSnippets.length > 0 ? `Explicitly Referenced Files:\n${mentionedFileSnippets.join('\n\n')}` : '',
      symbolSearchHits.length > 0
        ? `Referenced Symbol Matches:\n${symbolSearchHits
            .map((h) => `- ${h.path} (${h.matchedSymbols.join(', ')}):\n${h.snippets.map((s) => s.excerpt).join('\n')}`)
            .join('\n')}`
        : '',
      `Detected Languages: ${detectedLangs.map((l) => l.name).join(', ') || project.stack_profile_id}`,
      `Verified Runner Toolchains: ${availableProfilesSummary}`,
      `App Builder Standards: For web/mobile/full-stack apps where the user did not mandate an unavailable language, build with locally runnable stacks (HTML/JS/React + Express on Node 22 with built-in "node:sqlite" creating a project .db file so Relay's Data tab can browse/edit tables live, or Python 3). Ensure apps work behind subpath proxies by using relative fetch paths (e.g. fetch('api/...') instead of fetch('/api/...')), include a valid PWA manifest.json + mobile viewport meta tag (390px-safe, zero horizontal overflow), and when adding user roles, gate any ?previewRole=admin|user test helper strictly behind process.env.RELAY_PREVIEW_MODE === '1' && process.env.NODE_ENV !== 'production'.`,
      orchConfig?.coordinatorPlanningGuidance ? `Coordination Guidance: ${orchConfig.coordinatorPlanningGuidance}` : '',
      `Current Files (${activeFiles.length}): ${activeFiles.map((f) => f.path).join(', ')}`,
      `Authorized Memories (${memories.length}):\n${memories.map((m) => `- [${m.type}] ${m.title}: ${m.content}`).join('\n')}`,
      `Available Team Agents:\n${JSON.stringify(agentDirectory, null, 2)}`,
      runMeta.mode === 'build'
        ? `The user dispatched this prompt in Build mode. Unless the User Request is purely a greeting/thanks with zero software/app request, set intent to "execute" and produce 1 to 6 concrete engineering tasks (prefer 1 to 2 cohesive tasks for focused web apps, tools, or single-package builds; reserve 3 to 6 tasks only for multi-service or large multi-layer systems).`
        : `First decide whether the User Request is purely conversational ("chat" — e.g. a greeting like "hi", "hello", thanks, or a quick question that does not request creating/editing files or planning code tasks) OR requires engineering execution/planning ("execute").`,
      `Return JSON matching schema: { "intent": "chat" | "execute", "directReply": string, "planSummary": string, "tasks": [{ "key": string, "title": string, "description": string, "acceptanceCriteria": string, "roleId": string, "assignedAgentId": string, "dependsOnKeys": string[] }] }.`,
      `If intent is "chat", write a warm, concise, helpful answer in directReply and set tasks to []. If intent is "execute", leave directReply brief or empty, explain the plan in planSummary, and assign 1 to 6 focused tasks strictly to agent IDs from Available Team Agents.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const runAttachments = runAttachmentsCache.get(runId) ?? [];
    const coordPromptWithVisionNote =
      runAttachments.length > 0
        ? `${planPrompt}\n\nVisual Reference Attachments (${runAttachments.length}): Inspect the attached screenshot(s)/mockup(s) carefully and reflect their layout, palette, typography, and controls in your task plan.`
        : planPrompt;

    const coordResult = await invokeModelTurn({
      routeId: coordinator.modelRouteId,
      systemPrompt: coordSystemPrompt,
      messages: [
        {
          role: 'user',
          content: coordPromptWithVisionNote,
          ...(runAttachments.length > 0 ? { attachments: runAttachments } : {}),
        },
      ],
      jsonSchema: {
        type: 'object',
        properties: {
          intent: { type: 'string', enum: ['chat', 'execute'] },
          directReply: { type: 'string' },
          planSummary: { type: 'string' },
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                acceptanceCriteria: { type: 'string' },
                roleId: { type: 'string' },
                assignedAgentId: { type: 'string' },
                dependsOnKeys: { type: 'array', items: { type: 'string' } },
              },
              required: ['key', 'title', 'description', 'assignedAgentId'],
            },
          },
        },
        required: ['intent'],
      },
      signal,
      timeoutMs: 90_000,
      temperature: coordModelSettings.temperature,
      thinkingBudget: coordModelSettings.geminiThinkingBudget,
      waitForQuotaRecovery: continuousRunRecovery,
      workspaceId: project.workspace_id,
      allowFallback: orchConfig?.enableModelFallback !== false,
      maxRetries: orchConfig?.maxModelRetries ?? 3,
      retryBaseDelayMs: orchConfig?.retryBaseDelayMs ?? 1200,
      onWait: (info) => {
        emitRunEvent({
          runId,
          actorType: 'system',
          actorId: 'orchestrator',
          eventType: 'quota_recovery_wait',
          payload: {
            role: 'coordinator',
            agentName: coordinator.name,
            summary: `Waiting ${Math.round(info.waitMs / 1000)}s for ${info.model} quota window to reset.`,
            ...info,
          },
        });
      },
      onFallback: (info) => {
        coordinator.modelRouteId = info.toRouteId;
        reassignRunAgentRoute(runId, coordinator.id, info.toRouteId);
        emitRunEvent({
          runId,
          actorType: 'system',
          actorId: 'orchestrator',
          eventType: 'model_fallback',
          payload: {
            role: 'coordinator',
            agentName: coordinator.name,
            reassignedAgentId: coordinator.id,
            fromModel: info.fromModel,
            fromConnection: info.fromConnection,
            toModel: info.toModel,
            toConnection: info.toConnection,
            toRouteId: info.toRouteId,
            summary: `Switched ${coordinator.name} from ${info.fromConnection ? `${info.fromConnection} (${info.fromModel})` : info.fromModel} to ${info.toConnection ? `${info.toConnection} (${info.toModel})` : info.toModel}.`,
            reason: info.reason,
          },
        });
      },
    });

    recordRunUsage(runId, coordResult.usage);

    const parsedPlan = extractJsonPayload<{
      intent?: 'chat' | 'execute';
      directReply?: string;
      planSummary?: string;
      tasks?: Array<{
        key: string;
        title: string;
        description: string;
        acceptanceCriteria?: string;
        roleId?: string;
        assignedAgentId: string;
        dependsOnKeys?: string[];
      }>;
    }>(coordResult.text);

    const hasTasks = Array.isArray(parsedPlan?.tasks) && parsedPlan.tasks.length > 0;
    const chatReplyText = (parsedPlan?.directReply || parsedPlan?.planSummary || '').trim();

    if (parsedPlan && !hasTasks && (parsedPlan.intent === 'chat' || Boolean(chatReplyText))) {
      const reply = chatReplyText || 'Hello! How can I help you with this project?';
      insertProjectMessage({
        projectId: project.id,
        role: 'assistant',
        content: reply,
        mode: 'chat',
        runId,
        modelId: coordResult.providerModelId,
      });
      emitRunEvent({
        runId,
        actorType: 'coordinator',
        actorId: coordinator.id,
        eventType: 'assistant_reply',
        payload: {
          text: reply,
          agentName: coordinator.name,
          modelId: coordResult.providerModelId,
        },
      });
      const finishedNow = new Date().toISOString();
      db.prepare("UPDATE runs SET status = 'finished', finished_at = ?, updated_at = ? WHERE id = ?").run(
        finishedNow,
        finishedNow,
        runId
      );
      emitRunEvent({
        runId,
        actorType: 'system',
        actorId: 'orchestrator',
        eventType: 'run_finished',
        payload: { status: 'finished', kind: 'chat' },
      });
      return;
    }

    if (!parsedPlan || !hasTasks) {
      throw Object.assign(new Error('Coordinator returned malformed or empty task plan.'), {
        category: 'malformed_output' as ErrorCategory,
      });
    }

    // Materialize task nodes and map dependency keys to durable IDs
    const keyToId = new Map<string, string>();
    for (const t of parsedPlan.tasks!) {
      keyToId.set(t.key, newId('tsk'));
    }

    const validAgentIds = new Set(agents.map((a) => a.id));
    const fallbackWorkerId = agentDirectory[0]?.id ?? coordinator.id;

    const materializedTasks: TaskNode[] = parsedPlan.tasks!.map((t) => {
      const taskId = keyToId.get(t.key)!;
      const assignedAgentId = validAgentIds.has(t.assignedAgentId) ? t.assignedAgentId : fallbackWorkerId;
      const agent = agents.find((a) => a.id === assignedAgentId)!;
      const deps = (t.dependsOnKeys ?? []).map((k) => keyToId.get(k)).filter((v): v is string => Boolean(v));
      return {
        id: taskId,
        runId,
        title: t.title,
        description: t.description,
        acceptanceCriteria: t.acceptanceCriteria || 'Task produces verified files matching description.',
        roleId: t.roleId || (Array.isArray(agent.roleIds) ? agent.roleIds[0] : undefined) || 'fullstack',
        assignedAgentId,
        branchName: `agent/${taskId}`,
        baseRevisionId: project.active_revision_id,
        outputRevisionId: null,
        dependencies: deps,
        status: 'proposed',
        leaseOwner: null,
        leaseExpiresAt: null,
        attemptCount: 0,
        idempotencyKey: `${runId}:${taskId}`,
        contextManifest: manifest,
        resultSummary: '',
        unresolvedIssues: [],
      };
    });

    const graphCheck = validateTaskGraph(materializedTasks, validAgentIds);
    if (!graphCheck.valid) {
      throw Object.assign(new Error(`Task graph validation failed: ${graphCheck.errors.join('; ')}`), {
        category: 'malformed_output' as ErrorCategory,
      });
    }

    const now = new Date().toISOString();
    const insertTask = db.prepare(`
      INSERT INTO tasks (
        id, run_id, title, description, acceptance_criteria, role_id, assigned_agent_id,
        branch_name, base_revision_id, dependencies_json, status, idempotency_key,
        context_manifest_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const t of materializedTasks) {
      insertTask.run(
        t.id,
        runId,
        t.title,
        t.description,
        t.acceptanceCriteria,
        t.roleId,
        t.assignedAgentId,
        t.branchName,
        t.baseRevisionId,
        JSON.stringify(t.dependencies),
        t.status,
        t.idempotencyKey,
        JSON.stringify(t.contextManifest),
        now,
        now
      );
    }

    emitRunEvent({
      runId,
      actorType: 'coordinator',
      actorId: coordinator.id,
      eventType: 'plan_proposed',
      payload: {
        summary: parsedPlan.planSummary,
        taskCount: materializedTasks.length,
        contextManifest: manifest,
      },
    });

    const runRow = db.prepare('SELECT mode, permission_mode FROM runs WHERE id = ?').get(runId) as {
      mode: string;
      permission_mode: PermissionMode;
    };

    if (runRow.mode === 'plan' || runRow.permission_mode === 'plan_readonly') {
      insertProjectMessage({
        projectId: project.id,
        role: 'assistant',
        content: `${parsedPlan.planSummary || 'Proposed execution plan'}\n\n${materializedTasks
          .map((t, i) => `${i + 1}. ${t.title}`)
          .join('\n')}`,
        mode: 'plan',
        runId,
        modelId: coordResult.providerModelId,
      });
      db.prepare("UPDATE runs SET status = 'finished', finished_at = ?, updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        new Date().toISOString(),
        runId
      );
      emitRunEvent({
        runId,
        actorType: 'system',
        actorId: 'orchestrator',
        eventType: 'run_finished',
        payload: { reason: 'Plan-only mode completed after proposing task graph.' },
      });
      return;
    }

    if (runRow.permission_mode === 'approval_required') {
      const approvalId = newId('apr');
      db.prepare(`
        INSERT INTO approvals (id, workspace_id, project_id, run_id, action_type, target_ref, target_digest, status, requested_by, created_at)
        VALUES (?, ?, ?, ?, 'execute_plan', ?, ?, 'pending', ?, ?)
      `).run(approvalId, project.workspace_id, project.id, runId, runId, String(materializedTasks.length), coordinator.id, new Date().toISOString());

      db.prepare("UPDATE runs SET status = 'waiting', updated_at = ? WHERE id = ?").run(new Date().toISOString(), runId);
      emitRunEvent({
        runId,
        actorType: 'system',
        actorId: 'orchestrator',
        eventType: 'approval_requested',
        payload: { approvalId, actionType: 'execute_plan', targetRef: runId },
      });
      return; // Resumes when user approves via /api/approvals/:id/decide
    }

    await dispatchReadyTasksLoop(runId, signal);
  } catch (err) {
    handleRunFailure(runId, err);
  }
}

export async function resumeRunAfterApproval(runId: string): Promise<void> {
  const abortCtrl = new AbortController();
  activeRunAbort.set(runId, abortCtrl);
  const db = getDb();
  db.prepare("UPDATE runs SET status = 'running', updated_at = ? WHERE id = ?").run(new Date().toISOString(), runId);
  void dispatchReadyTasksLoop(runId, abortCtrl.signal).catch((err) => handleRunFailure(runId, err));
}

export async function approveAndExecutePlanRun(runId: string, projectId: string, workspaceId: string): Promise<{ status: string }> {
  const db = getDb();
  const run = db
    .prepare('SELECT r.id, r.status, r.mode FROM runs r JOIN projects p ON r.project_id = p.id WHERE r.id = ? AND r.project_id = ? AND p.workspace_id = ?')
    .get(runId, projectId, workspaceId) as { id: string; status: string; mode: string } | undefined;
  if (!run) throw new Error('Plan run not found.');

  const taskCount = (db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE run_id = ?').get(runId) as { c: number }).c;
  if (taskCount === 0) throw new Error('This plan run has no proposed tasks to execute.');

  const now = new Date().toISOString();
  db.prepare("UPDATE runs SET mode = 'build', permission_mode = CASE WHEN permission_mode = 'plan_readonly' THEN 'bounded_auto' ELSE permission_mode END, status = 'running', finished_at = NULL, updated_at = ? WHERE id = ?").run(
    now,
    runId
  );
  db.prepare("UPDATE approvals SET status = 'approved', decided_at = ? WHERE run_id = ? AND status = 'pending'").run(now, runId);

  emitRunEvent({
    runId,
    actorType: 'system',
    actorId: 'orchestrator',
    eventType: 'plan_approved_for_execution',
    payload: { taskCount },
  });

  const abortCtrl = new AbortController();
  activeRunAbort.set(runId, abortCtrl);
  void dispatchReadyTasksLoop(runId, abortCtrl.signal).catch((err) => handleRunFailure(runId, err));
  return { status: 'running' };
}

export async function dispatchReadyTasksLoop(runId: string, signal: AbortSignal): Promise<void> {
  const db = getDb();
  const inFlight = new Map<string, Promise<void>>();

  while (!signal.aborted) {
    const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as {
      id: string;
      project_id: string;
      team_snapshot_json: string;
      permission_mode: PermissionMode;
      max_concurrency: number;
      budget_json: string;
      usage_json: string;
      status: RunStatus;
      cancel_stage: CancelStage;
    } | undefined;

    if (!run || run.status === 'cancelled' || run.status === 'cancelling' || run.cancel_stage !== 'none') {
      if (inFlight.size > 0) {
        await Promise.allSettled(inFlight.values());
      }
      await finalizeCancellation(runId);
      return;
    }

    if (run.status === 'waiting') {
      if (inFlight.size > 0) {
        await Promise.allSettled(inFlight.values());
      }
      return;
    }

    // Check run budget before dispatching new billable work
    const budget = safeJsonParse<{ maxSpendUsd?: number }>(run.budget_json, {});
    const usage = safeJsonParse<{ estimatedCostUsd?: number }>(run.usage_json, {});
    if (budget.maxSpendUsd && (usage.estimatedCostUsd ?? 0) >= budget.maxSpendUsd) {
      if (inFlight.size > 0) {
        await Promise.allSettled(inFlight.values());
      }
      db.prepare("UPDATE runs SET status = 'stopped_at_limit', updated_at = ?, finished_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        new Date().toISOString(),
        runId
      );
      emitRunEvent({
        runId,
        actorType: 'system',
        actorId: 'budget_guard',
        eventType: 'budget_limit_reached',
        payload: { maxSpendUsd: budget.maxSpendUsd, observedCostUsd: usage.estimatedCostUsd },
      });
      return;
    }

    const taskRows = db.prepare('SELECT * FROM tasks WHERE run_id = ?').all(runId) as Array<{
      id: string;
      run_id: string;
      title: string;
      description: string;
      acceptance_criteria: string;
      role_id: string;
      assigned_agent_id: string;
      branch_name: string;
      base_revision_id: string | null;
      output_revision_id: string | null;
      dependencies_json: string;
      status: TaskNode['status'];
      lease_owner: string | null;
      lease_expires_at: string | null;
      attempt_count: number;
      idempotency_key: string;
      context_manifest_json: string | null;
      result_summary: string;
      unresolved_issues_json: string;
    }>;

    const tasks: TaskNode[] = taskRows.map((r) => ({
      id: r.id,
      runId: r.run_id,
      title: r.title,
      description: r.description,
      acceptanceCriteria: r.acceptance_criteria,
      roleId: r.role_id,
      assignedAgentId: r.assigned_agent_id,
      branchName: r.branch_name,
      baseRevisionId: r.base_revision_id,
      outputRevisionId: r.output_revision_id,
      dependencies: safeJsonParse<string[]>(r.dependencies_json, []),
      status: r.status,
      leaseOwner: r.lease_owner,
      leaseExpiresAt: r.lease_expires_at,
      attemptCount: r.attempt_count,
      idempotencyKey: r.idempotency_key,
      contextManifest: safeJsonParse(r.context_manifest_json, null),
      resultSummary: r.result_summary,
      unresolvedIssues: safeJsonParse<string[]>(r.unresolved_issues_json, []),
    }));

    const availableSlots = Math.max(0, run.max_concurrency - inFlight.size);
    const ready = getDispatchableTasks(tasks, availableSlots).filter((t) => !inFlight.has(t.id));

    for (const task of ready) {
      const p = executeSingleTask(runId, task, signal).finally(() => {
        inFlight.delete(task.id);
      });
      inFlight.set(task.id, p);
    }

    if (inFlight.size > 0) {
      // True sliding concurrency pool: wake up as soon as ANY active task finishes!
      await Promise.race(inFlight.values());
      continue;
    }

    // Autonomous transient state recovery: automatically retry failed tasks caused by rate_limit / service_outage / timeout
    // from their salvaged partial checkpoint before cascading dependency failures.
    const budgetCfg = safeJsonParse<{ continuousRunRecovery?: boolean }>(run.budget_json, {});
    const recoverableFailed =
      budgetCfg.continuousRunRecovery !== false
        ? tasks.filter((t) => {
            if (t.status !== 'failed' || t.attemptCount >= 4) return false;
            const lastFail = db
              .prepare("SELECT payload_json FROM run_events WHERE run_id = ? AND task_id = ? AND event_type = 'task_failed' ORDER BY seq DESC LIMIT 1")
              .get(runId, t.id) as { payload_json: string } | undefined;
            const fp = safeJsonParse<{ category?: ErrorCategory; message?: string }>(lastFail?.payload_json, {});
            if (!fp.category) return false;
            if (fp.category === 'rate_limit' || fp.category === 'service_outage' || fp.category === 'transient_network') {
              const qa = analyzeQuotaLimitError(fp.message || '');
              return !qa.isZeroQuotaLimit;
            }
            return false;
          })
        : [];

    if (recoverableFailed.length > 0 && !signal.aborted) {
      const recoveryDelayMs = 15_000;
      emitRunEvent({
        runId,
        actorType: 'system',
        actorId: 'orchestrator',
        eventType: 'task_auto_recovery',
        payload: {
          taskIds: recoverableFailed.map((t) => t.id),
          waitMs: recoveryDelayMs,
          reason: 'Transient upstream failure/timeout detected; resuming automatically from saved sandbox state.',
        },
      });
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, recoveryDelayMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
      if (signal.aborted) continue;
      const recNow = new Date().toISOString();
      for (const rf of recoverableFailed) {
        const nextBase = rf.outputRevisionId || rf.baseRevisionId;
        db.prepare(
          "UPDATE tasks SET status = 'ready', base_revision_id = ?, lease_owner = NULL, updated_at = ? WHERE id = ?"
        ).run(nextBase, recNow, rf.id);
      }
      continue;
    }

    // Propagate upstream terminal failures/cancellations to waiting dependent tasks so DAG never deadlocks
    const blockedDependents = findBlockedDependentTasks(tasks);
    if (blockedDependents.length > 0) {
      const now = new Date().toISOString();
      const byId = new Map(tasks.map((t) => [t.id, t]));
      for (const blk of blockedDependents) {
        const reason = `Blocked because prerequisite task "${blk.blockingTaskTitle}" ${blk.blockingStatus}.`;
        db.prepare(
          "UPDATE tasks SET status = 'failed', result_summary = ?, unresolved_issues_json = ?, lease_owner = NULL, updated_at = ? WHERE id = ?"
        ).run(reason, JSON.stringify([reason]), now, blk.taskId);
        const node = byId.get(blk.taskId);
        if (node) {
          node.status = 'failed';
          node.resultSummary = reason;
        }
        emitRunEvent({
          runId,
          taskId: blk.taskId,
          actorType: 'system',
          actorId: 'orchestrator',
          eventType: 'task_failed',
          payload: { category: 'dependency_blocked', message: reason, blockingTaskId: blk.blockingTaskId },
        });
      }
    }

    // Guard against any unexpected orphaned non-terminal task state when nothing is running or dispatchable
    const terminalStatuses = new Set(['accepted', 'integrated', 'failed', 'cancelled', 'stopped_at_limit']);
    let allTerminal = tasks.every((t) => terminalStatuses.has(t.status));
    if (!allTerminal && ready.length === 0) {
      const remainingReady = getDispatchableTasks(tasks, Math.max(1, run.max_concurrency));
      if (remainingReady.length === 0) {
        const now = new Date().toISOString();
        for (const t of tasks) {
          if (!terminalStatuses.has(t.status)) {
            const reason = `Task stalled in state "${t.status}" with no runnable dependencies or active worker.`;
            db.prepare(
              "UPDATE tasks SET status = 'failed', result_summary = ?, lease_owner = NULL, updated_at = ? WHERE id = ?"
            ).run(reason, now, t.id);
            t.status = 'failed';
            t.resultSummary = reason;
            emitRunEvent({
              runId,
              taskId: t.id,
              actorType: 'system',
              actorId: 'orchestrator',
              eventType: 'task_failed',
              payload: { category: 'application_error', message: reason },
            });
          }
        }
        allTerminal = true;
      }
    }

    if (allTerminal) {
      const anyFailed = tasks.some((t) => t.status === 'failed');
      const finalStatus: RunStatus = anyFailed ? 'failed' : 'finished';
      let runErrCategory: ErrorCategory | null = null;
      let runErrMessage: string | null = null;

      if (finalStatus === 'finished') {
        const completedSummaries = tasks
          .filter((t) => t.status === 'integrated' || t.status === 'accepted')
          .map((t) => `• ${t.title}${t.resultSummary ? ` — ${t.resultSummary.slice(0, 140)}` : ''}`);
        insertProjectMessage({
          projectId: run.project_id,
          role: 'assistant',
          content:
            completedSummaries.length > 0
              ? `Completed ${completedSummaries.length} task${completedSummaries.length > 1 ? 's' : ''}:\n${completedSummaries.join('\n')}`
              : 'Build completed.',
          mode: 'build',
          runId,
        });
      } else {
        const firstFailEvent = db
          .prepare("SELECT payload_json FROM run_events WHERE run_id = ? AND event_type = 'task_failed' ORDER BY seq ASC LIMIT 1")
          .get(runId) as { payload_json: string } | undefined;
        const failPayload = safeJsonParse<{ category?: ErrorCategory; message?: string }>(firstFailEvent?.payload_json, {});
        const firstFailedTask = tasks.find((t) => t.status === 'failed');
        runErrCategory = failPayload.category ?? 'application_error';
        runErrMessage =
          failPayload.message ||
          firstFailedTask?.resultSummary ||
          'One or more tasks failed during build execution.';
        insertProjectMessage({
          projectId: run.project_id,
          role: 'assistant',
          content: `Build failed: ${runErrMessage}`,
          mode: 'build',
          runId,
        });
      }
      saveSessionStateCheckpoint(runId);
      const finishedAt = new Date().toISOString();
      db.prepare('UPDATE runs SET status = ?, error_category = ?, error_message = ?, finished_at = ?, updated_at = ? WHERE id = ?').run(
        finalStatus,
        runErrCategory,
        runErrMessage,
        finishedAt,
        finishedAt,
        runId
      );
      runAttachmentsCache.delete(runId);
      emitRunEvent({
        runId,
        actorType: 'system',
        actorId: 'orchestrator',
        eventType: 'run_finished',
        payload: {
          status: finalStatus,
          ...(runErrCategory ? { category: runErrCategory, message: runErrMessage } : {}),
        },
      });
      return;
    }

    await new Promise((r) => setTimeout(r, 350));
  }

  if (inFlight.size > 0) {
    await Promise.allSettled(inFlight.values());
  }
  await finalizeCancellation(runId);
}

async function executeSingleTask(runId: string, task: TaskNode, signal: AbortSignal): Promise<void> {
  const db = getDb();
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as {
    id: string;
    project_id: string;
    mode: string;
    team_snapshot_json: string;
    permission_mode: PermissionMode;
    budget_json: string;
  };
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(run.project_id) as {
    id: string;
    workspace_id: string;
    name: string;
    instructions: string;
    stack_profile_id: string;
    active_revision_id: string | null;
  };

  const snapshot = safeJsonParse<{ agents?: TeamAgent[] }>(run.team_snapshot_json, { agents: [] });
  const snapshotAgents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
  const agent = snapshotAgents.find((a) => a.id === task.assignedAgentId) ?? snapshotAgents[0];
  if (!agent) {
    throw new Error(`No agent found in run snapshot for task "${task.title}" (${task.id}).`);
  }
  const roles = getConfigSection<RoleTemplate[]>('roleTemplates', project.workspace_id);
  const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', project.workspace_id);
  const role = roles.find((r) => r.id === task.roleId);
  const budget = safeJsonParse<{
    maxTurnsPerTask?: number;
    maxRevisions?: number;
    crossModelAdversarial?: boolean;
    executionDiscipline?: ExecutionDiscipline;
    continuousRunRecovery?: boolean;
  }>(run.budget_json, {});
  const discipline = normalizeExecutionDiscipline(budget.executionDiscipline ?? orchConfig?.executionDiscipline);
  const continuousRunRecovery =
    typeof budget.continuousRunRecovery === 'boolean'
      ? budget.continuousRunRecovery
      : orchConfig?.continuousRunRecovery !== false;

  const conflictRebaseFlag =
    Array.isArray(task.unresolvedIssues) && task.unresolvedIssues.some((u) => u.startsWith('CONFLICT_REBASE:'));
  const baseRevisionId = computeTaskCheckoutRevision({
    task,
    activeProjectRevisionId: project.active_revision_id,
    conflictRebase: conflictRebaseFlag,
  });
  const leaseUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  db.prepare(`
    UPDATE tasks SET status = 'running', base_revision_id = ?, lease_owner = ?, lease_expires_at = ?, attempt_count = attempt_count + 1, updated_at = ?
    WHERE id = ?
  `).run(baseRevisionId, agent.id, leaseUntil, new Date().toISOString(), task.id);

  // Provision isolated sandbox for this task branch at the synchronized baseRevisionId
  const sandbox = provisionSandbox({
    projectId: project.id,
    workspaceId: project.workspace_id,
    runId,
    agentId: agent.id,
    branchName: task.branchName,
    runtimeProfileId: project.stack_profile_id,
    baseRevisionId,
  });

  emitRunEvent({
    runId,
    taskId: task.id,
    actorType: 'agent',
    actorId: agent.id,
    eventType: 'task_started',
    payload: {
      taskTitle: task.title,
      agentName: agent.name,
      modelRouteId: agent.modelRouteId,
      roleName: role?.name ?? task.roleId,
      sandboxId: sandbox.id,
      baseRevisionId,
      conflictRebase: conflictRebaseFlag,
    },
  });

  const baseFiles = baseRevisionId ? getRevisionFiles(baseRevisionId) : [];
  const memories = loadProjectMemories(project.workspace_id, project.id, runId, agent.id);
  const { manifest, selectedFiles, selectedMemories } = assembleContextManifest({
    baseRevisionId,
    files: baseFiles.map((f) => ({ path: f.path, content: f.content })),
    memories,
    tokenBudget: 20000,
    memoryTokenBudget: 3500,
  });

  db.prepare('UPDATE tasks SET context_manifest_json = ? WHERE id = ?').run(JSON.stringify(manifest), task.id);

  const openFindings = db
    .prepare("SELECT * FROM findings WHERE project_id = ? AND resolution_status = 'open'")
    .all(project.id) as Array<{ severity: string; file_path: string; description: string }>;

  // Gather upstream dependency summaries, team sync feed, and any unmerged conflict patch
  const upstreamNotes: string[] = [];
  const taskDeps = Array.isArray(task.dependencies) ? task.dependencies : [];
  if (taskDeps.length > 0) {
    const depRows = db
      .prepare('SELECT id, title, assigned_agent_id, output_revision_id, result_summary FROM tasks WHERE run_id = ?')
      .all(runId) as Array<{
        id: string;
        title: string;
        assigned_agent_id: string;
        output_revision_id: string | null;
        result_summary: string;
      }>;
    const depSet = new Set(taskDeps);
    for (const d of depRows) {
      if (depSet.has(d.id)) {
        upstreamNotes.push(`- ${d.title} (${d.assigned_agent_id}, out=${d.output_revision_id ?? 'integrated'}): ${d.result_summary}`);
      }
    }
  }

  const syncFeed = loadRunSyncMessages(runId);
  const runnerCaps = probeRunnerCapabilities(project.workspace_id);
  const detectedLangs = detectProjectLanguagesForWorkspace(baseFiles, project.workspace_id);
  const activeToolchains = Object.entries(runnerCaps.profileStatuses)
    .filter(([, st]) => st.status !== 'requires_external_runner')
    .map(([id, st]) => `${id} (${st.status})`)
    .join(', ');

  let conflictRebaseNote = '';
  if (conflictRebaseFlag && task.outputRevisionId && baseRevisionId) {
    const prevDraftDiffs = diffRevisions(task.baseRevisionId, task.outputRevisionId);
    if (prevDraftDiffs.length > 0) {
      conflictRebaseNote = [
        `Integration Conflict Recovery: Your prior draft (${task.outputRevisionId}) overlapped with newly integrated teammate files in ${baseRevisionId}.`,
        `Re-apply your changes cleanly onto the updated workspace files below:`,
        prevDraftDiffs
          .map((d) => `File ${d.path} (${d.changeType}):\n${(d.after || d.before).slice(0, 2000)}`)
          .join('\n\n'),
      ].join('\n\n');
    }
  }

  const defaultRoleTools = role?.defaultTools ?? [
    'list_files',
    'repo_map',
    'read_file',
    'edit_file',
    'write_file',
    'grep_search',
    'search_files',
    'run_command',
    'publish_contract',
    'send_agent_message',
    'read_sync_updates',
    'submit_task',
  ];
  const agentTools = Array.isArray(agent.tools) ? agent.tools : [];
  const allowedTools = [
    ...new Set([
      ...(agentTools.length > 0 ? agentTools : defaultRoleTools),
      'repo_map',
      'semantic_search',
      'edit_file',
      'grep_search',
      'read_sync_updates',
    ]),
  ];
  const toolDefs = getToolDefinitions(allowedTools);

  const teammateDirectory = snapshotAgents.map((a) => `${a.id} (${a.name})`).join(', ');
  const combinedInstructions = extractAgentInstructions(
    baseFiles.map((f) => ({ path: f.path, content: f.content })),
    project.instructions
  );
  const repoOutline = buildRepoOutline(baseFiles.map((f) => ({ path: f.path, content: f.content })), 50);
  const mcpServersRaw = db
    .prepare("SELECT id, name, url, transport, description, tools_json, last_checked_at FROM mcp_servers WHERE workspace_id = ? AND status = 'active'")
    .all(project.workspace_id) as Array<{
      id: string;
      name: string;
      url: string;
      transport: string;
      description: string;
      tools_json: string;
      last_checked_at: string | null;
    }>;

  const mcpServers: Array<{
    id: string;
    name: string;
    url: string;
    transport: 'http_sse' | 'streamable_http';
    description: string;
    tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
  }> = [];

  for (const m of mcpServersRaw) {
    const transport = m.transport === 'http_sse' ? 'http_sse' : 'streamable_http';
    let tools = safeJsonParse<Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>>(m.tools_json, []);
    if (tools.length === 0 && !m.last_checked_at) {
      const synced = await syncMcpServerRecord(m.id, project.workspace_id).catch(() => null);
      if (synced) tools = synced.tools;
    }
    mcpServers.push({
      id: m.id,
      name: m.name,
      url: m.url,
      transport,
      description: m.description,
      tools,
    });
  }

  const mcpToolMap = new Map<
    string,
    { serverName: string; url: string; transport: 'http_sse' | 'streamable_http'; remoteToolName: string }
  >();
  const mcpToolDefs: AgentToolDef[] = [];
  for (const srv of mcpServers) {
    srv.tools.forEach((mt, idx) => {
      let alias = buildMcpToolAlias(srv.name, idx, mt.name);
      while (mcpToolMap.has(alias)) {
        alias = `${alias.slice(0, 56)}_${idx}`;
      }
      mcpToolMap.set(alias, {
        serverName: srv.name,
        url: srv.url,
        transport: srv.transport,
        remoteToolName: mt.name,
      });
      mcpToolDefs.push({
        name: alias,
        description: `[MCP: ${srv.name}] ${mt.description || mt.name}`,
        parameters: mt.inputSchema || { type: 'object', properties: {} },
      });
    });
  }
  const combinedToolDefs = [...toolDefs, ...mcpToolDefs];

  const taskAttachments = runAttachmentsCache.get(runId) ?? [];
  const messages: AgentMessage[] = [
    {
      role: 'user',
      ...(taskAttachments.length > 0 ? { attachments: taskAttachments } : {}),
      content: [
        `Task: ${task.title}`,
        `Description: ${task.description}`,
        `Acceptance Criteria: ${task.acceptanceCriteria}`,
        taskAttachments.length > 0
          ? `Visual Reference Attachments (${taskAttachments.length}): Inspect the attached screenshot(s) carefully and implement matching UI structure, colors, spacing, typography, and interactive controls.`
          : '',
        `Base Revision (Synchronized): ${baseRevisionId ?? 'initial'}`,
        `Team Roster: ${teammateDirectory}`,
        `Detected Languages in Project: ${detectedLangs.map((l) => `${l.name} [${l.testCommand || l.buildCommand || 'static'}]`).join(', ')}`,
        `Active Toolchains: ${activeToolchains}`,
        combinedInstructions ? `Project & Repo Instructions:\n${combinedInstructions}` : '',
        mcpServers.length > 0
          ? `Workspace MCP Connectors:\n${mcpServers
              .map(
                (m) =>
                  `- ${m.name} (${m.transport}): ${m.description || m.url}${
                    m.tools.length > 0 ? ` — registered tools: ${m.tools.map((t) => t.name).join(', ')}` : ''
                  }`
              )
              .join('\n')}`
          : '',
        repoOutline.length > 0
          ? `Repository Map (${repoOutline.length} files):\n${repoOutline
              .map((r) => `- ${r.path} (${r.lineCount}L)${r.symbols.length ? `: ${r.symbols.join(', ')}` : ''}`)
              .join('\n')}`
          : '',
        orchConfig?.workerSyncGuidance ? `Sync Protocol: ${orchConfig.workerSyncGuidance}` : '',
        upstreamNotes.length > 0 ? `Upstream Completed Dependencies:\n${upstreamNotes.join('\n')}` : '',
        syncFeed.length > 0
          ? `Team Sync Bus (${syncFeed.length} updates):\n${syncFeed
              .map((m) => `- [${m.kind}] ${m.title} (from ${m.fromAgentName}${m.toAgentId ? ` -> ${m.toAgentId}` : ''}): ${m.content}`)
              .join('\n')}`
          : '',
        conflictRebaseNote,
        openFindings.length > 0
          ? `Prior Unresolved Findings to Address:\n${openFindings.map((f) => `- [${f.severity}] ${f.file_path}: ${f.description}`).join('\n')}`
          : '',
        task.unresolvedIssues.some((u) => u.startsWith('INTEGRATION_TEST_FAILURE:') || u.startsWith('BROWSER_PREVIEW_FAILURE:'))
          ? `Post-Integration Failure to Fix:\n${task.unresolvedIssues.join('\n')}`
          : '',
        `Relevant Authorized Memory:\n${selectedMemories.map((m) => `- [${m.type}] ${m.title}: ${m.content}`).join('\n') || 'None'}`,
        `Workspace Files Snapshot:\n${selectedFiles
          .map((f) => {
            const limit = 16000;
            const truncated = f.content.length > limit;
            const body = truncated
              ? `${f.content.slice(0, limit)}\n... [EXCERPT: showing 16000 of ${f.content.length} chars; call read_file("${f.path}") for full content]`
              : f.content;
            return `--- ${f.path} (${f.content.length} chars) ---\n${body}`;
          })
          .join('\n\n')}`,
        `Efficiency & Quality Rules: The current files are already listed above—avoid redundant list_files or repo_map calls. Batch independent write_file/edit_file calls into one turn whenever possible, prefer surgical edit_file calls over full rewrites for existing files, always verify with run_command, and then call submit_task. For web/full-stack apps: use built-in Node 22 "node:sqlite" (creating a .db file inspectable in Relay's Data tab) or JSON persistence for backends, use relative URLs like fetch('api/...') so the app works behind /preview/ and /hosted/ proxy paths, add manifest.json for installable mobile PWAs, and design mobile-first (390px-safe, zero horizontal overflow).`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];

  const maxTurns = budget.maxTurnsPerTask ?? 30;
  let submittedSummary = '';
  let assumptions: string[] = [];
  let unresolvedIssues: string[] = [];
  let submitted = false;
  let lastCommandFailed = false;
  let lastFailedSummary = '';
  let activePreviewSessionId: string | null = null;
  let activeRouteId = agent.modelRouteId;
  let fileMutationsInAttempt = 0;
  let proseNudgesUsed = 0;
  const workerBasePrompt = agent.systemPromptOverride || role?.defaultPrompt || 'You are an engineering agent.';
  const workerSystemPrompt = `${workerBasePrompt}\n\n${buildExecutionDisciplineDirectives(discipline, 'worker')}`;

  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      if (signal.aborted) {
        throw new Error('Run cancelled');
      }

      const workerModelSettings = resolveDisciplineModelSettings(
        discipline,
        resolveRouteProviderModelId(activeRouteId)
      );

      const res = await invokeModelTurn({
        routeId: activeRouteId,
        systemPrompt: workerSystemPrompt,
        messages,
        tools: combinedToolDefs,
        signal,
        timeoutMs: 90_000,
        temperature: workerModelSettings.temperature,
        thinkingBudget: workerModelSettings.geminiThinkingBudget,
        waitForQuotaRecovery: continuousRunRecovery,
        workspaceId: project.workspace_id,
        allowFallback: orchConfig?.enableModelFallback !== false,
        maxRetries: orchConfig?.maxModelRetries ?? 3,
        retryBaseDelayMs: orchConfig?.retryBaseDelayMs ?? 1200,
        onWait: (info) => {
          emitRunEvent({
            runId,
            taskId: task.id,
            actorType: 'system',
            actorId: 'orchestrator',
            eventType: 'quota_recovery_wait',
            payload: {
              role: 'agent',
              agentName: agent.name,
              summary: `Waiting ${Math.round(info.waitMs / 1000)}s for ${info.model} quota window to reset.`,
              ...info,
            },
          });
        },
        onDelta: (delta) => {
          emitRunStreamDelta({
            runId,
            taskId: task.id,
            agentId: agent.id,
            agentName: agent.name,
            delta,
          });
        },
        onResetStream: () => {
          emitRunStreamDelta({
            runId,
            taskId: task.id,
            agentId: agent.id,
            agentName: agent.name,
            reset: true,
          });
        },
        onFallback: (info) => {
          activeRouteId = info.toRouteId;
          reassignRunAgentRoute(runId, agent.id, info.toRouteId);
          emitRunEvent({
            runId,
            taskId: task.id,
            actorType: 'system',
            actorId: 'orchestrator',
            eventType: 'model_fallback',
            payload: {
              role: 'agent',
              agentName: agent.name,
              reassignedAgentId: agent.id,
              fromModel: info.fromModel,
              fromConnection: info.fromConnection,
              toModel: info.toModel,
              toConnection: info.toConnection,
              toRouteId: info.toRouteId,
              summary: `Reassigned ${agent.name} from ${info.fromConnection ? `${info.fromConnection} (${info.fromModel})` : info.fromModel} to ${info.toConnection ? `${info.toConnection} (${info.toModel})` : info.toModel}.`,
              reason: info.reason,
            },
          });
        },
      });

      if (res.resolvedRouteId) {
        activeRouteId = res.resolvedRouteId;
      }

      recordRunUsage(runId, res.usage);

      if (res.text) {
        emitRunEvent({
          runId,
          taskId: task.id,
          actorType: 'agent',
          actorId: agent.id,
          eventType: 'agent_message',
          payload: { agentName: agent.name, text: res.text },
        });
      }

      messages.push({
        role: 'assistant',
        content: res.text,
        toolCalls: res.toolCalls,
        rawParts: res.rawParts,
        providerAdapter: res.providerAdapter,
      });

      if (res.toolCalls.length === 0) {
        const enforcement = evaluateBuildToolEnforcement({
          mode: run.mode === 'plan' ? 'plan' : 'build',
          toolCallsCount: 0,
          fileMutationsInAttempt,
          proseNudgesUsed,
          isLastTurn: turn >= maxTurns - 1,
        });
        if (enforcement.action === 'nudge' && enforcement.message) {
          proseNudgesUsed += 1;
          messages.push({ role: 'user', content: enforcement.message });
          continue;
        }
        if (enforcement.action === 'fail') {
          throw new Error(enforcement.message || 'Build agent stopped without modifying workspace files.');
        }
        submittedSummary = res.text || 'Completed task turn.';
        break;
      }

      for (const tc of res.toolCalls) {
        let toolOutput = '';
        if (tc.name === 'list_files') {
          const files = collectFilesFromDir(sandbox.workdir);
          toolOutput = JSON.stringify(files.map((f) => f.path));
        } else if (tc.name === 'repo_map') {
          const files = collectFilesFromDir(sandbox.workdir).map((f) => ({
            path: f.path,
            content: typeof f.content === 'string' ? f.content : '',
          }));
          toolOutput = JSON.stringify(buildRepoOutline(files));
        } else if (tc.name === 'read_file') {
          const safe = resolveSafePath(sandbox.workdir, String(tc.arguments.path ?? ''));
          if (!safe.ok) toolOutput = `Error: ${safe.error}`;
          else if (!fs.existsSync(safe.fullPath)) toolOutput = 'Error: File does not exist.';
          else {
            const rawText = fs.readFileSync(safe.fullPath, 'utf8');
            const startLine = Number(tc.arguments.startLine ?? 1);
            const limit = Number(tc.arguments.limit ?? 250);
            const numbered = formatNumberedLines(rawText, Number.isFinite(startLine) ? startLine : 1, Number.isFinite(limit) ? limit : 250);
            toolOutput = `File: ${safe.normalizedRelative} (lines ${numbered.startLine}-${numbered.endLine} of ${numbered.totalLines})\n${numbered.text.slice(0, 22000)}`;
          }
        } else if (tc.name === 'edit_file') {
          if (run.permission_mode === 'plan_readonly') {
            toolOutput = 'Error: Plan & Read-Only permission mode blocks file modifications.';
          } else {
            const safe = resolveSafePath(sandbox.workdir, String(tc.arguments.path ?? ''));
            if (!safe.ok) toolOutput = `Error: ${safe.error}`;
            else if (!fs.existsSync(safe.fullPath)) toolOutput = `Error: File "${safe.normalizedRelative}" does not exist. Use write_file to create new files.`;
            else {
              const current = fs.readFileSync(safe.fullPath, 'utf8');
              const editRes = applySurgicalEdit(
                current,
                String(tc.arguments.oldText ?? ''),
                String(tc.arguments.newText ?? ''),
                Boolean(tc.arguments.replaceAll)
              );
              if (!editRes.ok) {
                toolOutput = `Error: ${editRes.error}`;
              } else {
                fs.writeFileSync(safe.fullPath, editRes.content, 'utf8');
                fileMutationsInAttempt += 1;
                toolOutput = `Edited ${safe.normalizedRelative} (${editRes.replacements} replacement${editRes.replacements > 1 ? 's' : ''}).`;
              }
            }
          }
        } else if (tc.name === 'write_file') {
          if (run.permission_mode === 'plan_readonly') {
            toolOutput = 'Error: Plan & Read-Only permission mode blocks file modifications.';
          } else {
            const safe = resolveSafePath(sandbox.workdir, String(tc.arguments.path ?? ''));
            if (!safe.ok) toolOutput = `Error: ${safe.error}`;
            else {
              const contentStr = String(tc.arguments.content ?? '');
              fs.mkdirSync(path.dirname(safe.fullPath), { recursive: true });
              fs.writeFileSync(safe.fullPath, contentStr, 'utf8');
              fileMutationsInAttempt += 1;
              const looksTruncated = detectTruncatedOutput(safe.normalizedRelative, contentStr);
              toolOutput = looksTruncated
                ? `Warning: Wrote ${safe.normalizedRelative} (${contentStr.length} chars), but syntax check detected unbalanced delimiters or incomplete closing tags. Complete this file before calling submit_task.`
                : `Wrote ${safe.normalizedRelative} (${contentStr.length} chars).`;
            }
          }
        } else if (tc.name === 'grep_search' || tc.name === 'search_files') {
          const files = collectFilesFromDir(sandbox.workdir).map((f) => ({
            path: f.path,
            content: typeof f.content === 'string' ? f.content : '',
          }));
          const hits = searchFileLines(files, String(tc.arguments.query ?? ''), {
            isRegex: Boolean(tc.arguments.isRegex),
            pathFilter: tc.arguments.pathFilter ? String(tc.arguments.pathFilter) : undefined,
          });
          toolOutput = JSON.stringify(hits);
        } else if (tc.name === 'semantic_search') {
          const files = collectFilesFromDir(sandbox.workdir).map((f) => ({
            path: f.path,
            content: typeof f.content === 'string' ? f.content : '',
          }));
          const topK = Math.max(1, Math.min(15, Number(tc.arguments.topK) || 6));
          const hits = searchCodebaseRanked(files, String(tc.arguments.query ?? ''), topK);
          toolOutput = JSON.stringify(hits);
        } else if (tc.name === 'run_command') {
          if (run.permission_mode === 'plan_readonly') {
            toolOutput = 'Error: Plan & Read-Only permission mode blocks command execution.';
          } else {
            const cmdStr = String(tc.arguments.command ?? '');
            const execRes = await executeInSandbox({
              sandboxId: sandbox.id,
              command: cmdStr,
              actorType: 'agent',
              actorId: agent.id,
              runId,
              taskId: task.id,
              revisionId: baseRevisionId,
            });
            lastCommandFailed = execRes.exitCode !== 0 || execRes.testsFailed > 0 || execRes.status === 'timed_out';
            lastFailedSummary = lastCommandFailed
              ? `Command "${cmdStr}" exited ${execRes.exitCode} (${execRes.status}): ${execRes.outputExcerpt.slice(-600)}`
              : '';
            db.prepare('UPDATE runs SET execution_status = ?, updated_at = ? WHERE id = ?').run(
              execRes.status,
              new Date().toISOString(),
              runId
            );
            toolOutput = JSON.stringify({
              exitCode: execRes.exitCode,
              status: execRes.status,
              testsDiscovered: execRes.testsDiscovered,
              testsPassed: execRes.testsPassed,
              testsFailed: execRes.testsFailed,
              output: execRes.outputExcerpt.slice(-4000),
            });
          }
        } else if (tc.name === 'propose_memory') {
          const memId = newId('mem');
          const now = new Date().toISOString();
          db.prepare(`
            INSERT INTO memory_items (id, workspace_id, project_id, run_id, agent_id, scope, type, title, content, source_type, source_ref, source_revision_id, confidence, verified, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'agent_inference', ?, ?, 0.85, 0, ?, ?, ?)
          `).run(
            memId,
            project.workspace_id,
            project.id,
            runId,
            agent.id,
            String(tc.arguments.scope || 'run_shared'),
            String(tc.arguments.type || 'observation'),
            String(tc.arguments.title || 'Agent Note'),
            String(tc.arguments.content || ''),
            `task:${task.id}`,
            baseRevisionId,
            agent.id,
            now,
            now
          );
          toolOutput = `Recorded memory item ${memId}.`;
        } else if (tc.name === 'publish_contract') {
          const msg = recordSyncMessage({
            runId,
            taskId: task.id,
            fromAgentId: agent.id,
            fromAgentName: agent.name,
            toAgentId: null,
            kind: 'contract',
            title: String(tc.arguments.title || 'Interface Contract'),
            content: String(tc.arguments.content || ''),
            artifacts: Array.isArray(tc.arguments.artifacts) ? tc.arguments.artifacts.map(String) : [],
            revisionId: baseRevisionId,
          });
          emitRunEvent({
            runId,
            taskId: task.id,
            actorType: 'agent',
            actorId: agent.id,
            eventType: 'sync_contract_published',
            payload: { syncId: msg.id, agentName: agent.name, title: msg.title, summary: msg.content.slice(0, 300) },
          });
          toolOutput = `Published shared contract "${msg.title}" (${msg.id}) to team sync bus.`;
        } else if (tc.name === 'send_agent_message') {
          const msg = recordSyncMessage({
            runId,
            taskId: task.id,
            fromAgentId: agent.id,
            fromAgentName: agent.name,
            toAgentId: tc.arguments.toAgentId ? String(tc.arguments.toAgentId) : null,
            kind: 'handoff',
            title: String(tc.arguments.title || 'Agent Handoff'),
            content: String(tc.arguments.content || ''),
            revisionId: baseRevisionId,
          });
          emitRunEvent({
            runId,
            taskId: task.id,
            actorType: 'agent',
            actorId: agent.id,
            eventType: 'agent_handoff',
            payload: { syncId: msg.id, agentName: agent.name, toAgentId: msg.toAgentId, title: msg.title, summary: msg.content.slice(0, 300) },
          });
          toolOutput = `Sent sync message "${msg.title}" (${msg.id}).`;
        } else if (tc.name === 'read_sync_updates') {
          const updates = loadRunSyncMessages(runId);
          const taskStates = db
            .prepare('SELECT id, title, assigned_agent_id, status, output_revision_id, result_summary FROM tasks WHERE run_id = ?')
            .all(runId);
          toolOutput = JSON.stringify({ syncMessages: updates, tasks: taskStates });
        } else if (tc.name === 'browser_inspect') {
          if (!activePreviewSessionId) {
            const startedPrev = await startPreviewSession({
              projectId: project.id,
              workspaceId: project.workspace_id,
              runId,
              sandboxId: sandbox.id,
              revisionId: baseRevisionId,
              createdBy: agent.id,
            });
            activePreviewSessionId = startedPrev.sessionId;
          }
          const insp = await inspectPreviewInBrowser({
            sessionId: activePreviewSessionId,
            revisionId: baseRevisionId,
            path: String(tc.arguments.path || '/'),
          });
          toolOutput = JSON.stringify(insp);
        } else if (tc.name === 'submit_task') {
          const isVerificationOnlyTask = /\b(qa|verify|audit|review|test only)\b/i.test(`${task.roleId} ${task.title}`);
          const truncatedFiles = collectFilesFromDir(sandbox.workdir)
            .filter((f) => !f.isBinary && typeof f.content === 'string' && detectTruncatedOutput(f.path, f.content))
            .map((f) => f.path);
          if (truncatedFiles.length > 0 && turn < maxTurns - 1) {
            toolOutput = `Completeness guard blocked submission: the following files appear truncated or syntax-incomplete (${truncatedFiles.join(', ')}). Finish or repair them before calling submit_task.`;
          } else if (lastCommandFailed && turn < maxTurns - 1) {
            toolOutput = `Verification guard blocked submission: your last command failed (${lastFailedSummary}). Fix the root cause and re-run verification with run_command before calling submit_task.`;
          } else if (run.mode === 'build' && !isVerificationOnlyTask && fileMutationsInAttempt === 0 && turn < maxTurns - 1) {
            toolOutput = `Build guard blocked submission: you have not written or edited any files yet. Use write_file or edit_file to implement the changes, verify with run_command, and then call submit_task.`;
          } else {
            submittedSummary = String(tc.arguments.summary || 'Task submitted.');
            assumptions = Array.isArray(tc.arguments.assumptions) ? tc.arguments.assumptions.map(String) : [];
            unresolvedIssues = Array.isArray(tc.arguments.unresolvedIssues)
              ? tc.arguments.unresolvedIssues.map(String)
              : [];
            submitted = true;
            toolOutput = 'Task submission accepted for revision packaging.';
          }
        } else if (mcpToolMap.has(tc.name)) {
          const mcpTarget = mcpToolMap.get(tc.name)!;
          const callRes = await callMcpServerTool({
            url: mcpTarget.url,
            transport: mcpTarget.transport,
            toolName: mcpTarget.remoteToolName,
            args: tc.arguments ?? {},
          });
          toolOutput = callRes.ok ? callRes.output : `MCP Error (${mcpTarget.serverName}): ${callRes.error}`;
        } else {
          toolOutput = `Unknown tool: ${tc.name}`;
        }

        emitRunEvent({
          runId,
          taskId: task.id,
          actorType: 'agent',
          actorId: agent.id,
          eventType: 'tool_result',
          payload: { agentName: agent.name, tool: tc.name, arguments: tc.arguments, resultSummary: toolOutput.slice(0, 600) },
        });

        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: toolOutput,
        });
      }

      if (submitted) break;
    }

    // Create immutable revision from sandbox files
    const producedFiles = collectFilesFromDir(sandbox.workdir);
    const rev = createRevisionFromFiles({
      projectId: project.id,
      parentRevisionId: baseRevisionId,
      branchName: task.branchName,
      authorType: 'agent',
      authorId: agent.id,
      summary: submittedSummary || task.title,
      files: producedFiles,
    });

    const diffs = diffRevisions(baseRevisionId, rev.revisionId);

    // Mark any prior reviews on this task as stale since a new revision was produced!
    db.prepare('UPDATE reviews SET is_stale = 1 WHERE task_id = ? AND revision_id != ?').run(task.id, rev.revisionId);

    db.prepare(`
      UPDATE tasks
      SET output_revision_id = ?, status = 'submitted', result_summary = ?, unresolved_issues_json = ?, lease_owner = NULL, updated_at = ?
      WHERE id = ?
    `).run(rev.revisionId, submittedSummary, JSON.stringify(unresolvedIssues), new Date().toISOString(), task.id);

    emitRunEvent({
      runId,
      taskId: task.id,
      actorType: 'agent',
      actorId: agent.id,
      eventType: 'task_submitted',
      payload: {
        outputRevisionId: rev.revisionId,
        baseRevisionId,
        changedPaths: diffs.map((d) => `${d.changeType}:${d.path}`),
        summary: submittedSummary,
        assumptions,
        unresolvedIssues,
      },
    });

    // Trigger review if a reviewer agent exists on the team (with Cross-Model Adversarial preference)
    const reviewers = snapshotAgents.filter(
      (a) => Array.isArray(a.roleIds) && (a.roleIds.includes('review') || a.roleIds.includes('security'))
    );
    const reviewer =
      (budget.crossModelAdversarial !== false
        ? reviewers.find((a) => a.id !== agent.id && a.modelRouteId !== agent.modelRouteId)
        : undefined) ?? reviewers.find((a) => a.id !== agent.id);
    if (reviewer) {
      await runVersionedReview(runId, task.id, rev.revisionId, baseRevisionId, reviewer, signal);
    } else {
      await integrateTaskRevision(runId, task.id, rev.revisionId, baseRevisionId);
    }
  } catch (err) {
    const category: ErrorCategory = (err as { category?: ErrorCategory })?.category ?? 'application_error';
    const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err));
    const msg = formatUpstreamErrorMessage(rawMsg);

    // Salvage partial sandbox files into a recoverable draft revision (without altering main active_revision_id)
    let salvagedRevId: string | null = null;
    try {
      const partialFiles = collectFilesFromDir(sandbox.workdir);
      if (partialFiles.length > 0) {
        const draftRev = createRevisionFromFiles({
          projectId: project.id,
          parentRevisionId: baseRevisionId,
          branchName: task.branchName,
          authorType: 'agent',
          authorId: agent.id,
          summary: `Partial checkpoint saved before interruption (${task.title})`,
          files: partialFiles,
        });
        const diffs = diffRevisions(baseRevisionId, draftRev.revisionId);
        if (diffs.length > 0) {
          salvagedRevId = draftRev.revisionId;
          db.prepare('UPDATE tasks SET output_revision_id = ?, base_revision_id = ? WHERE id = ?').run(
            draftRev.revisionId,
            draftRev.revisionId,
            task.id
          );
          emitRunEvent({
            runId,
            taskId: task.id,
            actorType: 'system',
            actorId: 'orchestrator',
            eventType: 'task_checkpoint_saved',
            payload: {
              revisionId: draftRev.revisionId,
              changedCount: diffs.length,
              changedPaths: diffs.slice(0, 12).map((d) => `${d.changeType}:${d.path}`),
            },
          });
        }
      }
    } catch {
      // Best-effort salvage; continue failure reporting
    }

    db.prepare("UPDATE tasks SET status = 'failed', result_summary = ?, lease_owner = NULL, updated_at = ? WHERE id = ?").run(
      msg.slice(0, 1000),
      new Date().toISOString(),
      task.id
    );
    emitRunEvent({
      runId,
      taskId: task.id,
      actorType: 'system',
      actorId: 'orchestrator',
      eventType: 'task_failed',
      payload: {
        category,
        message: msg,
        ...(salvagedRevId ? { salvagedRevisionId: salvagedRevId } : {}),
        ...(rawMsg !== msg ? { rawMessage: rawMsg } : {}),
      },
    });
    saveSessionStateCheckpoint(runId);
  }
}

async function runVersionedReview(
  runId: string,
  taskId: string,
  revisionId: string,
  baseRevisionId: string | null,
  reviewer: TeamAgent,
  signal: AbortSignal
): Promise<void> {
  const db = getDb();
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as {
    id: string;
    title: string;
    acceptance_criteria: string;
    attempt_count: number;
  };
  const run = db.prepare('SELECT project_id, budget_json FROM runs WHERE id = ?').get(runId) as {
    project_id: string;
    budget_json: string;
  };
  const diffs = diffRevisions(baseRevisionId, revisionId);
  const diffPathSet = new Set(diffs.map((d) => d.path));
  const files = getRevisionFiles(revisionId)
    .filter((f) => isAllowedSandboxArtifact(f.path))
    .sort((a, b) => Number(diffPathSet.has(b.path)) - Number(diffPathSet.has(a.path)));

  db.prepare("UPDATE tasks SET status = 'review_verification', updated_at = ? WHERE id = ?").run(new Date().toISOString(), taskId);
  db.prepare("UPDATE runs SET review_status = 'pending', updated_at = ? WHERE id = ?").run(new Date().toISOString(), runId);

  const reviewFilesBlock = files
    .map((f) => {
      const cap = diffPathSet.has(f.path) ? 24000 : 10000;
      const truncatedForPrompt = f.content.length > cap;
      const body = truncatedForPrompt
        ? `${f.content.slice(0, cap)}\n... [PROMPT EXCERPT: showing ${cap} of ${f.content.length} chars]`
        : f.content;
      return `--- ${f.path} (${f.content.length} chars${diffPathSet.has(f.path) ? ', changed' : ''}) ---\n${body}`;
    })
    .join('\n\n');

  const reviewPrompt = [
    `Review Revision ${revisionId} for task "${task.title}"`,
    `Acceptance Criteria: ${task.acceptance_criteria}`,
    `Changed Files (${diffs.length}): ${diffs.map((d) => `${d.changeType} ${d.path}`).join(', ')}`,
    `Current Project Files:\n${reviewFilesBlock}`,
    `Review Guidelines: Only report files as truncated if they end abruptly without valid closing tags/braces (note any "[PROMPT EXCERPT]" marker indicates a long unchanged reference excerpt, not truncated disk content).`,
    `Respond ONLY with JSON: { "decision": "approved" | "changes_requested", "summary": string, "findings": [{ "severity": "critical" | "high" | "medium" | "low", "filePath": string, "description": string }] }`,
  ].join('\n\n');

  const runProject = db.prepare('SELECT workspace_id FROM projects WHERE id = ?').get(run.project_id) as { workspace_id: string };
  const orchConfig = getConfigSection<OrchestrationConfig>('orchestration', runProject.workspace_id);
  const runBudget = safeJsonParse<{ executionDiscipline?: ExecutionDiscipline; continuousRunRecovery?: boolean }>(
    run.budget_json,
    {}
  );
  const discipline = normalizeExecutionDiscipline(runBudget.executionDiscipline ?? orchConfig?.executionDiscipline);
  const continuousRunRecovery =
    typeof runBudget.continuousRunRecovery === 'boolean'
      ? runBudget.continuousRunRecovery
      : orchConfig?.continuousRunRecovery !== false;
  const reviewModelSettings = resolveDisciplineModelSettings(
    discipline,
    resolveRouteProviderModelId(reviewer.modelRouteId)
  );
  const reviewerBasePrompt =
    reviewer.systemPromptOverride ||
    'You are the Code Reviewer. Inspect exact files and return a structured JSON review verdict.';
  const reviewerSystemPrompt = `${reviewerBasePrompt}\n\n${buildExecutionDisciplineDirectives(discipline, 'reviewer')}`;

  const res = await invokeModelTurn({
    routeId: reviewer.modelRouteId,
    systemPrompt: reviewerSystemPrompt,
    messages: [{ role: 'user', content: reviewPrompt }],
    jsonSchema: {
      type: 'object',
      properties: {
        decision: { type: 'string', enum: ['approved', 'changes_requested'] },
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
              filePath: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['severity', 'description'],
          },
        },
      },
      required: ['decision', 'summary'],
    },
    signal,
    timeoutMs: 90_000,
    temperature: reviewModelSettings.temperature,
    thinkingBudget: reviewModelSettings.geminiThinkingBudget,
    waitForQuotaRecovery: continuousRunRecovery,
    workspaceId: runProject.workspace_id,
    allowFallback: orchConfig?.enableModelFallback !== false,
    maxRetries: orchConfig?.maxModelRetries ?? 3,
    retryBaseDelayMs: orchConfig?.retryBaseDelayMs ?? 1200,
    onWait: (info) => {
      emitRunEvent({
        runId,
        taskId,
        actorType: 'system',
        actorId: 'orchestrator',
        eventType: 'quota_recovery_wait',
        payload: {
          role: 'reviewer',
          agentName: reviewer.name,
          summary: `Waiting ${Math.round(info.waitMs / 1000)}s for ${info.model} quota window to reset.`,
          ...info,
        },
      });
    },
    onFallback: (info) => {
      reviewer.modelRouteId = info.toRouteId;
      reassignRunAgentRoute(runId, reviewer.id, info.toRouteId);
      emitRunEvent({
        runId,
        taskId,
        actorType: 'system',
        actorId: 'orchestrator',
        eventType: 'model_fallback',
        payload: {
          role: 'reviewer',
          agentName: reviewer.name,
          reassignedAgentId: reviewer.id,
          fromModel: info.fromModel,
          fromConnection: info.fromConnection,
          toModel: info.toModel,
          toConnection: info.toConnection,
          toRouteId: info.toRouteId,
          summary: `Reassigned ${reviewer.name} from ${info.fromConnection ? `${info.fromConnection} (${info.fromModel})` : info.fromModel} to ${info.toConnection ? `${info.toConnection} (${info.toModel})` : info.toModel}.`,
          reason: info.reason,
        },
      });
    },
  });

  recordRunUsage(runId, res.usage);

  const verdict = extractJsonPayload<{
    decision: 'approved' | 'changes_requested';
    summary: string;
    findings?: Array<{ severity: string; filePath?: string; description: string }>;
  }>(res.text);

  if (!verdict || (verdict.decision !== 'approved' && verdict.decision !== 'changes_requested')) {
    throw Object.assign(new Error('Reviewer returned malformed verdict JSON.'), {
      category: 'malformed_output' as ErrorCategory,
    });
  }

  const reviewId = newId('revw');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO reviews (id, run_id, task_id, revision_id, reviewer_agent_id, decision, summary, evidence_json, is_stale, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 0, ?)
  `).run(reviewId, runId, taskId, revisionId, reviewer.id, verdict.decision, verdict.summary, now);

  for (const f of verdict.findings ?? []) {
    db.prepare(`
      INSERT INTO findings (id, review_id, project_id, revision_id, severity, file_path, description, resolution_status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
    `).run(newId('fnd'), reviewId, run.project_id, revisionId, f.severity || 'medium', f.filePath || '', f.description, now);
  }

  emitRunEvent({
    runId,
    taskId,
    actorType: 'reviewer',
    actorId: reviewer.id,
    eventType: 'review_recorded',
    payload: {
      reviewId,
      revisionId,
      decision: verdict.decision,
      summary: verdict.summary,
      findingCount: (verdict.findings ?? []).length,
    },
  });

  const budget = safeJsonParse<{ maxRevisions?: number }>(run.budget_json, {});
  const maxRevisions = budget.maxRevisions ?? 3;

  if (verdict.decision === 'changes_requested' && task.attempt_count < maxRevisions) {
    db.prepare("UPDATE runs SET review_status = 'changes_requested', updated_at = ? WHERE id = ?").run(now, runId);
    db.prepare("UPDATE tasks SET status = 'revision_required', base_revision_id = ?, updated_at = ? WHERE id = ?").run(
      revisionId,
      now,
      taskId
    );
  } else if (verdict.decision === 'changes_requested') {
    db.prepare("UPDATE runs SET review_status = 'changes_requested', updated_at = ? WHERE id = ?").run(now, runId);
    db.prepare("UPDATE tasks SET status = 'stopped_at_limit', updated_at = ? WHERE id = ?").run(now, taskId);
  } else {
    db.prepare("UPDATE runs SET review_status = 'approved', updated_at = ? WHERE id = ?").run(now, runId);
    await integrateTaskRevision(runId, taskId, revisionId, baseRevisionId);
  }
}

async function integrateTaskRevision(
  runId: string,
  taskId: string,
  outputRevisionId: string,
  taskBaseRevisionId: string | null
): Promise<void> {
  const db = getDb();
  const run = db.prepare('SELECT project_id, budget_json FROM runs WHERE id = ?').get(runId) as {
    project_id: string;
    budget_json: string;
  };
  const project = db
    .prepare('SELECT id, workspace_id, active_revision_id, stack_profile_id FROM projects WHERE id = ?')
    .get(run.project_id) as {
      id: string;
      workspace_id: string;
      active_revision_id: string | null;
      stack_profile_id: string;
    };
  const taskRow = db
    .prepare('SELECT attempt_count, assigned_agent_id, title, unresolved_issues_json FROM tasks WHERE id = ?')
    .get(taskId) as { attempt_count: number; assigned_agent_id: string; title: string; unresolved_issues_json: string };

  const takeover = getProjectTakeoverState(project.id);
  if (takeover.active) {
    const now = new Date().toISOString();
    db.prepare("UPDATE runs SET status = 'waiting', integration_status = 'awaiting_merge', updated_at = ? WHERE id = ?").run(
      now,
      runId
    );
    db.prepare(
      "UPDATE tasks SET status = 'waiting_approval', unresolved_issues_json = ?, updated_at = ? WHERE id = ?"
    ).run(
      JSON.stringify([`Paused while manual terminal control is active (${takeover.sandboxId}). Release control to integrate.`]),
      now,
      taskId
    );
    emitRunEvent({
      runId,
      taskId,
      actorType: 'system',
      actorId: 'integrator',
      eventType: 'integration_paused_takeover',
      payload: {
        sandboxId: takeover.sandboxId,
        pausedAt: now,
        outputRevisionId,
      },
    });
    return;
  }

  const taskDiffs = diffRevisions(taskBaseRevisionId, outputRevisionId);
  const interveningDiffs =
    project.active_revision_id && taskBaseRevisionId !== project.active_revision_id
      ? diffRevisions(taskBaseRevisionId, project.active_revision_id)
      : [];

  const conflict = detectIntegrationConflict({
    taskBaseRevisionId,
    activeProjectRevisionId: project.active_revision_id,
    taskChangedPaths: taskDiffs.map((d) => d.path),
    interveningChangedPaths: interveningDiffs.map((d) => d.path),
  });

  // Attempt clean 3-way merge on overlapping text files before triggering a conflict rebase
  const autoMergedContents = new Map<string, string>();
  const unresolvedPaths: string[] = [];
  if (conflict.hasConflict && project.active_revision_id) {
    const baseRevFiles = taskBaseRevisionId ? getRevisionFiles(taskBaseRevisionId) : [];
    const activeFilesMap = new Map(getRevisionFiles(project.active_revision_id).map((f) => [f.path, f]));
    const oursFilesMap = new Map(getRevisionFiles(outputRevisionId).map((f) => [f.path, f]));
    const baseFilesMap = new Map(baseRevFiles.map((f) => [f.path, f]));

    for (const conflictPath of conflict.conflictingPaths) {
      const bf = baseFilesMap.get(conflictPath);
      const of = oursFilesMap.get(conflictPath);
      const tf = activeFilesMap.get(conflictPath);
      if (bf && of && tf && !bf.isBinary && !of.isBinary && !tf.isBinary) {
        const merged = threeWayMergeText(bf.content, of.content, tf.content);
        if (merged.ok) {
          autoMergedContents.set(conflictPath, merged.merged);
          continue;
        }
      }
      unresolvedPaths.push(conflictPath);
    }
  }

  if (conflict.hasConflict && unresolvedPaths.length > 0) {
    const budget = safeJsonParse<{ maxRevisions?: number }>(run.budget_json, {});
    const maxRevisions = budget.maxRevisions ?? 4;
    const now = new Date().toISOString();

    db.prepare("UPDATE runs SET integration_status = 'conflict', updated_at = ? WHERE id = ?").run(now, runId);

    if (taskRow.attempt_count >= maxRevisions) {
      db.prepare("UPDATE tasks SET status = 'stopped_at_limit', unresolved_issues_json = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify([`Unresolved merge conflict on: ${unresolvedPaths.join(', ')}`]),
        now,
        taskId
      );
    } else {
      db.prepare("UPDATE tasks SET status = 'revision_required', unresolved_issues_json = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify([`CONFLICT_REBASE:${unresolvedPaths.join(',')}`]),
        now,
        taskId
      );
      recordSyncMessage({
        runId,
        taskId,
        fromAgentId: 'integrator',
        fromAgentName: 'Integrator',
        toAgentId: taskRow.assigned_agent_id,
        kind: 'conflict_notice',
        title: `Rebase needed for ${taskRow.title}`,
        content: `Overlapping edits could not auto-merge on: ${unresolvedPaths.join(', ')}`,
        artifacts: unresolvedPaths,
        revisionId: project.active_revision_id,
      });
    }

    emitRunEvent({
      runId,
      taskId,
      actorType: 'system',
      actorId: 'integrator',
      eventType: 'integration_conflict',
      payload: {
        hasConflict: true,
        conflictingPaths: unresolvedPaths,
        autoMergedPaths: [...autoMergedContents.keys()],
        rebasedTo: project.active_revision_id,
        stoppedAtLimit: taskRow.attempt_count >= maxRevisions,
      },
    });
    return;
  }

  // Merge non-overlapping files + any 3-way auto-merged files onto active project revision
  const baseMerged = project.active_revision_id ? getRevisionFiles(project.active_revision_id) : [];
  const mergedMap = new Map(baseMerged.map((f) => [f.path, { path: f.path, content: f.isBinary ? Buffer.from(f.content, 'base64') : f.content, isBinary: f.isBinary }]));
  const taskFiles = getRevisionFiles(outputRevisionId);
  const taskFileMap = new Map(taskFiles.map((f) => [f.path, f]));

  for (const d of taskDiffs) {
    if (autoMergedContents.has(d.path)) {
      mergedMap.set(d.path, { path: d.path, content: autoMergedContents.get(d.path)!, isBinary: false });
      continue;
    }
    if (d.changeType === 'deleted') {
      mergedMap.delete(d.path);
    } else {
      const f = taskFileMap.get(d.path);
      if (f) {
        mergedMap.set(d.path, {
          path: f.path,
          content: f.isBinary ? Buffer.from(f.content, 'base64') : f.content,
          isBinary: f.isBinary,
        });
      }
    }
  }

  const integratedFilesList = [...mergedMap.values()];
  const integratedRev = createRevisionFromFiles({
    projectId: project.id,
    parentRevisionId: project.active_revision_id,
    branchName: 'main',
    authorType: 'system',
    authorId: `integrator:${taskId}`,
    summary: `Integrated task ${taskId} (${outputRevisionId})`,
    files: integratedFilesList,
  });

  db.prepare('UPDATE projects SET active_revision_id = ?, updated_at = ? WHERE id = ?').run(
    integratedRev.revisionId,
    new Date().toISOString(),
    project.id
  );
  const workspaceBrand = getConfigSection<Record<string, string>>('branding', project.workspace_id);
  syncGitRepoForProject(
    project.id,
    integratedRev.revisionId,
    `Integrate task ${taskId}`,
    workspaceBrand?.appName || 'Workspace Builder'
  );

  // Polyglot post-integration verification across all detected runnable stacks
  const caps = probeRunnerCapabilities(project.workspace_id);
  const detectedProfiles = detectProjectLanguagesForWorkspace(integratedFilesList, project.workspace_id);
  const runnableProfiles = detectedProfiles.filter((p) => {
    const st = caps.profileStatuses[p.id]?.status;
    return (p.testCommand || p.buildCommand) && st && st !== 'requires_external_runner';
  });

  let integrationStatus = 'merged';
  let aggregateDiscovered = 0;
  let aggregatePassed = 0;
  let aggregateFailed = 0;
  let anyCommandFailed = false;
  let anyTimedOut = false;

  let latestExecExcerpt = '';
  let overallExecStatus: ExecutionStatus = 'not_performed';
  let verifySbxId: string | null = null;
  if (runnableProfiles.length > 0) {
    const verifySbx = provisionSandbox({
      projectId: project.id,
      workspaceId: project.workspace_id,
      runId,
      agentId: 'integrator',
      branchName: 'main',
      runtimeProfileId: runnableProfiles[0].id,
      baseRevisionId: integratedRev.revisionId,
    });
    verifySbxId = verifySbx.id;

    let executedVerifyCmds = 0;
    const ranCmdStrings: string[] = [];

    for (const rp of runnableProfiles) {
      const dirs = resolveProfileManifestDirs(integratedFilesList, rp);
      const targetDirs = dirs.length > 0 ? dirs : ['.'];
      for (const dir of targetDirs) {
        const hasNodeModules = fs.existsSync(
          path.join(verifySbx.workdir, dir === '.' ? '' : dir, 'node_modules')
        );
        const cmdPlan = resolveVerificationCommandForFiles({
          profile: rp,
          dir,
          files: integratedFilesList,
          hasNodeModules,
        });
        if (cmdPlan.kind === 'skip' || !cmdPlan.command) {
          continue;
        }
        executedVerifyCmds += 1;
        ranCmdStrings.push(cmdPlan.command);
        const execRes = await executeInSandbox({
          sandboxId: verifySbx.id,
          command: cmdPlan.command,
          cwdRelative: dir === '.' ? undefined : dir,
          actorType: 'system',
          actorId: 'integrator',
          runId,
          taskId,
          revisionId: integratedRev.revisionId,
        });
        aggregateDiscovered += execRes.testsDiscovered;
        aggregatePassed += execRes.testsPassed;
        aggregateFailed += execRes.testsFailed;
        if (execRes.status === 'timed_out') anyTimedOut = true;
        if (execRes.exitCode !== 0 && execRes.testsFailed === 0) anyCommandFailed = true;
        if (execRes.exitCode !== 0 || execRes.testsFailed > 0) {
          latestExecExcerpt = execRes.outputExcerpt.slice(-1000);
        }
      }
    }

    if (executedVerifyCmds > 0) {
      overallExecStatus = classifyTestExecution({
        exitCode: anyCommandFailed ? 1 : 0,
        testsDiscovered: aggregateDiscovered,
        testsPassed: aggregatePassed,
        testsFailed: aggregateFailed,
        timedOut: anyTimedOut,
        command: ranCmdStrings.join(' && '),
        outputExcerpt: latestExecExcerpt,
      });

      db.prepare('UPDATE runs SET execution_status = ?, updated_at = ? WHERE id = ?').run(
        overallExecStatus,
        new Date().toISOString(),
        runId
      );
    }
    if (overallExecStatus === 'tests_passed') {
      integrationStatus = 'verified_integrated';
    } else if (overallExecStatus === 'tests_failed' || overallExecStatus === 'command_failed') {
      const budget = safeJsonParse<{ maxRevisions?: number }>(run.budget_json, {});
      const maxRevisions = budget.maxRevisions ?? 4;
      if (taskRow.attempt_count < maxRevisions) {
        const now = new Date().toISOString();
        db.prepare("UPDATE tasks SET status = 'revision_required', base_revision_id = ?, unresolved_issues_json = ?, updated_at = ? WHERE id = ?").run(
          integratedRev.revisionId,
          JSON.stringify([`INTEGRATION_TEST_FAILURE: ${latestExecExcerpt.slice(0, 500)}`]),
          now,
          taskId
        );
        db.prepare("UPDATE runs SET integration_status = 'verification_pending', updated_at = ? WHERE id = ?").run(now, runId);
        emitRunEvent({
          runId,
          taskId,
          actorType: 'system',
          actorId: 'integrator',
          eventType: 'integration_verification_failed',
          payload: {
            integratedRevisionId: integratedRev.revisionId,
            executionStatus: overallExecStatus,
            testsFailed: aggregateFailed,
            reopenedForFix: true,
          },
        });
        return;
      }
    }
  }

  // Automatic post-integration preview verification & browser self-healing for web projects
  const webProfile = detectedProfiles.find((p) => p.previewType === 'web') ?? null;
  const hasWebEntry =
    Boolean(webProfile) &&
    (integratedFilesList.some((f) => f.path === 'index.html' || f.path.endsWith('/index.html')) ||
      Boolean(webProfile?.startCommand));

  if (hasWebEntry && overallExecStatus !== 'tests_failed' && overallExecStatus !== 'command_failed') {
    const existingActivePreviews = db
      .prepare("SELECT id FROM preview_sessions WHERE project_id = ? AND status != 'stopped'")
      .all(project.id) as Array<{ id: string }>;
    for (const prev of existingActivePreviews) {
      stopPreviewSession(prev.id);
    }

    try {
      const previewSbxId =
        verifySbxId ??
        provisionSandbox({
          projectId: project.id,
          workspaceId: project.workspace_id,
          runId,
          agentId: 'integrator',
          branchName: 'main',
          runtimeProfileId: webProfile!.id,
          baseRevisionId: integratedRev.revisionId,
        }).id;

      const started = await startPreviewSession({
        projectId: project.id,
        workspaceId: project.workspace_id,
        runId,
        sandboxId: previewSbxId,
        revisionId: integratedRev.revisionId,
        createdBy: 'integrator',
      });

      const budget = safeJsonParse<{ maxRevisions?: number }>(run.budget_json, {});
      const maxRevisions = budget.maxRevisions ?? 4;
      const priorIssues = safeJsonParse<string[]>(taskRow.unresolved_issues_json, []);
      const canReopenBrowser = taskRow.attempt_count < maxRevisions && !priorIssues.some((u) => u.startsWith('BROWSER_PREVIEW_FAILURE:'));

      if (started.status !== 'ready') {
        db.prepare("UPDATE runs SET preview_status = 'failed', updated_at = ? WHERE id = ?").run(
          new Date().toISOString(),
          runId
        );
        emitRunEvent({
          runId,
          taskId,
          actorType: 'system',
          actorId: 'integrator',
          eventType: 'preview_verification_failed',
          payload: {
            revisionId: integratedRev.revisionId,
            readinessStatus: started.readinessStatus,
            reopenedForFix: canReopenBrowser,
          },
        });
        if (canReopenBrowser) {
          stopPreviewSession(started.sessionId);
          const now = new Date().toISOString();
          db.prepare("UPDATE tasks SET status = 'revision_required', base_revision_id = ?, unresolved_issues_json = ?, updated_at = ? WHERE id = ?").run(
            integratedRev.revisionId,
            JSON.stringify([`BROWSER_PREVIEW_FAILURE: Preview server did not reach readiness (${started.readinessStatus}).`]),
            now,
            taskId
          );
          return;
        }
      } else {
        const insp = await inspectPreviewInBrowser({
          sessionId: started.sessionId,
          revisionId: integratedRev.revisionId,
          path: '/',
        });

        const responsiveness = evaluatePreviewResponsiveness({
          ok: insp.ok,
          consoleErrors: insp.consoleErrors,
          bodyTextLength: insp.textExcerpt.trim().length,
          mobileOverflowPx: insp.mobileOverflowPx,
          error: insp.error,
        });
        const hasBrowserIssue = !responsiveness.healthy;
        db.prepare('UPDATE runs SET preview_status = ?, updated_at = ? WHERE id = ?').run(
          hasBrowserIssue ? 'failed' : 'ready',
          new Date().toISOString(),
          runId
        );

        emitRunEvent({
          runId,
          taskId,
          actorType: 'system',
          actorId: 'integrator',
          eventType: hasBrowserIssue ? 'preview_verification_failed' : 'preview_verified',
          payload: {
            sessionId: started.sessionId,
            revisionId: integratedRev.revisionId,
            title: insp.title,
            consoleErrors: insp.consoleErrors,
            mobileOverflowPx: insp.mobileOverflowPx ?? 0,
            issues: responsiveness.issues,
            screenshotPath: insp.screenshotPath,
            error: insp.error,
            reopenedForFix: hasBrowserIssue && canReopenBrowser,
          },
        });

        if (hasBrowserIssue && canReopenBrowser) {
          stopPreviewSession(started.sessionId);
          const now = new Date().toISOString();
          const detail = responsiveness.issues.slice(0, 3).join(' | ');
          db.prepare("UPDATE tasks SET status = 'revision_required', base_revision_id = ?, unresolved_issues_json = ?, updated_at = ? WHERE id = ?").run(
            integratedRev.revisionId,
            JSON.stringify([`BROWSER_PREVIEW_FAILURE: Headless browser verification flagged: ${detail}`]),
            now,
            taskId
          );
          return;
        }
      }
    } catch {
      // Non-fatal if preview port allocation or headless browser cannot spawn in constrained environment
    }
  }

  db.prepare("UPDATE tasks SET status = 'integrated', unresolved_issues_json = '[]', updated_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    taskId
  );
  db.prepare('UPDATE runs SET integration_status = ?, updated_at = ? WHERE id = ?').run(
    integrationStatus,
    new Date().toISOString(),
    runId
  );

  emitRunEvent({
    runId,
    taskId,
    actorType: 'system',
    actorId: 'integrator',
    eventType: 'task_integrated',
    payload: {
      integratedRevisionId: integratedRev.revisionId,
      integrationStatus,
      detectedLanguages: detectedProfiles.map((p) => p.id),
      testsDiscovered: aggregateDiscovered,
      testsPassed: aggregatePassed,
      testsFailed: aggregateFailed,
      autoMergedPaths: [...autoMergedContents.keys()],
    },
  });
}

export async function requestRunCancellation(runId: string): Promise<CancelStage> {
  const db = getDb();
  const run = db.prepare('SELECT cancel_stage FROM runs WHERE id = ?').get(runId) as { cancel_stage: CancelStage } | undefined;
  if (!run) throw new Error('Run not found.');

  const stage = nextCancelStage(run.cancel_stage === 'none' ? 'none' : 'requested');
  db.prepare("UPDATE runs SET status = 'cancelling', cancel_stage = ?, updated_at = ? WHERE id = ?").run(
    stage,
    new Date().toISOString(),
    runId
  );
  activeRunAbort.get(runId)?.abort();

  // Kill owned sandbox processes cleanly
  const sandboxes = db.prepare('SELECT id FROM sandboxes WHERE run_id = ?').all(runId) as Array<{ id: string }>;
  for (const sbx of sandboxes) {
    killSandboxProcess(sbx.id);
  }

  emitRunEvent({
    runId,
    actorType: 'system',
    actorId: 'orchestrator',
    eventType: 'cancellation_requested',
    payload: { cancelStage: stage },
  });
  return stage;
}

async function finalizeCancellation(runId: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare("UPDATE tasks SET status = 'cancelled', lease_owner = NULL, updated_at = ? WHERE run_id = ? AND status IN ('proposed', 'ready', 'assigned', 'running', 'waiting_dependency', 'waiting_tool', 'waiting_approval')").run(now, runId);
  saveSessionStateCheckpoint(runId);
  runAttachmentsCache.delete(runId);
  db.prepare("UPDATE runs SET status = 'cancelled', cancel_stage = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ?").run(now, now, runId);
  emitRunEvent({
    runId,
    actorType: 'system',
    actorId: 'orchestrator',
    eventType: 'run_cancelled',
    payload: { cancelStage: 'cancelled', partialArtifactsPreserved: true },
  });
}

function handleRunFailure(runId: string, err: unknown): void {
  const db = getDb();
  const category: ErrorCategory = (err as { category?: ErrorCategory })?.category ?? 'application_error';
  const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err));
  const msg = formatUpstreamErrorMessage(rawMsg);
  const now = new Date().toISOString();
  saveSessionStateCheckpoint(runId);
  runAttachmentsCache.delete(runId);
  db.prepare("UPDATE runs SET status = 'failed', error_category = ?, error_message = ?, finished_at = ?, updated_at = ? WHERE id = ?").run(
    category,
    msg,
    now,
    now,
    runId
  );
  emitRunEvent({
    runId,
    actorType: 'system',
    actorId: 'orchestrator',
    eventType: 'run_failed',
    payload: { category, message: msg, ...(rawMsg !== msg ? { rawMessage: rawMsg } : {}) },
  });
}

export function saveSessionStateCheckpoint(runId: string) {
  const db = getDb();
  const run = db.prepare('SELECT id, project_id, created_by FROM runs WHERE id = ?').get(runId) as
    | { id: string; project_id: string; created_by: string }
    | undefined;
  if (!run) return null;
  const project = db.prepare('SELECT id, workspace_id, active_revision_id FROM projects WHERE id = ?').get(run.project_id) as
    | { id: string; workspace_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) return null;

  const taskRows = db
    .prepare('SELECT title, status, output_revision_id, unresolved_issues_json FROM tasks WHERE run_id = ?')
    .all(runId) as Array<{ title: string; status: string; output_revision_id: string | null; unresolved_issues_json: string }>;
  const cmdRows = db
    .prepare('SELECT command, status, output_excerpt FROM command_executions WHERE run_id = ? ORDER BY started_at ASC')
    .all(runId) as Array<{ command: string; status: string; output_excerpt: string }>;

  const modifiedFiles: string[] = [];
  if (project.active_revision_id) {
    for (const f of getRevisionFiles(project.active_revision_id)) {
      modifiedFiles.push(f.path);
    }
  }
  for (const t of taskRows) {
    if (t.output_revision_id) {
      for (const f of getRevisionFiles(t.output_revision_id)) {
        if (!modifiedFiles.includes(f.path)) modifiedFiles.push(f.path);
      }
    }
  }

  const checkpoint = buildSessionStateCheckpoint({
    runId,
    modifiedFiles,
    commands: cmdRows.map((c) => ({ command: c.command, status: c.status, outputExcerpt: c.output_excerpt })),
    tasks: taskRows.map((t) => ({
      title: t.title,
      status: t.status,
      unresolvedIssues: safeJsonParse<string[]>(t.unresolved_issues_json, []),
    })),
  });

  const now = new Date().toISOString();
  const title = `Session State Checkpoint (${runId.slice(0, 12)})`;
  const existing = db
    .prepare("SELECT id FROM memory_items WHERE project_id = ? AND source_ref = ? LIMIT 1")
    .get(project.id, `checkpoint:${runId}`) as { id: string } | undefined;

  if (existing) {
    db.prepare('UPDATE memory_items SET content = ?, updated_at = ? WHERE id = ?').run(checkpoint.summaryMarkdown, now, existing.id);
  } else {
    db.prepare(`
      INSERT INTO memory_items (id, workspace_id, project_id, run_id, agent_id, scope, type, title, content, source_type, source_ref, source_revision_id, confidence, verified, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, 'project_persistent', 'architecture_note', ?, ?, 'tool_evidence', ?, ?, 1.0, 1, ?, ?, ?)
    `).run(
      newId('mem'),
      project.workspace_id,
      project.id,
      runId,
      title,
      checkpoint.summaryMarkdown,
      `checkpoint:${runId}`,
      project.active_revision_id,
      run.created_by,
      now,
      now
    );
  }

  emitRunEvent({
    runId,
    actorType: 'system',
    actorId: 'orchestrator',
    eventType: 'session_state_checkpoint',
    payload: {
      activeFilesCount: checkpoint.activeFiles.length,
      failedCommandsCount: checkpoint.failedCommands.length,
      verifiedCommandsCount: checkpoint.verifiedCommands.length,
      summaryMarkdown: checkpoint.summaryMarkdown,
    },
  });

  return checkpoint;
}

function recordRunUsage(
  runId: string,
  usage: { inputTokens: number; outputTokens: number; estimatedCostUsd: number | null }
): void {
  const db = getDb();
  const row = db.prepare('SELECT usage_json FROM runs WHERE id = ?').get(runId) as { usage_json: string } | undefined;
  const cur = safeJsonParse<{ inputTokens: number; outputTokens: number; estimatedCostUsd: number; modelCalls: number }>(
    row?.usage_json,
    { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, modelCalls: 0 }
  );
  cur.inputTokens += usage.inputTokens;
  cur.outputTokens += usage.outputTokens;
  cur.estimatedCostUsd = Number((cur.estimatedCostUsd + (usage.estimatedCostUsd ?? 0)).toFixed(6));
  cur.modelCalls += 1;
  db.prepare('UPDATE runs SET usage_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(cur),
    new Date().toISOString(),
    runId
  );
}

function extractJsonPayload<T>(raw: string): T | null {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        return null;
      }
    }
    const braceStart = trimmed.indexOf('{');
    const braceEnd = trimmed.lastIndexOf('}');
    if (braceStart >= 0 && braceEnd > braceStart) {
      try {
        return JSON.parse(trimmed.slice(braceStart, braceEnd + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function resumeOrchestrationRun(
  runId: string,
  _userId?: string
): Promise<{ status: RunStatus; resumedTasks: number }> {
  const db = getDb();
  const run = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as
    | {
        id: string;
        project_id: string;
        team_id: string;
        team_snapshot_json: string;
        coordinator_agent_id: string;
        mode: 'plan' | 'build';
        permission_mode: PermissionMode;
        status: RunStatus;
      }
    | undefined;
  if (!run) throw new Error('Run not found.');

  if (activeRunAbort.has(runId) && run.status === 'running') {
    return { status: 'running', resumedTasks: 0 };
  }

  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(run.project_id) as
    | {
        id: string;
        workspace_id: string;
        name: string;
        goal: string;
        acceptance_criteria: string;
        stack_profile_id: string;
        instructions: string;
        active_revision_id: string | null;
      }
    | undefined;
  if (!project) throw new Error('Project not found.');

  const takeover = getProjectTakeoverState(project.id);
  if (takeover.active) {
    throw new Error('Manual terminal control is active on this project. Release control in Terminal before resuming agents.');
  }

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE runs SET status = 'running', cancel_stage = 'none', error_category = NULL, error_message = NULL, finished_at = NULL, updated_at = ? WHERE id = ?"
  ).run(now, runId);

  const taskRows = db
    .prepare(
      'SELECT id, status, dependencies_json, base_revision_id, output_revision_id, result_summary, unresolved_issues_json FROM tasks WHERE run_id = ?'
    )
    .all(runId) as Array<{
      id: string;
      status: TaskNode['status'];
      dependencies_json: string;
      base_revision_id: string | null;
      output_revision_id: string | null;
      result_summary: string;
      unresolved_issues_json: string;
    }>;

  const orchCfg = getConfigSection<OrchestrationConfig>('orchestration', project.workspace_id);
  if (orchCfg?.enableModelFallback !== false) {
    healRunSnapshotRoutes(runId, project.workspace_id);
  }
  const refreshedRun = db.prepare('SELECT team_snapshot_json FROM runs WHERE id = ?').get(runId) as
    | { team_snapshot_json: string }
    | undefined;
  const effectiveSnapshotJson = refreshedRun?.team_snapshot_json || run.team_snapshot_json;

  if (taskRows.length === 0) {
    const promptEvent = db
      .prepare("SELECT payload_json FROM run_events WHERE run_id = ? AND event_type = 'user_prompt' ORDER BY seq ASC LIMIT 1")
      .get(runId) as { payload_json: string } | undefined;
    const promptText = safeJsonParse<{ prompt?: string }>(promptEvent?.payload_json, {}).prompt?.trim() || project.goal;
    const snap = safeJsonParse<{ agents?: TeamAgent[] }>(effectiveSnapshotJson, {});
    const agents = snap.agents ?? [];
    if (agents.length === 0) {
      throw new Error('Team snapshot for this run could not be recovered.');
    }
    const coordinator = agents.find((a) => a.id === run.coordinator_agent_id || a.isCoordinator) ?? agents[0];

    emitRunEvent({
      runId,
      actorType: 'system',
      actorId: 'orchestrator',
      eventType: 'run_resumed',
      payload: { phase: 'planning', resumedTasks: 0, preservedCompletedTasks: 0 },
    });

    const abortCtrl = new AbortController();
    activeRunAbort.set(runId, abortCtrl);
    void executeRunLifecycle(runId, project, agents, coordinator, promptText, abortCtrl.signal);
    return { status: 'running', resumedTasks: 0 };
  }

  const completedIds = new Set(
    taskRows.filter((r) => r.status === 'integrated' || r.status === 'accepted').map((r) => r.id)
  );

  let resumedTasks = 0;
  let preservedCompletedTasks = 0;
  for (const t of taskRows) {
    const deps = safeJsonParse<string[]>(t.dependencies_json, []);
    const hasUnfinishedDeps = deps.some((depId) => !completedIds.has(depId));
    const resetTo = computeTaskRecoveryResetStatus(t.status, hasUnfinishedDeps);
    if (!resetTo) {
      if (t.status === 'integrated' || t.status === 'accepted') {
        preservedCompletedTasks += 1;
      }
      continue;
    }
    resumedTasks += 1;
    const recoveredBaseRev = t.output_revision_id || t.base_revision_id || project.active_revision_id;
    const wasBlocked = (t.result_summary || '').startsWith('Blocked because prerequisite task');
    db.prepare(
      `UPDATE tasks
       SET status = ?,
           base_revision_id = ?,
           lease_owner = NULL,
           lease_expires_at = NULL,
           attempt_count = 0,
           result_summary = ?,
           unresolved_issues_json = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      resetTo,
      recoveredBaseRev,
      wasBlocked ? '' : t.result_summary,
      wasBlocked ? '[]' : t.unresolved_issues_json,
      now,
      t.id
    );
  }

  emitRunEvent({
    runId,
    actorType: 'system',
    actorId: 'orchestrator',
    eventType: 'run_resumed',
    payload: { phase: 'execution', resumedTasks, preservedCompletedTasks },
  });

  const abortCtrl = new AbortController();
  activeRunAbort.set(runId, abortCtrl);
  void dispatchReadyTasksLoop(runId, abortCtrl.signal).catch((err) => handleRunFailure(runId, err));
  return { status: 'running', resumedTasks };
}

export function recoverInterruptedRunsOnStartup(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const active = db
    .prepare("SELECT id, status, permission_mode, budget_json FROM runs WHERE status IN ('running', 'cancelling')")
    .all() as Array<{ id: string; status: string; permission_mode: PermissionMode; budget_json: string }>;

  for (const r of active) {
    if (r.status === 'cancelling') {
      void finalizeCancellation(r.id);
      continue;
    }
    db.prepare(
      "UPDATE tasks SET lease_owner = NULL, status = 'ready', base_revision_id = COALESCE(output_revision_id, base_revision_id), updated_at = ? WHERE run_id = ? AND status = 'running'"
    ).run(now, r.id);

    const budgetCfg = safeJsonParse<{ continuousRunRecovery?: boolean }>(r.budget_json, {});
    const pendingApproval = db
      .prepare("SELECT id FROM approvals WHERE run_id = ? AND status = 'pending' LIMIT 1")
      .get(r.id) as { id: string } | undefined;

    if (budgetCfg.continuousRunRecovery !== false && r.permission_mode !== 'approval_required' && !pendingApproval) {
      emitRunEvent({
        runId: r.id,
        actorType: 'system',
        actorId: 'recovery',
        eventType: 'run_recovered_after_restart',
        payload: {
          autoResuming: true,
          message: 'Server restarted; reconciled active worker leases and automatically continuing run from saved state.',
        },
      });
      void resumeOrchestrationRun(r.id).catch((err) => handleRunFailure(r.id, err));
    } else {
      db.prepare("UPDATE runs SET status = 'waiting', updated_at = ? WHERE id = ?").run(now, r.id);
      emitRunEvent({
        runId: r.id,
        actorType: 'system',
        actorId: 'recovery',
        eventType: 'run_recovered_after_restart',
        payload: {
          autoResuming: false,
          message: 'Server restarted; active worker leases were reconciled and completed revisions preserved. Resume when ready.',
        },
      });
    }
  }
  return active.length;
}

export async function retryOrchestrationRun(
  runId: string,
  userId: string,
  teamIdOverride?: string
): Promise<{ runId: string; status: RunStatus }> {
  const db = getDb();
  const run = db
    .prepare('SELECT project_id, team_id, mode, permission_mode, max_concurrency, budget_json FROM runs WHERE id = ?')
    .get(runId) as
    | {
        project_id: string;
        team_id: string;
        mode: 'plan' | 'build';
        permission_mode: PermissionMode;
        max_concurrency: number;
        budget_json: string;
      }
    | undefined;
  if (!run) throw new Error('Run not found.');

  const promptEvent = db
    .prepare("SELECT payload_json FROM run_events WHERE run_id = ? AND event_type = 'user_prompt' ORDER BY seq ASC LIMIT 1")
    .get(runId) as { payload_json: string } | undefined;
  const payload = safeJsonParse<{ prompt?: string }>(promptEvent?.payload_json, {});
  const promptText = payload.prompt?.trim();
  if (!promptText) {
    throw new Error('Original prompt for this run could not be recovered.');
  }

  const prevBudget = safeJsonParse<{
    crossModelAdversarial?: boolean;
    executionDiscipline?: ExecutionDiscipline;
    continuousRunRecovery?: boolean;
  }>(run.budget_json, {});

  return startOrchestrationRun({
    projectId: run.project_id,
    teamId: teamIdOverride || run.team_id,
    prompt: promptText,
    mode: run.mode || 'build',
    permissionMode: run.permission_mode || 'bounded_auto',
    maxConcurrency: run.max_concurrency || 4,
    userId,
    crossModelAdversarial: prevBudget.crossModelAdversarial,
    executionDiscipline: prevBudget.executionDiscipline,
    continuousRunRecovery: prevBudget.continuousRunRecovery,
  });
}

/**
 * Automatically assembles or refreshes the workspace's "Auto Dream Team" using all connected,
 * eligible active models (balancing planning, multi-model coding, and cross-model QA verification).
 */
export function syncAutoTeamForWorkspace(
  workspaceId: string,
  options?: { crossModelAdversarial?: boolean }
): { teamId: string; agentCount: number } | null {
  const db = getDb();
  const discoveryRules = getConfigSection<ModelDiscoveryRules>('modelDiscoveryRules', workspaceId);
  const roles = getConfigSection<RoleTemplate[]>('roleTemplates', workspaceId);
  const weights = getConfigSection<Record<string, RecommendationSelectorConfig>>('recommendationWeights', workspaceId);

  const rows = db
    .prepare(`
      SELECT mc.*, pc.label as connection_label, pc.provider_id, pc.status as connection_status
      FROM model_catalog mc
      JOIN provider_connections pc ON mc.connection_id = pc.id
      WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
    `)
    .all(workspaceId) as Array<Record<string, unknown>>;

  const pool: ModelCatalogEntry[] = rows
    .filter((r) =>
      isModelEligibleForAgentCatalog(
        String(r.provider_id),
        String(r.provider_model_id),
        String(r.description || ''),
        discoveryRules
      )
    )
    .map((r) => ({
      routeId: String(r.route_id),
      connectionId: String(r.connection_id),
      connectionLabel: String(r.connection_label),
      providerId: String(r.provider_id),
      providerModelId: String(r.provider_model_id),
      displayName: String(r.display_name),
      developer: String(r.developer),
      description: String(r.description || ''),
      contextLength: r.context_length !== null ? Number(r.context_length) : null,
      inputPricePerM: r.input_price_per_m !== null ? String(r.input_price_per_m) : null,
      outputPricePerM: r.output_price_per_m !== null ? String(r.output_price_per_m) : null,
      pricingCategory: r.pricing_category as ModelCatalogEntry['pricingCategory'],
      additionalFees: {},
      capabilities: safeJsonParse(String(r.capabilities_json || '{}'), {
        tools: true,
        structuredOutput: true,
        reasoning: false,
        vision: false,
        streaming: true,
      }),
      observedLatencyMs: r.observed_latency_ms !== null ? Number(r.observed_latency_ms) : null,
      available: true,
      fetchedAt: String(r.fetched_at),
    }));

  if (pool.length === 0) return null;

  const healthyPool = pool.filter((m) => !isRouteRecentlyDegraded(workspaceId, m.routeId));
  const selectionPool = healthyPool.length > 0 ? healthyPool : pool;

  const proposals = autoSelectDreamTeamRoutes({
    models: selectionPool,
    roles,
    weights,
    discoveryRules,
    crossModelAdversarial: options?.crossModelAdversarial !== false,
  });
  if (proposals.length === 0) return null;

  const now = new Date().toISOString();
  const existing = db
    .prepare("SELECT id FROM teams WHERE workspace_id = ? AND name = 'Auto Dream Team' LIMIT 1")
    .get(workspaceId) as { id: string } | undefined;

  const teamId = existing?.id || newId('tm');
  if (existing) {
    db.prepare(`
      UPDATE teams
      SET description = 'Auto-assembled multi-model team across connected keys with cross-model QA verification.',
          config_version = config_version + 1,
          confirmed_at = ?,
          updated_at = ?
      WHERE id = ?
    `).run(now, now, teamId);
    db.prepare('DELETE FROM team_agents WHERE team_id = ?').run(teamId);
  } else {
    db.prepare(`
      INSERT INTO teams (id, workspace_id, name, description, is_template, config_version, confirmed_at, created_at, updated_at)
      VALUES (?, ?, 'Auto Dream Team', 'Auto-assembled multi-model team across connected keys with cross-model QA verification.', 0, 1, ?, ?, ?)
    `).run(teamId, workspaceId, now, now, now);
  }

  const insertAgent = db.prepare(`
    INSERT INTO team_agents (id, team_id, name, role_ids_json, model_route_id, system_prompt_override, tools_json, workspace_policy, cost_hint, is_coordinator, order_index, created_at)
    VALUES (?, ?, ?, ?, ?, '', ?, 'isolated_branch', ?, ?, ?, ?)
  `);
  proposals.forEach((p, idx) => {
    insertAgent.run(
      newId('agt'),
      teamId,
      p.name,
      JSON.stringify(p.roleIds),
      p.modelRouteId,
      JSON.stringify(p.tools),
      p.costHint,
      p.isCoordinator ? 1 : 0,
      idx,
      now
    );
  });

  return { teamId, agentCount: proposals.length };
}

/**
 * Multi-Model Arena: dispatches 2-3 selected model routes against the exact same prompt in
 * parallel isolated sandboxes, verifies each produced revision, and lets the user merge the winner.
 */
export async function startArenaComparisonRun(params: {
  projectId: string;
  workspaceId: string;
  prompt: string;
  routeIds: string[];
  userId: string;
}): Promise<{ batchId: string }> {
  const db = getDb();
  const project = db
    .prepare('SELECT id, workspace_id, name, goal, instructions, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(params.projectId, params.workspaceId) as
    | {
        id: string;
        workspace_id: string;
        name: string;
        goal: string;
        instructions: string;
        stack_profile_id: string;
        active_revision_id: string | null;
      }
    | undefined;
  if (!project) throw new Error('Project not found.');

  const uniqueRoutes = [...new Set(params.routeIds.map((r) => r.trim()).filter(Boolean))].slice(0, 3);
  if (uniqueRoutes.length < 2) {
    throw new Error('Select at least 2 active model routes to run an Arena comparison.');
  }

  const placeholders = uniqueRoutes.map(() => '?').join(',');
  const routeRows = db
    .prepare(`
      SELECT mc.route_id, mc.provider_model_id, mc.display_name, pc.provider_id, pc.label as connection_label
      FROM model_catalog mc
      JOIN provider_connections pc ON mc.connection_id = pc.id
      WHERE mc.route_id IN (${placeholders}) AND pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
    `)
    .all(...uniqueRoutes, params.workspaceId) as Array<{
    route_id: string;
    provider_model_id: string;
    display_name: string;
    provider_id: string;
    connection_label: string;
  }>;

  if (routeRows.length < 2) {
    throw new Error('Fewer than 2 selected routes are active in this workspace.');
  }

  const batchId = newId('arn');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO arena_batches (id, project_id, workspace_id, prompt, status, created_by, created_at)
    VALUES (?, ?, ?, ?, 'running', ?, ?)
  `).run(batchId, project.id, project.workspace_id, params.prompt, params.userId, now);

  insertProjectMessage({
    projectId: project.id,
    role: 'user',
    content: params.prompt,
    mode: 'arena',
  });

  const entryRecords = routeRows.map((rr) => {
    const entryId = newId('are');
    db.prepare(`
      INSERT INTO arena_entries (id, batch_id, route_id, provider_id, provider_model_id, model_display_name, connection_label, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'running')
    `).run(entryId, batchId, rr.route_id, rr.provider_id, rr.provider_model_id, rr.display_name, rr.connection_label);
    return { entryId, ...rr };
  });

  void (async () => {
    const baseRevId = project.active_revision_id;
    const baseFiles = baseRevId ? getRevisionFiles(baseRevId) : [];
    const combinedInstructions = extractAgentInstructions(
      baseFiles.map((f) => ({ path: f.path, content: f.content })),
      project.instructions
    );
    const toolDefs = getToolDefinitions(['list_files', 'repo_map', 'read_file', 'edit_file', 'write_file', 'grep_search', 'run_command', 'submit_task']);

    await Promise.all(
      entryRecords.map(async (entry) => {
        const startMs = Date.now();
        let inTok = 0;
        let outTok = 0;
        let cost = 0;
        try {
          const sbx = provisionSandbox({
            projectId: project.id,
            workspaceId: project.workspace_id,
            runId: null,
            agentId: entry.entryId,
            branchName: `arena/${entry.entryId}`,
            runtimeProfileId: project.stack_profile_id,
            baseRevisionId: baseRevId,
          });

          const messages: AgentMessage[] = [
            {
              role: 'user',
              content: [
                `Project: ${project.name} (${project.goal})`,
                combinedInstructions ? `Instructions:\n${combinedInstructions}` : '',
                `Current files (${baseFiles.length}): ${baseFiles.map((f) => f.path).join(', ')}`,
                `Arena Task: ${params.prompt}`,
                `Implement a complete, working solution in your isolated sandbox, verify with run_command, and call submit_task.`,
              ]
                .filter(Boolean)
                .join('\n\n'),
            },
          ];

          let summary = '';
          let submitted = false;
          for (let turn = 0; turn < 14; turn++) {
            const res = await invokeModelTurn({
              routeId: entry.route_id,
              systemPrompt: 'You are competing in a multi-model coding Arena. Deliver clean, verified, minimal-bug code.',
              messages,
              tools: toolDefs,
              workspaceId: project.workspace_id,
              allowFallback: false,
              maxRetries: 2,
            });
            inTok += res.usage.inputTokens;
            outTok += res.usage.outputTokens;
            cost += res.usage.estimatedCostUsd ?? 0;
            messages.push({
              role: 'assistant',
              content: res.text,
              toolCalls: res.toolCalls,
              rawParts: res.rawParts,
              providerAdapter: res.providerAdapter,
            });

            if (res.toolCalls.length === 0) {
              summary = res.text || 'Completed Arena run.';
              break;
            }

            for (const tc of res.toolCalls) {
              let out = '';
              if (tc.name === 'list_files') {
                out = JSON.stringify(collectFilesFromDir(sbx.workdir).map((f) => f.path));
              } else if (tc.name === 'repo_map') {
                const fls = collectFilesFromDir(sbx.workdir).map((f) => ({ path: f.path, content: typeof f.content === 'string' ? f.content : '' }));
                out = JSON.stringify(buildRepoOutline(fls));
              } else if (tc.name === 'read_file') {
                const safe = resolveSafePath(sbx.workdir, String(tc.arguments.path ?? ''));
                if (!safe.ok) out = `Error: ${safe.error}`;
                else if (!fs.existsSync(safe.fullPath)) out = 'Error: File does not exist.';
                else out = formatNumberedLines(fs.readFileSync(safe.fullPath, 'utf8'), Number(tc.arguments.startLine ?? 1), Number(tc.arguments.limit ?? 250)).text.slice(0, 20000);
              } else if (tc.name === 'edit_file') {
                const safe = resolveSafePath(sbx.workdir, String(tc.arguments.path ?? ''));
                if (!safe.ok || !fs.existsSync(safe.fullPath)) out = 'Error: Target file missing or invalid.';
                else {
                  const ed = applySurgicalEdit(fs.readFileSync(safe.fullPath, 'utf8'), String(tc.arguments.oldText ?? ''), String(tc.arguments.newText ?? ''), Boolean(tc.arguments.replaceAll));
                  if (!ed.ok) out = `Error: ${ed.error}`;
                  else {
                    fs.writeFileSync(safe.fullPath, ed.content, 'utf8');
                    out = `Edited ${safe.normalizedRelative}.`;
                  }
                }
              } else if (tc.name === 'write_file') {
                const safe = resolveSafePath(sbx.workdir, String(tc.arguments.path ?? ''));
                if (!safe.ok) out = `Error: ${safe.error}`;
                else {
                  fs.mkdirSync(path.dirname(safe.fullPath), { recursive: true });
                  fs.writeFileSync(safe.fullPath, String(tc.arguments.content ?? ''), 'utf8');
                  out = `Wrote ${safe.normalizedRelative}.`;
                }
              } else if (tc.name === 'grep_search') {
                const fls = collectFilesFromDir(sbx.workdir).map((f) => ({ path: f.path, content: typeof f.content === 'string' ? f.content : '' }));
                out = JSON.stringify(searchFileLines(fls, String(tc.arguments.query ?? ''), { isRegex: Boolean(tc.arguments.isRegex) }));
              } else if (tc.name === 'run_command') {
                const er = await executeInSandbox({
                  sandboxId: sbx.id,
                  command: String(tc.arguments.command ?? ''),
                  actorType: 'agent',
                  actorId: entry.entryId,
                  revisionId: baseRevId,
                });
                out = JSON.stringify({ exitCode: er.exitCode, status: er.status, output: er.outputExcerpt.slice(-3000) });
              } else if (tc.name === 'submit_task') {
                summary = String(tc.arguments.summary || 'Submitted solution.');
                submitted = true;
                out = 'Accepted.';
              }
              messages.push({ role: 'tool', toolCallId: tc.id, toolName: tc.name, content: out });
            }
            if (submitted) break;
          }

          const produced = collectFilesFromDir(sbx.workdir);
          const rev = createRevisionFromFiles({
            projectId: project.id,
            parentRevisionId: baseRevId,
            branchName: `arena/${entry.entryId}`,
            authorType: 'agent',
            authorId: entry.entryId,
            summary: `Arena (${entry.display_name}): ${summary.slice(0, 120)}`,
            files: produced,
          });
          const diffs = diffRevisions(baseRevId, rev.revisionId);

          // Polyglot verification for fair comparison
          const caps = probeRunnerCapabilities(project.workspace_id);
          const detected = detectProjectLanguagesForWorkspace(produced, project.workspace_id);
          const runnable = detected.filter((p) => (p.testCommand || p.buildCommand) && caps.profileStatuses[p.id]?.status !== 'requires_external_runner');
          let discovered = 0;
          let passed = 0;
          let failed = 0;
          let execStatus: ExecutionStatus = 'not_performed';
          if (runnable.length > 0) {
            let cmdFail = false;
            for (const rp of runnable) {
              const dirs = resolveProfileManifestDirs(produced, rp);
              const cmd = rp.testCommand || rp.buildCommand;
              for (const d of dirs.length ? dirs : ['.']) {
                const er = await executeInSandbox({
                  sandboxId: sbx.id,
                  command: cmd,
                  cwdRelative: d === '.' ? undefined : d,
                  actorType: 'system',
                  actorId: 'arena_verifier',
                  revisionId: rev.revisionId,
                });
                discovered += er.testsDiscovered;
                passed += er.testsPassed;
                failed += er.testsFailed;
                if (er.exitCode !== 0 && er.testsFailed === 0) cmdFail = true;
              }
            }
            execStatus = classifyTestExecution({
              exitCode: cmdFail ? 1 : 0,
              testsDiscovered: discovered,
              testsPassed: passed,
              testsFailed: failed,
              timedOut: false,
              command: runnable[0].testCommand || runnable[0].buildCommand,
              outputExcerpt: '',
            });
          }

          db.prepare(`
            UPDATE arena_entries
            SET status = 'finished', revision_id = ?, summary = ?, diff_count = ?, execution_status = ?,
                tests_discovered = ?, tests_passed = ?, tests_failed = ?, latency_ms = ?,
                input_tokens = ?, output_tokens = ?, cost_usd = ?
            WHERE id = ?
          `).run(
            rev.revisionId,
            summary || `Produced ${diffs.length} changed file(s).`,
            diffs.length,
            execStatus,
            discovered,
            passed,
            failed,
            Date.now() - startMs,
            inTok,
            outTok,
            Number(cost.toFixed(6)),
            entry.entryId
          );
        } catch (err) {
          db.prepare(`
            UPDATE arena_entries
            SET status = 'failed', latency_ms = ?, input_tokens = ?, output_tokens = ?, cost_usd = ?, error_message = ?
            WHERE id = ?
          `).run(
            Date.now() - startMs,
            inTok,
            outTok,
            Number(cost.toFixed(6)),
            formatUpstreamErrorMessage(redactSecrets(err instanceof Error ? err.message : String(err))),
            entry.entryId
          );
        }
      })
    );

    const finishedAt = new Date().toISOString();
    const entries = db.prepare('SELECT status FROM arena_entries WHERE batch_id = ?').all(batchId) as Array<{ status: string }>;
    const anyOk = entries.some((e) => e.status === 'finished');
    db.prepare('UPDATE arena_batches SET status = ?, finished_at = ? WHERE id = ?').run(
      anyOk ? 'finished' : 'failed',
      finishedAt,
      batchId
    );
  })();

  return { batchId };
}

export function promoteArenaWinner(params: {
  projectId: string;
  workspaceId: string;
  batchId: string;
  entryId: string;
  userId: string;
  userName: string;
}): { activeRevisionId: string; modelDisplayName: string } {
  const db = getDb();
  const entry = db
    .prepare(`
      SELECT ae.id, ae.revision_id, ae.model_display_name, ab.project_id
      FROM arena_entries ae
      JOIN arena_batches ab ON ae.batch_id = ab.id
      WHERE ae.id = ? AND ab.id = ? AND ab.project_id = ? AND ab.workspace_id = ?
    `)
    .get(params.entryId, params.batchId, params.projectId, params.workspaceId) as
    | { id: string; revision_id: string | null; model_display_name: string; project_id: string }
    | undefined;

  if (!entry || !entry.revision_id) {
    throw new Error('Arena entry or produced revision not found.');
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE projects SET active_revision_id = ?, updated_at = ? WHERE id = ?').run(
    entry.revision_id,
    now,
    params.projectId
  );
  db.prepare('UPDATE arena_batches SET winner_entry_id = ? WHERE id = ?').run(entry.id, params.batchId);
  syncGitRepoForProject(params.projectId, entry.revision_id, `Arena winner: ${entry.model_display_name}`, params.userName);

  insertProjectMessage({
    projectId: params.projectId,
    role: 'assistant',
    content: `Promoted Arena build from ${entry.model_display_name} (${entry.revision_id.slice(0, 12)}) to active project revision.`,
    mode: 'arena',
    modelId: entry.model_display_name,
  });

  return { activeRevisionId: entry.revision_id, modelDisplayName: entry.model_display_name };
}
