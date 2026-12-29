import { hasCapability, resolveSafePath } from './security';
import type { Capability } from './types';

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'] as const;
export const MCP_LATEST_PROTOCOL_VERSION = '2025-03-26';

export interface McpServerToolDefinition {
  name: string;
  description: string;
  requiredCapability?: Capability;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export interface JsonRpcRequestObject {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
  isNotification: boolean;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export type ParsedMcpRequest =
  | { ok: true; request: JsonRpcRequestObject }
  | { ok: false; id: string | number | null; error: JsonRpcErrorObject };

export const MCP_JSONRPC_ERROR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export const MCP_TOOL_DEFINITIONS: readonly McpServerToolDefinition[] = [
  {
    name: 'workspace_status',
    description: 'Return authenticated user, active workspace, role preset, counts, and System AI readiness.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_projects',
    description: 'List projects in the active workspace with active revision metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum projects to return (default 25).' },
        query: { type: 'string', description: 'Optional case-insensitive filter matching project name or goal.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_project',
    description: 'Fetch project metadata, instructions, file paths from the active revision, and recent runs.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID in the active workspace.' },
      },
      required: ['projectId'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_project',
    description: 'Create a new project inside the active workspace.',
    requiredCapability: 'projects:create',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short project name.' },
        goal: { type: 'string', description: 'What the project should build or accomplish.' },
        acceptanceCriteria: { type: 'string', description: 'Optional acceptance criteria.' },
        stackProfileId: { type: 'string', description: 'Optional stack profile ID (e.g. node-typescript).' },
      },
      required: ['name', 'goal'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_project_file',
    description: 'Read a UTF-8 text file from a project active revision with safe path confinement.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project ID.' },
        filePath: { type: 'string', description: 'Relative file path within the project.' },
      },
      required: ['projectId', 'filePath'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_runs',
    description: 'List recent orchestration runs in the active workspace or for a specific project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum runs to return (default 20).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_run',
    description: 'Get details, tasks, and recent events for a specific orchestration run.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string', description: 'Run ID.' },
      },
      required: ['runId'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_memory',
    description: 'List or search non-archived memory items visible inside the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID filter.' },
        query: { type: 'string', description: 'Optional text search over title and content.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum entries to return (default 25).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'write_memory',
    description: 'Persist a durable memory note, decision, or constraint for the workspace or a project.',
    requiredCapability: 'memory:write',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short memory title.' },
        content: { type: 'string', description: 'Memory content.' },
        projectId: { type: 'string', description: 'Optional project ID to scope this memory.' },
        type: { type: 'string', description: 'Optional memory type (fact, decision, constraint, preference, summary).' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags.' },
      },
      required: ['title', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_teams',
    description: 'List agent teams and their configured agent roles inside the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_models',
    description: 'List available AI model routes in the workspace catalog without exposing credentials.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum model routes to return (default 50).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_mcp_servers',
    description: 'List external MCP tool servers registered in the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_approvals',
    description: 'List pending or recent approval requests in the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'approved', 'rejected'], description: 'Optional status filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum entries to return (default 20).' },
      },
      additionalProperties: false,
    },
  },
] as const;

export function negotiateMcpProtocolVersion(requested?: unknown): string {
  const clean = typeof requested === 'string' ? requested.trim() : '';
  if ((MCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(clean)) {
    return clean;
  }
  return MCP_LATEST_PROTOCOL_VERSION;
}

export function listAuthorizedMcpTools(grantedCapabilities: Iterable<string>): McpServerToolDefinition[] {
  return MCP_TOOL_DEFINITIONS.filter(
    (tool) => !tool.requiredCapability || hasCapability(grantedCapabilities, tool.requiredCapability)
  );
}

export function findMcpToolDefinition(name: string): McpServerToolDefinition | undefined {
  return MCP_TOOL_DEFINITIONS.find((tool) => tool.name === name);
}

export function parseMcpJsonRpcRequest(body: unknown): ParsedMcpRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      ok: false,
      id: null,
      error: {
        code: MCP_JSONRPC_ERROR.INVALID_REQUEST,
        message: 'Expected a single JSON-RPC 2.0 request object.',
      },
    };
  }

  const obj = body as Record<string, unknown>;
  const hasId = Object.prototype.hasOwnProperty.call(obj, 'id');
  const rawId = obj.id;
  const idValid = rawId === undefined || rawId === null || typeof rawId === 'string' || (typeof rawId === 'number' && Number.isFinite(rawId));
  const safeId: string | number | null = idValid && rawId !== undefined ? (rawId as string | number | null) : null;

  if (obj.jsonrpc !== '2.0') {
    return {
      ok: false,
      id: safeId,
      error: { code: MCP_JSONRPC_ERROR.INVALID_REQUEST, message: 'jsonrpc must equal "2.0".' },
    };
  }

  if (typeof obj.method !== 'string' || obj.method.trim().length === 0) {
    return {
      ok: false,
      id: safeId,
      error: { code: MCP_JSONRPC_ERROR.INVALID_REQUEST, message: 'method must be a non-empty string.' },
    };
  }

  if (!idValid) {
    return {
      ok: false,
      id: null,
      error: { code: MCP_JSONRPC_ERROR.INVALID_REQUEST, message: 'id must be a string, number, or null.' },
    };
  }

  if (obj.params !== undefined && (typeof obj.params !== 'object' || obj.params === null || Array.isArray(obj.params))) {
    return {
      ok: false,
      id: safeId,
      error: { code: MCP_JSONRPC_ERROR.INVALID_PARAMS, message: 'params must be an object when provided.' },
    };
  }

  return {
    ok: true,
    request: {
      jsonrpc: '2.0',
      id: hasId ? safeId : undefined,
      method: obj.method.trim(),
      params: (obj.params as Record<string, unknown> | undefined) ?? {},
      isNotification: !hasId,
    },
  };
}

export function buildMcpJsonRpcResult(id: string | number | null | undefined, result: unknown) {
  return {
    jsonrpc: '2.0' as const,
    id: id ?? null,
    result,
  };
}

export function buildMcpJsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  data?: unknown
) {
  return {
    jsonrpc: '2.0' as const,
    id: id ?? null,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

export function formatMcpToolTextResult(payload: unknown, isError = false) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: 'text' as const, text }],
    ...(isError ? { isError: true } : {}),
  };
}

export type ParsedMcpResourceUri =
  | { kind: 'workspace_status' }
  | { kind: 'projects' }
  | { kind: 'project'; projectId: string }
  | { kind: 'project_file'; projectId: string; filePath: string }
  | { kind: 'invalid'; error: string };

export interface McpPromptDefinition {
  name: string;
  description: string;
  arguments: Array<{
    name: string;
    description: string;
    required: boolean;
  }>;
}

export const MCP_PROMPT_DEFINITIONS: readonly McpPromptDefinition[] = [
  {
    name: 'workspace_overview',
    description: 'Inspect active RelayForge workspace status, projects, models, and pending approvals.',
    arguments: [],
  },
  {
    name: 'project_audit',
    description: 'Inspect a RelayForge project, its active revision files, recent runs, and memory decisions.',
    arguments: [
      {
        name: 'projectId',
        description: 'Project ID in the active workspace.',
        required: true,
      },
    ],
  },
] as const;

export function parseProjectResourceUri(uri: string): ParsedMcpResourceUri {
  const clean = String(uri || '').trim();
  if (clean === 'relayforge://workspace/status' || clean === 'agentbridge://workspace/status') {
    return { kind: 'workspace_status' };
  }
  if (clean === 'relayforge://projects' || clean === 'agentbridge://projects') {
    return { kind: 'projects' };
  }

  const fileMatch = clean.match(/^(?:relayforge|agentbridge):\/\/projects\/([^/]+)\/files\/(.+)$/);
  if (fileMatch) {
    const projectId = decodeURIComponent(fileMatch[1]).trim();
    const rawFile = decodeURIComponent(fileMatch[2]);
    const safe = resolveSafePath('/virtual-project-root', rawFile);
    if (!projectId || !safe.ok) {
      return { kind: 'invalid', error: safe.ok ? 'Invalid project ID.' : safe.error };
    }
    return { kind: 'project_file', projectId, filePath: safe.normalizedRelative };
  }

  const projectMatch = clean.match(/^(?:relayforge|agentbridge):\/\/projects\/([^/]+)$/);
  if (projectMatch) {
    const projectId = decodeURIComponent(projectMatch[1]).trim();
    if (!projectId || projectId.includes('..')) {
      return { kind: 'invalid', error: 'Invalid project ID.' };
    }
    return { kind: 'project', projectId };
  }

  return { kind: 'invalid', error: `Unsupported resource URI: ${clean}` };
}

export {
  buildAgentMcpSnippets,
  buildCliUsageSnippet,
  buildMcpClientConfigSnippet,
  type AgentMcpSnippetTab,
  type AgentMcpSnippet,
} from './mcpClientConfig';
