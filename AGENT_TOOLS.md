# Using RelayForge as an MCP Server, Skill & CLI in Any Repo

RelayForge ships a **zero-dependency stdio MCP server + CLI** (`cli/agentbridge.mjs`), a **Streamable HTTP MCP server** (`/api/mcp`), an agent discovery file (`/llms.txt`), and an open **Agent Skill** (`.agents/skills/relayforge/SKILL.md`) that work with **Claude Code**, **OpenAI Codex CLI**, **Google Antigravity**, **Gemini CLI**, **Cursor**, and any standard MCP client.

- **Local current-repo tools work immediately with zero tokens and zero internet** (`relayforge_repo_status`, `relayforge_repo_tree`, `relayforge_repo_read`, `relayforge_repo_search`, `relayforge_repo_diff`, `relayforge_repo_log`, `relayforge_repo_instructions`, `relayforge_local_agents`).
- **Local MCP resources & prompts work offline** (`relayforge://repo/status`, `relayforge://repo/instructions`, `relayforge_ground_repo`, `relayforge_review_changes`, `relayforge_handoff_summary`).
- **Connected RelayForge tools activate automatically** when `RELAYFORGE_URL` and `RELAYFORGE_TOKEN` (a Personal Access Key starting with `rly_...`) are set (`workspace_status`, `list_projects`, `get_project`, `create_project`, `read_project_file`, `list_runs`, `get_run`, `list_memory`, `write_memory`, `relayforge_save_repo_note`, `list_teams`, `list_models`, `list_mcp_servers`, `list_approvals`).
- Legacy env var names (`AGENTBRIDGE_URL`, `AGENTBRIDGE_TOKEN`, `AGENTBRIDGE_WORKSPACE`) and resource scheme (`agentbridge://`) continue to work as aliases.

---

## 1. Quick Setup (Automated, Zero Hardcoded Secrets)

Run inside whichever repository you want your agents to use:

```bash
# Diagnose Node, installed agents, skills, repo status, and remote /api/mcp reachability
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs doctor --url "https://<your-relayforge-host>"

# Safely generate .mcp.json + .codex/config.toml (never writes secrets) and install the global Skill
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs init --client all --install-skill --url "https://<your-relayforge-host>"

# Also merge Antigravity's ~/.gemini/config/mcp_config.json safely:
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs init --client antigravity --global --url "https://<your-relayforge-host>"

# Print ready-to-paste snippets (text or --json):
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs setup --url "https://<your-relayforge-host>"
```

Pass `--dry-run` to preview changes without writing files, or `--force` to overwrite an existing `relayforge` entry.

---

## 2. Manual Setup Per Coding Agent

### Claude Code
```bash
# Offline / current-repo tools only
claude mcp add relayforge -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio

# Connected to hosted RelayForge workspace + repo memory sync
claude mcp add relayforge \
  -e RELAYFORGE_URL="https://<your-relayforge-host>" \
  -e RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \
  -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio
```

### OpenAI Codex CLI
```bash
codex mcp add relayforge \
  --env RELAYFORGE_URL="https://<your-relayforge-host>" \
  --env RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \
  -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio
```

### Google Antigravity
```bash
agy mcp add relayforge "node $HOME/.local/share/relayforge-tools/cli/agentbridge.mjs mcp-stdio"
```
Or merge into `~/.gemini/config/mcp_config.json` (menu: **MCP Servers → Manage MCP Servers → View raw config**).

### Direct Streamable HTTP MCP (Cursor, Windsurf, Cline, or any remote MCP client)
```json
{
  "mcpServers": {
    "relayforge_http": {
      "url": "https://<your-relayforge-host>/api/mcp",
      "headers": {
        "Authorization": "Bearer rly_YOUR_PERSONAL_ACCESS_KEY"
      }
    }
  }
}
```

Machine-readable discovery docs are served dynamically at `GET https://<your-relayforge-host>/llms.txt` and `GET https://<your-relayforge-host>/api/mcp`.

---

## 3. Direct CLI Usage (without MCP)

```bash
# Local current-repo commands (no token needed)
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo status
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo tree
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo read README.md
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo search "TODO"
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo diff --staged
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo log --limit 10
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo instructions
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo agents

# Remote MCP inspection
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs mcp info
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs mcp tools
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs mcp resources
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs mcp prompts
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs mcp read relayforge://repo/instructions

# Connect your current repo's installed CLIs to RelayForge Canvas
RELAYFORGE_URL="https://<your-relayforge-host>" \
RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs bridge --worktree
```

## Security Notes
- `relayforge_repo_*` tools enforce strict `realpath` boundary checks inside the current repository root and refuse `..` traversal or symlinks escaping the repo.
- Common sensitive files (`.env`, `.env.*` except `.env.example`, `*.pem`, `*.key`, `*.keystore`, `id_rsa*`, `.npmrc`, `credentials.json`, `.git/**`) are blocked from reading, search, and tree listings, and stripped from `relayforge_repo_diff` output.
- `init` never writes literal tokens into repo config files; it emits `${RELAYFORGE_TOKEN}` placeholders or shell comments instead.
- All `git` invocations and search run with `shell: false` and strict ref validation to avoid command or argument injection.
- Remote `/api/mcp` requests enforce your Personal Access Key's workspace and role permissions server-side, and CLI HTTP calls time out after 15 seconds.
