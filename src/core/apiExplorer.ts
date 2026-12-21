export interface DiscoveredApiRoute {
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  filePath: string;
  line: number;
  pathParams: string[];
  framework: 'express' | 'node_http' | 'fastapi' | 'flask';
}

const SUPPORTED_EXT_RE = /\.(js|mjs|cjs|ts|tsx|py)$/i;
const IGNORED_PATH_RE = /(^|\/)(node_modules|dist|\.git|__pycache__|\.next)\//i;

function extractPathParams(routePath: string): string[] {
  const params = new Set<string>();
  for (const m of routePath.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)) {
    params.add(m[1]);
  }
  for (const m of routePath.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)(?::[^}]*)?\}/g)) {
    params.add(m[1]);
  }
  return Array.from(params);
}

/**
 * Statically scans project source files for backend API route definitions across
 * Express/Fastify/Hono, raw Node http (`req.url === '/api/...'`), FastAPI, and Flask.
 */
export function extractApiRoutesFromFiles(
  files: ReadonlyArray<{ path: string; content: string }>
): DiscoveredApiRoute[] {
  const seen = new Set<string>();
  const routes: DiscoveredApiRoute[] = [];

  for (const file of files) {
    if (!SUPPORTED_EXT_RE.test(file.path) || IGNORED_PATH_RE.test(file.path)) continue;
    const lines = file.content.split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx++) {
      const lineText = lines[idx];
      const lineNum = idx + 1;

      // 1. Express / Fastify / Hono: app.get('/api/...', ...) or router.post('/...', ...)
      const jsMatch = lineText.match(
        /\b(?:app|router|server|fastify)\.(get|post|put|patch|delete)\(\s*(['"`])(\/[^'"`\s]*)\2/i
      );
      if (jsMatch) {
        const method = jsMatch[1].toUpperCase() as DiscoveredApiRoute['method'];
        const routePath = jsMatch[3];
        const key = `${method}:${routePath}`;
        if (!seen.has(key)) {
          seen.add(key);
          routes.push({
            id: `${method}_${routePath}`,
            method,
            path: routePath,
            filePath: file.path,
            line: lineNum,
            pathParams: extractPathParams(routePath),
            framework: 'express',
          });
        }
        continue;
      }

      // 2. FastAPI: @app.get("/api/...") or @router.post("/...")
      const fastApiMatch = lineText.match(
        /@(?:app|router)\.(get|post|put|patch|delete)\(\s*(['"])(\/[^'"\s]*)\2/i
      );
      if (fastApiMatch) {
        const method = fastApiMatch[1].toUpperCase() as DiscoveredApiRoute['method'];
        const routePath = fastApiMatch[3];
        const key = `${method}:${routePath}`;
        if (!seen.has(key)) {
          seen.add(key);
          routes.push({
            id: `${method}_${routePath}`,
            method,
            path: routePath,
            filePath: file.path,
            line: lineNum,
            pathParams: extractPathParams(routePath),
            framework: 'fastapi',
          });
        }
        continue;
      }

      // 3. Flask: @app.route('/api/...', methods=['POST'])
      const flaskMatch = lineText.match(/@(?:app|bp|blueprint)\.route\(\s*(['"])(\/[^'"\s]*)\1([^)]*)/i);
      if (flaskMatch) {
        const routePath = flaskMatch[2];
        const opts = flaskMatch[3] || '';
        const methodsMatch = opts.match(/methods\s*=\s*\[([^\]]+)\]/i);
        const rawMethods = methodsMatch
          ? methodsMatch[1]
              .split(',')
              .map((s) => s.replace(/['"\s]/g, '').toUpperCase())
              .filter((m): m is DiscoveredApiRoute['method'] =>
                ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(m)
              )
          : (['GET'] as DiscoveredApiRoute['method'][]);
        for (const method of rawMethods) {
          const key = `${method}:${routePath}`;
          if (!seen.has(key)) {
            seen.add(key);
            routes.push({
              id: `${method}_${routePath}`,
              method,
              path: routePath,
              filePath: file.path,
              line: lineNum,
              pathParams: extractPathParams(routePath),
              framework: 'flask',
            });
          }
        }
        continue;
      }

      // 4. Raw Node http (`url.pathname === '/api/...' && req.method === 'POST'` or `pathname === '/api/...'`)
      const nodePathMatch = lineText.match(/(?:pathname|req\.url)\s*===\s*(['"])(\/api\/[^'"\s]*)\1/);
      if (nodePathMatch) {
        const routePath = nodePathMatch[2];
        const methodInLine = lineText.match(/req\.method\s*===\s*(['"])(GET|POST|PUT|PATCH|DELETE)\1/i);
        const method = (methodInLine ? methodInLine[2].toUpperCase() : 'GET') as DiscoveredApiRoute['method'];
        const key = `${method}:${routePath}`;
        if (!seen.has(key)) {
          seen.add(key);
          routes.push({
            id: `${method}_${routePath}`,
            method,
            path: routePath,
            filePath: file.path,
            line: lineNum,
            pathParams: extractPathParams(routePath),
            framework: 'node_http',
          });
        }
      }
    }
  }

  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

/**
 * Validates and normalizes a relative path sent to the project's local preview server
 * so the API Explorer test proxy can never target external URLs or arbitrary hosts.
 */
export function normalizeLocalPreviewTestPath(rawPath: string): { ok: true; path: string } | { ok: false; error: string } {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return { ok: false, error: 'Endpoint path must start with a single "/" (e.g. /api/health).' };
  }
  if (/[\r\n\0]/.test(trimmed)) {
    return { ok: false, error: 'Endpoint path contains invalid characters.' };
  }
  if (trimmed.length > 1024) {
    return { ok: false, error: 'Endpoint path is too long.' };
  }
  return { ok: true, path: trimmed };
}
