---
name: relayforge
description: Connect the current coding repository to RelayForge via MCP or CLI tools to inspect repo status/files, detect local agent CLIs, check RelayForge workspace projects/runs/teams/models, and persist repo-tagged decisions in RelayForge memory.
---

# RelayForge Skill (Current Repository Mode)

Use this skill when working inside **any user repository** (not RelayForge's own source repo) and connecting to RelayForge tools via the `relayforge` MCP server (`cli/agentbridge.mjs mcp-stdio`).

## Core Rule
- Local repository tools (`relayforge_repo_*`, `relayforge_local_agents`) **always operate on the caller's current working repository** (`process.cwd()` or `--cwd`).
- Never assume the current repository is RelayForge itself.
- Never attempt to read `.env`, private keys, keystores, or credentials; those paths are blocked by the tool layer.

## Available Tools

### 1. Local Current-Repo Tools (work offline, no token required)
- `relayforge_repo_status` — Get current repo name, git branch, HEAD SHA/message, dirty file count, remote URL, stack manifests, and `package.json` scripts.
- `relayforge_repo_tree` — List files inside the current repo (skips `.git`, `node_modules`, `dist`, build folders). Supports optional `subdir`, `maxDepth`, `maxEntries`.
- `relayforge_repo_read` — Read a UTF-8 file strictly inside the current repo (max 200 KB).
- `relayforge_repo_search` — Literal search across non-binary, non-secret files in the current repo.
- `relayforge_local_agents` — Check whether `claude`, `codex`, `gemini`, `ollama`, or `llama-server` are installed locally.

### 2. Hybrid Tool (requires `RELAYFORGE_URL` + `RELAYFORGE_TOKEN`)
- `relayforge_save_repo_note` — Persist a durable `fact`, `decision`, `constraint`, `preference`, or `summary` into RelayForge memory automatically tagged with `repo:<current-repo>` and `branch:<current-branch>`.

### 3. Remote RelayForge Workspace Tools (requires `RELAYFORGE_URL` + `RELAYFORGE_TOKEN`)
- `workspace_status` — Authenticated user, workspace counts, and System AI readiness.
- `list_projects`, `get_project`, `create_project`, `read_project_file` — Inspect or create RelayForge workspace projects.
- `list_runs`, `get_run` — Check orchestration runs, tasks, and events.
- `list_memory`, `write_memory` — Search or write workspace/project memory.
- `list_teams`, `list_models`, `list_mcp_servers`, `list_approvals` — Inspect configured teams, model routes, MCP servers, and approvals.

## Recommended Workflow
1. Start with `relayforge_repo_status` to ground yourself in the user's **current** repo, branch, stack, and dirty state.
2. Use `relayforge_repo_tree` / `relayforge_repo_search` / `relayforge_repo_read` to inspect the repo before editing.
3. If RelayForge is connected (`RELAYFORGE_URL` + `RELAYFORGE_TOKEN`), call `list_memory` with the current repo name to pull prior architectural decisions.
4. After completing a meaningful architectural decision or change, call `relayforge_save_repo_note` so future sessions in Claude Code, Codex, or Antigravity inherit the context.
5. Never hardcode tokens or URLs inside repo files. Always pass them via environment variables (`RELAYFORGE_URL`, `RELAYFORGE_TOKEN`, optional `RELAYFORGE_WORKSPACE`).
