# Using RelayForge as an MCP Server, Skill & CLI in Any Repo

RelayForge ships a **zero-dependency stdio MCP server + CLI** (`cli/agentbridge.mjs`) and an open **Agent Skill** (`.agents/skills/relayforge/SKILL.md`) that work with **Claude Code**, **OpenAI Codex CLI**, and **Google Antigravity** against **whichever repo you are currently inside** — not RelayForge's own source repo.

- **Local current-repo tools work immediately with zero tokens and zero internet** (`relayforge_repo_status`, `relayforge_repo_tree`, `relayforge_repo_read`, `relayforge_repo_search`, `relayforge_local_agents`).
- **Connected RelayForge tools activate automatically** when `RELAYFORGE_URL` and `RELAYFORGE_TOKEN` (a Personal Access Key starting with `rly_...`) are set (`workspace_status`, `list_projects`, `get_project`, `create_project`, `read_project_file`, `list_runs`, `get_run`, `list_memory`, `write_memory`, `relayforge_save_repo_note`, `list_teams`, `list_models`, `list_mcp_servers`, `list_approvals`).
- Legacy env var names (`AGENTBRIDGE_URL`, `AGENTBRIDGE_TOKEN`, `AGENTBRIDGE_WORKSPACE`) continue to work as aliases.

---

## 1. Install the Tools & Skill Once (on your machine)

Clone your connected GitHub repository somewhere neutral (for example `~/.local/share/relayforge-tools`):

```bash
git clone https://github.com/<your-owner>/<your-repo>.git ~/.local/share/relayforge-tools
```

Install the **Skill** globally so it is available inside every repo you open:

```bash
# Cross-tool open Agent Skills path (Codex CLI & Antigravity)
mkdir -p ~/.agents/skills
cp -r ~/.local/share/relayforge-tools/.agents/skills/relayforge ~/.agents/skills/relayforge

# Claude Code global skills path
mkdir -p ~/.claude/skills
cp -r ~/.local/share/relayforge-tools/.agents/skills/relayforge ~/.claude/skills/relayforge
```

*(Optional)* Print ready-to-paste setup snippets pointing at your current repo:

```bash
cd /path/to/your-other-repo
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs setup --url "https://<your-relayforge-host>"
```

---

## 2. Connect the MCP Server to Your Coding Agent

Run these commands **from inside the target repo** you want to work on. Because `mcp-stdio` defaults to the caller's current working directory, it automatically targets *that* repo.

### Claude Code
```bash
# Offline / current-repo tools only
claude mcp add relayforge -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio

# With hosted RelayForge workspace + repo memory sync
claude mcp add relayforge \
  -e RELAYFORGE_URL="https://<your-relayforge-host>" \
  -e RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \
  -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio
```

Or add `.mcp.json` at the root of the **target repo** (never commit a real token):

```json
{
  "mcpServers": {
    "relayforge": {
      "command": "node",
      "args": ["/absolute/path/to/relayforge-tools/cli/agentbridge.mjs", "mcp-stdio"],
      "env": {
        "RELAYFORGE_URL": "${RELAYFORGE_URL}",
        "RELAYFORGE_TOKEN": "${RELAYFORGE_TOKEN}"
      }
    }
  }
}
```

### OpenAI Codex CLI
```bash
codex mcp add relayforge \
  --env RELAYFORGE_URL="https://<your-relayforge-host>" \
  --env RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \
  -- node "$HOME/.local/share/relayforge-tools/cli/agentbridge.mjs" mcp-stdio
```

Or in `~/.codex/config.toml` (or `.codex/config.toml` inside the target repo):

```toml
[mcp_servers.relayforge]
command = "node"
args = ["/absolute/path/to/relayforge-tools/cli/agentbridge.mjs", "mcp-stdio"]

[mcp_servers.relayforge.env]
RELAYFORGE_URL = "https://<your-relayforge-host>"
RELAYFORGE_TOKEN = "rly_YOUR_PERSONAL_ACCESS_KEY"
```

### Google Antigravity
Via CLI:
```bash
agy mcp add relayforge "node $HOME/.local/share/relayforge-tools/cli/agentbridge.mjs mcp-stdio"
```

Or in `~/.gemini/config/mcp_config.json` (menu: **MCP Servers → Manage MCP Servers → View raw config**):

```json
{
  "mcpServers": {
    "relayforge": {
      "command": "node",
      "args": ["/absolute/path/to/relayforge-tools/cli/agentbridge.mjs", "mcp-stdio"],
      "env": {
        "RELAYFORGE_URL": "https://<your-relayforge-host>",
        "RELAYFORGE_TOKEN": "rly_YOUR_PERSONAL_ACCESS_KEY"
      }
    }
  }
}
```

---

## 3. Direct CLI Usage (without MCP)

Run from inside **any other repo**:

```bash
# Local current-repo commands (no token needed)
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo status
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo tree
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo read README.md
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo search "TODO"
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs repo agents

# Connect your current repo's installed CLIs to RelayForge Canvas
RELAYFORGE_URL="https://<your-relayforge-host>" \
RELAYFORGE_TOKEN="rly_YOUR_PERSONAL_ACCESS_KEY" \
node ~/.local/share/relayforge-tools/cli/agentbridge.mjs bridge --worktree
```

## Security Notes
- `relayforge_repo_*` tools enforce strict `realpath` boundary checks inside the current repository root and refuse `..` traversal or symlinks escaping the repo.
- Common sensitive files (`.env`, `.env.*` except `.env.example`, `*.pem`, `*.key`, `*.keystore`, `id_rsa*`, `.npmrc`, `credentials.json`, `.git/**`) are blocked from reading and search.
- Search runs in pure Node with zero shell execution.
- Remote hosted `/api/mcp` tools enforce your Personal Access Key's workspace and role permissions server-side.
