import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_JSONRPC_ERROR,
  MCP_LATEST_PROTOCOL_VERSION,
  MCP_PROMPT_DEFINITIONS,
  buildAgentMcpSnippets,
  buildCliUsageSnippet,
  buildMcpClientConfigSnippet,
  buildMcpJsonRpcError,
  buildMcpJsonRpcResult,
  findMcpToolDefinition,
  formatMcpToolTextResult,
  listAuthorizedMcpTools,
  negotiateMcpProtocolVersion,
  parseMcpJsonRpcRequest,
  parseProjectResourceUri,
} from './mcpServer';
import { capabilitiesForPreset } from './security';

test('negotiateMcpProtocolVersion echoes supported versions and defaults cleanly', () => {
  assert.equal(negotiateMcpProtocolVersion('2024-11-05'), '2024-11-05');
  assert.equal(negotiateMcpProtocolVersion('2025-03-26'), '2025-03-26');
  assert.equal(negotiateMcpProtocolVersion('1999-01-01'), MCP_LATEST_PROTOCOL_VERSION);
  assert.equal(negotiateMcpProtocolVersion(undefined), MCP_LATEST_PROTOCOL_VERSION);
});

test('listAuthorizedMcpTools hides mutating tools from viewer role', () => {
  const viewerTools = listAuthorizedMcpTools(capabilitiesForPreset('viewer')).map((t) => t.name);
  assert.ok(viewerTools.includes('workspace_status'));
  assert.ok(viewerTools.includes('list_projects'));
  assert.ok(!viewerTools.includes('create_project'));
  assert.ok(!viewerTools.includes('write_memory'));

  const ownerTools = listAuthorizedMcpTools(capabilitiesForPreset('owner')).map((t) => t.name);
  assert.ok(ownerTools.includes('create_project'));
  assert.ok(ownerTools.includes('write_memory'));
  assert.equal(findMcpToolDefinition('nonexistent_tool'), undefined);
});

test('parseMcpJsonRpcRequest validates requests, notifications, and rejects malformed input', () => {
  const okReq = parseMcpJsonRpcRequest({ jsonrpc: '2.0', id: 7, method: 'tools/list' });
  assert.equal(okReq.ok, true);
  if (okReq.ok) {
    assert.equal(okReq.request.isNotification, false);
    assert.equal(okReq.request.id, 7);
    assert.deepEqual(okReq.request.params, {});
  }

  const notif = parseMcpJsonRpcRequest({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif.ok, true);
  if (notif.ok) {
    assert.equal(notif.request.isNotification, true);
    assert.equal(notif.request.id, undefined);
  }

  const badVersion = parseMcpJsonRpcRequest({ jsonrpc: '1.0', id: 1, method: 'ping' });
  assert.equal(badVersion.ok, false);
  if (!badVersion.ok) assert.equal(badVersion.error.code, MCP_JSONRPC_ERROR.INVALID_REQUEST);

  const badParams = parseMcpJsonRpcRequest({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: ['bad'] });
  assert.equal(badParams.ok, false);
  if (!badParams.ok) assert.equal(badParams.error.code, MCP_JSONRPC_ERROR.INVALID_PARAMS);

  const arrayBatch = parseMcpJsonRpcRequest([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
  assert.equal(arrayBatch.ok, false);
});

test('buildMcpJsonRpcResult, Error, and ToolResult follow JSON-RPC 2.0 and MCP shapes', () => {
  assert.deepEqual(buildMcpJsonRpcResult(3, { ok: true }), { jsonrpc: '2.0', id: 3, result: { ok: true } });
  assert.deepEqual(buildMcpJsonRpcError(4, -32601, 'Not found'), {
    jsonrpc: '2.0',
    id: 4,
    error: { code: -32601, message: 'Not found' },
  });
  const okTool = formatMcpToolTextResult({ projects: [] });
  assert.equal(okTool.content[0].type, 'text');
  assert.equal('isError' in okTool, false);
  const errTool = formatMcpToolTextResult('boom', true);
  assert.equal(errTool.isError, true);
});

test('parseProjectResourceUri supports relayforge:// and legacy agentbridge:// URIs and rejects traversal', () => {
  assert.deepEqual(parseProjectResourceUri('relayforge://workspace/status'), { kind: 'workspace_status' });
  assert.deepEqual(parseProjectResourceUri('agentbridge://workspace/status'), { kind: 'workspace_status' });
  assert.deepEqual(parseProjectResourceUri('relayforge://projects'), { kind: 'projects' });
  assert.deepEqual(parseProjectResourceUri('agentbridge://projects'), { kind: 'projects' });
  assert.deepEqual(parseProjectResourceUri('relayforge://projects/prj_123'), { kind: 'project', projectId: 'prj_123' });
  assert.deepEqual(parseProjectResourceUri('agentbridge://projects/prj_123/files/src/index.ts'), {
    kind: 'project_file',
    projectId: 'prj_123',
    filePath: 'src/index.ts',
  });
  assert.equal(parseProjectResourceUri('relayforge://projects/prj_123/files/../../etc/passwd').kind, 'invalid');
  assert.equal(parseProjectResourceUri('relayforge://projects/prj_123/files/.git/config').kind, 'invalid');
  assert.equal(parseProjectResourceUri('https://example.com/nope').kind, 'invalid');
});

test('config, agent snippets, prompts, and CLI snippets use caller origin with zero hardcoded hostnames', () => {
  const origin = 'https://relay.custom-domain.dev/';
  const parsed = JSON.parse(buildMcpClientConfigSnippet(origin));
  assert.equal(parsed.mcpServers.relayforge.env.RELAYFORGE_URL, 'https://relay.custom-domain.dev');
  assert.equal(parsed.mcpServers.relayforge.env.RELAYFORGE_TOKEN, '${RELAYFORGE_TOKEN}');
  assert.equal(parsed.mcpServers.relayforge_http.url, 'https://relay.custom-domain.dev/api/mcp');
  const cli = buildCliUsageSnippet(origin);
  assert.ok(cli.includes('RELAYFORGE_URL="https://relay.custom-domain.dev"'));
  assert.ok(cli.includes('doctor'));
  assert.ok(cli.includes('init --client all --install-skill'));

  const tabs = buildAgentMcpSnippets(origin);
  assert.deepEqual(tabs.map((t) => t.id), ['claude', 'codex', 'antigravity', 'http', 'cli']);
  assert.ok(tabs[0].code.includes('claude mcp add relayforge'));
  assert.ok(tabs[1].code.includes('codex mcp add relayforge'));
  assert.ok(tabs[2].code.includes('RELAYFORGE_URL'));
  assert.ok(MCP_PROMPT_DEFINITIONS.some((p) => p.name === 'workspace_overview'));
  assert.ok(MCP_PROMPT_DEFINITIONS.some((p) => p.name === 'project_audit'));
});
