import { useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Send, Waypoints, Clock, AlertCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { DiscoveredApiRoute } from '../core/apiExplorer';

interface ApiExplorerTabProps {
  projectId: string;
  hasActivePreview: boolean;
  onStartPreview: () => void;
}

interface ApiTestResponse {
  status: number;
  statusText: string;
  durationMs: number;
  headers: Record<string, string>;
  body: string;
  truncated?: boolean;
}

const METHOD_BADGE_CLASSES: Record<string, string> = {
  GET: 'text-emerald-700 dark:text-emerald-400',
  POST: 'text-slate-900 dark:text-slate-100',
  PUT: 'text-amber-700 dark:text-amber-400',
  PATCH: 'text-amber-700 dark:text-amber-400',
  DELETE: 'text-red-700 dark:text-red-400',
};

export function ApiExplorerTab({ projectId, hasActivePreview, onStartPreview }: ApiExplorerTabProps) {
  const [routes, setRoutes] = useState<DiscoveredApiRoute[]>([]);
  const [loadingRoutes, setLoadingRoutes] = useState(true);
  const [method, setMethod] = useState<DiscoveredApiRoute['method']>('GET');
  const [targetPath, setTargetPath] = useState('/api/health');
  const [previewRole, setPreviewRole] = useState<'auto' | 'guest' | 'user' | 'admin'>('auto');
  const [requestBody, setRequestBody] = useState('{\n  \n}');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<ApiTestResponse | null>(null);

  async function loadRoutes() {
    setLoadingRoutes(true);
    try {
      const res = await apiFetch<{ routes: DiscoveredApiRoute[] }>(`/api/projects/${projectId}/api-routes`);
      setRoutes(res.routes);
      if (res.routes.length > 0 && targetPath === '/api/health') {
        setMethod(res.routes[0].method);
        setTargetPath(res.routes[0].path);
      }
    } catch {
      setRoutes([]);
    } finally {
      setLoadingRoutes(false);
    }
  }

  useEffect(() => {
    void loadRoutes();
  }, [projectId]);

  async function handleSendRequest(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const res = await apiFetch<ApiTestResponse>(`/api/projects/${projectId}/api-test`, {
        method: 'POST',
        body: JSON.stringify({
          method,
          path: targetPath.trim(),
          previewRole,
          body: ['POST', 'PUT', 'PATCH'].includes(method) ? requestBody : undefined,
        }),
      });
      setResponse(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Endpoint request failed.');
    } finally {
      setSending(false);
    }
  }

  function formatPrettyBody(raw: string): string {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            API Route Explorer &amp; Live Endpoint Tester
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Auto-discovered backend routes tested live against your running app preview.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRoutes()}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingRoutes ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Scan routes</span>
        </button>
      </div>

      {!hasActivePreview && (
        <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg flex flex-wrap items-center justify-between gap-2 text-amber-900 dark:text-amber-200">
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Start the project Preview server before sending live endpoint requests.</span>
          </span>
          <button
            type="button"
            onClick={onStartPreview}
            className="px-2.5 py-1 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md whitespace-nowrap transition-colors"
          >
            Open Preview
          </button>
        </div>
      )}

      {/* Discovered Routes List */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-slate-900">
        <div className="px-3 py-2 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <Waypoints className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
            <span>Detected Endpoints ({routes.length})</span>
          </span>
        </div>
        {routes.length === 0 ? (
          <div className="p-4 text-slate-500 dark:text-slate-400 text-center">
            No Express, Node HTTP, FastAPI, or Flask routes matched yet. You can still test any custom path below.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-48 overflow-y-auto">
            {routes.map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => {
                  setMethod(rt.method);
                  setTargetPath(rt.path);
                  setResponse(null);
                  setError(null);
                }}
                className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ${
                  method === rt.method && targetPath === rt.path ? 'bg-slate-100 dark:bg-slate-800' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-12 shrink-0 text-[11px] font-mono font-semibold ${METHOD_BADGE_CLASSES[rt.method] || 'text-slate-600 dark:text-slate-300'}`}>
                    {rt.method}
                  </span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 truncate">{rt.path}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                  {rt.filePath}:{rt.line}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Live Request Builder */}
      <form onSubmit={handleSendRequest} className="p-3 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg space-y-3">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <select
            aria-label="HTTP method"
            value={method}
            onChange={(e) => setMethod(e.target.value as DiscoveredApiRoute['method'])}
            className="px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          >
            {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>

          <input
            type="text"
            value={targetPath}
            onChange={(e) => setTargetPath(e.target.value)}
            aria-label="Endpoint path"
            placeholder="/api/records"
            className="flex-1 min-w-0 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          />

          <select
            aria-label="Test preview role"
            value={previewRole}
            onChange={(e) => setPreviewRole(e.target.value as 'auto' | 'guest' | 'user' | 'admin')}
            className="px-2 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          >
            <option value="auto">Role: Auto</option>
            <option value="guest">Role: Guest</option>
            <option value="user">Role: User</option>
            <option value="admin">Role: Admin</option>
          </select>

          <button
            type="submit"
            disabled={sending || !targetPath.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-md whitespace-nowrap shadow-xs transition-colors"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{sending ? 'Sending...' : 'Send request'}</span>
          </button>
        </div>

        {['POST', 'PUT', 'PATCH'].includes(method) && (
          <div>
            <label htmlFor="api-json-body" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              JSON Request Body
            </label>
            <textarea
              id="api-json-body"
              rows={4}
              value={requestBody}
              onChange={(e) => setRequestBody(e.target.value)}
              className="w-full p-2 font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>
        )}
      </form>

      {error && (
        <div role="alert" className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-lg">
          {error}
        </div>
      )}

      {response && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-3 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between tabular-nums">
            <span className={`font-mono font-semibold ${response.status < 400 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
              HTTP {response.status} {response.statusText}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <Clock className="w-3 h-3" aria-hidden="true" />
              <span>{response.durationMs} ms</span>
            </span>
          </div>
          <pre className="p-3 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100 overflow-x-auto max-h-64 whitespace-pre-wrap break-words">
            {formatPrettyBody(response.body) || '(empty response body)'}
          </pre>
        </div>
      )}
    </div>
  );
}
