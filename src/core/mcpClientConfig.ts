/**
 * Browser-safe MCP & CLI connection snippet builders (no Node built-ins).
 * Always derives the server URL from the caller-supplied origin — zero hardcoded hostnames.
 */

export type AgentMcpSnippetTab = 'claude' | 'codex' | 'antigravity' | 'http' | 'cli';

export interface AgentMcpSnippet {
  id: AgentMcpSnippetTab;
  label: string;
  title: string;
  hint: string;
  copyLabel: string;
  code: string;
}

function normalizeOrigin(baseOrigin: string): string {
  return String(baseOrigin || '').trim().replace(/\/+$/, '');
}

export function buildMcpClientConfigSnippet(baseOrigin: string): string {
  const origin = normalizeOrigin(baseOrigin);
  return JSON.stringify(
    {
      mcpServers: {
        relayforge: {
          command: 'node',
          args: ['./cli/agentbridge.mjs', 'mcp-stdio'],
          env: {
            RELAYFORGE_URL: origin,
            RELAYFORGE_TOKEN: '${RELAYFORGE_TOKEN}',
          },
        },
        relayforge_http: {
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
  const origin = normalizeOrigin(baseOrigin);
  return [
    `export RELAYFORGE_URL="${origin}"`,
    'export RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY"',
    'node cli/agentbridge.mjs doctor',
    'node cli/agentbridge.mjs init --client all --install-skill',
    'node cli/agentbridge.mjs repo status',
    'node cli/agentbridge.mjs repo diff',
    'node cli/agentbridge.mjs status',
    'node cli/agentbridge.mjs mcp-stdio',
  ].join('\n');
}

export function buildAgentMcpSnippets(baseOrigin: string): AgentMcpSnippet[] {
  const origin = normalizeOrigin(baseOrigin) || 'https://<your-relayforge-host>';
  return [
    {
      id: 'claude',
      label: 'Claude Code',
      title: 'Claude Code CLI & .mcp.json',
      hint: 'Run inside your target repo so RelayForge inspects that repo automatically.',
      copyLabel: 'Copy command',
      code: [
        '# Connected to this RelayForge workspace:',
        'claude mcp add relayforge \\',
        `  -e RELAYFORGE_URL="${origin}" \\`,
        '  -e RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \\',
        '  -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio',
        '',
        '# Or offline current-repo tools only (no token required):',
        'claude mcp add relayforge -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio',
      ].join('\n'),
    },
    {
      id: 'codex',
      label: 'Codex CLI',
      title: 'OpenAI Codex CLI & .codex/config.toml',
      hint: 'Run inside your target repo, or run `init --client codex` to write .codex/config.toml safely.',
      copyLabel: 'Copy command',
      code: [
        'codex mcp add relayforge \\',
        `  --env RELAYFORGE_URL="${origin}" \\`,
        '  --env RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \\',
        '  -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio',
      ].join('\n'),
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      title: 'Google Antigravity MCP Config',
      hint: 'Run via `agy` CLI or paste into ~/.gemini/config/mcp_config.json (Manage MCP Servers → View raw config).',
      copyLabel: 'Copy JSON',
      code: JSON.stringify(
        {
          mcpServers: {
            relayforge: {
              command: 'node',
              args: ['/absolute/path/to/relayforge-tools/cli/agentbridge.mjs', 'mcp-stdio'],
              env: {
                RELAYFORGE_URL: origin,
                RELAYFORGE_TOKEN: 'rly_YOUR_PERSONAL_ACCESS_KEY',
              },
            },
          },
        },
        null,
        2
      ),
    },
    {
      id: 'http',
      label: 'HTTP / JSON',
      title: 'Direct Streamable HTTP MCP (any MCP client)',
      hint: 'Connect Cursor, Windsurf, Cline, or any remote MCP client directly to /api/mcp.',
      copyLabel: 'Copy JSON',
      code: buildMcpClientConfigSnippet(origin),
    },
    {
      id: 'cli',
      label: 'CLI & Doctor',
      title: 'CLI, Diagnostics & Auto-Init',
      hint: 'Check installed agents, global skills, repo state, and generate safe config files with zero hardcoded tokens.',
      copyLabel: 'Copy commands',
      code: buildCliUsageSnippet(origin),
    },
  ];
}
