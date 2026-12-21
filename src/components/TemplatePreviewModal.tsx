import { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Rocket,
  Database,
  Code2,
  CheckCircle2,
  ShieldCheck,
  FileCode,
  Check,
  CreditCard,
  Monitor,
  Smartphone,
} from 'lucide-react';
import { deriveUniqueProjectName } from '../core/orchestration';
import {
  buildStarterTemplateFiles,
  extractTemplateSqliteTables,
  extractTemplateTestInfo,
  isNonBlankTemplateId,
  type StarterTemplateMeta,
} from '../core/templates';
import { buildTemplatePreviewSrcDoc } from '../core/templatePreviewRuntime';

interface TemplatePreviewModalProps {
  template: StarterTemplateMeta;
  existingProjectNames?: string[];
  experienceMode?: 'non_coder' | 'coder';
  onClose: () => void;
  onLaunch: (templateId: string, name: string, tagline: string, customTemplateId?: string) => void;
  launching?: boolean;
}

type PreviewTab = 'interactive' | 'code' | 'schema' | 'tests';

const CATEGORY_DISPLAY_LABELS: Record<string, string> = {
  ecommerce: 'E-Commerce',
  landing: 'Landing',
  ai: 'AI Tools',
  saas: 'SaaS',
  mobile: 'Mobile',
  saved: 'Saved',
};

export function TemplatePreviewModal({
  template,
  existingProjectNames = [],
  experienceMode = 'coder',
  onClose,
  onLaunch,
  launching = false,
}: TemplatePreviewModalProps) {
  const [activeTab, setActiveTab] = useState<PreviewTab>('interactive');
  const [showDeveloperTabs, setShowDeveloperTabs] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>(() =>
    template.id === 'mobile_pwa_app' || template.category === 'mobile' ? 'mobile' : 'desktop'
  );
  const [launchName, setLaunchName] = useState<string>(() =>
    deriveUniqueProjectName(template.name, existingProjectNames)
  );
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const templateFiles = useMemo(
    () => buildStarterTemplateFiles(template.id, template.name, template.tagline, template.files),
    [template.id, template.name, template.tagline, template.files]
  );

  const sqliteTables = useMemo(() => extractTemplateSqliteTables(templateFiles), [templateFiles]);
  const testInfo = useMemo(() => extractTemplateTestInfo(templateFiles), [templateFiles]);

  const initialPreviewDoc = useMemo(
    () =>
      buildTemplatePreviewSrcDoc(template.id, template.name, template.tagline, {
        initialRole: 'admin',
        stripeConfigured: true,
        customFiles: template.files,
      }),
    [template.id, template.name, template.tagline, template.files]
  );

  const [selectedFilePath, setSelectedFilePath] = useState<string>(
    () => templateFiles.find((f) => f.path === 'server.js')?.path ?? templateFiles[0]?.path ?? 'README.md'
  );
  const [authRole, setAuthRole] = useState<'admin' | 'user' | 'guest'>('admin');
  const [stripeSandboxEnabled, setStripeSandboxEnabled] = useState(true);

  useEffect(() => {
    const preferred =
      templateFiles.find((f) => f.path === 'server.js')?.path ??
      templateFiles.find((f) => f.path === 'public/index.html')?.path ??
      templateFiles[0]?.path ??
      'README.md';
    setSelectedFilePath(preferred);
    setActiveTab('interactive');
    setAuthRole('admin');
    setStripeSandboxEnabled(true);
    setPreviewViewport(template.id === 'mobile_pwa_app' || template.category === 'mobile' ? 'mobile' : 'desktop');
    setLaunchName(deriveUniqueProjectName(template.name, existingProjectNames));
  }, [template.id, template.name, template.category, templateFiles, existingProjectNames]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function postToPreview(msg: Record<string, unknown>) {
    iframeRef.current?.contentWindow?.postMessage(msg, '*');
  }

  const activeFile = useMemo(
    () => templateFiles.find((f) => f.path === selectedFilePath) ?? templateFiles[0],
    [templateFiles, selectedFilePath]
  );

  const isStackTemplate = isNonBlankTemplateId(template.id) || Boolean(template.isCustom);
  const categoryLabel = CATEGORY_DISPLAY_LABELS[template.category] ?? 'Starter';

  function handleConfirmLaunch() {
    const finalName = launchName.trim() || deriveUniqueProjectName(template.name, existingProjectNames);
    onLaunch(template.id, finalName, template.tagline, template.isCustom ? template.id : undefined);
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-preview-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h2 id="template-preview-title" className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                {template.name}
              </h2>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                {experienceMode === 'non_coder'
                  ? `${template.isCustom ? 'Saved starter' : categoryLabel} · Ready with sample content`
                  : `${template.isCustom ? 'Saved template' : categoryLabel} · ${isStackTemplate ? 'Node 22 · SQLite' : 'Any stack'}`}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
              {template.tagline}
            </p>
          </div>

          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="inline-flex items-center justify-center w-9 h-9 text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab & Viewport Controls */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar shrink-0">
          <div className="flex items-center gap-1" role="tablist" aria-label="Template inspection views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'interactive'}
              onClick={() => setActiveTab('interactive')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                activeTab === 'interactive'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Interactive Preview
            </button>
            {(experienceMode === 'coder' || showDeveloperTabs) && (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'code'}
                  onClick={() => setActiveTab('code')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                    activeTab === 'code'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Files ({templateFiles.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'schema'}
                  onClick={() => setActiveTab('schema')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                    activeTab === 'schema'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Database ({sqliteTables.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'tests'}
                  onClick={() => setActiveTab('tests')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                    activeTab === 'tests'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Tests ({testInfo.testNames.length})
                </button>
              </>
            )}
            {experienceMode === 'non_coder' && !showDeveloperTabs && (
              <button
                type="button"
                onClick={() => setShowDeveloperTabs(true)}
                className="px-2.5 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 rounded-lg whitespace-nowrap transition-colors"
              >
                Inspect source
              </button>
            )}
          </div>

          {activeTab === 'interactive' && initialPreviewDoc && (
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-lg shrink-0" role="group" aria-label="Preview viewport">
              <button
                type="button"
                aria-label="Desktop preview frame"
                aria-pressed={previewViewport === 'desktop'}
                onClick={() => setPreviewViewport('desktop')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors ${
                  previewViewport === 'desktop'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Monitor className="w-3 h-3" aria-hidden="true" />
                <span className="hidden sm:inline">Desktop</span>
              </button>
              <button
                type="button"
                aria-label="Mobile preview frame"
                aria-pressed={previewViewport === 'mobile'}
                onClick={() => setPreviewViewport('mobile')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors ${
                  previewViewport === 'mobile'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Smartphone className="w-3 h-3" aria-hidden="true" />
                <span className="hidden sm:inline">Mobile</span>
              </button>
            </div>
          )}
        </div>

        {/* Tab Content Viewport */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-[300px] sm:min-h-[400px] bg-slate-50 dark:bg-[#0B1120]">
          {/* TAB 1: REAL GENERATED INTERACTIVE HTML */}
          {activeTab === 'interactive' && (
            <div className="space-y-3">
              {template.id === 'fullstack_auth_app' && (
                <div className="max-w-3xl mx-auto p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-slate-900 dark:text-slate-100">Preview Role Switching:</span>
                  </div>
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-950 rounded-lg" role="group" aria-label="Preview role">
                    {(['admin', 'user', 'guest'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={authRole === r}
                        onClick={() => {
                          setAuthRole(r);
                          postToPreview({ type: 'relay-preview-set-role', role: r });
                        }}
                        className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition-colors ${
                          authRole === r
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {template.id === 'saas_integrations_app' && (
                <div className="max-w-3xl mx-auto p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-slate-900 dark:text-slate-100 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-slate-900 dark:text-slate-100">Sandbox Runtime:</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !stripeSandboxEnabled;
                        setStripeSandboxEnabled(next);
                        postToPreview({ type: 'relay-preview-set-stripe-mode', stripeConfigured: next });
                      }}
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-medium"
                    >
                      {stripeSandboxEnabled ? 'Stripe Key: Simulated Active' : 'Stripe Key: Missing (503 test)'}
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => postToPreview({ type: 'relay-preview-webhook', eventType: 'checkout.session.completed' })}
                      className="px-2.5 py-1 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white font-medium whitespace-nowrap"
                    >
                      Webhook: Paid
                    </button>
                    <button
                      type="button"
                      onClick={() => postToPreview({ type: 'relay-preview-webhook', eventType: 'checkout.session.expired' })}
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 font-medium whitespace-nowrap"
                    >
                      Webhook: Expired
                    </button>
                  </div>
                </div>
              )}

              {initialPreviewDoc ? (
                previewViewport === 'mobile' ? (
                  <div className="max-w-[390px] mx-auto bg-slate-950 dark:bg-[#000000] p-2.5 rounded-[28px] shadow-xl border-4 border-slate-800">
                    <div className="w-16 h-1.5 bg-slate-800 rounded-full mx-auto mb-2" />
                    <iframe
                      ref={iframeRef}
                      title={`${template.name} mobile interactive preview`}
                      sandbox="allow-scripts"
                      srcDoc={initialPreviewDoc}
                      className="w-full h-[460px] sm:h-[540px] rounded-[18px] bg-white border-0"
                    />
                  </div>
                ) : (
                  <div className="max-w-4xl mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white overflow-hidden shadow-xs">
                    <iframe
                      ref={iframeRef}
                      title={`${template.name} interactive preview`}
                      sandbox="allow-scripts"
                      srcDoc={initialPreviewDoc}
                      className="w-full h-[460px] sm:h-[520px] border-0 bg-white"
                    />
                  </div>
                )
              ) : (
                <div className="max-w-xl mx-auto space-y-4">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 shadow-xs space-y-3">
                    <div className="flex items-center gap-2">
                      <Code2 className="w-5 h-5 text-slate-900 dark:text-slate-100" aria-hidden="true" />
                      <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                        {template.id === 'blank' ? 'Minimal Workspace Baseline' : template.name}
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {template.id === 'blank'
                        ? 'Starts with a single README.md file so your team can build any language, framework, or custom architecture without preset boilerplate.'
                        : template.tagline}
                    </p>
                    <pre className="p-3 bg-slate-50 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100 whitespace-pre-wrap">
                      {templateFiles[0]?.content}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: GENERATED CODE FILES */}
          {activeTab === 'code' && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Template files ({templateFiles.length})
                </div>
                {templateFiles.map((f) => {
                  const selected = activeFile?.path === f.path;
                  return (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => setSelectedFilePath(f.path)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-mono truncate transition-colors flex items-center gap-1.5 ${
                        selected
                          ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <FileCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{f.path}</span>
                    </button>
                  );
                })}
              </div>

              <div className="md:col-span-3 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
                <div className="px-3 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-500">
                  {activeFile?.path}
                </div>
                <pre className="p-4 text-xs font-mono text-slate-900 dark:text-slate-100 overflow-x-auto leading-relaxed max-h-[360px]">
                  {activeFile?.content ?? ''}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 3: SQLITE SCHEMA (DERIVED FROM server.js) */}
          {activeTab === 'schema' && (
            <div className="space-y-4 max-w-2xl mx-auto">
              <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    SQLite Schema
                  </span>
                </div>
                {sqliteTables.length === 0 ? (
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 rounded-lg text-xs text-slate-500 dark:text-slate-400">
                    No pre-seeded database tables detected in this template. Any tables created later appear automatically in the project Data tab.
                  </div>
                ) : (
                  <>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      These tables are provisioned automatically on first boot and can be inspected directly in the project Data tab.
                    </p>
                    <div className="space-y-3 pt-1">
                      {sqliteTables.map((tbl) => (
                        <div
                          key={tbl.tableName}
                          className="bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100 space-y-0.5"
                        >
                          <div className="font-bold text-emerald-700 dark:text-emerald-400 mb-1">
                            TABLE {tbl.tableName}
                          </div>
                          {tbl.columns.map((col) => (
                            <div key={col} className="text-[11px] text-slate-600 dark:text-slate-300">
                              {col}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: UNIT TESTS (DERIVED FROM package.json & server.test.js) */}
          {activeTab === 'tests' && (
            <div className="max-w-2xl mx-auto space-y-4">
              <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    Automated Verification Suite
                  </span>
                </div>
                {!testInfo.testFilePath ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    No pre-configured test file found in this baseline; add tests or ask the agent team to write verification coverage.
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Ships with <code className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">{testInfo.testFilePath}</code> runnable via{' '}
                      <code className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">{testInfo.testCommand ?? 'npm test'}</code>.
                    </p>
                    <div className="space-y-1.5">
                      {testInfo.testNames.map((name) => (
                        <div
                          key={name}
                          className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 flex items-center gap-2"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                          <span>{name}</span>
                        </div>
                      ))}
                    </div>
                    {testInfo.source && (
                      <pre className="bg-slate-950 dark:bg-[#000000] p-4 rounded-xl font-mono text-xs text-slate-100 overflow-x-auto leading-relaxed">
                        {testInfo.source}
                      </pre>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer with Editable App Name */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 text-xs">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <label htmlFor="tpl-launch-name" className="text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
              App name
            </label>
            <input
              id="tpl-launch-name"
              type="text"
              value={launchName}
              onChange={(e) => setLaunchName(e.target.value)}
              placeholder={template.name}
              className="flex-1 min-w-[140px] max-w-xs px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400"
            />
            {(experienceMode === 'coder' || showDeveloperTabs) && (
              <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                ({templateFiles.length} file{templateFiles.length === 1 ? '' : 's'})
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              disabled={launching}
              onClick={handleConfirmLaunch}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 font-semibold text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 shadow-xs disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{launching ? 'Creating app...' : 'Use template'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
