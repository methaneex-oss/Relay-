import { useEffect, useState, type FormEvent } from 'react';
import {
  KeyRound,
  TerminalSquare,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Trash2,
  Eye,
  EyeOff,
  RotateCw,
  ArrowRight,
  ShieldAlert,
  Plug,
  Database,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  HelpCircle,
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { humanizeProviderId } from '../core/formatting';
import { getCredentialSetupGuides } from '../core/platformTopology';
import type {
  AccountIntegrationInfo,
  ProviderConfig,
  SaasConnectorRecord,
  SaasOAuthProviderId,
  SaasProviderReadiness,
} from '../core/types';

export interface SavedConnection {
  id: string;
  label: string;
  provider_id: string;
  adapter_type: string;
  base_url: string;
  secret_hint: string;
  share_scope: 'personal' | 'workspace';
  status: string;
  last_error_category: string | null;
  last_error_message: string | null;
  catalog_fetched_at: string | null;
  modelCount: number;
}

interface ConnectionScreenProps {
  connections: SavedConnection[];
  providers: ProviderConfig[];
  accountIntegrations: AccountIntegrationInfo[];
  uiStrings: Record<string, string>;
  onRefreshConnections: () => Promise<void>;
  onConnectionSynced?: () => Promise<void>;
  onContinueToModels: () => void;
  onExploreReadOnly: () => void;
}

export function ConnectionScreen({
  connections,
  providers,
  accountIntegrations,
  uiStrings,
  onRefreshConnections,
  onConnectionSynced,
  onContinueToModels,
  onExploreReadOnly,
}: ConnectionScreenProps) {
  const [activeTab, setActiveTab] = useState<'api_key' | 'cloud_saas' | 'agent_accounts'>('api_key');
  const [providerId, setProviderId] = useState<string>(providers[0]?.id ?? 'openrouter');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [shareScope, setShareScope] = useState<'personal' | 'workspace'>('personal');
  const [revealUnsent, setRevealUnsent] = useState(false);

  const [submitPhase, setSubmitPhase] = useState<'idle' | 'connecting' | 'loading_catalog' | 'done'>('idle');
  const [formError, setFormError] = useState<{ message: string; category?: string } | null>(null);
  const [catalogWarning, setCatalogWarning] = useState<{ connectionId: string; message: string } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [rotateKey, setRotateKey] = useState('');
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);

  const [saasConnectors, setSaasConnectors] = useState<SaasConnectorRecord[]>([]);
  const [saasProviders, setSaasProviders] = useState<SaasProviderReadiness[]>([]);
  const [neonEnvConfigured, setNeonEnvConfigured] = useState(false);
  const [oauthBusyProvider, setOauthBusyProvider] = useState<string | null>(null);
  const [pendingSaasOAuth, setPendingSaasOAuth] = useState<{ provider: SaasOAuthProviderId; url: string } | null>(null);
  const [saasMessage, setSaasMessage] = useState<string | null>(null);
  const [saasError, setSaasError] = useState<string | null>(null);
  const [neonApiKey, setNeonApiKey] = useState('');
  const [connectingNeon, setConnectingNeon] = useState(false);
  const [expandedSetup, setExpandedSetup] = useState<Record<string, boolean>>({});
  const [showKeysGuide, setShowKeysGuide] = useState(false);

  const activeProvider = providers.find((p) => p.id === providerId) ?? providers[0];
  const setupGuides = getCredentialSetupGuides();

  async function loadSaasConnectors() {
    try {
      const res = await apiFetch<{
        connectors: SaasConnectorRecord[];
        providers: SaasProviderReadiness[];
        neonEnvConfigured: boolean;
      }>('/api/saas-connectors');
      setSaasConnectors(res.connectors ?? []);
      setSaasProviders(res.providers ?? []);
      setNeonEnvConfigured(Boolean(res.neonEnvConfigured));
    } catch {
      // ignore if user lacks permission or transient
    }
  }

  useEffect(() => {
    void loadSaasConnectors();
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as { type?: string; provider?: string; accountLabel?: string; error?: string } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        setOauthBusyProvider(null);
        setPendingSaasOAuth(null);
        setSaasError(null);
        setSaasMessage(`Connected ${data.provider}: ${data.accountLabel || 'account ready'}.`);
        void loadSaasConnectors();
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        setOauthBusyProvider(null);
        setPendingSaasOAuth(null);
        setSaasError(data.error || `Failed to connect ${data.provider || 'OAuth provider'}.`);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!pendingSaasOAuth) return;
    let cancelled = false;
    const pollId = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const res = await apiFetch<{
          connectors: SaasConnectorRecord[];
          providers: SaasProviderReadiness[];
          neonEnvConfigured: boolean;
        }>('/api/saas-connectors');
        if (cancelled) return;
        setSaasConnectors(res.connectors ?? []);
        setSaasProviders(res.providers ?? []);
        setNeonEnvConfigured(Boolean(res.neonEnvConfigured));
        const match = (res.connectors ?? []).find((c) => c.provider === pendingSaasOAuth.provider);
        if (match) {
          setPendingSaasOAuth(null);
          setOauthBusyProvider(null);
          setSaasMessage(`Connected ${match.provider}: ${match.accountLabel || 'account ready'}.`);
        }
      } catch {
        // transient poll error ignored
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(pollId);
    };
  }, [pendingSaasOAuth]);

  async function handleStartOAuth(provider: SaasOAuthProviderId) {
    setSaasError(null);
    setSaasMessage(null);
    setOauthBusyProvider(provider);
    try {
      const res = await apiFetch<{ url: string }>(`/api/oauth/${provider}/url`);
      setPendingSaasOAuth({ provider, url: res.url });
      const link = document.createElement('a');
      link.href = res.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch (err) {
      setOauthBusyProvider(null);
      setPendingSaasOAuth(null);
      setSaasError(err instanceof Error ? err.message : `Unable to launch ${provider} OAuth.`);
    }
  }

  async function handleConnectNeon(e: FormEvent) {
    e.preventDefault();
    if (!neonApiKey.trim() || connectingNeon) return;
    setConnectingNeon(true);
    setSaasError(null);
    setSaasMessage(null);
    try {
      const res = await apiFetch<{ connector: SaasConnectorRecord }>('/api/saas-connectors/neon', {
        method: 'POST',
        body: JSON.stringify({ apiKey: neonApiKey.trim() }),
      });
      setNeonApiKey('');
      setSaasMessage(`Connected Neon Postgres (${res.connector.accountLabel}).`);
      await loadSaasConnectors();
    } catch (err) {
      setSaasError(err instanceof Error ? err.message : 'Unable to connect Neon API key.');
    } finally {
      setConnectingNeon(false);
    }
  }

  async function handleDisconnectSaas(provider: string) {
    setSaasError(null);
    setSaasMessage(null);
    try {
      await apiFetch(`/api/saas-connectors/${provider}`, { method: 'DELETE' });
      await loadSaasConnectors();
    } catch (err) {
      setSaasError(err instanceof Error ? err.message : 'Unable to disconnect integration.');
    }
  }

  async function handleConnect(e: FormEvent) {
    e.preventDefault();
    if (!apiKey.trim() || submitPhase === 'connecting' || submitPhase === 'loading_catalog') return;

    setFormError(null);
    setCatalogWarning(null);
    setSuccessMessage(null);
    setSubmitPhase('connecting');

    try {
      const res = await apiFetch<{
        connection: SavedConnection;
        catalog: { ok: boolean; count?: number; error?: { message: string; category: string } };
        autoTeam?: { teamId: string; agentCount: number } | null;
      }>('/api/connections', {
        method: 'POST',
        body: JSON.stringify({
          providerId,
          label: label.trim() || `${activeProvider?.name || providerId} Key`,
          apiKey: apiKey.trim(),
          baseUrl: activeProvider?.requiresEndpointInput ? baseUrl.trim() : undefined,
          shareScope,
        }),
      });

      setApiKey('');
      setLabel('');
      setRevealUnsent(false);
      await onRefreshConnections();
      await onConnectionSynced?.();

      if (res.catalog.ok) {
        setSubmitPhase('done');
        const autoNote = res.autoTeam
          ? ` AI team updated (${res.autoTeam.agentCount} specialists).`
          : '';
        setSuccessMessage(
          `Connected "${res.connection.label}" and loaded ${res.catalog.count ?? 0} model(s).${autoNote}`
        );
      } else {
        setSubmitPhase('done');
        setCatalogWarning({
          connectionId: res.connection.id,
          message:
            res.catalog.error?.message ||
            'Connection validated and saved, but live model discovery failed.',
        });
      }
    } catch (err) {
      setSubmitPhase('idle');
      if (err instanceof ApiError) {
        setFormError({ message: err.message, category: err.category });
      } else {
        setFormError({ message: err instanceof Error ? err.message : 'Connection failed.' });
      }
    }
  }

  async function handleRetryCatalog(connectionId: string) {
    setCatalogWarning(null);
    setFormError(null);
    setSubmitPhase('loading_catalog');
    try {
      const res = await apiFetch<{ ok: boolean; count: number }>(`/api/connections/${connectionId}/refresh-catalog`, {
        method: 'POST',
      });
      await onRefreshConnections();
      await onConnectionSynced?.();
      setSuccessMessage(`Catalog refreshed: ${res.count} model(s) loaded.`);
    } catch (err) {
      setCatalogWarning({
        connectionId,
        message: err instanceof Error ? err.message : 'Catalog refresh failed.',
      });
    } finally {
      setSubmitPhase('idle');
    }
  }

  async function handleRotate(connectionId: string) {
    if (!rotateKey.trim()) return;
    setFormError(null);
    try {
      await apiFetch(`/api/connections/${connectionId}/rotate`, {
        method: 'POST',
        body: JSON.stringify({ apiKey: rotateKey.trim() }),
      });
      setRotatingId(null);
      setRotateKey('');
      await onRefreshConnections();
      await onConnectionSynced?.();
      setSuccessMessage('Credential rotated and validated.');
    } catch (err) {
      setFormError({ message: err instanceof Error ? err.message : 'Rotation failed.' });
    }
  }

  async function handleDisconnect(connectionId: string) {
    setFormError(null);
    try {
      await apiFetch(`/api/connections/${connectionId}`, { method: 'DELETE' });
      await onRefreshConnections();
      await onConnectionSynced?.();
    } catch (err) {
      setFormError({ message: err instanceof Error ? err.message : 'Unable to disconnect credential.' });
    } finally {
      setDisconnectingId(null);
    }
  }

  const activeCount = connections.filter((c) => c.status === 'active' || c.status === 'degraded').length;
  const connectedSaasCount = saasConnectors.length;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            Integrations
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
            Connect AI model providers, 1-click cloud apps, or inspect local coding tools. Secrets stay encrypted on the server.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {activeCount > 0 ? (
            <button
              type="button"
              onClick={onContinueToModels}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs rounded-lg transition-colors whitespace-nowrap"
            >
              <span>Browse models ({activeCount})</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onExploreReadOnly}
              className="px-4 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              {uiStrings.exploreReadOnlyLabel || 'Back to Home'}
            </button>
          )}
        </div>
      </div>

      {/* Category Switcher */}
      <div
        role="tablist"
        aria-label="Integration categories"
        className="inline-flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'api_key'}
          onClick={() => setActiveTab('api_key')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
            activeTab === 'api_key'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
          <span>AI Providers ({connections.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'cloud_saas'}
          onClick={() => setActiveTab('cloud_saas')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
            activeTab === 'cloud_saas'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Plug className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Cloud &amp; SaaS ({connectedSaasCount})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'agent_accounts'}
          onClick={() => setActiveTab('agent_accounts')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
            activeTab === 'agent_accounts'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <TerminalSquare className="w-3.5 h-3.5" aria-hidden="true" />
          <span>CLI Agents</span>
        </button>
      </div>

      {/* TAB 1: AI PROVIDERS */}
      {activeTab === 'api_key' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
            <button
              type="button"
              aria-expanded={showKeysGuide}
              onClick={() => setShowKeysGuide((v) => !v)}
              className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors"
            >
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <HelpCircle className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
                <span>Where do I get AI provider keys &amp; how do they work?</span>
              </span>
              {showKeysGuide ? (
                <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
              )}
            </button>
            {showKeysGuide && (
              <div className="px-5 pb-4 pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {setupGuides
                  .filter((g) => g.category === 'ai_provider')
                  .map((g) => (
                    <div key={g.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{g.title}</span>
                        <a
                          href={g.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-900 dark:text-slate-100 underline shrink-0"
                        >
                          <span>{g.urlLabel}</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">{g.summary}</p>
                      <ol className="list-decimal pl-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {g.steps.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
              Add an AI provider key
            </h2>
            <form onSubmit={handleConnect} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="conn-provider" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Provider
                  </label>
                  <select
                    id="conn-provider"
                    value={providerId}
                    onChange={(e) => {
                      setProviderId(e.target.value);
                      setFormError(null);
                    }}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="conn-label" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Label (optional)
                  </label>
                  <input
                    id="conn-label"
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={`${activeProvider?.name || 'Provider'} Key`}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
                  />
                </div>
              </div>

              {activeProvider?.prerequisites && (
                <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                  Prerequisites: {activeProvider.prerequisites}
                </p>
              )}

              {activeProvider?.requiresEndpointInput && (
                <div className="space-y-2">
                  <div>
                    <label htmlFor="conn-baseurl" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Compatible HTTPS Base URL
                    </label>
                    <input
                      id="conn-baseurl"
                      type="url"
                      required
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.example.com/v1"
                      className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
                    />
                  </div>
                  <div
                    role="note"
                    className="text-[11px] text-slate-600 dark:text-slate-300 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/60 rounded-lg p-2.5 leading-relaxed"
                  >
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Self-hosted &amp; security note:</span>{' '}
                    Server SSRF protection blocks <code className="font-mono">localhost</code>, <code className="font-mono">127.0.0.1</code>, <code className="font-mono">.local</code>, and private LAN IPs. Use a public HTTPS endpoint (or expose a local Ollama / LM Studio server behind an HTTPS tunnel).
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="conn-apikey" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  API key
                </label>
                <div className="relative">
                  <input
                    id="conn-apikey"
                    type={revealUnsent ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Paste your API key"
                    autoComplete="off"
                    className="w-full px-3 py-2.5 pr-10 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
                  />
                  <button
                    type="button"
                    aria-label={revealUnsent ? 'Hide unsent API key' : 'Reveal unsent API key'}
                    onClick={() => setRevealUnsent((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    {revealUnsent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-2">
                <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="shareScope"
                      checked={shareScope === 'personal'}
                      onChange={() => setShareScope('personal')}
                      className="accent-indigo-600 dark:accent-indigo-500"
                    />
                    <span>Personal only</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="shareScope"
                      checked={shareScope === 'workspace'}
                      onChange={() => setShareScope('workspace')}
                      className="accent-indigo-600 dark:accent-indigo-500"
                    />
                    <span>Shared with team</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={!apiKey.trim() || submitPhase === 'connecting' || submitPhase === 'loading_catalog'}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                >
                  {submitPhase === 'connecting'
                    ? 'Connecting...'
                    : submitPhase === 'loading_catalog'
                    ? 'Loading models...'
                    : uiStrings.connectButtonLabel || 'Connect'}
                </button>
              </div>
            </form>

            {formError && (
              <div role="alert" className="mt-4 p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold">
                    Connection failed {formError.category ? `· ${formError.category.replace(/_/g, ' ')}` : ''}
                  </div>
                  <p className="mt-0.5">{formError.message}</p>
                </div>
              </div>
            )}

            {catalogWarning && (
              <div role="status" className="mt-4 p-3 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 rounded-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <div className="font-semibold">Key saved, but model discovery failed</div>
                  <p className="mt-0.5">{catalogWarning.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRetryCatalog(catalogWarning.connectionId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-700 text-white rounded-md hover:bg-amber-800 shrink-0 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            {successMessage && (
              <div role="status" className="mt-4 p-3 text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{successMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={onContinueToModels}
                  className="px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 whitespace-nowrap"
                >
                  Browse models
                </button>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Saved keys ({connections.length})
            </h2>

            {connections.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-sm text-slate-600 dark:text-slate-300">
                No AI provider keys saved yet. Add a key above to start generating apps.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
                {connections.map((c) => (
                  <div key={c.id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {c.label}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span>{humanizeProviderId(c.provider_id)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{c.secret_hint}</span>
                          <span aria-hidden="true">·</span>
                          <span>{c.share_scope === 'workspace' ? 'Shared with team' : 'Personal only'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{c.modelCount} model(s)</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              c.status === 'active'
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : c.status === 'degraded'
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-red-700 dark:text-red-400 font-medium'
                            }
                          >
                            {c.status === 'active' ? 'Connected' : c.status === 'degraded' ? 'Needs attention' : c.status}
                          </span>
                        </div>
                        {c.last_error_message && (
                          <div className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">
                            {c.last_error_category}: {c.last_error_message}
                          </div>
                        )}
                      </div>

                      {c.status !== 'disconnected' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRetryCatalog(c.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md whitespace-nowrap"
                          >
                            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Refresh</span>
                          </button>
                          {c.secret_hint !== 'env:GEMINI_API_KEY' && (
                            <button
                              type="button"
                              onClick={() => setRotatingId(rotatingId === c.id ? null : c.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md whitespace-nowrap"
                            >
                              <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Rotate</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDisconnectingId(disconnectingId === c.id ? null : c.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {rotatingId === c.id && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <input
                          type="password"
                          value={rotateKey}
                          onChange={(e) => setRotateKey(e.target.value)}
                          placeholder="Enter replacement API key"
                          aria-label="Replacement API key"
                          className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
                        />
                        <button
                          type="button"
                          onClick={() => handleRotate(c.id)}
                          className="px-3 py-2 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs rounded-md whitespace-nowrap"
                        >
                          Save new key
                        </button>
                      </div>
                    )}

                    {disconnectingId === c.id && (
                      <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-800 dark:text-red-200">
                        <span>
                          Removing this key stops future model calls using it. Existing project files stay safe.
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setDisconnectingId(null)}
                            className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDisconnect(c.id)}
                            className="px-2.5 py-1.5 bg-red-700 text-white rounded hover:bg-red-800"
                          >
                            Confirm remove
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: 1-CLICK CLOUD & SAAS CONNECTORS */}
      {activeTab === 'cloud_saas' && (
        <section className="space-y-4">
          <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <p className="text-slate-600 dark:text-slate-300">
              1-click OAuth connects require the host owner to configure OAuth Client credentials. If unavailable, you can still deploy using your personal GitHub, Vercel, or Neon tokens inside any project&apos;s Publish or Backend tab.
            </p>
            <a
              href="https://vercel.com/account/tokens"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-slate-900 dark:text-slate-100 font-medium underline whitespace-nowrap shrink-0"
            >
              <span>Get Vercel token</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          </div>

          {saasError && (
            <div role="alert" className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg">
              {saasError}
            </div>
          )}
          {saasMessage && (
            <div role="status" className="p-3 text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg">
              {saasMessage}
            </div>
          )}
          {pendingSaasOAuth && (
            <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-900 dark:text-slate-100">
                Waiting for {pendingSaasOAuth.provider} authorization in the new tab...
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={pendingSaasOAuth.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs rounded-md"
                >
                  <span>Open authorization</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setPendingSaasOAuth(null);
                    setOauthBusyProvider(null);
                  }}
                  className="px-2.5 py-1 text-[11px] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {saasProviders.map((prov) => {
              const connected = saasConnectors.find((c) => c.provider === prov.provider);
              const busy = oauthBusyProvider === prov.provider;
              const setupOpen = Boolean(expandedSetup[prov.provider]);
              return (
                <div
                  key={prov.provider}
                  className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-4 shadow-xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">{prov.name}</div>
                      {connected ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{connected.accountLabel}</span>
                        </span>
                      ) : prov.configured ? (
                        <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Ready to connect</span>
                      ) : (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400">Host OAuth not set</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{prov.description}</p>

                    {!prov.configured && !connected && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSetup((prev) => ({
                              ...prev,
                              [prov.provider]: !prev[prov.provider],
                            }))
                          }
                          aria-expanded={setupOpen}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          {setupOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>Setup instructions</span>
                        </button>
                        {setupOpen && (
                          <div className="mt-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                            <div>
                              Server env vars:{' '}
                              <span className="font-mono text-slate-900 dark:text-slate-100">{prov.envClientIdKey}</span> &amp;{' '}
                              <span className="font-mono text-slate-900 dark:text-slate-100">{prov.envClientSecretKey}</span>
                            </div>
                            {prov.callbackPaths[0] && (
                              <div className="font-mono text-[11px] break-all">
                                Callback: {prov.callbackPaths[0]}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    {connected ? (
                      <button
                        type="button"
                        onClick={() => void handleDisconnectSaas(prov.provider)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Disconnect</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!prov.configured || busy}
                        onClick={() => void handleStartOAuth(prov.provider)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{busy ? 'Authorizing...' : `Connect ${prov.name}`}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Neon Cloud Postgres */}
            {(() => {
              const neonConn = saasConnectors.find((c) => c.provider === 'neon');
              return (
                <div className="md:col-span-2 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-slate-100">
                      <Database className="w-4 h-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                      <span>Neon Cloud PostgreSQL</span>
                    </div>
                    {neonConn ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Connected ({neonConn.accountLabel})</span>
                      </span>
                    ) : neonEnvConfigured ? (
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        Ready via server key
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500 dark:text-slate-400">Auto-provision Postgres databases</span>
                    )}
                  </div>

                  {neonConn ? (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <span>Projects can create dedicated Neon Postgres databases inside the Backend tab with 1 click.</span>
                      <button
                        type="button"
                        onClick={() => void handleDisconnectSaas('neon')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 rounded-lg shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Disconnect</span>
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleConnectNeon} className="flex flex-wrap sm:flex-nowrap gap-2">
                      <input
                        type="password"
                        aria-label="Neon API Key"
                        value={neonApiKey}
                        onChange={(e) => setNeonApiKey(e.target.value)}
                        placeholder="Paste Neon API key to enable 1-click Postgres creation"
                        className="flex-1 min-w-0 px-3 py-2 font-mono text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
                      />
                      <button
                        type="submit"
                        disabled={!neonApiKey.trim() || connectingNeon}
                        className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs disabled:opacity-45 rounded-lg whitespace-nowrap transition-colors"
                      >
                        {connectingNeon ? 'Verifying...' : 'Connect Neon'}
                      </button>
                    </form>
                  )}
                </div>
              );
            })()}
          </div>
        </section>
      )}

      {/* TAB 3: CODING AGENT CLI ACCOUNTS */}
      {activeTab === 'agent_accounts' && (
        <section className="space-y-3">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Shows local CLI coding-agent tools detected on the server host.
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {accountIntegrations.map((item) => (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.name}</h3>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{item.availability === 'available' ? 'Ready on host' : 'CLI missing on host'}</span>
                  </span>
                </div>
                <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 space-y-1">
                  <div>Auth method: {item.authMethod}</div>
                  <div>Dependency: {item.dependency}</div>
                </div>
                <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.reason}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
