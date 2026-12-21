import type { DeploymentAuditIssue } from './types';

export interface GeneratedDeployArtifacts {
  dockerfile: string;
  dockerignore: string;
  deployManifest: string;
  buildCommand: string | null;
  publishDir: string;
}

const SECRET_PATTERNS: Array<{ code: string; label: string; regex: RegExp }> = [
  { code: 'LITERAL_GEMINI_KEY', label: 'Potential hardcoded Google API key', regex: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { code: 'LITERAL_OPENAI_KEY', label: 'Potential hardcoded OpenAI/Anthropic token', regex: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/ },
  { code: 'LITERAL_GITHUB_TOKEN', label: 'Potential hardcoded GitHub token', regex: /\bghp_[A-Za-z0-9]{20,}\b/ },
  { code: 'LITERAL_PRIVATE_KEY', label: 'Embedded private key header', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

/**
 * Inspects real workspace files for deployment readiness, missing entrypoints, and accidental credential exposure.
 */
export function auditDeploymentReadiness(
  files: Array<{ path: string; content: string }>,
  declaredSecrets: string[] = []
): DeploymentAuditIssue[] {
  const issues: DeploymentAuditIssue[] = [];
  if (files.length === 0) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_PROJECT',
      message: 'Project has no files in the active revision to build or deploy.',
    });
    return issues;
  }

  const byPath = new Map(files.map((f) => [f.path.toLowerCase(), f]));
  const hasPackageJson = byPath.has('package.json');
  const hasIndexHtml = byPath.has('index.html') || byPath.has('public/index.html') || byPath.has('dist/index.html');
  const hasPythonApp = byPath.has('requirements.txt') || byPath.has('pyproject.toml') || files.some((f) => f.path.endsWith('.py'));

  if (!hasPackageJson && !hasIndexHtml && !hasPythonApp) {
    issues.push({
      severity: 'warning',
      code: 'NO_STANDARD_ENTRYPOINT',
      message: 'No package.json, index.html, or Python entrypoint found at repository root.',
    });
  }

  if (hasPackageJson) {
    try {
      const pkg = JSON.parse(byPath.get('package.json')!.content) as { scripts?: Record<string, string> };
      if (!pkg.scripts?.build && !hasIndexHtml) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_BUILD_SCRIPT',
          message: 'package.json does not define a "build" script; snapshot deploy will serve source files as-is unless a build script is added.',
          filePath: 'package.json',
        });
      }
    } catch {
      issues.push({
        severity: 'error',
        code: 'INVALID_PACKAGE_JSON',
        message: 'package.json contains invalid JSON.',
        filePath: 'package.json',
      });
    }
  }

  for (const f of files) {
    if (/\.(test|spec)\.[tj]sx?$/i.test(f.path)) continue;
    for (const pat of SECRET_PATTERNS) {
      if (pat.regex.test(f.content)) {
        issues.push({
          severity: 'error',
          code: pat.code,
          message: `${pat.label} detected in ${f.path}. Move secrets to App Runtime Secrets.`,
          filePath: f.path,
        });
      }
    }
  }

  if (declaredSecrets.length > 0 && !byPath.has('.env.example')) {
    issues.push({
      severity: 'info',
      code: 'MISSING_ENV_EXAMPLE',
      message: `Add .env.example documenting ${declaredSecrets.join(', ')} for reproducible container deploys.`,
    });
  }

  return issues;
}

function isBalancedJsLikeSource(source: string): boolean {
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;
  const len = source.length;
  let canStartRegex = true;

  const skipWhitespaceAndComments = () => {
    while (i < len) {
      const ch = source[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '/') {
        i += 2;
        while (i < len && source[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
        if (i >= len) return false;
        i += 2;
        continue;
      }
      break;
    }
    return true;
  };

  while (i < len) {
    if (!skipWhitespaceAndComments()) return false;
    if (i >= len) break;
    const ch = source[i];

    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i++;
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\') {
          i += 2;
        } else if (source[i] === '\n') {
          return false;
        } else {
          i++;
        }
      }
      if (i >= len) return false;
      i++;
      canStartRegex = false;
      continue;
    }

    if (ch === '`') {
      i++;
      let templateClosed = false;
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '`') {
          i++;
          templateClosed = true;
          break;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          i += 2;
          let exprDepth = 1;
          while (i < len && exprDepth > 0) {
            const ec = source[i];
            if (ec === '\'' || ec === '"') {
              const q = ec;
              i++;
              while (i < len && source[i] !== q) {
                if (source[i] === '\\') i += 2;
                else i++;
              }
              if (i >= len) return false;
              i++;
            } else if (ec === '{') {
              exprDepth++;
              i++;
            } else if (ec === '}') {
              exprDepth--;
              i++;
            } else {
              i++;
            }
          }
          if (exprDepth !== 0) return false;
          continue;
        }
        i++;
      }
      if (!templateClosed) return false;
      canStartRegex = false;
      continue;
    }

    if (ch === '/' && canStartRegex) {
      i++;
      let inClass = false;
      let regexClosed = false;
      while (i < len) {
        const rc = source[i];
        if (rc === '\\') {
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']' && inClass) inClass = false;
        else if (rc === '/' && !inClass) {
          i++;
          while (i < len && /[a-z]/i.test(source[i])) i++;
          regexClosed = true;
          break;
        } else if (rc === '\n') {
          break;
        }
        i++;
      }
      if (!regexClosed) return false;
      canStartRegex = false;
      continue;
    }

    if (ch === '{') {
      braceDepth++;
      canStartRegex = true;
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth--;
      if (braceDepth < 0) return false;
      canStartRegex = false;
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      canStartRegex = true;
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) return false;
      canStartRegex = false;
      i++;
      continue;
    }
    if (ch === '[') {
      bracketDepth++;
      canStartRegex = true;
      i++;
      continue;
    }
    if (ch === ']') {
      bracketDepth--;
      if (bracketDepth < 0) return false;
      canStartRegex = false;
      i++;
      continue;
    }

    if (/[=({\[,:;!&|?~+\-*%<>^]/.test(ch)) {
      canStartRegex = true;
    } else if (/[A-Za-z0-9_$]/.test(ch)) {
      let wordEnd = i + 1;
      while (wordEnd < len && /[A-Za-z0-9_$]/.test(source[wordEnd])) wordEnd++;
      const word = source.slice(i, wordEnd);
      canStartRegex = /^(return|throw|case|in|of|typeof|instanceof|void|delete|new|else|do|yield|await)$/.test(word);
      i = wordEnd;
      continue;
    }
    i++;
  }

  return braceDepth === 0 && parenDepth === 0 && bracketDepth === 0;
}

export function detectTruncatedOutput(filePath: string, content: string): boolean {
  const trimmed = (content || '').trim();
  if (!trimmed) return true;
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html')) {
    return !/<\/html>\s*$/i.test(trimmed);
  }
  if (lower.endsWith('.json') || lower === 'package.json') {
    try {
      JSON.parse(trimmed);
      return false;
    } catch {
      return true;
    }
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs') || lower.endsWith('.ts') || lower.endsWith('.tsx') || lower.endsWith('.jsx')) {
    return !isBalancedJsLikeSource(trimmed);
  }
  return false;
}

export function filterProxyCookies(cookieHeader: string | string[] | undefined, scopePrefix = ''): string {
  if (!cookieHeader) return '';
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : String(cookieHeader);
  const out: string[] = [];
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1);
    const lowerName = name.toLowerCase();
    if (lowerName === 'uab_session') continue;
    if (name.startsWith('__uab_app_')) {
      if (scopePrefix && name.startsWith(scopePrefix)) {
        const unwrapped = name.slice(scopePrefix.length);
        if (unwrapped && unwrapped.toLowerCase() !== 'uab_session') {
          out.push(`${unwrapped}=${val}`);
        }
      }
      continue;
    }
    out.push(`${name}=${val}`);
  }
  return out.join('; ');
}

export function scopeProxySetCookies(
  setCookieHeaders: string | string[] | undefined,
  options: { scopePrefix: string; mountPath: string; isHttps: boolean }
): string[] {
  if (!setCookieHeaders) return [];
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [String(setCookieHeaders)];
  const cleanMount = options.mountPath.startsWith('/') ? options.mountPath : `/${options.mountPath}`;
  const out: string[] = [];

  for (const rawCookie of list) {
    const parts = rawCookie.split(';').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    const eqIdx = parts[0].indexOf('=');
    if (eqIdx <= 0) continue;
    const rawName = parts[0].slice(0, eqIdx).trim();
    const rawVal = parts[0].slice(eqIdx + 1);
    if (!rawName || rawName.toLowerCase() === 'uab_session') continue;

    const scopedName = rawName.startsWith(options.scopePrefix) ? rawName : `${options.scopePrefix}${rawName}`;
    const preservedAttrs: string[] = [];
    let hasHttpOnly = false;
    for (let idx = 1; idx < parts.length; idx++) {
      const attr = parts[idx];
      const lower = attr.toLowerCase();
      if (lower.startsWith('domain=') || lower.startsWith('path=') || lower.startsWith('samesite=') || lower === 'secure' || lower === 'partitioned') {
        continue;
      }
      if (lower === 'httponly') hasHttpOnly = true;
      preservedAttrs.push(attr);
    }

    preservedAttrs.push(`Path=${cleanMount}`);
    if (hasHttpOnly) {
      // already in preservedAttrs
    }
    if (options.isHttps) {
      preservedAttrs.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      preservedAttrs.push('SameSite=Lax');
    }
    out.push(`${scopedName}=${rawVal}; ${preservedAttrs.join('; ')}`);
  }

  return out;
}

/**
 * Generates stack-matched production Dockerfile, .dockerignore, and deploy manifest from real project files.
 */
export function generateDeploymentArtifacts(
  projectName: string,
  stackProfileId: string,
  files: Array<{ path: string; content: string }>
): GeneratedDeployArtifacts {
  const byPath = new Map(files.map((f) => [f.path.toLowerCase(), f]));
  const pkgFile = byPath.get('package.json');
  let hasBuildScript = false;
  let hasStartScript = false;
  let hasDistOutput = false;

  if (pkgFile) {
    try {
      const pkg = JSON.parse(pkgFile.content) as { scripts?: Record<string, string>; dependencies?: Record<string, string> };
      hasBuildScript = Boolean(pkg.scripts?.build);
      hasStartScript = Boolean(pkg.scripts?.start);
      hasDistOutput = hasBuildScript && Boolean(pkg.dependencies?.vite || pkg.scripts?.build?.includes('vite'));
    } catch {
      // ignore invalid JSON
    }
  }

  let buildCommand: string | null = null;
  let publishDir = '.';
  let dockerfile = '';

  if (pkgFile) {
    buildCommand = hasBuildScript ? 'npm run build' : null;
    publishDir = hasDistOutput ? 'dist' : '.';
    dockerfile = [
      'FROM node:22-alpine',
      'WORKDIR /app',
      'COPY package*.json ./',
      'RUN npm ci --omit=dev || npm install --omit=dev',
      'COPY . .',
      hasBuildScript ? 'RUN npm run build' : '',
      'EXPOSE 3000',
      hasStartScript ? 'CMD ["npm", "start"]' : 'CMD ["npx", "serve", "-s", ".", "-l", "3000"]',
    ]
      .filter(Boolean)
      .join('\n');
  } else if (byPath.has('requirements.txt') || stackProfileId.includes('python')) {
    publishDir = '.';
    dockerfile = [
      'FROM python:3.11-slim',
      'WORKDIR /app',
      byPath.has('requirements.txt') ? 'COPY requirements.txt ./\nRUN pip install --no-cache-dir -r requirements.txt' : '',
      'COPY . .',
      'EXPOSE 8000',
      'CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]',
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    publishDir = '.';
    dockerfile = [
      'FROM nginx:alpine',
      'COPY . /usr/share/nginx/html',
      'EXPOSE 80',
    ].join('\n');
  }

  const dockerignore = ['node_modules', '.git', '.env', '.env.*', '__pycache__', '*.pyc', 'dist/.cache'].join('\n');

  const deployManifest = JSON.stringify(
    {
      name: projectName,
      stackProfileId,
      buildCommand,
      publishDir,
      generatedAt: new Date().toISOString(),
    },
    null,
    2
  );

  return {
    dockerfile,
    dockerignore,
    deployManifest,
    buildCommand,
    publishDir,
  };
}

export interface PreviewStartPlan {
  command: string;
  needsInstall: boolean;
  detectedKind: string;
  maxWaitMs: number;
}

/**
 * Inspects real workspace files to determine the exact port-bound preview command
 * across Node/Vite/Next/Express, Python, PHP, and static HTML projects.
 */
export function resolvePreviewStartPlan(params: {
  port: number;
  files: Array<{ path: string; content: string }>;
  hasNodeModules: boolean;
  profileStartCommand?: string;
  customCommand?: string;
}): PreviewStartPlan {
  const { port, files, hasNodeModules, profileStartCommand, customCommand } = params;

  if (customCommand && customCommand.trim()) {
    let cmd = customCommand.trim();
    if (cmd.includes('{port}')) {
      cmd = cmd.replaceAll('{port}', String(port));
    } else if (!cmd.includes(String(port))) {
      cmd = `PORT=${port} HOST=127.0.0.1 ${cmd}`;
    }
    return {
      command: cmd,
      needsInstall: false,
      detectedKind: 'custom',
      maxWaitMs: 12000,
    };
  }

  const byPath = new Map(files.map((f) => [f.path.toLowerCase(), f]));
  const pkgFile = byPath.get('package.json');

  if (pkgFile) {
    try {
      const pkg = JSON.parse(pkgFile.content) as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const scripts = pkg.scripts ?? {};
      const hasDeps =
        Object.keys(pkg.dependencies ?? {}).length > 0 ||
        Object.keys(pkg.devDependencies ?? {}).length > 0;
      const needsInstall = hasDeps && !hasNodeModules;
      const installPrefix = needsInstall ? 'npm install --no-audit --no-fund && ' : '';

      let runCmd = '';
      let detectedKind = 'node';
      if (scripts.dev && /\bvite\b/.test(scripts.dev)) {
        detectedKind = 'vite';
        runCmd = `npx vite --port ${port} --host 127.0.0.1 --base ./`;
      } else if (scripts.dev && /\bnext\b/.test(scripts.dev)) {
        detectedKind = 'nextjs';
        runCmd = `npx next dev -p ${port} -H 127.0.0.1`;
      } else if (scripts.start) {
        detectedKind = 'node_start';
        runCmd = `PORT=${port} HOST=127.0.0.1 npm start`;
      } else if (scripts.dev) {
        detectedKind = 'node_dev';
        runCmd = `PORT=${port} HOST=127.0.0.1 npm run dev`;
      } else if (byPath.has('dist/index.html')) {
        return {
          command: `python3 -m http.server ${port} --bind 127.0.0.1 -d dist`,
          needsInstall: false,
          detectedKind: 'static_dist',
          maxWaitMs: 6000,
        };
      } else if (byPath.has('index.html')) {
        return {
          command: `python3 -m http.server ${port} --bind 127.0.0.1`,
          needsInstall: false,
          detectedKind: 'static_html',
          maxWaitMs: 6000,
        };
      }

      if (runCmd) {
        return {
          command: `${installPrefix}${runCmd}`,
          needsInstall,
          detectedKind,
          maxWaitMs: needsInstall ? 30000 : 12000,
        };
      }
    } catch {
      // Fall through to file-based detection if package.json is malformed
    }
  }

  if (byPath.has('index.html')) {
    return {
      command: `python3 -m http.server ${port} --bind 127.0.0.1`,
      needsInstall: false,
      detectedKind: 'static_html',
      maxWaitMs: 6000,
    };
  }
  if (byPath.has('public/index.html')) {
    return {
      command: `python3 -m http.server ${port} --bind 127.0.0.1 -d public`,
      needsInstall: false,
      detectedKind: 'static_public_html',
      maxWaitMs: 6000,
    };
  }

  const pyMain = byPath.get('main.py');
  const pyApp = byPath.get('app.py');
  const pyServer = byPath.get('server.py');
  if (pyMain && /FastAPI|uvicorn/i.test(pyMain.content)) {
    return {
      command: `python3 -m uvicorn main:app --host 127.0.0.1 --port ${port}`,
      needsInstall: false,
      detectedKind: 'python_fastapi',
      maxWaitMs: 10000,
    };
  }
  if (pyApp && /Flask|app\.run|HTTPServer|PORT/i.test(pyApp.content)) {
    return {
      command: `PORT=${port} FLASK_RUN_PORT=${port} python3 app.py`,
      needsInstall: false,
      detectedKind: 'python_app',
      maxWaitMs: 10000,
    };
  }
  if (pyServer && /HTTPServer|http\.server|PORT|socketserver/i.test(pyServer.content)) {
    return {
      command: `PORT=${port} python3 server.py`,
      needsInstall: false,
      detectedKind: 'python_server',
      maxWaitMs: 8000,
    };
  }

  if (byPath.has('index.php') || byPath.has('composer.json')) {
    return {
      command: `php -S 127.0.0.1:${port}`,
      needsInstall: false,
      detectedKind: 'php',
      maxWaitMs: 8000,
    };
  }

  if (profileStartCommand && profileStartCommand.trim() && !profileStartCommand.includes('npm start')) {
    const trimmed = profileStartCommand.trim();
    if (trimmed.includes('http.server')) {
      return {
        command: `python3 -m http.server ${port} --bind 127.0.0.1`,
        needsInstall: false,
        detectedKind: 'static_http',
        maxWaitMs: 6000,
      };
    }
    return {
      command: `PORT=${port} HOST=127.0.0.1 ${trimmed}`,
      needsInstall: false,
      detectedKind: 'profile_default',
      maxWaitMs: 10000,
    };
  }

  return {
    command: `python3 -m http.server ${port} --bind 127.0.0.1`,
    needsInstall: false,
    detectedKind: 'static_fallback',
    maxWaitMs: 6000,
  };
}

/**
 * Extracts actionable console/runtime error lines from headless preview inspection
 * while ignoring benign browser `/favicon.ico` 404 noise.
 */
export function filterPreviewConsoleErrors(consoleOutput: string): string[] {
  return (consoleOutput || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^Total messages:\s*\d+/i.test(l) && !/^Returning\s+\d+\s+messages/i.test(l))
    .filter((l) => /error|uncaught|failed/i.test(l))
    .filter((l) => !(/favicon\.ico/i.test(l) && /404|not found|failed to load/i.test(l)))
    .slice(0, 20);
}

export interface PreviewResponsivenessResult {
  healthy: boolean;
  issues: string[];
}

/**
 * Evaluates desktop + 390px mobile headless preview inspection metrics.
 */
export function evaluatePreviewResponsiveness(params: {
  ok: boolean;
  consoleErrors: string[];
  bodyTextLength: number;
  mobileOverflowPx?: number;
  error?: string;
}): PreviewResponsivenessResult {
  const issues: string[] = [];
  if (!params.ok) {
    issues.push(params.error || 'Preview failed to render in headless browser.');
  }
  if (params.consoleErrors.length > 0) {
    issues.push(...params.consoleErrors.slice(0, 3));
  }
  if (params.ok && params.bodyTextLength === 0) {
    issues.push('Rendered blank page (0 visible text characters in body).');
  }
  if (typeof params.mobileOverflowPx === 'number' && params.mobileOverflowPx > 4) {
    issues.push(`Mobile 390px viewport has horizontal overflow (${Math.round(params.mobileOverflowPx)}px).`);
  }
  return {
    healthy: issues.length === 0,
    issues,
  };
}

export interface HostedRuntimeDecision {
  mode: 'static' | 'dynamic_server';
  detectedKind: string;
}

/**
 * Determines whether a published snapshot can be served statically or needs a managed runtime server.
 */
export function resolveHostedAppMode(params: {
  files: Array<{ path: string; content: string }>;
  publishDir: string;
}): HostedRuntimeDecision {
  const byPath = new Map(params.files.map((f) => [f.path.toLowerCase(), f]));
  const hasServerEntry =
    byPath.has('server.js') ||
    byPath.has('server.ts') ||
    byPath.has('app.js') ||
    byPath.has('server/index.ts') ||
    byPath.has('server/index.js') ||
    byPath.has('main.py') ||
    byPath.has('app.py') ||
    byPath.has('server.py');

  if (params.publishDir !== '.' && !hasServerEntry) {
    return { mode: 'static', detectedKind: 'static_dist' };
  }
  const plan = resolvePreviewStartPlan({
    port: 0,
    files: params.files,
    hasNodeModules: true,
  });
  const dynamicKinds = new Set(['node_start', 'node_dev', 'vite', 'nextjs', 'python_fastapi', 'python_app', 'python_server']);
  if (dynamicKinds.has(plan.detectedKind)) {
    return { mode: 'dynamic_server', detectedKind: plan.detectedKind };
  }
  return { mode: 'static', detectedKind: plan.detectedKind };
}

export function validateGitHubRepoSlug(input: string): {
  ok: boolean;
  owner?: string;
  repo?: string;
  error?: string;
} {
  const cleaned = input.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const match = cleaned.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (!match || match[1].includes('..') || match[2].includes('..')) {
    return { ok: false, error: 'Enter a valid GitHub repository slug (e.g. owner/repo).' };
  }
  return { ok: true, owner: match[1], repo: match[2] };
}

export function sanitizeVercelProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/---+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 52);
  return slug || 'relay-app';
}

export function buildVercelDeployPayload(params: {
  projectName: string;
  files: Array<{ path: string; content: string }>;
}): {
  name: string;
  files: Array<{ file: string; data: string }>;
  projectSettings: { framework: null | 'vite' | 'nextjs'; buildCommand?: string; outputDirectory?: string };
} {
  const filtered = params.files.filter((f) => {
    const clean = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) return false;
    if (clean.startsWith('.git/') || clean.startsWith('node_modules/')) return false;
    if (/^\.env($|\.)/i.test(clean) && !/\.env\.example$/i.test(clean)) return false;
    if (/\.(db|sqlite|sqlite3)(-wal|-shm|-journal)?$/i.test(clean)) return false;
    return true;
  });

  const byPath = new Map(filtered.map((f) => [f.path.toLowerCase(), f]));
  let framework: null | 'vite' | 'nextjs' = null;
  let buildCommand: string | undefined;
  let outputDirectory: string | undefined;

  const pkgFile = byPath.get('package.json');
  if (pkgFile) {
    try {
      const pkg = JSON.parse(pkgFile.content) as { scripts?: Record<string, string>; dependencies?: Record<string, string> };
      if (pkg.dependencies?.next || pkg.scripts?.build?.includes('next')) {
        framework = 'nextjs';
      } else if (pkg.dependencies?.vite || pkg.scripts?.build?.includes('vite')) {
        framework = 'vite';
        outputDirectory = 'dist';
      }
      if (pkg.scripts?.build) {
        buildCommand = 'npm run build';
      }
    } catch {
      // ignore invalid JSON
    }
  } else if (byPath.has('public/index.html') && !byPath.has('index.html')) {
    outputDirectory = 'public';
  }

  return {
    name: sanitizeVercelProjectName(params.projectName),
    files: filtered.map((f) => ({
      file: f.path.replace(/\\/g, '/').replace(/^\/+/, ''),
      data: f.content,
    })),
    projectSettings: {
      framework,
      ...(buildCommand ? { buildCommand } : {}),
      ...(outputDirectory ? { outputDirectory } : {}),
    },
  };
}

export function normalizeBaseDomain(raw?: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^\.+|\.+$/g, '');
}

/**
 * Resolves the public hosted URL for a published app.
 * Defaults cleanly to Relay's own domain (`/hosted/:projectId/`) when HOSTED_APPS_BASE_DOMAIN is blank.
 */
export function resolveHostedAppUrl(params: {
  projectId: string;
  projectName: string;
  hostedAppsBaseDomain?: string;
}): string {
  const cleanDomain = normalizeBaseDomain(params.hostedAppsBaseDomain);
  if (!cleanDomain) {
    return `/hosted/${params.projectId}/`;
  }
  const slug = sanitizeVercelProjectName(params.projectName)
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'app';
  const idToken = params.projectId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
  return `https://${slug}--${idToken}.${cleanDomain}/`;
}

/**
 * Extracts the hosted app's compact project ID token from a Host header when HOSTED_APPS_BASE_DOMAIN is configured.
 */
export function parseHostedSubdomainHost(
  hostHeader: string | undefined,
  hostedAppsBaseDomain?: string
): { compactProjectId: string } | null {
  const cleanDomain = normalizeBaseDomain(hostedAppsBaseDomain);
  if (!cleanDomain || !hostHeader) return null;
  const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, '');
  const suffix = `.${cleanDomain}`;
  if (!host.endsWith(suffix)) return null;
  const sub = host.slice(0, host.length - suffix.length);
  if (!sub || sub.includes('.')) return null;
  const sepIdx = sub.lastIndexOf('--');
  const compactProjectId = (sepIdx >= 0 ? sub.slice(sepIdx + 2) : sub).replace(/[^a-z0-9]/g, '');
  return compactProjectId ? { compactProjectId } : null;
}

export function buildBrowserQaChecks(params: {
  ok: boolean;
  title: string;
  bodyTextLength: number;
  consoleErrors: string[];
  mobileOverflowPx: number;
  brokenImagesCount: number;
  interactiveCount: number;
  error?: string;
}): Array<{ name: string; passed: boolean; detail: string }> {
  const checks: Array<{ name: string; passed: boolean; detail: string }> = [
    {
      name: 'Desktop render',
      passed: params.ok && params.bodyTextLength > 0,
      detail: !params.ok
        ? params.error || 'Page failed to load'
        : params.bodyTextLength > 0
        ? `Loaded "${params.title || 'App'}" (${params.bodyTextLength} chars)`
        : 'Rendered blank page (0 visible characters)',
    },
    {
      name: 'Mobile 390px layout',
      passed: params.ok && params.mobileOverflowPx <= 4,
      detail:
        params.mobileOverflowPx <= 4
          ? 'No horizontal overflow at 390px'
          : `Horizontal overflow of ${Math.round(params.mobileOverflowPx)}px detected`,
    },
    {
      name: 'Runtime console',
      passed: params.ok && params.consoleErrors.length === 0,
      detail:
        params.consoleErrors.length === 0
          ? '0 uncaught runtime/console errors'
          : `${params.consoleErrors.length} error(s): ${params.consoleErrors[0]}`,
    },
    {
      name: 'Images & assets',
      passed: params.ok && params.brokenImagesCount === 0,
      detail:
        params.brokenImagesCount === 0
          ? 'All rendered images loaded cleanly'
          : `${params.brokenImagesCount} broken <img> element(s) with naturalWidth === 0`,
    },
    {
      name: 'Interactive controls',
      passed: params.ok && params.interactiveCount > 0,
      detail:
        params.interactiveCount > 0
          ? `${params.interactiveCount} interactive element(s) detected`
          : 'No clickable buttons, links, or form inputs found',
    },
  ];
  return checks;
}



