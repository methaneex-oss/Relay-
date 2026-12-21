/**
 * Browser-safe MCP & CLI connection snippet builders (no Node built-ins).
 */
export function buildMcpClientConfigSnippet(baseOrigin: string): string {
  const origin = String(baseOrigin || '').replace(/\/+$/, '');
  return JSON.stringify(
    {
      mcpServers: {
        agentbridge: {
          command: 'node',
          args: ['./cli/agentbridge.mjs', 'mcp-stdio'],
          env: {
            AGENTBRIDGE_URL: origin,
            AGENTBRIDGE_TOKEN: 'rly_YOUR_PERSONAL_ACCESS_KEY',
          },
        },
        agentbridge_http: {
          url: `${origin}/api/mcp`,
          headers: {
            Authorization: 'Bearer rly_YOUR_PERSONAL_ACCESS_KEY',
          },
        },
      },
    },
    null,
    2
  );
}

export function buildCliUsageSnippet(baseOrigin: string): string {
  const origin = String(baseOrigin || '').replace(/\/+$/, '');
  return [
    `export AGENTBRIDGE_URL="${origin}"`,
    'export AGENTBRIDGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY"',
    'node cli/agentbridge.mjs status',
    'node cli/agentbridge.mjs projects list',
    'node cli/agentbridge.mjs mcp tools',
    'node cli/agentbridge.mjs mcp-stdio',
  ].join('\n');
}
