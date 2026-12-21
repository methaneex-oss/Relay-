import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decryptSecret, encryptSecret, newId } from './crypto';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BLOBS_DIR = path.join(DATA_DIR, 'blobs');
export const SANDBOXES_DIR = path.join(DATA_DIR, 'sandboxes');
export const REPOS_DIR = path.join(DATA_DIR, 'repos');
export const ARTIFACTS_DIR = path.join(DATA_DIR, 'artifacts');
export const HOSTED_DIR = path.join(DATA_DIR, 'hosted');

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BLOBS_DIR, { recursive: true });
  fs.mkdirSync(SANDBOXES_DIR, { recursive: true });
  fs.mkdirSync(REPOS_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  fs.mkdirSync(HOSTED_DIR, { recursive: true });

  const dbPath = path.join(DATA_DIR, 'uab.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initSchema(db);
  seedDefaultsIfMissing(db);
  db.exec("UPDATE preview_sessions SET status = 'stopped', readiness_status = 'stopped_on_restart' WHERE status != 'stopped'");

  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      theme_preference TEXT NOT NULL DEFAULT 'system',
      experience_mode TEXT NOT NULL DEFAULT 'adaptive',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      reauth_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      owner_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_members (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      preset_role TEXT NOT NULL,
      capabilities_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS config_entries (
      key TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      value_json TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (key, workspace_id)
    );

    CREATE TABLE IF NOT EXISTS config_history (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      value_json TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_connections (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id),
      share_scope TEXT NOT NULL DEFAULT 'personal',
      label TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      adapter_type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      encrypted_secret TEXT NOT NULL,
      secret_iv TEXT NOT NULL,
      secret_tag TEXT NOT NULL,
      secret_hint TEXT NOT NULL,
      status TEXT NOT NULL,
      last_error_category TEXT,
      last_error_message TEXT,
      validation_meta_json TEXT NOT NULL DEFAULT '{}',
      catalog_fetched_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_catalog (
      route_id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES provider_connections(id) ON DELETE CASCADE,
      provider_model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      developer TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      context_length INTEGER,
      input_price_per_m TEXT,
      output_price_per_m TEXT,
      pricing_category TEXT NOT NULL,
      additional_fees_json TEXT NOT NULL DEFAULT '{}',
      capabilities_json TEXT NOT NULL,
      raw_meta_json TEXT NOT NULL DEFAULT '{}',
      observed_latency_ms INTEGER,
      available INTEGER NOT NULL DEFAULT 1,
      fetched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_template INTEGER NOT NULL DEFAULT 0,
      config_version INTEGER NOT NULL DEFAULT 1,
      confirmed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_agents (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role_ids_json TEXT NOT NULL,
      model_route_id TEXT NOT NULL,
      system_prompt_override TEXT NOT NULL DEFAULT '',
      tools_json TEXT NOT NULL,
      workspace_policy TEXT NOT NULL DEFAULT 'isolated_branch',
      cost_hint TEXT NOT NULL DEFAULT '',
      is_coordinator INTEGER NOT NULL DEFAULT 0,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      goal TEXT NOT NULL,
      acceptance_criteria TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'idea',
      repo_url TEXT NOT NULL DEFAULT '',
      default_branch TEXT NOT NULL DEFAULT 'main',
      stack_profile_id TEXT NOT NULL DEFAULT 'node-typescript',
      instructions TEXT NOT NULL DEFAULT '',
      permission_mode TEXT NOT NULL DEFAULT 'bounded_auto',
      budget_json TEXT NOT NULL DEFAULT '{}',
      memory_scope TEXT NOT NULL DEFAULT 'project_persistent',
      preview_config_json TEXT NOT NULL DEFAULT '{}',
      active_revision_id TEXT,
      settings_version INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_secrets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      encrypted_value TEXT NOT NULL,
      iv TEXT NOT NULL,
      tag TEXT NOT NULL,
      hint TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'runtime',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(project_id, name)
    );

    CREATE TABLE IF NOT EXISTS revisions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      parent_revision_id TEXT,
      branch_name TEXT NOT NULL DEFAULT 'main',
      author_type TEXT NOT NULL,
      author_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      content_digest TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS revision_files (
      revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      content_digest TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      is_binary INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (revision_id, path)
    );

    CREATE TABLE IF NOT EXISTS checkpoints (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      includes_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL,
      team_snapshot_json TEXT NOT NULL,
      coordinator_route_id TEXT,
      coordinator_agent_id TEXT,
      mode TEXT NOT NULL DEFAULT 'build',
      permission_mode TEXT NOT NULL DEFAULT 'bounded_auto',
      max_concurrency INTEGER NOT NULL DEFAULT 4,
      budget_json TEXT NOT NULL DEFAULT '{}',
      usage_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'not_requested',
      execution_status TEXT NOT NULL DEFAULT 'not_performed',
      integration_status TEXT NOT NULL DEFAULT 'draft',
      preview_status TEXT NOT NULL DEFAULT 'not_applicable',
      error_category TEXT,
      error_message TEXT,
      cancel_stage TEXT NOT NULL DEFAULT 'none',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      acceptance_criteria TEXT NOT NULL DEFAULT '',
      role_id TEXT NOT NULL,
      assigned_agent_id TEXT NOT NULL,
      branch_name TEXT NOT NULL,
      base_revision_id TEXT,
      output_revision_id TEXT,
      dependencies_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      lease_owner TEXT,
      lease_expires_at TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT NOT NULL,
      context_manifest_json TEXT,
      result_summary TEXT NOT NULL DEFAULT '',
      unresolved_issues_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS run_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      task_id TEXT,
      actor_type TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'chat',
      run_id TEXT,
      model_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS run_sync_messages (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      task_id TEXT,
      from_agent_id TEXT NOT NULL,
      from_agent_name TEXT NOT NULL,
      to_agent_id TEXT,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      artifacts_json TEXT NOT NULL DEFAULT '[]',
      revision_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      revision_id TEXT NOT NULL REFERENCES revisions(id) ON DELETE CASCADE,
      reviewer_agent_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      summary TEXT NOT NULL,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      is_stale INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS findings (
      id TEXT PRIMARY KEY,
      review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      revision_id TEXT NOT NULL,
      severity TEXT NOT NULL,
      file_path TEXT NOT NULL DEFAULT '',
      line_num INTEGER,
      description TEXT NOT NULL,
      resolution_status TEXT NOT NULL DEFAULT 'open',
      resolved_in_revision_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      run_id TEXT,
      task_id TEXT,
      action_type TEXT NOT NULL,
      target_ref TEXT NOT NULL,
      target_digest TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      requested_by TEXT NOT NULL,
      decided_by TEXT,
      rationale TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      created_at TEXT NOT NULL,
      decided_at TEXT
    );

    CREATE TABLE IF NOT EXISTS memory_items (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      project_id TEXT,
      run_id TEXT,
      agent_id TEXT,
      scope TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_ref TEXT NOT NULL DEFAULT '',
      source_revision_id TEXT,
      confidence REAL NOT NULL DEFAULT 1.0,
      verified INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      superseded_by TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sandboxes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      run_id TEXT,
      agent_id TEXT,
      branch_name TEXT NOT NULL,
      runtime_profile_id TEXT NOT NULL,
      workdir TEXT NOT NULL,
      status TEXT NOT NULL,
      pid_group INTEGER,
      limits_json TEXT NOT NULL DEFAULT '{}',
      last_revision_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS command_executions (
      id TEXT PRIMARY KEY,
      sandbox_id TEXT NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      run_id TEXT,
      task_id TEXT,
      revision_id TEXT,
      actor_type TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      command TEXT NOT NULL,
      cwd TEXT NOT NULL,
      status TEXT NOT NULL,
      exit_code INTEGER,
      tests_discovered INTEGER NOT NULL DEFAULT 0,
      tests_passed INTEGER NOT NULL DEFAULT 0,
      tests_failed INTEGER NOT NULL DEFAULT 0,
      output_excerpt TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS preview_sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      run_id TEXT,
      sandbox_id TEXT NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
      revision_id TEXT,
      service_name TEXT NOT NULL,
      target_port INTEGER NOT NULL,
      token_hash TEXT NOT NULL,
      readiness_status TEXT NOT NULL,
      readiness_url TEXT NOT NULL,
      status TEXT NOT NULL,
      created_by TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      correlation_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_telemetry (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      route_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      provider_model_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      connection_label TEXT NOT NULL,
      success INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      error_category TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS arena_batches (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      winner_entry_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS arena_entries (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL REFERENCES arena_batches(id) ON DELETE CASCADE,
      route_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      provider_model_id TEXT NOT NULL,
      model_display_name TEXT NOT NULL,
      connection_label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      revision_id TEXT,
      summary TEXT NOT NULL DEFAULT '',
      diff_count INTEGER NOT NULL DEFAULT 0,
      execution_status TEXT NOT NULL DEFAULT 'not_performed',
      tests_discovered INTEGER NOT NULL DEFAULT 0,
      tests_passed INTEGER NOT NULL DEFAULT 0,
      tests_failed INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS mcp_servers (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      transport TEXT NOT NULL DEFAULT 'streamable_http',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      last_checked_at TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deployments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      revision_id TEXT,
      target TEXT NOT NULL DEFAULT 'hosted_snapshot',
      status TEXT NOT NULL DEFAULT 'building',
      hosted_url TEXT,
      webhook_url TEXT,
      build_command TEXT,
      build_log TEXT NOT NULL DEFAULT '',
      audit_issues_json TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS workspace_chats (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      model_route_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_chat_messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES workspace_chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      model_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_invites (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      preset_role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      invited_by TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_verifier TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saas_connectors (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      account_label TEXT NOT NULL,
      external_account_id TEXT,
      scope TEXT NOT NULL DEFAULT '',
      encrypted_access_token TEXT NOT NULL,
      access_iv TEXT NOT NULL,
      access_tag TEXT NOT NULL,
      encrypted_refresh_token TEXT,
      refresh_iv TEXT,
      refresh_tag TEXT,
      meta_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active',
      connected_by TEXT NOT NULL,
      connected_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(workspace_id, provider)
    );

    CREATE TABLE IF NOT EXISTS project_db_connections (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      engine TEXT NOT NULL,
      sanitized_label TEXT NOT NULL,
      encrypted_url TEXT NOT NULL,
      url_iv TEXT NOT NULL,
      url_tag TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      cron_expr TEXT NOT NULL,
      action_type TEXT NOT NULL,
      action_config_json TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      webhook_secret_hash TEXT NOT NULL,
      trigger_hint TEXT NOT NULL,
      last_run_at TEXT,
      next_run_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'never',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_job_runs (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES project_jobs(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      trigger_source TEXT NOT NULL DEFAULT 'schedule',
      status TEXT NOT NULL,
      exit_code INTEGER,
      http_status INTEGER,
      output_excerpt TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS workspace_templates (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL,
      category TEXT NOT NULL,
      stack_profile_id TEXT NOT NULL DEFAULT 'web_node_ts',
      features_json TEXT NOT NULL,
      files_json TEXT NOT NULL,
      source_project_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bridge_workers (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      hostname TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL DEFAULT '',
      adapters_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'online',
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bridge_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      worker_id TEXT REFERENCES bridge_workers(id) ON DELETE SET NULL,
      adapter_id TEXT NOT NULL,
      lane_label TEXT NOT NULL,
      branch_name TEXT NOT NULL DEFAULT '',
      prompt TEXT NOT NULL,
      context_summary TEXT NOT NULL DEFAULT '',
      model_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      output_text TEXT NOT NULL DEFAULT '',
      error_message TEXT,
      changed_files_json TEXT NOT NULL DEFAULT '[]',
      parent_job_id TEXT,
      created_by TEXT NOT NULL,
      claimed_at TEXT,
      finished_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_run_events_run_seq ON run_events(run_id, seq);
    CREATE INDEX IF NOT EXISTS idx_run_sync_run ON run_sync_messages(run_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_run ON tasks(run_id);
    CREATE INDEX IF NOT EXISTS idx_memory_scope ON memory_items(workspace_id, project_id, scope);
    CREATE INDEX IF NOT EXISTS idx_audit_ws ON audit_logs(workspace_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_model_telemetry_ws ON model_telemetry(workspace_id, route_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_arena_batches_proj ON arena_batches(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_mcp_ws ON mcp_servers(workspace_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_deployments_proj ON deployments(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_workspace_chats_ws ON workspace_chats(workspace_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_workspace_chat_msgs_chat ON workspace_chat_messages(chat_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws ON workspace_invites(workspace_id, email);
    CREATE INDEX IF NOT EXISTS idx_saas_connectors_ws ON saas_connectors(workspace_id, provider);
    CREATE INDEX IF NOT EXISTS idx_proj_db_conn_proj ON project_db_connections(project_id);
    CREATE INDEX IF NOT EXISTS idx_project_jobs_due ON project_jobs(enabled, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_project_job_runs_job ON project_job_runs(job_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_workspace_templates_ws ON workspace_templates(workspace_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_bridge_workers_ws ON bridge_workers(workspace_id, last_seen_at);
    CREATE INDEX IF NOT EXISTS idx_bridge_jobs_ws_status ON bridge_jobs(workspace_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_bridge_jobs_proj ON bridge_jobs(project_id, created_at);
  `);

  const mcpCols = db.prepare('PRAGMA table_info(mcp_servers)').all() as Array<{ name: string }>;
  const mcpColSet = new Set(mcpCols.map((c) => c.name));
  if (!mcpColSet.has('tools_json')) {
    db.exec("ALTER TABLE mcp_servers ADD COLUMN tools_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!mcpColSet.has('last_error')) {
    db.exec('ALTER TABLE mcp_servers ADD COLUMN last_error TEXT;');
  }

  const projectCols = db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
  const projectColSet = new Set(projectCols.map((c) => c.name));
  if (!projectColSet.has('custom_domain')) {
    db.exec('ALTER TABLE projects ADD COLUMN custom_domain TEXT;');
  }
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_custom_domain ON projects(custom_domain) WHERE custom_domain IS NOT NULL AND custom_domain != '';"
  );

  const sbxCols = db.prepare('PRAGMA table_info(sandboxes)').all() as Array<{ name: string }>;
  const sbxColSet = new Set(sbxCols.map((c) => c.name));
  if (!sbxColSet.has('user_takeover')) {
    db.exec('ALTER TABLE sandboxes ADD COLUMN user_takeover INTEGER NOT NULL DEFAULT 0;');
  }
  if (!sbxColSet.has('user_takeover_by')) {
    db.exec('ALTER TABLE sandboxes ADD COLUMN user_takeover_by TEXT;');
  }
  if (!sbxColSet.has('user_takeover_at')) {
    db.exec('ALTER TABLE sandboxes ADD COLUMN user_takeover_at TEXT;');
  }

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const userColSet = new Set(userCols.map((c) => c.name));
  if (!userColSet.has('access_key_hash')) {
    db.exec('ALTER TABLE users ADD COLUMN access_key_hash TEXT;');
  }
  if (!userColSet.has('experience_mode')) {
    db.exec("ALTER TABLE users ADD COLUMN experience_mode TEXT NOT NULL DEFAULT 'adaptive';");
  }
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_access_key_hash ON users(access_key_hash) WHERE access_key_hash IS NOT NULL AND access_key_hash != '';"
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_oauth_states (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_verifier TEXT,
      poll_hash TEXT,
      completed_json TEXT,
      consumed_at TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  const oauthStateCols = db.prepare('PRAGMA table_info(auth_oauth_states)').all() as Array<{ name: string }>;
  const oauthStateColSet = new Set(oauthStateCols.map((c) => c.name));
  if (!oauthStateColSet.has('poll_hash')) {
    db.exec('ALTER TABLE auth_oauth_states ADD COLUMN poll_hash TEXT;');
  }
  if (!oauthStateColSet.has('completed_json')) {
    db.exec('ALTER TABLE auth_oauth_states ADD COLUMN completed_json TEXT;');
  }
  if (!oauthStateColSet.has('consumed_at')) {
    db.exec('ALTER TABLE auth_oauth_states ADD COLUMN consumed_at TEXT;');
  }
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_auth_oauth_states_poll_hash ON auth_oauth_states(poll_hash) WHERE poll_hash IS NOT NULL;"
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS email_login_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_login_codes_user ON email_login_codes(user_id);

    CREATE TABLE IF NOT EXISTS canvas_boards (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      viewport_json TEXT NOT NULL DEFAULT '{"x":40,"y":40,"zoom":1}',
      focus_node_id TEXT,
      memory_markdown TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS canvas_nodes (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      adapter_id TEXT NOT NULL,
      title TEXT NOT NULL,
      branch_name TEXT NOT NULL DEFAULT '',
      model_name TEXT NOT NULL DEFAULT '',
      pos_x REAL NOT NULL DEFAULT 80,
      pos_y REAL NOT NULL DEFAULT 80,
      width REAL NOT NULL DEFAULT 340,
      height REAL NOT NULL DEFAULT 270,
      system_notes TEXT NOT NULL DEFAULT '',
      session_ref TEXT NOT NULL DEFAULT '',
      auto_forward_enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'idle',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS canvas_edges (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      source_node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
      target_node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
      prompt_template TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(board_id, source_node_id, target_node_id)
    );

    CREATE TABLE IF NOT EXISTS canvas_turns (
      id TEXT PRIMARY KEY,
      node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
      board_id TEXT NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      turn_index INTEGER NOT NULL,
      prompt TEXT NOT NULL,
      output_text TEXT NOT NULL DEFAULT '',
      changed_files_json TEXT NOT NULL DEFAULT '[]',
      diff_text TEXT NOT NULL DEFAULT '',
      checkpoint_ref TEXT,
      job_id TEXT,
      flow_depth INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'queued',
      error_message TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS canvas_schedules (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES canvas_boards(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'once',
      cron_expr TEXT NOT NULL DEFAULT '',
      run_at TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'scheduled',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_canvas_boards_ws ON canvas_boards(workspace_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_canvas_nodes_board ON canvas_nodes(board_id);
    CREATE INDEX IF NOT EXISTS idx_canvas_edges_board ON canvas_edges(board_id);
    CREATE INDEX IF NOT EXISTS idx_canvas_turns_node ON canvas_turns(node_id, turn_index);
    CREATE INDEX IF NOT EXISTS idx_canvas_schedules_due ON canvas_schedules(enabled, next_run_at);
  `);

  const bjCols = db.prepare('PRAGMA table_info(bridge_jobs)').all() as Array<{ name: string }>;
  const bjColSet = new Set(bjCols.map((c) => c.name));
  if (!bjColSet.has('node_id')) {
    db.exec('ALTER TABLE bridge_jobs ADD COLUMN node_id TEXT;');
  }
  if (!bjColSet.has('turn_id')) {
    db.exec('ALTER TABLE bridge_jobs ADD COLUMN turn_id TEXT;');
  }
  if (!bjColSet.has('board_id')) {
    db.exec('ALTER TABLE bridge_jobs ADD COLUMN board_id TEXT;');
  }
  if (!bjColSet.has('job_kind')) {
    db.exec("ALTER TABLE bridge_jobs ADD COLUMN job_kind TEXT NOT NULL DEFAULT 'run';");
  }
  if (!bjColSet.has('checkpoint_ref')) {
    db.exec('ALTER TABLE bridge_jobs ADD COLUMN checkpoint_ref TEXT;');
  }
  if (!bjColSet.has('diff_text')) {
    db.exec("ALTER TABLE bridge_jobs ADD COLUMN diff_text TEXT NOT NULL DEFAULT '';");
  }
  if (!bjColSet.has('flow_depth')) {
    db.exec('ALTER TABLE bridge_jobs ADD COLUMN flow_depth INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bjColSet.has('session_ref')) {
    db.exec("ALTER TABLE bridge_jobs ADD COLUMN session_ref TEXT NOT NULL DEFAULT '';");
  }
}

let cachedDefaults: Record<string, unknown> | null = null;

export function loadDefaultPlatformConfig(): Record<string, unknown> {
  if (cachedDefaults) return cachedDefaults;
  const configPath = path.resolve(process.cwd(), 'config/platform.defaults.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  cachedDefaults = JSON.parse(raw) as Record<string, unknown>;
  return cachedDefaults;
}

function seedDefaultsIfMissing(db: DatabaseSync): void {
  const defaults = loadDefaultPlatformConfig();
  const now = new Date().toISOString();
  const upsertSystem = db.prepare(`
    INSERT INTO config_entries (key, workspace_id, value_json, version, updated_by, updated_at)
    VALUES (?, 'global', ?, 1, 'system_seed', ?)
    ON CONFLICT(key, workspace_id) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = excluded.updated_at
    WHERE config_entries.updated_by = 'system_seed'
  `);
  for (const [key, val] of Object.entries(defaults)) {
    if (key === 'version') continue;
    upsertSystem.run(key, JSON.stringify(val), now);
  }
}

export function getConfigSection<T>(key: string, workspaceId = 'global'): T {
  const db = getDb();
  const wsRow = db
    .prepare('SELECT value_json FROM config_entries WHERE key = ? AND workspace_id = ?')
    .get(key, workspaceId) as { value_json: string } | undefined;
  if (wsRow) return JSON.parse(wsRow.value_json) as T;

  const globalRow = db
    .prepare("SELECT value_json FROM config_entries WHERE key = ? AND workspace_id = 'global'")
    .get(key) as { value_json: string } | undefined;
  if (globalRow) return JSON.parse(globalRow.value_json) as T;

  const defaults = loadDefaultPlatformConfig();
  return defaults[key] as T;
}

export function getAllConfigSections(workspaceId = 'global'): Record<string, { value: unknown; version: number; updatedBy: string; updatedAt: string }> {
  const db = getDb();
  const defaults = loadDefaultPlatformConfig();
  const result: Record<string, { value: unknown; version: number; updatedBy: string; updatedAt: string }> = {};
  for (const key of Object.keys(defaults)) {
    if (key === 'version') continue;
    const row =
      (db
        .prepare('SELECT value_json, version, updated_by, updated_at FROM config_entries WHERE key = ? AND workspace_id = ?')
        .get(key, workspaceId) as { value_json: string; version: number; updated_by: string; updated_at: string } | undefined) ??
      (db
        .prepare("SELECT value_json, version, updated_by, updated_at FROM config_entries WHERE key = ? AND workspace_id = 'global'")
        .get(key) as { value_json: string; version: number; updated_by: string; updated_at: string } | undefined);
    if (row) {
      result[key] = {
        value: JSON.parse(row.value_json),
        version: row.version,
        updatedBy: row.updated_by,
        updatedAt: row.updated_at,
      };
    } else {
      result[key] = {
        value: defaults[key],
        version: 1,
        updatedBy: 'default',
        updatedAt: new Date().toISOString(),
      };
    }
  }
  return result;
}

export function updateConfigSection(
  key: string,
  workspaceId: string,
  value: unknown,
  actorId: string
): { version: number; updatedAt: string } {
  const db = getDb();
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT version FROM config_entries WHERE key = ? AND workspace_id = ?')
    .get(key, workspaceId) as { version: number } | undefined;
  const nextVersion = (existing?.version ?? 0) + 1;
  const serialized = JSON.stringify(value);

  db.prepare(`
    INSERT INTO config_entries (key, workspace_id, value_json, version, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key, workspace_id) DO UPDATE SET
      value_json = excluded.value_json,
      version = excluded.version,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(key, workspaceId, serialized, nextVersion, actorId, now);

  db.prepare(`
    INSERT INTO config_history (id, key, workspace_id, value_json, version, updated_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(newId('cfg'), key, workspaceId, serialized, nextVersion, actorId, now);

  return { version: nextVersion, updatedAt: now };
}

export function resetConfigSection(key: string, workspaceId: string, actorId: string): { version: number; value: unknown } {
  const defaults = loadDefaultPlatformConfig();
  if (!(key in defaults)) {
    throw new Error(`Unknown configuration section: ${key}`);
  }
  const value = defaults[key];
  const { version } = updateConfigSection(key, workspaceId, value, actorId);
  return { version, value };
}

export function recordAudit(params: {
  workspaceId: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  correlationId?: string;
}): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO audit_logs (id, workspace_id, actor_id, action, target_type, target_id, metadata_json, correlation_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId('aud'),
    params.workspaceId,
    params.actorId,
    params.action,
    params.targetType,
    params.targetId,
    JSON.stringify(params.metadata ?? {}),
    params.correlationId ?? newId('cor'),
    new Date().toISOString()
  );
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getProjectSecretsMap(projectId: string): Record<string, string> {
  const db = getDb();
  const rows = db
    .prepare('SELECT name, encrypted_value, iv, tag FROM project_secrets WHERE project_id = ?')
    .all(projectId) as Array<{ name: string; encrypted_value: string; iv: string; tag: string }>;
  const out: Record<string, string> = {};
  for (const row of rows) {
    try {
      out[row.name] = decryptSecret(row.encrypted_value, row.iv, row.tag);
    } catch {
      // Ignore unreadable secret under rotated key
    }
  }
  return out;
}

export function upsertProjectSecret(params: {
  projectId: string;
  name: string;
  value: string;
  userId: string;
  scope?: string;
}): { id: string; name: string; hint: string } {
  const db = getDb();
  const cleanName = params.name.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  const enc = encryptSecret(params.value);
  const id = newId('psec');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO project_secrets (id, project_id, name, encrypted_value, iv, tag, hint, scope, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id, name) DO UPDATE SET
      encrypted_value = excluded.encrypted_value,
      iv = excluded.iv,
      tag = excluded.tag,
      hint = excluded.hint
  `).run(id, params.projectId, cleanName, enc.ciphertext, enc.iv, enc.tag, enc.hint, params.scope || 'runtime', params.userId, now);
  return { id, name: cleanName, hint: enc.hint };
}

