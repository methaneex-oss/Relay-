import {
  MCP_JSONRPC_ERROR,
  MCP_PROMPT_DEFINITIONS,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  MCP_TOOL_DEFINITIONS,
  buildMcpJsonRpcError,
  buildMcpJsonRpcResult,
  findMcpToolDefinition,
  formatMcpToolTextResult,
  listAuthorizedMcpTools,
  negotiateMcpProtocolVersion,
  parseMcpJsonRpcRequest,
  parseProjectResourceUri,
} from '../src/core/mcpServer';
import { hasCapability, redactSecrets, resolveSafePath } from '../src/core/security';
import type { Capability, HumanRolePreset } from '../src/core/types';
import { newId } from './crypto';
import { getDb, recordAudit, safeJsonParse } from './db';
import { readBlob } from './runner';
import { resolveSystemAiConfig, resolveSystemAiRoute } from './systemAi';

export interface McpAuthContext {
  userId: string;
  email: string;
  name: string;
  workspaceId: string;
  presetRole: HumanRolePreset;
  capabilities: Capability[];
}

export interface McpHttpResponse {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

const MAX_FILE_READ_BYTES = 200_000;

function clampLimit(raw: unknown, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function getWorkspaceStatusPayload(auth: McpAuthContext) {
  const db = getDb();
  const workspace = db
    .prepare('SELECT id, name, slug, created_at FROM workspaces WHERE id = ?')
    .get(auth.workspaceId) as { id: string; name: string; slug: string; created_at: string } | undefined;

  const projectCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM projects WHERE workspace_id = ?').get(auth.workspaceId) as { cnt: number }
  ).cnt;
  const runCount = (
    db
      .prepare('SELECT COUNT(*) AS cnt FROM runs r JOIN projects p ON r.project_id = p.id WHERE p.workspace_id = ?')
      .get(auth.workspaceId) as { cnt: number }
  ).cnt;
  const teamCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM teams WHERE workspace_id = ?').get(auth.workspaceId) as { cnt: number }
  ).cnt;
  const pendingApprovals = (
    db
      .prepare("SELECT COUNT(*) AS cnt FROM approvals WHERE workspace_id = ? AND status = 'pending'")
      .get(auth.workspaceId) as { cnt: number }
  ).cnt;
  const activeModels = (
    db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM model_catalog mc JOIN provider_connections pc ON mc.connection_id = pc.id WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1"
      )
      .get(auth.workspaceId) as { cnt: number }
  ).cnt;

  const sysCfg = resolveSystemAiConfig(auth.workspaceId);
  const sysRoute = resolveSystemAiRoute(auth.workspaceId, auth.userId);

  return {
    user: {
      id: auth.userId,
      name: auth.name,
      email: auth.email,
      presetRole: auth.presetRole,
    },
    workspace: workspace ?? { id: auth.workspaceId },
    counts: {
      projects: projectCount,
      runs: runCount,
      teams: teamCount,
      pendingApprovals,
      activeModels,
    },
    systemAi: {
      enabled: sysCfg.enabled,
      mode: sysCfg.modelRouteId,
      resolvedModel: sysRoute ? { routeId: sysRoute.routeId, displayName: sysRoute.displayName, providerId: sysRoute.providerId } : null,
    },
  };
}

function listProjectsPayload(auth: McpAuthContext, args: Record<string, unknown>) {
  const db = getDb();
  const limit = clampLimit(args.limit, 25, 100);
  const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  const rows = db
    .prepare(
      `SELECT id, name, goal, stack_profile_id, permission_mode, active_revision_id, updated_at, created_at
       FROM projects
       WHERE workspace_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .all(auth.workspaceId, q ? 100 : limit) as Array<Record<string, unknown>>;

  const filtered = q
    ? rows.filter(
        (r) =>
          String(r.name || '').toLowerCase().includes(q) ||
          String(r.goal || '').toLowerCase().includes(q)
      )
    : rows;

  return {
    projects: filtered.slice(0, limit).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      goal: String(r.goal),
      stackProfileId: String(r.stack_profile_id || ''),
      permissionMode: String(r.permission_mode || ''),
      activeRevisionId: r.active_revision_id ? String(r.active_revision_id) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    })),
  };
}

function getProjectPayload(auth: McpAuthContext, projectId: string) {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM projects WHERE id = ? AND workspace_id = ?')
    .get(projectId, auth.workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const activeRevId = row.active_revision_id ? String(row.active_revision_id) : null;
  const files = activeRevId
    ? (db
        .prepare('SELECT path, size_bytes, is_binary FROM revision_files WHERE revision_id = ? ORDER BY path ASC LIMIT 250')
        .all(activeRevId) as Array<{ path: string; size_bytes: number; is_binary: number }>)
    : [];

  const recentRuns = db
    .prepare('SELECT id, status, mode, review_status, execution_status, created_at, finished_at FROM runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(projectId) as Array<Record<string, unknown>>;

  return {
    project: {
      id: String(row.id),
      name: String(row.name),
      goal: String(row.goal),
      acceptanceCriteria: String(row.acceptance_criteria || ''),
      stackProfileId: String(row.stack_profile_id || ''),
      permissionMode: String(row.permission_mode || ''),
      instructions: String(row.instructions || ''),
      activeRevisionId: activeRevId,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    },
    files: files.map((f) => ({
      path: f.path,
      sizeBytes: Number(f.size_bytes),
      isBinary: Boolean(f.is_binary),
    })),
    recentRuns: recentRuns.map((r) => ({
      id: String(r.id),
      status: String(r.status),
      mode: String(r.mode),
      reviewStatus: String(r.review_status),
      executionStatus: String(r.execution_status),
      createdAt: String(r.created_at),
      finishedAt: r.finished_at ? String(r.finished_at) : null,
    })),
  };
}

function readProjectFilePayload(auth: McpAuthContext, projectId: string, rawFilePath: string) {
  const safe = resolveSafePath('/virtual-project-root', rawFilePath);
  if (!safe.ok) {
    return { ok: false as const, error: safe.error };
  }

  const db = getDb();
  const project = db
    .prepare('SELECT id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(projectId, auth.workspaceId) as { id: string; active_revision_id: string | null } | undefined;
  if (!project) {
    return { ok: false as const, error: `Project "${projectId}" not found in active workspace.` };
  }
  if (!project.active_revision_id) {
    return { ok: false as const, error: 'Project has no active revision yet.' };
  }

  const fileRow = db
    .prepare('SELECT path, content_digest, size_bytes, is_binary FROM revision_files WHERE revision_id = ? AND path = ?')
    .get(project.active_revision_id, safe.normalizedRelative) as
    | { path: string; content_digest: string; size_bytes: number; is_binary: number }
    | undefined;

  if (!fileRow) {
    return { ok: false as const, error: `File "${safe.normalizedRelative}" not found in active revision.` };
  }
  if (fileRow.is_binary) {
    return { ok: false as const, error: `File "${safe.normalizedRelative}" is binary and cannot be returned as UTF-8 text.` };
  }
  if (Number(fileRow.size_bytes) > MAX_FILE_READ_BYTES) {
    return { ok: false as const, error: `File exceeds ${MAX_FILE_READ_BYTES} byte read limit.` };
  }

  const buf = readBlob(fileRow.content_digest);
  return {
    ok: true as const,
    projectId: project.id,
    revisionId: project.active_revision_id,
    path: fileRow.path,
    sizeBytes: Number(fileRow.size_bytes),
    content: buf.toString('utf8'),
  };
}

function executeMcpTool(auth: McpAuthContext, name: string, args: Record<string, unknown>) {
  const db = getDb();

  switch (name) {
    case 'workspace_status':
      return formatMcpToolTextResult(getWorkspaceStatusPayload(auth));

    case 'list_projects':
      return formatMcpToolTextResult(listProjectsPayload(auth, args));

    case 'get_project': {
      const projectId = String(args.projectId || '').trim();
      if (!projectId) return formatMcpToolTextResult('projectId is required.', true);
      const data = getProjectPayload(auth, projectId);
      if (!data) return formatMcpToolTextResult(`Project "${projectId}" not found in active workspace.`, true);
      return formatMcpToolTextResult(data);
    }

    case 'create_project': {
      const nameVal = String(args.name || '').trim().slice(0, 140);
      const goalVal = String(args.goal || '').trim().slice(0, 4000);
      if (!nameVal || !goalVal) {
        return formatMcpToolTextResult('Both name and goal are required.', true);
      }
      const acceptanceCriteria = String(args.acceptanceCriteria || '').trim().slice(0, 4000);
      const stackProfileId = String(args.stackProfileId || 'node-typescript').trim().slice(0, 80) || 'node-typescript';
      const id = newId('prj');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO projects (
          id, workspace_id, name, goal, acceptance_criteria, source_type, stack_profile_id,
          permission_mode, budget_json, memory_scope, preview_config_json, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'idea', ?, 'bounded_auto', '{}', 'project_persistent', '{}', ?, ?, ?)
      `).run(id, auth.workspaceId, nameVal, goalVal, acceptanceCriteria, stackProfileId, auth.userId, now, now);

      recordAudit({
        workspaceId: auth.workspaceId,
        actorId: auth.userId,
        action: 'project.created_via_mcp',
        targetType: 'project',
        targetId: id,
        metadata: { name: nameVal, stackProfileId },
      });

      return formatMcpToolTextResult({
        id,
        name: nameVal,
        goal: goalVal,
        stackProfileId,
        createdAt: now,
      });
    }

    case 'read_project_file': {
      const projectId = String(args.projectId || '').trim();
      const filePath = String(args.filePath || '').trim();
      if (!projectId || !filePath) {
        return formatMcpToolTextResult('Both projectId and filePath are required.', true);
      }
      const res = readProjectFilePayload(auth, projectId, filePath);
      if (!res.ok) return formatMcpToolTextResult(res.error, true);
      return formatMcpToolTextResult(res);
    }

    case 'list_runs': {
      const limit = clampLimit(args.limit, 20, 50);
      const projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
      const rows = projectId
        ? (db
            .prepare(
              `SELECT r.id, r.project_id, p.name AS project_name, r.status, r.mode, r.review_status, r.execution_status, r.error_message, r.created_at, r.finished_at
               FROM runs r JOIN projects p ON r.project_id = p.id
               WHERE p.workspace_id = ? AND r.project_id = ?
               ORDER BY r.created_at DESC LIMIT ?`
            )
            .all(auth.workspaceId, projectId, limit) as Array<Record<string, unknown>>)
        : (db
            .prepare(
              `SELECT r.id, r.project_id, p.name AS project_name, r.status, r.mode, r.review_status, r.execution_status, r.error_message, r.created_at, r.finished_at
               FROM runs r JOIN projects p ON r.project_id = p.id
               WHERE p.workspace_id = ?
               ORDER BY r.created_at DESC LIMIT ?`
            )
            .all(auth.workspaceId, limit) as Array<Record<string, unknown>>);

      return formatMcpToolTextResult({
        runs: rows.map((r) => ({
          id: String(r.id),
          projectId: String(r.project_id),
          projectName: String(r.project_name),
          status: String(r.status),
          mode: String(r.mode),
          reviewStatus: String(r.review_status),
          executionStatus: String(r.execution_status),
          errorMessage: r.error_message ? String(r.error_message) : null,
          createdAt: String(r.created_at),
          finishedAt: r.finished_at ? String(r.finished_at) : null,
        })),
      });
    }

    case 'get_run': {
      const runId = String(args.runId || '').trim();
      if (!runId) return formatMcpToolTextResult('runId is required.', true);
      const run = db
        .prepare(
          `SELECT r.* FROM runs r JOIN projects p ON r.project_id = p.id WHERE r.id = ? AND p.workspace_id = ?`
        )
        .get(runId, auth.workspaceId) as Record<string, unknown> | undefined;
      if (!run) return formatMcpToolTextResult(`Run "${runId}" not found in active workspace.`, true);

      const tasks = db
        .prepare('SELECT id, title, role_id, assigned_agent_id, status, result_summary, updated_at FROM tasks WHERE run_id = ? ORDER BY created_at ASC')
        .all(runId) as Array<Record<string, unknown>>;

      const events = db
        .prepare('SELECT seq, event_type, actor_type, actor_id, created_at FROM run_events WHERE run_id = ? ORDER BY seq DESC LIMIT 20')
        .all(runId) as Array<Record<string, unknown>>;

      return formatMcpToolTextResult({
        run: {
          id: String(run.id),
          projectId: String(run.project_id),
          status: String(run.status),
          mode: String(run.mode),
          reviewStatus: String(run.review_status),
          executionStatus: String(run.execution_status),
          integrationStatus: String(run.integration_status),
          errorMessage: run.error_message ? String(run.error_message) : null,
          usage: safeJsonParse(String(run.usage_json || '{}'), {}),
          createdAt: String(run.created_at),
          finishedAt: run.finished_at ? String(run.finished_at) : null,
        },
        tasks: tasks.map((t) => ({
          id: String(t.id),
          title: String(t.title),
          roleId: String(t.role_id),
          assignedAgentId: String(t.assigned_agent_id),
          status: String(t.status),
          resultSummary: String(t.result_summary || '').slice(0, 400),
          updatedAt: String(t.updated_at),
        })),
        recentEvents: events.reverse().map((e) => ({
          seq: Number(e.seq),
          type: String(e.event_type),
          actorType: String(e.actor_type),
          actorId: String(e.actor_id),
          createdAt: String(e.created_at),
        })),
      });
    }

    case 'list_memory': {
      const limit = clampLimit(args.limit, 25, 50);
      const projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
      const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const rows = projectId
        ? (db
            .prepare(
              `SELECT id, project_id, scope, type, title, content, tags_json, pinned, verified, updated_at
               FROM memory_items
               WHERE workspace_id = ? AND archived = 0 AND project_id = ?
               ORDER BY pinned DESC, updated_at DESC LIMIT ?`
            )
            .all(auth.workspaceId, projectId, q ? 100 : limit) as Array<Record<string, unknown>>)
        : (db
            .prepare(
              `SELECT id, project_id, scope, type, title, content, tags_json, pinned, verified, updated_at
               FROM memory_items
               WHERE workspace_id = ? AND archived = 0 AND scope IN ('workspace', 'project')
               ORDER BY pinned DESC, updated_at DESC LIMIT ?`
            )
            .all(auth.workspaceId, q ? 100 : limit) as Array<Record<string, unknown>>);

      const filtered = q
        ? rows.filter(
            (r) =>
              String(r.title || '').toLowerCase().includes(q) ||
              String(r.content || '').toLowerCase().includes(q)
          )
        : rows;

      return formatMcpToolTextResult({
        memories: filtered.slice(0, limit).map((r) => ({
          id: String(r.id),
          projectId: r.project_id ? String(r.project_id) : null,
          scope: String(r.scope),
          type: String(r.type),
          title: String(r.title),
          content: String(r.content),
          tags: safeJsonParse<string[]>(String(r.tags_json || '[]'), []),
          pinned: Boolean(r.pinned),
          verified: Boolean(r.verified),
          updatedAt: String(r.updated_at),
        })),
      });
    }

    case 'write_memory': {
      const title = String(args.title || '').trim().slice(0, 180);
      const content = String(args.content || '').trim().slice(0, 8000);
      if (!title || !content) {
        return formatMcpToolTextResult('Both title and content are required.', true);
      }
      const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : null;
      if (projectId) {
        const exists = db
          .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
          .get(projectId, auth.workspaceId);
        if (!exists) {
          return formatMcpToolTextResult(`Project "${projectId}" not found in active workspace.`, true);
        }
      }
      const allowedTypes = new Set(['fact', 'decision', 'constraint', 'preference', 'summary']);
      const memType = typeof args.type === 'string' && allowedTypes.has(args.type) ? args.type : 'fact';
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim().slice(0, 40)).slice(0, 12)
        : [];
      const scope = projectId ? 'project' : 'workspace';
      const id = newId('mem');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO memory_items (
          id, workspace_id, project_id, scope, type, title, content,
          source_type, source_ref, confidence, verified, pinned, archived, tags_json, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 'mcp', 1.0, 1, 0, 0, ?, ?, ?, ?)
      `).run(id, auth.workspaceId, projectId, scope, memType, title, content, JSON.stringify(tags), auth.userId, now, now);

      recordAudit({
        workspaceId: auth.workspaceId,
        actorId: auth.userId,
        action: 'memory.created_via_mcp',
        targetType: 'memory_item',
        targetId: id,
        metadata: { scope, projectId, type: memType },
      });

      return formatMcpToolTextResult({ id, scope, projectId, type: memType, title, tags, createdAt: now });
    }

    case 'list_teams': {
      const teams = db
        .prepare('SELECT id, name, description, is_template, config_version, updated_at FROM teams WHERE workspace_id = ? ORDER BY updated_at DESC')
        .all(auth.workspaceId) as Array<Record<string, unknown>>;

      const results = teams.map((t) => {
        const agents = db
          .prepare('SELECT id, name, role_ids_json, model_route_id, is_coordinator FROM team_agents WHERE team_id = ? ORDER BY order_index ASC')
          .all(String(t.id)) as Array<Record<string, unknown>>;
        return {
          id: String(t.id),
          name: String(t.name),
          description: String(t.description || ''),
          isTemplate: Boolean(t.is_template),
          agentCount: agents.length,
          agents: agents.map((a) => ({
            id: String(a.id),
            name: String(a.name),
            roleIds: safeJsonParse<string[]>(String(a.role_ids_json || '[]'), []),
            modelRouteId: String(a.model_route_id || ''),
            isCoordinator: Boolean(a.is_coordinator),
          })),
        };
      });
      return formatMcpToolTextResult({ teams: results });
    }

    case 'list_models': {
      const limit = clampLimit(args.limit, 50, 100);
      const rows = db
        .prepare(
          `SELECT mc.route_id, mc.provider_model_id, mc.display_name, mc.developer, mc.context_length,
                  mc.pricing_category, mc.capabilities_json, mc.observed_latency_ms, pc.provider_id, pc.label AS connection_label
           FROM model_catalog mc
           JOIN provider_connections pc ON mc.connection_id = pc.id
           WHERE pc.workspace_id = ? AND pc.status = 'active' AND mc.available = 1
             AND (pc.share_scope = 'workspace' OR pc.owner_id = ?)
           ORDER BY mc.display_name ASC LIMIT ?`
        )
        .all(auth.workspaceId, auth.userId, limit) as Array<Record<string, unknown>>;

      return formatMcpToolTextResult({
        models: rows.map((r) => ({
          routeId: String(r.route_id),
          providerId: String(r.provider_id),
          providerModelId: String(r.provider_model_id),
          displayName: String(r.display_name),
          developer: String(r.developer || ''),
          connectionLabel: String(r.connection_label || ''),
          contextLength: r.context_length !== null ? Number(r.context_length) : null,
          pricingCategory: String(r.pricing_category || 'unknown'),
          capabilities: safeJsonParse(String(r.capabilities_json || '{}'), {}),
          observedLatencyMs: r.observed_latency_ms !== null ? Number(r.observed_latency_ms) : null,
        })),
      });
    }

    case 'list_mcp_servers': {
      const rows = db
        .prepare('SELECT id, name, url, transport, description, status, tools_json, last_error, last_checked_at FROM mcp_servers WHERE workspace_id = ? ORDER BY created_at DESC')
        .all(auth.workspaceId) as Array<Record<string, unknown>>;

      return formatMcpToolTextResult({
        servers: rows.map((r) => {
          const tools = safeJsonParse<Array<{ name?: string }>>(String(r.tools_json || '[]'), []);
          return {
            id: String(r.id),
            name: String(r.name),
            url: String(r.url),
            transport: String(r.transport),
            status: String(r.status),
            toolCount: tools.length,
            toolNames: tools.map((t) => String(t.name || '')).filter(Boolean).slice(0, 20),
            lastError: r.last_error ? String(r.last_error) : null,
            lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
          };
        }),
      });
    }

    case 'list_approvals': {
      const limit = clampLimit(args.limit, 20, 50);
      const statusFilter = typeof args.status === 'string' && ['pending', 'approved', 'rejected'].includes(args.status) ? args.status : '';
      const rows = statusFilter
        ? (db
            .prepare('SELECT id, project_id, run_id, task_id, action_type, target_ref, status, rationale, created_at, decided_at FROM approvals WHERE workspace_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?')
            .all(auth.workspaceId, statusFilter, limit) as Array<Record<string, unknown>>)
        : (db
            .prepare('SELECT id, project_id, run_id, task_id, action_type, target_ref, status, rationale, created_at, decided_at FROM approvals WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
            .all(auth.workspaceId, limit) as Array<Record<string, unknown>>);

      return formatMcpToolTextResult({
        approvals: rows.map((r) => ({
          id: String(r.id),
          projectId: String(r.project_id),
          runId: r.run_id ? String(r.run_id) : null,
          actionType: String(r.action_type),
          targetRef: String(r.target_ref),
          status: String(r.status),
          rationale: String(r.rationale || ''),
          createdAt: String(r.created_at),
          decidedAt: r.decided_at ? String(r.decided_at) : null,
        })),
      });
    }

    default:
      return null;
  }
}

export function handleInboundMcpPost(auth: McpAuthContext, rawBody: unknown): McpHttpResponse {
  const parsed = parseMcpJsonRpcRequest(rawBody);
  if (!parsed.ok) {
    return {
      status: 400,
      body: buildMcpJsonRpcError(parsed.id, parsed.error.code, parsed.error.message, parsed.error.data),
    };
  }

  const req = parsed.request;
  if (req.isNotification) {
    return { status: 202 };
  }

  try {
    switch (req.method) {
      case 'initialize': {
        const protocolVersion = negotiateMcpProtocolVersion(req.params?.protocolVersion);
        return {
          status: 200,
          headers: { 'MCP-Protocol-Version': protocolVersion },
          body: buildMcpJsonRpcResult(req.id, {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: 'RelayForge',
              version: '1.1.0',
            },
            instructions:
              'Query workspace status, projects, active revision files, runs, memory, teams, models, and approvals using your Personal Access Key permissions.',
          }),
        };
      }

      case 'ping':
        return { status: 200, body: buildMcpJsonRpcResult(req.id, {}) };

      case 'tools/list': {
        const tools = listAuthorizedMcpTools(auth.capabilities).map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        }));
        return { status: 200, body: buildMcpJsonRpcResult(req.id, { tools }) };
      }

      case 'tools/call': {
        const toolName = String(req.params?.name || '').trim();
        const def = findMcpToolDefinition(toolName);
        if (!def) {
          return {
            status: 200,
            body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.METHOD_NOT_FOUND, `Unknown MCP tool: ${toolName}`),
          };
        }
        if (def.requiredCapability && !hasCapability(auth.capabilities, def.requiredCapability)) {
          return {
            status: 200,
            body: buildMcpJsonRpcResult(
              req.id,
              formatMcpToolTextResult(`Missing required capability: ${def.requiredCapability}`, true)
            ),
          };
        }
        const toolArgs =
          req.params?.arguments && typeof req.params.arguments === 'object' && !Array.isArray(req.params.arguments)
            ? (req.params.arguments as Record<string, unknown>)
            : {};
        const toolResult = executeMcpTool(auth, toolName, toolArgs);
        if (!toolResult) {
          return {
            status: 200,
            body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.METHOD_NOT_FOUND, `Unknown MCP tool: ${toolName}`),
          };
        }
        return { status: 200, body: buildMcpJsonRpcResult(req.id, toolResult) };
      }

      case 'resources/list': {
        const db = getDb();
        const projects = db
          .prepare('SELECT id, name, goal FROM projects WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 50')
          .all(auth.workspaceId) as Array<{ id: string; name: string; goal: string }>;

        const resources = [
          {
            uri: 'relayforge://workspace/status',
            name: 'Workspace Status',
            description: 'Authenticated user, workspace counts, and System AI status.',
            mimeType: 'application/json',
          },
          {
            uri: 'relayforge://projects',
            name: 'Workspace Projects',
            description: 'List of projects in the active workspace.',
            mimeType: 'application/json',
          },
          ...projects.map((p) => ({
            uri: `relayforge://projects/${encodeURIComponent(p.id)}`,
            name: p.name,
            description: p.goal.slice(0, 160),
            mimeType: 'application/json',
          })),
        ];
        return { status: 200, body: buildMcpJsonRpcResult(req.id, { resources }) };
      }

      case 'resources/read': {
        const uri = String(req.params?.uri || '').trim();
        const parsedUri = parseProjectResourceUri(uri);
        if (parsedUri.kind === 'invalid') {
          return {
            status: 200,
            body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.INVALID_PARAMS, parsedUri.error),
          };
        }
        if (parsedUri.kind === 'workspace_status') {
          return {
            status: 200,
            body: buildMcpJsonRpcResult(req.id, {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(getWorkspaceStatusPayload(auth), null, 2) }],
            }),
          };
        }
        if (parsedUri.kind === 'projects') {
          return {
            status: 200,
            body: buildMcpJsonRpcResult(req.id, {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(listProjectsPayload(auth, {}), null, 2) }],
            }),
          };
        }
        if (parsedUri.kind === 'project') {
          const data = getProjectPayload(auth, parsedUri.projectId);
          if (!data) {
            return {
              status: 200,
              body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.INVALID_PARAMS, `Project "${parsedUri.projectId}" not found.`),
            };
          }
          return {
            status: 200,
            body: buildMcpJsonRpcResult(req.id, {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
            }),
          };
        }
        const fileRes = readProjectFilePayload(auth, parsedUri.projectId, parsedUri.filePath);
        if (!fileRes.ok) {
          return {
            status: 200,
            body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.INVALID_PARAMS, fileRes.error),
          };
        }
        return {
          status: 200,
          body: buildMcpJsonRpcResult(req.id, {
            contents: [{ uri, mimeType: 'text/plain', text: fileRes.content }],
          }),
        };
      }

      case 'prompts/list': {
        return {
          status: 200,
          body: buildMcpJsonRpcResult(req.id, { prompts: [...MCP_PROMPT_DEFINITIONS] }),
        };
      }

      case 'prompts/get': {
        const promptName = String(req.params?.name || '').trim();
        const promptArgs =
          req.params?.arguments && typeof req.params.arguments === 'object' && !Array.isArray(req.params.arguments)
            ? (req.params.arguments as Record<string, unknown>)
            : {};

        if (promptName === 'workspace_overview') {
          return {
            status: 200,
            body: buildMcpJsonRpcResult(req.id, {
              description: 'Inspect active RelayForge workspace status, projects, models, and pending approvals.',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: 'Call workspace_status, list_projects, list_models, and list_approvals (status: "pending") to give a concise operational snapshot of this RelayForge workspace.',
                  },
                },
              ],
            }),
          };
        }

        if (promptName === 'project_audit') {
          const projectId = String(promptArgs.projectId || '').trim();
          if (!projectId) {
            return {
              status: 200,
              body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.INVALID_PARAMS, 'projectId argument is required.'),
            };
          }
          return {
            status: 200,
            body: buildMcpJsonRpcResult(req.id, {
              description: 'Audit a RelayForge project, its files, runs, and decisions.',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `Inspect RelayForge project "${projectId}" using get_project, list_runs (projectId: "${projectId}"), and list_memory (projectId: "${projectId}"). Summarize architecture, recent run outcomes, and open issues.`,
                  },
                },
              ],
            }),
          };
        }

        return {
          status: 200,
          body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.INVALID_PARAMS, `Unknown prompt: ${promptName}`),
        };
      }

      default:
        return {
          status: 200,
          body: buildMcpJsonRpcError(req.id, MCP_JSONRPC_ERROR.METHOD_NOT_FOUND, `Method not supported: ${req.method}`),
        };
    }
  } catch (err) {
    return {
      status: 500,
      body: buildMcpJsonRpcError(
        req.id,
        MCP_JSONRPC_ERROR.INTERNAL_ERROR,
        redactSecrets(err instanceof Error ? err.message : 'Internal MCP execution error.')
      ),
    };
  }
}

export function getMcpDiscoveryMetadata() {
  return {
    name: 'RelayForge',
    version: '1.1.0',
    transport: 'streamable-http',
    endpoint: '/api/mcp',
    llmsTxt: '/llms.txt',
    auth: 'Authorization: Bearer <session-token-or-rly_-access-key>',
    protocolVersions: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
    methods: [
      'initialize',
      'ping',
      'tools/list',
      'tools/call',
      'resources/list',
      'resources/read',
      'prompts/list',
      'prompts/get',
    ],
    resourceSchemes: ['relayforge://', 'agentbridge://'],
    supportedClients: ['claude-code', 'openai-codex', 'antigravity', 'gemini-cli', 'cursor', 'streamable-http'],
    toolCount: MCP_TOOL_DEFINITIONS.length,
    toolNames: MCP_TOOL_DEFINITIONS.map((t) => t.name),
    promptNames: MCP_PROMPT_DEFINITIONS.map((p) => p.name),
  };
}
