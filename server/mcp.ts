import { parseSseChunk } from '../src/core/streaming';
import { validateExternalEndpointUrl } from '../src/core/security';
import type { McpServerConfig, McpToolInfo } from '../src/core/types';
import { getDb, safeJsonParse } from './db';

const MAX_MCP_RESPONSE_BYTES = 2 * 1024 * 1024;
const MCP_TIMEOUT_MS = 15000;

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

async function readBoundedText(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return await res.text();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_MCP_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('MCP server response exceeded 2 MB limit.');
    }
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

function parseMcpJsonRpcBody(contentType: string, rawBody: string, expectedId: number): JsonRpcResponse | null {
  if (contentType.includes('text/event-stream') || rawBody.trimStart().startsWith('data:') || rawBody.trimStart().startsWith('event:')) {
    const { events } = parseSseChunk('', rawBody.endsWith('\n\n') ? rawBody : `${rawBody}\n\n`);
    let lastParsed: JsonRpcResponse | null = null;
    for (const ev of events) {
      if (!ev.data || ev.data === '[DONE]') continue;
      try {
        const obj = JSON.parse(ev.data) as JsonRpcResponse;
        lastParsed = obj;
        if (obj.id === expectedId) return obj;
      } catch {
        // Ignore non-JSON heartbeat frames
      }
    }
    return lastParsed;
  }

  try {
    return JSON.parse(rawBody) as JsonRpcResponse;
  } catch {
    return null;
  }
}

async function resolveLegacySsePostEndpoint(baseUrl: URL): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(baseUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok || !res.body) return null;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (buf.length < 16384) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const { events, rest } = parseSseChunk('', buf);
      buf = rest;
      for (const ev of events) {
        if (ev.event === 'endpoint' && ev.data.trim()) {
          await reader.cancel().catch(() => {});
          const candidate = new URL(ev.data.trim(), baseUrl);
          if (candidate.origin !== baseUrl.origin) {
            return null;
          }
          const check = validateExternalEndpointUrl(candidate.toString());
          return check.ok ? check.url.toString() : null;
        }
      }
    }
    await reader.cancel().catch(() => {});
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function sendMcpRpc(params: {
  endpointUrl: string;
  method: string;
  rpcParams?: Record<string, unknown>;
  rpcId: number;
  sessionId?: string | null;
}): Promise<{ response: JsonRpcResponse; sessionId: string | null; status: number }> {
  const check = validateExternalEndpointUrl(params.endpointUrl);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (params.sessionId) {
    headers['mcp-session-id'] = params.sessionId;
  }

  const res = await fetch(check.url.toString(), {
    method: 'POST',
    headers,
    redirect: 'error',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: params.rpcId,
      method: params.method,
      params: params.rpcParams ?? {},
    }),
    signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
  });

  const nextSessionId = res.headers.get('mcp-session-id') || params.sessionId || null;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const body = await readBoundedText(res);

  if (!res.ok) {
    const err = Object.assign(new Error(`MCP server returned HTTP ${res.status}: ${body.slice(0, 220)}`), {
      httpStatus: res.status,
    });
    throw err;
  }

  const parsed = parseMcpJsonRpcBody(contentType, body, params.rpcId);
  if (!parsed) {
    throw new Error('MCP server returned an unreadable JSON-RPC response.');
  }
  return { response: parsed, sessionId: nextSessionId, status: res.status };
}

async function openMcpSession(url: string, transport: 'http_sse' | 'streamable_http'): Promise<{
  postEndpoint: string;
  sessionId: string | null;
}> {
  const urlCheck = validateExternalEndpointUrl(url);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }

  let postEndpoint = urlCheck.url.toString();
  let initRes: { response: JsonRpcResponse; sessionId: string | null; status: number };

  try {
    initRes = await sendMcpRpc({
      endpointUrl: postEndpoint,
      method: 'initialize',
      rpcId: 1,
      rpcParams: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'UniversalAgentBridge', version: '1.0.0' },
      },
    });
  } catch (err) {
    const httpStatus = (err as { httpStatus?: number })?.httpStatus;
    if (transport === 'http_sse' || httpStatus === 404 || httpStatus === 405) {
      const legacyEndpoint = await resolveLegacySsePostEndpoint(urlCheck.url);
      if (!legacyEndpoint) throw err;
      postEndpoint = legacyEndpoint;
      initRes = await sendMcpRpc({
        endpointUrl: postEndpoint,
        method: 'initialize',
        rpcId: 1,
        rpcParams: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'UniversalAgentBridge', version: '1.0.0' },
        },
      });
    } else {
      throw err;
    }
  }

  if (initRes.response.error) {
    throw new Error(initRes.response.error.message || 'MCP initialize handshake rejected.');
  }

  // Send non-blocking initialized notification
  await fetch(postEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(initRes.sessionId ? { 'mcp-session-id': initRes.sessionId } : {}),
    },
    redirect: 'error',
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});

  return { postEndpoint, sessionId: initRes.sessionId };
}

export async function discoverMcpServerTools(params: {
  url: string;
  transport: 'http_sse' | 'streamable_http';
}): Promise<{ ok: true; tools: McpToolInfo[] } | { ok: false; error: string }> {
  try {
    const { postEndpoint, sessionId } = await openMcpSession(params.url, params.transport);
    const listRes = await sendMcpRpc({
      endpointUrl: postEndpoint,
      method: 'tools/list',
      rpcId: 2,
      rpcParams: {},
      sessionId,
    });

    if (listRes.response.error) {
      return { ok: false, error: listRes.response.error.message || 'MCP tools/list returned an error.' };
    }

    const rawTools = Array.isArray(listRes.response.result?.tools)
      ? (listRes.response.result!.tools as Array<Record<string, unknown>>)
      : [];

    const tools: McpToolInfo[] = rawTools
      .filter((t) => typeof t.name === 'string' && t.name.trim().length > 0)
      .slice(0, 50)
      .map((t) => ({
        name: String(t.name).trim(),
        description: typeof t.description === 'string' ? t.description.slice(0, 400) : '',
        inputSchema:
          t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema)
            ? (t.inputSchema as Record<string, unknown>)
            : { type: 'object', properties: {} },
      }));

    return { ok: true, tools };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach MCP endpoint.',
    };
  }
}

export async function callMcpServerTool(params: {
  url: string;
  transport: 'http_sse' | 'streamable_http';
  toolName: string;
  args: Record<string, unknown>;
}): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
  try {
    const { postEndpoint, sessionId } = await openMcpSession(params.url, params.transport);
    const callRes = await sendMcpRpc({
      endpointUrl: postEndpoint,
      method: 'tools/call',
      rpcId: 3,
      rpcParams: {
        name: params.toolName,
        arguments: params.args ?? {},
      },
      sessionId,
    });

    if (callRes.response.error) {
      return { ok: false, error: callRes.response.error.message || 'MCP tool call failed.' };
    }

    const result = callRes.response.result ?? {};
    const contentBlocks = Array.isArray(result.content)
      ? (result.content as Array<Record<string, unknown>>)
      : [];

    const renderedParts = contentBlocks.map((b) => {
      if (b.type === 'text' && typeof b.text === 'string') return b.text;
      return JSON.stringify(b);
    });
    const textOut = renderedParts.length > 0 ? renderedParts.join('\n') : JSON.stringify(result);
    if (result.isError) {
      return { ok: false, error: textOut.slice(0, 4000) };
    }
    return { ok: true, output: textOut.slice(0, 20000) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'MCP tool execution failed.',
    };
  }
}

export function mapMcpServerRow(r: Record<string, unknown>): McpServerConfig {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    name: String(r.name),
    url: String(r.url),
    transport: String(r.transport) === 'http_sse' ? 'http_sse' : 'streamable_http',
    description: String(r.description || ''),
    status: (['active', 'disabled', 'unreachable'].includes(String(r.status))
      ? String(r.status)
      : 'active') as McpServerConfig['status'],
    tools: safeJsonParse<McpToolInfo[]>(String(r.tools_json || '[]'), []),
    lastError: r.last_error ? String(r.last_error) : null,
    lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
    createdAt: String(r.created_at),
  };
}

export async function syncMcpServerRecord(serverId: string, workspaceId: string): Promise<McpServerConfig | null> {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM mcp_servers WHERE id = ? AND workspace_id = ?')
    .get(serverId, workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const transport = String(row.transport) === 'http_sse' ? 'http_sse' : 'streamable_http';
  const res = await discoverMcpServerTools({
    url: String(row.url),
    transport,
  });
  const now = new Date().toISOString();

  if (res.ok) {
    db.prepare(`
      UPDATE mcp_servers
      SET status = 'active', tools_json = ?, last_error = NULL, last_checked_at = ?
      WHERE id = ? AND workspace_id = ?
    `).run(JSON.stringify(res.tools), now, serverId, workspaceId);
  } else {
    db.prepare(`
      UPDATE mcp_servers
      SET status = 'unreachable', last_error = ?, last_checked_at = ?
      WHERE id = ? AND workspace_id = ?
    `).run(res.error.slice(0, 500), now, serverId, workspaceId);
  }

  const updated = db
    .prepare('SELECT * FROM mcp_servers WHERE id = ? AND workspace_id = ?')
    .get(serverId, workspaceId) as Record<string, unknown>;
  return mapMcpServerRow(updated);
}

export function buildMcpToolAlias(serverName: string, index: number, remoteToolName: string): string {
  const serverSlug = serverName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 14) || 'srv';
  const toolSlug = remoteToolName
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || `tool_${index}`;
  return `mcp__${serverSlug}__${toolSlug}`.slice(0, 62);
}
