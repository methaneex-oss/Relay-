import { useEffect, useState } from 'react';
import {
  Search,
  Check,
  Plus,
  Info,
  Copy,
  AlertTriangle,
  ArrowRight,
  X,
  BarChart3,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { deriveTelemetrySuccessPct, humanizeProviderId } from '../core/formatting';
import { sanitizeConnectionLabel } from '../core/teamAssembly';
import type {
  ModelCatalogEntry,
  ModelTelemetryRow,
  RecommendationScore,
  RecommendationSelectorConfig,
  RoleTemplate,
} from '../core/types';
import type { SavedConnection } from './ConnectionScreen';

export interface CatalogModelWithRec extends ModelCatalogEntry {
  recommendation?: RecommendationScore;
}

interface ModelCatalogScreenProps {
  connections: SavedConnection[];
  selectedRoutes: CatalogModelWithRec[];
  onToggleRoute: (model: CatalogModelWithRec) => void;
  onContinueToTeam: () => void;
  onGoToConnections: () => void;
  onGoToCreate?: () => void;
}

export function ModelCatalogScreen({
  connections,
  selectedRoutes,
  onToggleRoute,
  onContinueToTeam,
  onGoToConnections,
  onGoToCreate,
}: ModelCatalogScreenProps) {
  const [viewTab, setViewTab] = useState<'library' | 'scoreboard'>('library');
  const [telemetry, setTelemetry] = useState<ModelTelemetryRow[]>([]);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  const [models, setModels] = useState<CatalogModelWithRec[]>([]);
  const [selectors, setSelectors] = useState<Record<string, RecommendationSelectorConfig>>({});
  const [roles, setRoles] = useState<RoleTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [connectionId, setConnectionId] = useState('');
  const [pricing, setPricing] = useState<'all' | 'free' | 'paid' | 'unknown'>('all');
  const [capability, setCapability] = useState('');
  const [selector, setSelector] = useState('coding');
  const [sortBy, setSortBy] = useState<'fit' | 'cost' | 'name' | 'context' | 'latency'>('fit');
  const [roleId, setRoleId] = useState('');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [detailModel, setDetailModel] = useState<CatalogModelWithRec | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function loadTelemetry() {
    setTelemetryLoading(true);
    setTelemetryError(null);
    try {
      const res = await apiFetch<{ telemetry: ModelTelemetryRow[] }>('/api/analytics/models');
      setTelemetry(res.telemetry ?? []);
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : 'Failed to load live model telemetry.');
    } finally {
      setTelemetryLoading(false);
    }
  }

  useEffect(() => {
    if (viewTab === 'scoreboard') {
      void loadTelemetry();
    }
  }, [viewTab]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      search,
      connectionId,
      pricing,
      capability,
      selector,
      sortBy,
      roleId,
    });
    apiFetch<{
      models: CatalogModelWithRec[];
      selectors: Record<string, RecommendationSelectorConfig>;
      roles: RoleTemplate[];
    }>(`/api/catalog?${params.toString()}`)
      .then((res) => {
        if (!active) return;
        setModels(res.models);
        setSelectors(res.selectors);
        setRoles(res.roles);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load model catalog.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, connectionId, pricing, capability, selector, sortBy, roleId]);

  const selectedSet = new Set(selectedRoutes.map((m) => m.routeId));
  const availableRouteIds = new Set(models.filter((m) => m.available).map((m) => m.routeId));
  const unavailableSelected = selectedRoutes.filter(
    (s) => models.length > 0 && !availableRouteIds.has(s.routeId) && !connectionId && !search && pricing === 'all'
  );

  function copyText(text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedId(text);
    setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Models
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Pick AI models from your connected providers or inspect real speed, cost, and reliability telemetry.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg" role="tablist" aria-label="Models view">
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'library'}
              onClick={() => setViewTab('library')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'library'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Model Library
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'scoreboard'}
              onClick={() => setViewTab('scoreboard')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                viewTab === 'scoreboard'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Performance Scoreboard</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onContinueToTeam}
            disabled={selectedRoutes.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shadow-xs"
          >
            <span>Build team ({selectedRoutes.length})</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {viewTab === 'scoreboard' ? (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Aggregated strictly from completed and failed upstream model calls in this workspace.
            </div>
            <button
              type="button"
              disabled={telemetryLoading}
              onClick={() => void loadTelemetry()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${telemetryLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>

          {telemetryError && (
            <div role="alert" className="p-4 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl">
              {telemetryError}
            </div>
          )}

          {telemetryLoading && telemetry.length === 0 ? (
            <div className="h-44 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              Loading live model telemetry...
            </div>
          ) : telemetry.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4 shadow-xs">
              <div className="space-y-1.5">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  No live model calls recorded yet
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                  Send a chat message, start a build run, or run an Arena comparison to measure real latency, token efficiency, and reliability.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {onGoToCreate && (
                  <button
                    type="button"
                    onClick={onGoToCreate}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <span>Open Create Studio</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewTab('library')}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  Browse Model Library
                </button>
                {connections.length === 0 && (
                  <button
                    type="button"
                    onClick={onGoToConnections}
                    className="px-4 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/70 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Connect provider
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-xs">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="p-3 font-medium">Model</th>
                    <th className="p-3 font-medium">Provider / Key</th>
                    <th className="p-3 font-medium text-right">Calls</th>
                    <th className="p-3 font-medium text-right">Success</th>
                    <th className="p-3 font-medium text-right">Avg Latency</th>
                    <th className="p-3 font-medium text-right">Tokens (In / Out)</th>
                    <th className="p-3 font-medium text-right">Cost (USD)</th>
                    <th className="p-3 font-medium">Last Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {telemetry.map((row) => {
                    const successPct = deriveTelemetrySuccessPct(row.successCalls, row.totalCalls, row.successRate);
                    return (
                    <tr key={row.routeId}>
                      <td className="p-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{row.displayName || row.providerModelId}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{row.providerModelId}</div>
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-300">
                        {humanizeProviderId(row.providerId)} · {sanitizeConnectionLabel(row.connectionLabel, row.providerId)}
                      </td>
                      <td className="p-3 text-right text-slate-800 dark:text-slate-200">{row.totalCalls}</td>
                      <td className={`p-3 text-right font-medium ${
                        successPct >= 90
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : successPct >= 60
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}>
                        {successPct}% ({row.successCalls}/{row.totalCalls})
                      </td>
                      <td className="p-3 text-right text-slate-800 dark:text-slate-200">
                        {row.avgLatencyMs !== null ? `${Math.round(row.avgLatencyMs)}ms` : '—'}
                      </td>
                      <td className="p-3 text-right text-slate-800 dark:text-slate-200">
                        {row.totalInputTokens.toLocaleString()} / {row.totalOutputTokens.toLocaleString()}
                      </td>
                      <td className="p-3 text-right text-slate-800 dark:text-slate-200">${row.totalCostUsd.toFixed(4)}</td>
                      <td className="p-3 text-slate-500 dark:text-slate-400">
                        {row.lastErrorCategory ? row.lastErrorCategory.replace(/_/g, ' ') : 'None'}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <>

      <div className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-100/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center gap-2">
        <Info className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
        <span>
          Models are auto-selected for your engineering team unless you customize them here or compare alternatives in Performance Scoreboard.
        </span>
      </div>

      {/* Compact Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0 max-w-md">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search models..."
              aria-label="Search models"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg" role="group" aria-label="Pricing filter">
              {(
                [
                  ['all', 'All'],
                  ['free', 'Free ($0)'],
                  ['paid', 'Paid'],
                  ['unknown', 'Unknown'],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setPricing(val)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    pricing === val
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-expanded={showMoreFilters}
              onClick={() => setShowMoreFilters((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                showMoreFilters || connectionId || roleId || selector !== 'coding' || sortBy !== 'fit'
                  ? 'border-indigo-500 text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>More filters</span>
            </button>
          </div>
        </div>

        {/* Capability Filters */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <span className="text-xs text-slate-500 dark:text-slate-400 mr-1 font-medium">Capabilities:</span>
          {[
            ['', 'All capabilities'],
            ['reasoning', 'Reasoning'],
            ['tools', 'Tool Calling'],
            ['vision', 'Vision'],
            ['structuredOutput', 'Structured JSON'],
          ].map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              onClick={() => setCapability(val)}
              className={`px-3 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                capability === val
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {showMoreFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <select
              aria-label="Filter by connection"
              value={connectionId}
              onChange={(e) => setConnectionId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            >
              <option value="">All connections ({connections.length})</option>
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {sanitizeConnectionLabel(c.label, c.provider_id)} ({humanizeProviderId(c.provider_id)})
                </option>
              ))}
            </select>

            <select
              aria-label="Recommendation profile"
              value={selector}
              onChange={(e) => setSelector(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            >
              {Object.entries(selectors).map(([key, cfg]) => (
                <option key={key} value={key}>
                  Fit: {cfg.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Check role compatibility"
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            >
              <option value="">Any role</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  Role: {r.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort models"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            >
              <option value="fit">Sort: Best fit</option>
              <option value="cost">Sort: Lowest cost</option>
              <option value="context">Sort: Largest context</option>
              <option value="latency">Sort: Fastest latency</option>
              <option value="name">Sort: Name</option>
            </select>
          </div>
        )}
      </div>

      {/* Selected Tray */}
      {selectedRoutes.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Selected Models ({selectedRoutes.length})
              </div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {selectedRoutes.map((m) => (
                  <button
                    key={m.routeId}
                    type="button"
                    onClick={() => onToggleRoute(m)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md transition-colors"
                  >
                    <span className="max-w-[200px] truncate">{m.displayName}</span>
                    <span className="text-slate-500 dark:text-slate-400">· {sanitizeConnectionLabel(m.connectionLabel, m.providerId)}</span>
                    <X className="w-3 h-3 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={onContinueToTeam}
              className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 rounded-lg whitespace-nowrap shrink-0 transition-colors"
            >
              Build team
            </button>
          </div>
          {unavailableSelected.length > 0 && (
            <div className="mt-2.5 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {unavailableSelected.length} selected route(s) are no longer active in the latest catalog snapshot.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="p-4 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl">
          {error}
        </div>
      ) : models.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3 shadow-xs">
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No models match the active filters
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {connections.length === 0
              ? 'Connect an AI provider first to load its live model catalog.'
              : 'Try clearing search or switching the pricing filter.'}
          </p>
          {connections.length === 0 && (
            <button
              type="button"
              onClick={onGoToConnections}
              className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 rounded-lg transition-colors"
            >
              Connect provider
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {models.map((m) => {
            const isSelected = selectedSet.has(m.routeId);
            const priceLabel =
              m.pricingCategory === 'free'
                ? 'Free ($0 / $0)'
                : m.pricingCategory === 'paid'
                ? `$${m.inputPricePerM} in / $${m.outputPricePerM} out per 1M`
                : 'Provider API rate';
            const cleanDescription =
              m.description &&
              m.description.trim().toLowerCase() !== m.displayName.trim().toLowerCase() &&
              m.description.trim().toLowerCase() !== m.providerModelId.trim().toLowerCase()
                ? m.description
                : '';

            return (
              <article
                key={m.routeId}
                className={`flex flex-col justify-between bg-white dark:bg-slate-900 border rounded-xl p-4 transition-colors shadow-xs ${
                  isSelected
                    ? 'border-indigo-500 dark:border-indigo-400 ring-1 ring-indigo-500/30'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words leading-snug">
                      {m.displayName}
                    </h3>
                    {m.recommendation && (
                      <span
                        className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                          m.recommendation.confidenceLabel === 'Recommended'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : m.recommendation.confidenceLabel === 'Suggested'
                            ? 'text-indigo-700 dark:text-indigo-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {m.recommendation.confidenceLabel}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>{m.developer}</span>
                    <span aria-hidden="true">·</span>
                    <span>{sanitizeConnectionLabel(m.connectionLabel, m.providerId)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{m.contextLength ? `${Math.round(m.contextLength / 1000)}k ctx` : 'Standard ctx'}</span>
                  </div>

                  <div className="text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {priceLabel}
                    {typeof m.observedLatencyMs === 'number' && m.observedLatencyMs > 0 && (
                      <span className="text-slate-500 dark:text-slate-400 font-normal"> · {m.observedLatencyMs}ms avg</span>
                    )}
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    {[
                      m.capabilities.tools && 'Tools',
                      m.capabilities.structuredOutput && 'JSON',
                      m.capabilities.reasoning && 'Reasoning',
                      m.capabilities.vision && 'Vision',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Text only'}
                  </div>

                  {cleanDescription && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {cleanDescription}
                    </p>
                  )}

                  {m.recommendation && m.recommendation.incompatibilities.length > 0 && (
                    <div className="text-xs text-amber-700 dark:text-amber-400 flex items-start gap-1.5 pt-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{m.recommendation.incompatibilities[0]}</span>
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailModel(m)}
                    className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <Info className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Details</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleRoute(m)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-indigo-600 dark:border-indigo-500'
                        : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Selected</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add to team</span>
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Details Modal */}
      {detailModel && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="model-detail-title"
        >
          <div className="w-full max-w-lg max-h-[88vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="model-detail-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {detailModel.displayName}
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {sanitizeConnectionLabel(detailModel.connectionLabel, detailModel.providerId)} · {humanizeProviderId(detailModel.providerId)}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close model details"
                onClick={() => setDetailModel(null)}
                className="inline-flex items-center justify-center w-9 h-9 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <span className="font-mono break-all text-slate-900 dark:text-slate-100">
                  {detailModel.providerModelId}
                </span>
                <button
                  type="button"
                  onClick={() => copyText(detailModel.providerModelId)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800 shrink-0 text-slate-700 dark:text-slate-200"
                >
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  <span>{copiedId === detailModel.providerModelId ? 'Copied' : 'Copy ID'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums">
                <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                  <div className="text-slate-500 dark:text-slate-400">Input price / 1M</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {detailModel.inputPricePerM !== null ? `$${detailModel.inputPricePerM}` : 'Unknown'}
                  </div>
                </div>
                <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                  <div className="text-slate-500 dark:text-slate-400">Output price / 1M</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {detailModel.outputPricePerM !== null ? `$${detailModel.outputPricePerM}` : 'Unknown'}
                  </div>
                </div>
              </div>

              {Object.keys(detailModel.additionalFees).length > 0 && (
                <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1.5">
                  <div className="font-medium text-slate-700 dark:text-slate-300">Additional reported fees</div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums">
                    {Object.entries(detailModel.additionalFees).map(([feeKey, feeVal]) => (
                      <div key={feeKey} className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-0.5">
                        <dt className="text-slate-500 dark:text-slate-400 capitalize">{feeKey.replace(/_/g, ' ')}</dt>
                        <dd className="font-mono text-slate-900 dark:text-slate-100">${String(feeVal)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {detailModel.recommendation && (
                <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    Fit explanation ({detailModel.recommendation.evidenceBasis.replace(/_/g, ' ')})
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-400">
                    {detailModel.recommendation.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
