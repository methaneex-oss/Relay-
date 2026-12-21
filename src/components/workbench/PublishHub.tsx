import type { FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  Rocket,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { describeHostingTopology } from '../../core/platformTopology';
import type {
  DeploymentAuditIssue,
  DeploymentRecord,
  PlatformTopology,
  SaasConnectorRecord,
} from '../../core/types';

export interface DeployAuditState {
  issues: DeploymentAuditIssue[];
  artifacts: {
    dockerfile: string;
    dockerignore: string;
    deployManifest: string;
    buildCommand: string | null;
    publishDir: string;
  };
  revisionId: string | null;
}

interface PublishHubProps {
  projectId: string;
  projectName: string;
  customDomain: string;
  activeRevisionId: string;
  topology: PlatformTopology | null;
  deployAudit: DeployAuditState | null;
  deployments: DeploymentRecord[];
  deployArtifactTab: 'dockerfile' | 'manifest' | 'dockerignore';
  onChangeDeployArtifactTab: (tab: 'dockerfile' | 'manifest' | 'dockerignore') => void;
  showBuildArtifacts: boolean;
  onToggleBuildArtifacts: () => void;
  deployBusy: boolean;
  exportingZip: boolean;
  onRunDeployAudit: () => void;
  onExportZip: () => void;
  onPublishDeployment: (target: 'hosted_snapshot' | 'webhook' | 'github' | 'vercel') => void;
  customDomainDraft: string;
  onChangeCustomDomainDraft: (val: string) => void;
  savingDomain: boolean;
  domainSavedNotice: string | null;
  onSaveCustomDomain: (e: FormEvent) => void;
  githubConnector: SaasConnectorRecord | null;
  vercelConnector: SaasConnectorRecord | null;
  githubRepos: Array<{ fullName: string; defaultBranch: string; private: boolean; url: string }>;
  loadingGithubRepos: boolean;
  githubRepoSlug: string;
  onChangeGithubRepoSlug: (val: string) => void;
  githubBranch: string;
  onChangeGithubBranch: (val: string) => void;
  githubCommitMsg: string;
  onChangeGithubCommitMsg: (val: string) => void;
  githubToken: string;
  onChangeGithubToken: (val: string) => void;
  vercelProjectName: string;
  onChangeVercelProjectName: (val: string) => void;
  vercelToken: string;
  onChangeVercelToken: (val: string) => void;
  deployWebhookUrl: string;
  onChangeDeployWebhookUrl: (val: string) => void;
  expandedDeployLogId: string | null;
  onToggleDeployLogId: (id: string) => void;
}

const TARGET_LABELS: Record<DeploymentRecord['target'], string> = {
  hosted_snapshot: 'Hosted Snapshot',
  github: 'GitHub Push',
  vercel: 'Vercel Deploy',
  webhook: 'Webhook Deploy',
  bundle_export: 'ZIP Bundle',
};

const DEPLOY_STATUS_LABELS: Record<DeploymentRecord['status'], string> = {
  live: 'Live',
  building: 'Publishing',
  failed: 'Failed',
};

export function PublishHub({
  projectId,
  projectName,
  customDomain,
  activeRevisionId,
  topology,
  deployAudit,
  deployments,
  deployArtifactTab,
  onChangeDeployArtifactTab,
  showBuildArtifacts,
  onToggleBuildArtifacts,
  deployBusy,
  exportingZip,
  onRunDeployAudit,
  onExportZip,
  onPublishDeployment,
  customDomainDraft,
  onChangeCustomDomainDraft,
  savingDomain,
  domainSavedNotice,
  onSaveCustomDomain,
  githubConnector,
  vercelConnector,
  githubRepos,
  loadingGithubRepos,
  githubRepoSlug,
  onChangeGithubRepoSlug,
  githubBranch,
  onChangeGithubBranch,
  githubCommitMsg,
  onChangeGithubCommitMsg,
  githubToken,
  onChangeGithubToken,
  vercelProjectName,
  onChangeVercelProjectName,
  vercelToken,
  onChangeVercelToken,
  deployWebhookUrl,
  onChangeDeployWebhookUrl,
  expandedDeployLogId,
  onToggleDeployLogId,
}: PublishHubProps) {
  const hostingInfo = topology?.hosting ? describeHostingTopology(topology, projectId) : null;

  return (
    <div className="space-y-5 text-xs">
      {/* Actions & Publishing Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Publish &amp; Custom Domains
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            Revision: {deployAudit?.revisionId || activeRevisionId || 'none'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={deployBusy}
            onClick={onRunDeployAudit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Run Security Audit</span>
          </button>
          <button
            type="button"
            disabled={exportingZip}
            onClick={onExportZip}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download ZIP</span>
          </button>
          <button
            type="button"
            disabled={deployBusy}
            onClick={() => onPublishDeployment('hosted_snapshot')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg whitespace-nowrap shadow-xs transition-colors"
          >
            <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{deployBusy ? 'Publishing...' : 'Publish Live Snapshot'}</span>
          </button>
        </div>
      </div>

      {/* Where Published Apps Live */}
      <div className="p-3 rounded-lg bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-slate-900 dark:text-slate-100">Built-in Hosting Path:</span>{' '}
          <code className="font-mono text-slate-900 dark:text-slate-100">
            {hostingInfo ? hostingInfo.builtInPath : `/hosted/${projectId}/`}
          </code>
        </div>
        <a
          href={`/hosted/${projectId}/`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100 hover:underline whitespace-nowrap"
        >
          <span>Open hosted route</span>
          <ExternalLink className="w-3 h-3" aria-hidden="true" />
        </a>
      </div>

      {/* Security & Readiness Audit */}
      <div className="space-y-2">
        <div className="font-semibold text-slate-900 dark:text-slate-100">
          Pre-Deploy Readiness &amp; Secret Leak Audit
        </div>
        {!deployAudit ? (
          <div className="text-slate-500 dark:text-slate-400">Loading deployment readiness audit...</div>
        ) : deployAudit.issues.length === 0 ? (
          <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>No secret leaks, syntax errors, or blocking deployment issues detected.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {deployAudit.issues.map((issue, idx) => (
              <div key={`${issue.code}_${idx}`} className="p-3 bg-white dark:bg-slate-900 flex items-start gap-2.5">
                {issue.severity === 'error' ? (
                  <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="space-y-0.5 min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    <span className="font-mono text-[11px] mr-1.5">[{issue.severity}]</span>
                    {issue.code}
                    {issue.filePath ? (
                      <span className="font-mono text-slate-500 dark:text-slate-400 ml-1.5">({issue.filePath})</span>
                    ) : null}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{issue.message}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Custom Domain Routing */}
      <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
            <Globe className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
            <span>Custom Domain Routing</span>
          </div>
          {Boolean(customDomain) && (
            <a
              href={`https://${customDomain}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              <span>https://{customDomain}/</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}
        </div>
        <form onSubmit={onSaveCustomDomain} className="flex flex-wrap sm:flex-nowrap gap-2">
          <input
            type="text"
            aria-label="Custom domain hostname"
            value={customDomainDraft}
            onChange={(e) => onChangeCustomDomainDraft(e.target.value)}
            placeholder="app.yourdomain.com (leave blank to clear)"
            className="flex-1 min-w-0 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          />
          <button
            type="submit"
            disabled={savingDomain}
            className="px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 rounded-md whitespace-nowrap transition-colors"
          >
            {savingDomain ? 'Saving...' : 'Save Domain'}
          </button>
        </form>
        {domainSavedNotice && (
          <div role="status" className="text-[11px] text-emerald-700 dark:text-emerald-400">
            {domainSavedNotice}
          </div>
        )}
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {hostingInfo
            ? hostingInfo.customDomainSummary
            : 'Point a DNS CNAME record to your public app host with TLS termination enabled so requests route to your published snapshot.'}
        </p>
      </div>

      {/* Direct GitHub & Vercel Publishing */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Push to GitHub Repository</span>
            </div>
            {githubConnector && (
              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Connected · {githubConnector.accountLabel}
              </span>
            )}
          </div>
          {githubConnector && (
            <select
              aria-label="Select connected GitHub repository"
              value={githubRepos.some((r) => r.fullName === githubRepoSlug) ? githubRepoSlug : ''}
              onChange={(e) => {
                const selected = githubRepos.find((r) => r.fullName === e.target.value);
                if (selected) {
                  onChangeGithubRepoSlug(selected.fullName);
                  onChangeGithubBranch(selected.defaultBranch || 'main');
                }
              }}
              className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            >
              <option value="">
                {loadingGithubRepos ? 'Loading connected GitHub repositories...' : '-- Pick from connected GitHub repos --'}
              </option>
              {githubRepos.map((repo) => (
                <option key={repo.fullName} value={repo.fullName}>
                  {repo.fullName} {repo.private ? '(private)' : '(public)'}
                </option>
              ))}
            </select>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              aria-label="GitHub repository slug"
              value={githubRepoSlug}
              onChange={(e) => onChangeGithubRepoSlug(e.target.value)}
              placeholder="owner/repo"
              className="px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
            <input
              type="text"
              aria-label="GitHub target branch"
              value={githubBranch}
              onChange={(e) => onChangeGithubBranch(e.target.value)}
              placeholder="main"
              className="px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>
          <input
            type="text"
            aria-label="GitHub commit message"
            value={githubCommitMsg}
            onChange={(e) => onChangeGithubCommitMsg(e.target.value)}
            placeholder="Commit message (optional)"
            className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          />
          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <input
              type="password"
              aria-label="GitHub Personal Access Token"
              value={githubToken}
              onChange={(e) => onChangeGithubToken(e.target.value)}
              placeholder={
                githubConnector
                  ? 'Optional PAT (leave blank to use connected account)'
                  : 'GitHub PAT (or connect in Connections)'
              }
              className="flex-1 min-w-0 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
            <button
              type="button"
              disabled={deployBusy || !githubRepoSlug.trim() || (!githubToken.trim() && !githubConnector)}
              onClick={() => onPublishDeployment('github')}
              className="px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 rounded-md whitespace-nowrap transition-colors"
            >
              Push Commit
            </button>
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Deploy to Vercel (Production URL)</span>
            </div>
            {vercelConnector && (
              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Connected · {vercelConnector.accountLabel}
              </span>
            )}
          </div>
          <input
            type="text"
            aria-label="Vercel project name"
            value={vercelProjectName}
            onChange={(e) => onChangeVercelProjectName(e.target.value)}
            placeholder={`Project slug (default: ${(projectName || 'relay-app').toLowerCase().replace(/[^a-z0-9-]+/g, '-')})`}
            className="w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          />
          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <input
              type="password"
              aria-label="Vercel API Token"
              value={vercelToken}
              onChange={(e) => onChangeVercelToken(e.target.value)}
              placeholder={
                vercelConnector
                  ? 'Optional Vercel Token (leave blank for connected account)'
                  : 'Vercel Token (or connect in Connections)'
              }
              className="flex-1 min-w-0 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
            <button
              type="button"
              disabled={deployBusy || (!vercelToken.trim() && !vercelConnector)}
              onClick={() => onPublishDeployment('vercel')}
              className="px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 rounded-md whitespace-nowrap transition-colors"
            >
              Deploy Vercel
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Uploads source files directly to Vercel&apos;s deployment API and records your live production URL below.
          </p>
        </div>
      </div>

      {/* External Deploy Webhook */}
      <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 space-y-2">
        <label htmlFor="deploy-webhook-input" className="block font-semibold text-slate-900 dark:text-slate-100">
          Trigger External Deploy Hook (Railway, Fly, Render, Custom CI)
        </label>
        <div className="flex flex-wrap sm:flex-nowrap gap-2">
          <input
            id="deploy-webhook-input"
            type="url"
            value={deployWebhookUrl}
            onChange={(e) => onChangeDeployWebhookUrl(e.target.value)}
            placeholder="https://api.vercel.com/v1/integrations/deploy/..."
            className="flex-1 min-w-0 px-3 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
          />
          <button
            type="button"
            disabled={deployBusy || !deployWebhookUrl.trim()}
            onClick={() => onPublishDeployment('webhook')}
            className="px-3.5 py-1.5 font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 rounded-lg whitespace-nowrap transition-colors"
          >
            Trigger Webhook Deploy
          </button>
        </div>
      </div>

      {/* Deployment History */}
      <div className="space-y-2">
        <div className="font-semibold text-slate-900 dark:text-slate-100">
          Deployments ({deployments.length})
        </div>
        {deployments.length === 0 ? (
          <div className="p-4 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg text-slate-500 dark:text-slate-400 text-center">
            No snapshots deployed yet. Click Publish Live Snapshot to build and host the active revision.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {deployments.map((d) => {
              const expanded = expandedDeployLogId === d.id;
              return (
                <div key={d.id} className="p-3 bg-white dark:bg-slate-900 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-medium ${
                          d.status === 'live'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : d.status === 'failed'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {DEPLOY_STATUS_LABELS[d.status] || d.status}
                      </span>
                      <span aria-hidden="true" className="text-slate-500 dark:text-slate-400">·</span>
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {TARGET_LABELS[d.target] || d.target} ·{' '}
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {d.revisionId || 'none'}
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {new Date(d.createdAt).toLocaleString()}
                      </span>
                      {d.hostedUrl && d.status === 'live' && (
                        <a
                          href={d.hostedUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md whitespace-nowrap transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          <span>
                            {d.target === 'github'
                              ? 'Open GitHub Repo'
                              : d.target === 'vercel'
                              ? 'Open Vercel URL'
                              : 'Open Hosted Snapshot'}
                          </span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleDeployLogId(d.id)}
                        className="px-2 py-1 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
                      >
                        {expanded ? 'Hide log' : 'Build log'}
                      </button>
                    </div>
                  </div>
                  {expanded && d.buildLog && (
                    <pre className="p-2.5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded font-mono text-[11px] overflow-x-auto max-h-48 whitespace-pre-wrap">
                      {d.buildLog}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Generated Container & Manifest Artifacts */}
      {deployAudit && (
        <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2.5">
          <button
            type="button"
            aria-expanded={showBuildArtifacts}
            onClick={onToggleBuildArtifacts}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
          >
            {showBuildArtifacts ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>Dockerfile &amp; Build Manifests ({deployAudit.artifacts.publishDir})</span>
          </button>

          {showBuildArtifacts && (
            <div className="space-y-2">
              <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                {(
                  [
                    ['dockerfile', 'Dockerfile'],
                    ['manifest', 'uab.deploy.json'],
                    ['dockerignore', '.dockerignore'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => onChangeDeployArtifactTab(k)}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded-md whitespace-nowrap transition-colors ${
                      deployArtifactTab === k
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <pre className="p-3 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-lg font-mono text-[11px] overflow-x-auto max-h-64">
                {deployArtifactTab === 'dockerfile'
                  ? deployAudit.artifacts.dockerfile
                  : deployArtifactTab === 'manifest'
                  ? deployAudit.artifacts.deployManifest
                  : deployAudit.artifacts.dockerignore}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
