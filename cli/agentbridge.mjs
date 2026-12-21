#!/usr/bin/env node
/**
 * Universal Agent Bridge CLI & MCP stdio bridge (zero dependencies).
 *
 * Environment variables:
 *   AGENTBRIDGE_URL        Base URL of your Universal Agent Bridge server (e.g. https://your-host)
 *   AGENTBRIDGE_TOKEN      Personal Access Key (rly_...) or session Bearer token
 *   AGENTBRIDGE_WORKSPACE  Optional workspace ID header (x-workspace-id)
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const MODELS_DIR = path.join(os.homedir(), '.agentbridge', 'models');
const ALL_ADAPTERS = ['claude_code', 'openai_codex', 'gemini_cli', 'llama_cpp', 'ollama'];

function readConfig(args) {
  const getFlag = (name) => {
    const idx = args.indexOf(name);
    if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
    return undefined;
  };
  const baseUrl = String(getFlag('--url') || process.env.AGENTBRIDGE_URL || '').trim().replace(/\/+$/, '');
  const token = String(getFlag('--token') || process.env.AGENTBRIDGE_TOKEN || '').trim();
  const workspaceId = String(getFlag('--workspace') || process.env.AGENTBRIDGE_WORKSPACE || '').trim();
  return { baseUrl, token, workspaceId };
}

function printHelp() {
  process.stdout.write(`Universal Agent Bridge CLI, Local Multi-Agent Bridge & llama.cpp Launcher

Usage:
  node cli/agentbridge.mjs <command> [options]

Commands:
  help                               Show this help text
  status                             Show authenticated user, workspace, and System AI status
  bridge [options]                   Connect local Claude Code, Codex, Gemini CLI, llama.cpp & Ollama to the Canvas
    --adapters a,b,c                 Comma list (default: auto-detected from installed CLIs & local servers)
    --cwd <dir>                      Project directory to execute jobs in (default: current directory)
    --worktree                       Isolate each CLI agent job in its own git worktree & branch
    --concurrency <1-6>              Max parallel agent jobs on this worker (default: 3)
    --llama-url <url>                Local llama-server OpenAI URL (default: http://127.0.0.1:8080/v1)
    --ollama-url <url>               Local Ollama OpenAI URL (default: http://127.0.0.1:11434/v1)
    --name <label>                   Display label for this workstation worker
    --interval <ms>                  Poll interval in ms (default: 3000)
  llama [options]                    Download (from Hugging Face) & launch local llama-server with a GGUF model
    --repo <owner/repo>              Hugging Face GGUF repository ID
    --file <filename.gguf>           Specific .gguf file to download from the repo
    --model-path <local.gguf>        Run an already downloaded local .gguf file
    --port <8080>                    Loopback port for llama-server (default: 8080)
    --ctx <8192>                     Context window tokens (default: 8192)
    --ngl <auto|0|99>                GPU layers offload value (default: auto)
  llama-list                         List downloaded .gguf models in ~/.agentbridge/models
  projects list [--query TEXT]       List workspace projects
  projects get <projectId>           Get project metadata, files, and recent runs
  projects create --name N --goal G  Create a new project
  projects read <projectId> <path>   Read a UTF-8 file from the active revision
  runs list [--project ID]           List recent orchestration runs
  runs get <runId>                   Inspect a run, its tasks, and recent events
  memory list [--query TEXT]         List workspace/project memories
  memory add --title T --content C   Store a durable memory entry
  models list                        List available AI model routes
  teams list                         List configured agent teams
  approvals list [--status pending]  List approval requests
  mcp info                           Show MCP endpoint discovery metadata
  mcp tools                          List authorized MCP tools
  mcp call <toolName> [jsonArgs]     Invoke an MCP tool directly
  mcp-stdio                          Run newline-delimited JSON-RPC 2.0 MCP stdio bridge

Global flags (override env vars):
  --url <https://host>               Overrides AGENTBRIDGE_URL
  --token <rly_...>                  Overrides AGENTBRIDGE_TOKEN
  --workspace <workspaceId>          Overrides AGENTBRIDGE_WORKSPACE
  --json                             Output raw JSON (default for structured output)

Examples:
  AGENTBRIDGE_URL="http://localhost:3000" AGENTBRIDGE_TOKEN="rly_..." node cli/agentbridge.mjs bridge --worktree
  node cli/agentbridge.mjs llama --repo "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF" --file "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf"
  node cli/agentbridge.mjs llama-list
  AGENTBRIDGE_URL="http://localhost:3000" AGENTBRIDGE_TOKEN="rly_..." node cli/agentbridge.mjs mcp-stdio
`);
}

function requireConfig(cfg) {
  if (!cfg.baseUrl) {
    throw new Error('Missing server URL. Set AGENTBRIDGE_URL or pass --url <https://host>.');
  }
  let parsed;
  try {
    parsed = new URL(cfg.baseUrl);
  } catch {
    throw new Error(`Invalid AGENTBRIDGE_URL: ${cfg.baseUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('AGENTBRIDGE_URL must start with http:// or https://');
  }
  if (!cfg.token) {
    throw new Error('Missing auth token. Set AGENTBRIDGE_TOKEN (your rly_... Personal Access Key) or pass --token.');
  }
}

async function callMcpEndpoint(cfg, payload) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${cfg.token}`,
  };
  if (cfg.workspaceId) headers['x-workspace-id'] = cfg.workspaceId;

  const res = await fetch(`${cfg.baseUrl}/api/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (res.status === 202) {
    return { status: 202, body: null };
  }

  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Server returned HTTP ${res.status} with non-JSON body: ${text.slice(0, 200)}`);
  }

  if (!res.ok) {
    const msg = parsed?.error?.message || parsed?.error || `HTTP ${res.status}`;
    throw new Error(String(msg));
  }
  return { status: res.status, body: parsed };
}

async function invokeTool(cfg, name, argsObj = {}) {
  const { body } = await callMcpEndpoint(cfg, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: argsObj },
  });
  if (body?.error) {
    throw new Error(body.error.message || `MCP error ${body.error.code}`);
  }
  const text = body?.result?.content?.[0]?.text ?? '';
  if (body?.result?.isError) {
    throw new Error(text || `Tool "${name}" failed.`);
  }
  return text;
}

function getFlagValue(args, flag) {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function stripGlobalFlags(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--url' || args[i] === '--token' || args[i] === '--workspace') {
      i += 1;
      continue;
    }
    if (args[i] === '--json') continue;
    out.push(args[i]);
  }
  return out;
}

async function runStdioBridge(cfg) {
  requireConfig(cfg);
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
    terminal: false,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON.' } })}\n`
      );
      continue;
    }

    try {
      const { status, body } = await callMcpEndpoint(cfg, msg);
      if (status !== 202 && body !== null && body !== undefined) {
        process.stdout.write(`${JSON.stringify(body)}\n`);
      }
    } catch (err) {
      const errId = msg && typeof msg === 'object' && 'id' in msg ? msg.id : null;
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: errId,
          error: { code: -32603, message: err instanceof Error ? err.message : 'Upstream MCP request failed.' },
        })}\n`
      );
    }
  }
}

async function callApiJson(cfg, apiPath, options = {}) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${cfg.token}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
  };
  if (cfg.workspaceId) headers['x-workspace-id'] = cfg.workspaceId;
  const res = await fetch(`${cfg.baseUrl}${apiPath}`, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Server returned HTTP ${res.status} with non-JSON body: ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(String(parsed?.error || `HTTP ${res.status}`));
  }
  return parsed;
}

function commandExists(bin) {
  const check = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(check, [bin], { stdio: 'ignore', shell: false });
  return res.status === 0;
}

async function probeOpenAiEndpoint(baseUrl) {
  try {
    const clean = String(baseUrl || '').replace(/\/+$/, '');
    const v1 = clean.endsWith('/v1') ? clean : `${clean}/v1`;
    const res = await fetch(`${v1}/models`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function detectLocalAdapters(llamaUrl, ollamaUrl) {
  const detected = [];
  if (commandExists('claude')) detected.push('claude_code');
  if (commandExists('codex')) detected.push('openai_codex');
  if (commandExists('gemini')) detected.push('gemini_cli');
  if (await probeOpenAiEndpoint(llamaUrl)) detected.push('llama_cpp');
  if (await probeOpenAiEndpoint(ollamaUrl)) detected.push('ollama');
  return detected;
}

function sanitizeBranch(raw) {
  return String(raw || 'agent/task')
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[-/]+|[-/]+$/g, '')
    .slice(0, 64) || 'agent/task';
}

function listChangedFiles(cwd) {
  const res = spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8', shell: false });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.slice(2).trim())
    .slice(0, 80);
}

function captureGitDiff(cwd, maxChars = 6000) {
  const statRes = spawnSync('git', ['diff', 'HEAD', '--stat'], {
    cwd,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 1024 * 1024,
  });
  const diffRes = spawnSync('git', ['diff', 'HEAD'], {
    cwd,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 2 * 1024 * 1024,
  });
  if (statRes.status !== 0 && diffRes.status !== 0) return '';
  const stat = String(statRes.stdout || '').trim();
  const patch = String(diffRes.stdout || '').trim();
  if (!stat && !patch) return '';
  const combined = [stat, patch].filter(Boolean).join('\n\n');
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, maxChars)}\n... [diff truncated at ${maxChars} chars]`;
}

function isCancelledTransitionError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return /transition from "cancelled"/i.test(msg);
}

function parseConcurrency(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 3;
  return Math.max(1, Math.min(6, Math.floor(num)));
}

function killChildProcess(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }
  const killTimer = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        // Process already exited.
      }
    }
  }, 2000);
  if (typeof killTimer.unref === 'function') killTimer.unref();
  child.once('close', () => clearTimeout(killTimer));
}

function buildCliInvocation(adapterId, promptText, modelName) {
  const model = String(modelName || '').trim();
  if (adapterId === 'claude_code') {
    const args = ['-p', promptText];
    if (model) args.push('--model', model);
    return { bin: 'claude', args };
  }
  if (adapterId === 'openai_codex') {
    const args = ['exec', promptText];
    if (model) args.push('--model', model);
    return { bin: 'codex', args };
  }
  if (adapterId === 'gemini_cli') {
    const args = ['-p', promptText];
    if (model) args.push('-m', model);
    return { bin: 'gemini', args };
  }
  return null;
}

function buildFullJobPrompt(job) {
  const ctx = String(job.contextSummary || '').trim();
  const prompt = String(job.prompt || '').trim();
  if (!ctx) return prompt;
  return `Shared handoff context from another agent lane:\n---\n${ctx.slice(0, 8000)}\n---\n\nTask:\n${prompt}`;
}

function getWorktreeDirForJob(baseCwd, job) {
  const wtRoot = path.resolve(baseCwd, '.agentbridge-worktrees');
  const rawKey = job.nodeId || job.id;
  const safeKey = String(rawKey).replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeKey) {
    throw new Error('Invalid worktree key rejected.');
  }
  const wtDir = path.resolve(wtRoot, safeKey);
  if (!wtDir.startsWith(wtRoot + path.sep)) {
    throw new Error('Unsafe worktree path rejected.');
  }
  return { wtRoot, wtDir, safeKey };
}

function getGitHeadSha(cwd) {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', shell: false });
  const sha = res.status === 0 ? String(res.stdout || '').trim() : '';
  return /^[0-9a-f]{40}$/i.test(sha) ? sha.toLowerCase() : null;
}

function commitWorktreeSnapshot(wtDir, message) {
  const statusRes = spawnSync('git', ['status', '--porcelain'], { cwd: wtDir, encoding: 'utf8', shell: false });
  if (statusRes.status !== 0) return getGitHeadSha(wtDir);
  if (String(statusRes.stdout || '').trim()) {
    spawnSync('git', ['add', '-A'], { cwd: wtDir, encoding: 'utf8', shell: false });
    spawnSync(
      'git',
      [
        '-c', 'user.name=Agent Bridge',
        '-c', 'user.email=agentbridge@local',
        'commit', '-m', message, '--no-verify',
      ],
      { cwd: wtDir, encoding: 'utf8', shell: false }
    );
  }
  return getGitHeadSha(wtDir);
}

function isValidCheckpointSha(sha) {
  return typeof sha === 'string' && /^[0-9a-f]{40}$/i.test(sha.trim());
}

function prepareWorktree(baseCwd, job) {
  const { wtRoot, wtDir, safeKey } = getWorktreeDirForJob(baseCwd, job);
  fs.mkdirSync(wtRoot, { recursive: true });
  // Reuse persistent worktree directory across multi-turn sessions on the same canvas node
  if (job.nodeId && fs.existsSync(path.join(wtDir, '.git'))) {
    return wtDir;
  }
  const branch = sanitizeBranch(job.branchName || `agent/${safeKey}`);
  const addRes = spawnSync('git', ['worktree', 'add', '-B', branch, wtDir, 'HEAD'], {
    cwd: baseCwd,
    encoding: 'utf8',
    shell: false,
  });
  if (addRes.status !== 0) {
    throw new Error(addRes.stderr?.trim() || 'git worktree add failed');
  }
  return wtDir;
}

async function runRevertCheckpointJob({ cfg, workerId, job, cwd, useWorktree }) {
  if (!useWorktree) {
    throw new Error('Checkpoint undo requires --worktree isolation; refusing to reset shared working directory.');
  }
  if (!isValidCheckpointSha(job.checkpointRef)) {
    throw new Error('Invalid or missing 40-char checkpoint commit SHA.');
  }
  const { wtRoot, wtDir } = getWorktreeDirForJob(cwd, job);
  if (!wtDir.startsWith(wtRoot + path.sep) || !fs.existsSync(path.join(wtDir, '.git'))) {
    throw new Error('Isolated worktree for this agent node was not found.');
  }
  const sha = job.checkpointRef.trim().toLowerCase();
  const resetRes = spawnSync('git', ['reset', '--hard', sha], { cwd: wtDir, encoding: 'utf8', shell: false });
  if (resetRes.status !== 0) {
    throw new Error(resetRes.stderr?.trim() || `git reset --hard ${sha} failed`);
  }
  spawnSync('git', ['clean', '-fd'], { cwd: wtDir, encoding: 'utf8', shell: false });
  await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
    method: 'POST',
    body: {
      workerId,
      status: 'completed',
      outputText: `Reverted isolated worktree ${wtDir} to checkpoint ${sha}.`,
    },
  });
}

async function runLocalLlmJob(cfg, workerId, job, baseUrl, controller, isAborted) {
  const clean = String(baseUrl || '').replace(/\/+$/, '');
  const v1 = clean.endsWith('/v1') ? clean : `${clean}/v1`;
  const fullPrompt = buildFullJobPrompt(job);
  try {
    await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
      method: 'POST',
      body: { workerId, status: 'running', outputAppend: `Sending task to ${v1}...\n` },
    });
  } catch (err) {
    if (isCancelledTransitionError(err)) return;
    throw err;
  }
  if (isAborted()) return;
  const res = await fetch(`${v1}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: controller.signal,
    body: JSON.stringify({
      ...(job.modelName ? { model: job.modelName } : {}),
      messages: [{ role: 'user', content: fullPrompt }],
      temperature: 0.3,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Local server HTTP ${res.status}`);
  }
  if (isAborted()) return;
  const reply = String(data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || '').trim();
  await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
    method: 'POST',
    body: {
      workerId,
      status: 'completed',
      outputText: reply || '(Empty response from local model)',
    },
  });
}

async function runCliJob({ cfg, workerId, job, cwd, useWorktree, registerAbort }) {
  const invocation = buildCliInvocation(job.adapterId, buildFullJobPrompt(job), job.modelName);
  if (!invocation) throw new Error(`Unsupported adapter: ${job.adapterId}`);

  let execCwd = cwd;
  let usingIsolatedWorktree = false;
  let preCheckpointSha = null;
  let startPrefix = '';
  if (useWorktree) {
    try {
      execCwd = prepareWorktree(cwd, job);
      usingIsolatedWorktree = true;
      preCheckpointSha = commitWorktreeSnapshot(execCwd, `agentbridge pre-turn checkpoint ${job.id}`);
    } catch (wtErr) {
      const reason = wtErr instanceof Error ? wtErr.message : String(wtErr);
      const warning = `[WARNING] Worktree isolation failed (${reason}); running in shared cwd ${cwd}\n`;
      process.stderr.write(`[${job.id}] ${warning}`);
      startPrefix += warning;
    }
  }
  startPrefix += `Running ${invocation.bin} in ${execCwd}...\n`;

  let aborted = false;
  let child = null;
  let flushTimer = null;
  let buffered = '';
  let updateQueue = Promise.resolve();

  const abort = (reason) => {
    if (aborted) return;
    aborted = true;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    process.stdout.write(`[${job.id}] Aborting ${invocation.bin} (${reason})\n`);
    if (child) killChildProcess(child);
  };
  registerAbort(abort);

  const enqueueUpdate = (body, ignoreErrors = true) => {
    updateQueue = updateQueue.then(async () => {
      if (aborted) return;
      try {
        await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
          method: 'POST',
          body,
        });
      } catch (err) {
        if (isCancelledTransitionError(err)) {
          abort('cancelled remotely');
          return;
        }
        if (!ignoreErrors) throw err;
        process.stderr.write(
          `[${job.id}] Progress update failed: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
    });
    return updateQueue;
  };

  try {
    await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
      method: 'POST',
      body: { workerId, status: 'running', outputAppend: startPrefix },
    });
  } catch (err) {
    if (isCancelledTransitionError(err)) {
      abort('cancelled remotely');
      return;
    }
    throw err;
  }

  if (aborted) return;

  await new Promise((resolve) => {
    child = spawn(invocation.bin, invocation.args, { cwd: execCwd, shell: false });

    const flush = () => {
      if (aborted || !buffered) return;
      const chunk = buffered;
      buffered = '';
      void enqueueUpdate({ workerId, status: 'running', outputAppend: chunk }, true);
    };

    const onData = (buf) => {
      if (aborted) return;
      buffered += buf.toString('utf8');
      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          flush();
        }, 900);
      }
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    child.on('error', async (err) => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      const tail = buffered;
      buffered = '';
      await updateQueue;
      if (!aborted) {
        await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
          method: 'POST',
          body: {
            workerId,
            status: 'failed',
            ...(tail ? { outputAppend: tail } : {}),
            errorMessage: err.message,
          },
        }).catch(() => {});
      }
      resolve();
    });

    child.on('close', async (code, signal) => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      const tail = buffered;
      buffered = '';
      await updateQueue;
      if (aborted) {
        process.stdout.write(`[${job.id}] Stopped (signal: ${signal || 'none'}, code: ${code})\n`);
        resolve();
        return;
      }
      const changedFiles = listChangedFiles(execCwd);
      const diffText = captureGitDiff(execCwd);
      if (usingIsolatedWorktree && code === 0) {
        commitWorktreeSnapshot(execCwd, `agentbridge turn ${job.turnId || job.id}`);
      }
      const finalAppend = [
        tail,
        diffText ? `\n--- git diff ---\n${diffText}\n` : '',
      ].join('');
      await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
        method: 'POST',
        body: {
          workerId,
          status: code === 0 ? 'completed' : 'failed',
          changedFiles,
          ...(diffText ? { diffText } : {}),
          ...(preCheckpointSha ? { checkpointRef: preCheckpointSha } : {}),
          ...(job.sessionRef ? { sessionRef: job.sessionRef } : {}),
          ...(finalAppend ? { outputAppend: finalAppend } : {}),
          ...(code === 0 ? {} : { errorMessage: `${invocation.bin} exited with code ${code}` }),
        },
      }).catch((err) => {
        if (!isCancelledTransitionError(err)) {
          process.stderr.write(
            `[${job.id}] Final update failed: ${err instanceof Error ? err.message : String(err)}\n`
          );
        }
      });
      process.stdout.write(`[${job.id}] Finished with code ${code}\n`);
      resolve();
    });
  });
}

async function runBridgeDaemon(cfg, args) {
  requireConfig(cfg);
  const cwd = path.resolve(getFlagValue(args, '--cwd') || process.cwd());
  const useWorktree = args.includes('--worktree');
  const concurrency = parseConcurrency(getFlagValue(args, '--concurrency'));
  const llamaUrl = getFlagValue(args, '--llama-url') || 'http://127.0.0.1:8080/v1';
  const ollamaUrl = getFlagValue(args, '--ollama-url') || 'http://127.0.0.1:11434/v1';
  const workerName = getFlagValue(args, '--name') || os.hostname() || 'Local Workstation';
  const intervalMs = Math.max(1500, Number(getFlagValue(args, '--interval')) || 3000);
  const explicitAdapters = getFlagValue(args, '--adapters');

  let adapters = explicitAdapters
    ? explicitAdapters.split(',').map((s) => s.trim()).filter((s) => ALL_ADAPTERS.includes(s))
    : await detectLocalAdapters(llamaUrl, ollamaUrl);

  if (adapters.length === 0) {
    process.stdout.write(
      'No local CLIs (claude, codex, gemini) or running llama-server/ollama endpoints were auto-detected.\n' +
        'Continuing to register worker; pass --adapters claude_code,openai_codex,llama_cpp to override.\n'
    );
  }

  let workerId;
  let shuttingDown = false;
  const activeJobs = new Map();

  const abortAllJobs = (reason) => {
    for (const entry of activeJobs.values()) {
      entry.abort(reason);
    }
  };

  const onShutdownSignal = (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write(`\nReceived ${sig}; stopping ${activeJobs.size} active job(s)...\n`);
    abortAllJobs(sig);
    setTimeout(() => process.exit(0), 2500).unref();
  };
  process.on('SIGINT', () => onShutdownSignal('SIGINT'));
  process.on('SIGTERM', () => onShutdownSignal('SIGTERM'));

  const heartbeat = async () => {
    if (!explicitAdapters) {
      adapters = await detectLocalAdapters(llamaUrl, ollamaUrl);
    }
    const resp = await callApiJson(cfg, '/api/bridge/workers/heartbeat', {
      method: 'POST',
      body: {
        ...(workerId ? { workerId } : {}),
        name: workerName,
        hostname: os.hostname(),
        platform: `${process.platform}-${process.arch}`,
        adapters,
      },
    });
    workerId = resp.worker.id;
  };

  const launchJob = (job) => {
    let abortFn = () => {};
    let aborted = false;
    const entry = {
      abort: (reason) => {
        if (aborted) return;
        aborted = true;
        abortFn(reason);
      },
    };
    activeJobs.set(job.id, entry);
    process.stdout.write(
      `[${job.id}] Claimed ${job.adapterId} lane "${job.laneLabel}" (${activeJobs.size}/${concurrency} active)\n`
    );

    const task = (async () => {
      try {
        if (job.jobKind === 'revert_checkpoint') {
          await runRevertCheckpointJob({ cfg, workerId, job, cwd, useWorktree });
        } else if (job.adapterId === 'llama_cpp' || job.adapterId === 'ollama') {
          const controller = new AbortController();
          abortFn = (reason) => {
            process.stdout.write(`[${job.id}] Aborting ${job.adapterId} (${reason})\n`);
            controller.abort();
          };
          const targetUrl = job.adapterId === 'llama_cpp' ? llamaUrl : ollamaUrl;
          await runLocalLlmJob(cfg, workerId, job, targetUrl, controller, () => aborted);
        } else {
          await runCliJob({
            cfg,
            workerId,
            job,
            cwd,
            useWorktree,
            registerAbort: (fn) => {
              abortFn = fn;
              if (aborted) fn('cancelled before spawn');
            },
          });
        }
      } catch (jobErr) {
        if (!aborted && !isCancelledTransitionError(jobErr)) {
          await callApiJson(cfg, `/api/bridge/jobs/${encodeURIComponent(job.id)}/update`, {
            method: 'POST',
            body: {
              workerId,
              status: 'failed',
              errorMessage: jobErr instanceof Error ? jobErr.message : String(jobErr),
            },
          }).catch(() => {});
        }
      } finally {
        activeJobs.delete(job.id);
      }
    })();

    void task;
  };

  await heartbeat();
  process.stdout.write(
    `Bridge worker online (${workerId}) | cwd: ${cwd} | worktree: ${useWorktree} | concurrency: ${concurrency} | adapters: ${adapters.join(', ') || 'none'}\n`
  );

  let lastHeartbeat = Date.now();
  let lastCancelCheck = Date.now();
  while (!shuttingDown) {
    try {
      if (Date.now() - lastHeartbeat > 12_000) {
        await heartbeat();
        lastHeartbeat = Date.now();
      }
      if (activeJobs.size > 0 && Date.now() - lastCancelCheck >= 3000) {
        lastCancelCheck = Date.now();
        try {
          const statusResp = await callApiJson(cfg, '/api/bridge/status');
          const jobs = Array.isArray(statusResp?.jobs) ? statusResp.jobs : [];
          for (const remoteJob of jobs) {
            if (remoteJob && remoteJob.status === 'cancelled' && activeJobs.has(remoteJob.id)) {
              activeJobs.get(remoteJob.id).abort('cancelled remotely');
            }
          }
        } catch (cancelErr) {
          process.stderr.write(
            `Bridge cancel check error: ${cancelErr instanceof Error ? cancelErr.message : String(cancelErr)}\n`
          );
        }
      }
      while (!shuttingDown && adapters.length > 0 && workerId && activeJobs.size < concurrency) {
        const claimed = await callApiJson(cfg, '/api/bridge/jobs/claim', {
          method: 'POST',
          body: { workerId, adapters },
        });
        const job = claimed?.job;
        if (!job) break;
        launchJob(job);
      }
    } catch (loopErr) {
      process.stderr.write(`Bridge poll error: ${loopErr instanceof Error ? loopErr.message : String(loopErr)}\n`);
    }
    if (!shuttingDown) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
}

function listDownloadedGgufModels() {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  const entries = fs.readdirSync(MODELS_DIR, { withFileTypes: true });
  const models = entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.gguf'))
    .map((e) => {
      const fullPath = path.join(MODELS_DIR, e.name);
      const stat = fs.statSync(fullPath);
      return {
        filename: e.name,
        path: fullPath,
        sizeGb: Number((stat.size / 1024 ** 3).toFixed(2)),
      };
    });
  process.stdout.write(`${JSON.stringify({ modelsDir: MODELS_DIR, models }, null, 2)}\n`);
}

async function downloadHfGguf(repo, requestedFile) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.includes('..')) {
    throw new Error('Invalid Hugging Face repo ID (expected owner/repo).');
  }
  const [owner, name] = repo.split('/');
  let filename = requestedFile;
  if (!filename) {
    const treeRes = await fetch(
      `https://huggingface.co/api/models/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/tree/main`
    );
    if (!treeRes.ok) throw new Error(`Hugging Face returned HTTP ${treeRes.status} for ${repo}`);
    const tree = await treeRes.json();
    const ggufs = (Array.isArray(tree) ? tree : []).filter(
      (f) => f && typeof f.path === 'string' && f.path.toLowerCase().endsWith('.gguf')
    );
    if (ggufs.length === 0) throw new Error(`No root-level .gguf files found in ${repo}`);
    const preferred = ggufs.find((f) => /q4_k_m/i.test(f.path)) || ggufs[0];
    filename = preferred.path;
    process.stdout.write(`Selected quantization: ${filename}\n`);
  }
  if (!filename.toLowerCase().endsWith('.gguf') || filename.includes('..')) {
    throw new Error('Invalid GGUF filename.');
  }
  const safeName = path.basename(filename);
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  const destPath = path.join(MODELS_DIR, safeName);
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
    process.stdout.write(`Already downloaded: ${destPath}\n`);
    return destPath;
  }

  const encodedPath = filename.split('/').map(encodeURIComponent).join('/');
  const downloadUrl = `https://huggingface.co/${owner}/${name}/resolve/main/${encodedPath}?download=true`;
  process.stdout.write(`Downloading ${downloadUrl}\n-> ${destPath}\n`);
  const res = await fetch(downloadUrl);
  if (!res.ok || !res.body) throw new Error(`Download failed with HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length') || 0);
  let received = 0;
  let lastLoggedPct = -1;
  const tmpPath = `${destPath}.part`;
  const writer = fs.createWriteStream(tmpPath);
  for await (const chunk of res.body) {
    writer.write(chunk);
    received += chunk.length;
    if (total > 0) {
      const pct = Math.floor((received / total) * 100);
      if (pct >= lastLoggedPct + 10) {
        lastLoggedPct = pct;
        process.stdout.write(`  ${pct}% (${(received / 1024 ** 2).toFixed(0)} MB)\n`);
      }
    }
  }
  await new Promise((resolve, reject) => {
    writer.end(() => resolve());
    writer.on('error', reject);
  });
  fs.renameSync(tmpPath, destPath);
  process.stdout.write(`Download complete: ${destPath}\n`);
  return destPath;
}

async function runLlamaServerCommand(args) {
  const repo = getFlagValue(args, '--repo');
  const file = getFlagValue(args, '--file');
  const explicitPath = getFlagValue(args, '--model-path');
  const port = Math.max(1024, Math.min(65535, Number(getFlagValue(args, '--port')) || 8080));
  const ctx = Math.max(512, Math.min(131072, Number(getFlagValue(args, '--ctx')) || 8192));
  const ngl = getFlagValue(args, '--ngl') || 'auto';

  let modelPath = explicitPath ? path.resolve(explicitPath) : null;
  if (!modelPath) {
    if (!repo) {
      throw new Error('Pass --model-path <local.gguf> or --repo <owner/repo> [--file <name.gguf>].');
    }
    modelPath = await downloadHfGguf(repo, file);
  }
  if (!fs.existsSync(modelPath)) {
    throw new Error(`Model file not found: ${modelPath}`);
  }
  if (!commandExists('llama-server')) {
    throw new Error(
      `Model ready at ${modelPath}, but "llama-server" binary is not installed in PATH.\n` +
        'Install llama.cpp (macOS: brew install llama.cpp | Windows/Linux: https://github.com/ggml-org/llama.cpp/releases) and re-run this command.'
    );
  }
  const serverArgs = ['-m', modelPath, '--jinja', '-c', String(ctx), '--host', '127.0.0.1', '--port', String(port)];
  if (ngl && ngl !== 'auto') serverArgs.push('-ngl', String(ngl));
  process.stdout.write(`Starting llama-server on http://127.0.0.1:${port}/v1 ...\n`);
  await new Promise((resolve, reject) => {
    const child = spawn('llama-server', serverArgs, { stdio: 'inherit', shell: false });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`llama-server exited with code ${code}`));
    });
  });
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const cfg = readConfig(rawArgs);
  const args = stripGlobalFlags(rawArgs);
  const cmd = args[0];
  const sub = args[1];

  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  if (cmd === 'llama-list') {
    listDownloadedGgufModels();
    return;
  }

  if (cmd === 'llama') {
    await runLlamaServerCommand(args);
    return;
  }

  if (cmd === 'bridge') {
    await runBridgeDaemon(cfg, args);
    return;
  }

  if (cmd === 'mcp-stdio') {
    await runStdioBridge(cfg);
    return;
  }

  if (cmd === 'mcp' && sub === 'info') {
    if (!cfg.baseUrl) throw new Error('Missing server URL. Set AGENTBRIDGE_URL or pass --url.');
    const res = await fetch(`${cfg.baseUrl}/api/mcp`);
    const text = await res.text();
    process.stdout.write(`${text}\n`);
    return;
  }

  requireConfig(cfg);

  if (cmd === 'status') {
    process.stdout.write(`${await invokeTool(cfg, 'workspace_status')}\n`);
    return;
  }

  if (cmd === 'projects') {
    if (sub === 'list') {
      const query = getFlagValue(args, '--query');
      process.stdout.write(`${await invokeTool(cfg, 'list_projects', query ? { query } : {})}\n`);
      return;
    }
    if (sub === 'get' && args[2]) {
      process.stdout.write(`${await invokeTool(cfg, 'get_project', { projectId: args[2] })}\n`);
      return;
    }
    if (sub === 'create') {
      const name = getFlagValue(args, '--name');
      const goal = getFlagValue(args, '--goal');
      const stackProfileId = getFlagValue(args, '--stack');
      if (!name || !goal) throw new Error('Usage: projects create --name <name> --goal <goal> [--stack <profile>]');
      process.stdout.write(
        `${await invokeTool(cfg, 'create_project', { name, goal, ...(stackProfileId ? { stackProfileId } : {}) })}\n`
      );
      return;
    }
    if (sub === 'read' && args[2] && args[3]) {
      process.stdout.write(`${await invokeTool(cfg, 'read_project_file', { projectId: args[2], filePath: args[3] })}\n`);
      return;
    }
    throw new Error('Usage: projects <list|get|create|read>');
  }

  if (cmd === 'runs') {
    if (sub === 'list') {
      const projectId = getFlagValue(args, '--project');
      process.stdout.write(`${await invokeTool(cfg, 'list_runs', projectId ? { projectId } : {})}\n`);
      return;
    }
    if (sub === 'get' && args[2]) {
      process.stdout.write(`${await invokeTool(cfg, 'get_run', { runId: args[2] })}\n`);
      return;
    }
    throw new Error('Usage: runs <list|get>');
  }

  if (cmd === 'memory') {
    if (sub === 'list') {
      const query = getFlagValue(args, '--query');
      const projectId = getFlagValue(args, '--project');
      process.stdout.write(
        `${await invokeTool(cfg, 'list_memory', { ...(query ? { query } : {}), ...(projectId ? { projectId } : {}) })}\n`
      );
      return;
    }
    if (sub === 'add') {
      const title = getFlagValue(args, '--title');
      const content = getFlagValue(args, '--content');
      const projectId = getFlagValue(args, '--project');
      const type = getFlagValue(args, '--type');
      if (!title || !content) throw new Error('Usage: memory add --title <title> --content <content>');
      process.stdout.write(
        `${await invokeTool(cfg, 'write_memory', {
          title,
          content,
          ...(projectId ? { projectId } : {}),
          ...(type ? { type } : {}),
        })}\n`
      );
      return;
    }
    throw new Error('Usage: memory <list|add>');
  }

  if (cmd === 'models' && sub === 'list') {
    process.stdout.write(`${await invokeTool(cfg, 'list_models')}\n`);
    return;
  }

  if (cmd === 'teams' && sub === 'list') {
    process.stdout.write(`${await invokeTool(cfg, 'list_teams')}\n`);
    return;
  }

  if (cmd === 'approvals' && sub === 'list') {
    const status = getFlagValue(args, '--status');
    process.stdout.write(`${await invokeTool(cfg, 'list_approvals', status ? { status } : {})}\n`);
    return;
  }

  if (cmd === 'mcp') {
    if (sub === 'tools') {
      const { body } = await callMcpEndpoint(cfg, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
      process.stdout.write(`${JSON.stringify(body?.result ?? body, null, 2)}\n`);
      return;
    }
    if (sub === 'call' && args[2]) {
      const rawJson = args[3] ? JSON.parse(args[3]) : {};
      process.stdout.write(`${await invokeTool(cfg, args[2], rawJson)}\n`);
      return;
    }
    throw new Error('Usage: mcp <info|tools|call>');
  }

  throw new Error(`Unknown command: ${cmd}. Run with --help for usage.`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
