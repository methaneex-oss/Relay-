import { useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { HERO_PROMPT_STARTERS, type PublicScreen } from '../../core/publicSite';

interface OverviewScreenProps {
  tagline: string;
  draftPrompt: string;
  onChangeDraftPrompt: (val: string) => void;
  onSubmitPrompt: (prompt: string) => void;
  onNavigateScreen: (screen: PublicScreen, authMode?: 'login' | 'register') => void;
  onOpenOfflineTool?: (tool: 'terminal' | 'local_models') => void;
}

type WorkbenchTab = 'diff' | 'routing' | 'revisions';

const DIFF_ROWS = [
  { file: 'src/api/orders.ts', summary: 'Create order & webhook verification', added: '+42', removed: '-8' },
  { file: 'src/pages/Portal.tsx', summary: 'Responsive member billing overview', added: '+86', removed: '-12' },
  { file: 'db/migrations/001.sql', summary: 'Workspace accounts & invoices tables', added: '+29', removed: '-0' },
  { file: 'src/api/orders.test.ts', summary: 'Auth boundary & payload validation', added: '+51', removed: '-0' },
];

const ROUTING_ROWS = [
  { role: 'Architect', scope: 'Schema, routes & security boundaries', mode: 'Reasoning model' },
  { role: 'Builder', scope: 'UI views, forms & API handlers', mode: 'Fast coding model' },
  { role: 'Reviewer', scope: 'Diff audit, tests & viewport check', mode: 'Cross-model review' },
];

const REVISION_ROWS = [
  { rev: 'rev-04', label: 'Billing workflow & mobile layout', age: 'Current', state: 'Verified' },
  { rev: 'rev-03', label: 'Navigation shell & API routes', age: '18m ago', state: 'Restore' },
  { rev: 'rev-02', label: 'Initial project schema & auth', age: '42m ago', state: 'Restore' },
];

export function OverviewScreen({
  tagline,
  draftPrompt,
  onChangeDraftPrompt,
  onSubmitPrompt,
  onNavigateScreen,
  onOpenOfflineTool,
}: OverviewScreenProps) {
  const [tab, setTab] = useState<WorkbenchTab>('diff');

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmitPrompt(draftPrompt.trim());
  }

  return (
    <div className="pb-16">
      {/* Asymmetric Split Hero — no centered prompt-box cliché */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 pt-10 sm:pt-14 lg:pt-16 pb-14 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Left column: Clear editorial thesis + unboxed hairline composer */}
          <div className="lg:col-span-6 space-y-7">
            <div className="space-y-4">
              <p className="text-xs font-medium text-zinc-500">
                Engineering workspace · Online &amp; offline
              </p>

              <h1 className="text-[2.25rem] sm:text-[3rem] lg:text-[3.35rem] font-semibold tracking-[-0.035em] text-[#0D0F12] leading-[1.06] text-balance">
                Build real software with any model, verify every change.
              </h1>

              <p className="text-[15px] sm:text-base text-zinc-600 leading-relaxed max-w-xl">
                {tagline}. Plan architecture, run isolated builds, inspect file diffs, and ship from one workspace without vendor lock-in.
              </p>
            </div>

            <form onSubmit={handleFormSubmit} className="border-t border-b border-zinc-300 bg-white">
              <label htmlFor="hero-project-brief" className="sr-only">
                Describe what you want to build
              </label>
              <textarea
                id="hero-project-brief"
                rows={3}
                value={draftPrompt}
                onChange={(e) => onChangeDraftPrompt(e.target.value)}
                placeholder="Describe an application, internal tool, or API you want to build..."
                className="w-full resize-none bg-transparent px-4 pt-4 pb-2 text-sm text-[#0D0F12] placeholder:text-zinc-400 focus:outline-none"
              />
              <div className="px-4 py-3 border-t border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-500">
                  {HERO_PROMPT_STARTERS.map((starter, idx) => (
                    <span key={starter.id} className="inline-flex items-center gap-2.5">
                      {idx > 0 && <span aria-hidden="true" className="text-zinc-300">·</span>}
                      <button
                        type="button"
                        onClick={() => onChangeDraftPrompt(starter.prompt)}
                        className="hover:text-[#0D0F12] underline decoration-zinc-300 hover:decoration-[#0D0F12] underline-offset-4 transition-colors whitespace-nowrap"
                      >
                        {starter.label}
                      </button>
                    </span>
                  ))}
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0D0F12] hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
                >
                  <span>Start building</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </form>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-zinc-600">
              <button
                type="button"
                onClick={() => onNavigateScreen('platform')}
                className="font-medium text-[#0D0F12] hover:underline underline-offset-4 whitespace-nowrap"
              >
                How the workspace runs
              </button>
              <span aria-hidden="true" className="hidden sm:inline text-zinc-300">·</span>
              <button
                type="button"
                onClick={() => onNavigateScreen('security')}
                className="hover:text-[#0D0F12] hover:underline underline-offset-4 transition-colors whitespace-nowrap"
              >
                Sandbox &amp; secret boundaries
              </button>
            </div>
          </div>

          {/* Right column: Flat hairline workbench ledger — zero card-inside-card clutter */}
          <div className="lg:col-span-6 border border-zinc-200 bg-white">
            <div className="px-4 border-b border-zinc-200 flex items-center justify-between gap-4 bg-[#F3F4F6]/60">
              <div className="flex items-center gap-5" role="tablist" aria-label="Workspace preview modes">
                {([
                  ['diff', 'Changes'],
                  ['routing', 'Routing'],
                  ['revisions', 'Revisions'],
                ] as const).map(([id, label]) => {
                  const active = tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(id)}
                      className={`py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                        active
                          ? 'border-[#0D0F12] text-[#0D0F12]'
                          : 'border-transparent text-zinc-500 hover:text-[#0D0F12]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <span className="hidden sm:inline font-mono text-[11px] text-zinc-500 tabular-nums whitespace-nowrap">
                client-portal
              </span>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-zinc-500">Current task</div>
                <p className="text-sm font-medium text-[#0D0F12]">
                  Add client billing workflow, API validation, and responsive portal views.
                </p>
              </div>

              {tab === 'diff' && (
                <div className="border-t border-zinc-200 divide-y divide-zinc-200">
                  {DIFF_ROWS.map((row) => (
                    <div key={row.file} className="py-3 flex items-baseline justify-between gap-4 text-xs">
                      <div className="min-w-0">
                        <div className="font-mono text-[12px] text-[#0D0F12] truncate">{row.file}</div>
                        <div className="text-zinc-500 mt-0.5 truncate">{row.summary}</div>
                      </div>
                      <div className="font-mono text-[11px] tabular-nums shrink-0 flex items-center gap-2">
                        <span className="text-zinc-900">{row.added}</span>
                        <span className="text-zinc-400">{row.removed}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {tab === 'routing' && (
                <div className="border-t border-zinc-200 divide-y divide-zinc-200">
                  {ROUTING_ROWS.map((row) => (
                    <div key={row.role} className="py-3.5 flex items-baseline justify-between gap-4 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0D0F12]">{row.role}</div>
                        <div className="text-zinc-500 mt-0.5">{row.scope}</div>
                      </div>
                      <span className="text-zinc-600 whitespace-nowrap shrink-0">{row.mode}</span>
                    </div>
                  ))}
                </div>
              )}

              {tab === 'revisions' && (
                <div className="border-t border-zinc-200 divide-y divide-zinc-200">
                  {REVISION_ROWS.map((row) => (
                    <div key={row.rev} className="py-3.5 flex items-baseline justify-between gap-4 text-xs">
                      <div className="min-w-0 flex items-baseline gap-3">
                        <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">{row.rev}</span>
                        <div className="min-w-0">
                          <div className="font-medium text-[#0D0F12] truncate">{row.label}</div>
                          <div className="text-zinc-500 mt-0.5">{row.age}</div>
                        </div>
                      </div>
                      <span className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${row.state === 'Verified' ? 'text-[#0D0F12]' : 'text-zinc-500'}`}>
                        {row.state}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-3 border-t border-zinc-200 flex items-center justify-between gap-4 text-xs text-zinc-500">
                <span>Build, lint &amp; viewport verified before publish</span>
                <button
                  type="button"
                  onClick={() => onNavigateScreen('platform')}
                  className="font-medium text-[#0D0F12] hover:underline underline-offset-4 whitespace-nowrap shrink-0"
                >
                  Architecture &rarr;
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Hairline Specification Band */}
      <section className="border-y border-zinc-200 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-zinc-200">
          {[
            { label: 'Model routing', detail: 'OpenAI, Anthropic, Google, OpenRouter, or custom endpoints' },
            { label: 'Isolated runtime', detail: 'Sandboxed dependencies, database, and live previews per project' },
            { label: 'Diff & rollback', detail: 'Every run saves a snapshot revision you can inspect or restore' },
            { label: 'Code ownership', detail: 'Export clean repositories directly to GitHub or Vercel' },
          ].map((item) => (
            <div key={item.label} className="py-6 lg:px-6 first:lg:pl-0 last:lg:pr-0 space-y-1.5">
              <div className="text-xs font-semibold text-[#0D0F12]">{item.label}</div>
              <p className="text-xs text-zinc-500 leading-relaxed">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Capabilities Ledger (2-col ruled rows, no cards) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 py-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-zinc-500">Capabilities</p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-[-0.025em] text-[#0D0F12] leading-tight text-balance">
              Engineered for shipping, not demos.
            </h2>
            <p className="text-sm text-zinc-600 leading-relaxed">
              Every project compiles, serves real API endpoints, stores data, and checks desktop and mobile layouts before you publish.
            </p>
          </div>

          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-8 border-t border-zinc-200 pt-8 lg:border-t-0 lg:pt-0">
            {[
              {
                num: '01',
                title: 'Bring your own models',
                body: 'Connect provider keys once and assign different models to planning, implementation, and review across the same repository.',
              },
              {
                num: '02',
                title: 'Real sandboxes & data browser',
                body: 'Run full-stack apps with SQLite, PostgreSQL, or MySQL inside isolated directories and inspect tables directly in the workbench.',
              },
              {
                num: '03',
                title: 'Safe snapshot checkpoints',
                body: 'Review line-by-line diffs for every completed run and roll back to any earlier milestone without losing prior work.',
              },
              {
                num: '04',
                title: 'Works with external coding agents',
                body: 'Expose repo inspection tools over MCP and CLI so Claude Code, Codex, and Antigravity operate on your current repository.',
              },
            ].map((item) => (
              <div key={item.num} className="pt-4 border-t border-zinc-200 space-y-2">
                <div className="flex items-baseline gap-2.5">
                  <span className="font-mono text-[11px] text-zinc-400 tabular-nums">{item.num}</span>
                  <h3 className="text-sm font-semibold text-[#0D0F12]">{item.title}</h3>
                </div>
                <p className="text-sm text-zinc-600 leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* In-flow Offline Tools Row — replaces floating black overlay buttons */}
      {onOpenOfflineTool && (
        <section className="max-w-7xl mx-auto px-4 sm:px-8 pb-16">
          <div className="border-t border-zinc-200 pt-10 grid grid-cols-1 md:grid-cols-2 gap-6">
            <button
              type="button"
              onClick={() => onOpenOfflineTool('terminal')}
              className="group text-left p-5 border border-zinc-200 bg-white hover:border-zinc-400 transition-colors flex items-start justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="text-sm font-semibold text-[#0D0F12]">Offline terminal</div>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Launch the browser-local shell immediately without signing in or connecting to a remote server.
                </p>
              </div>
              <ArrowUpRight className="w-4 h-4 text-zinc-400 group-hover:text-[#0D0F12] shrink-0 mt-0.5 transition-colors" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onOpenOfflineTool('local_models')}
              className="group text-left p-5 border border-zinc-200 bg-white hover:border-zinc-400 transition-colors flex items-start justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="text-sm font-semibold text-[#0D0F12]">Local AI models</div>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Download and run compatible open-weight models directly in the browser for offline work.
                </p>
              </div>
              <ArrowUpRight className="w-4 h-4 text-zinc-400 group-hover:text-[#0D0F12] shrink-0 mt-0.5 transition-colors" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {/* Quiet closing action row */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 pt-10 border-t border-zinc-200">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="text-xl sm:text-2xl font-semibold tracking-[-0.025em] text-[#0D0F12]">
              Start in an isolated workspace.
            </h2>
            <p className="text-sm text-zinc-600">
              Create an account to connect models and deploy apps, or review the FAQ first.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateScreen('faq')}
              className="px-4 py-2 text-xs sm:text-sm font-medium text-[#0D0F12] bg-white hover:bg-zinc-100 border border-zinc-300 rounded-md transition-colors whitespace-nowrap"
            >
              Read FAQ
            </button>
            <button
              type="button"
              onClick={() => onNavigateScreen('auth', 'register')}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs sm:text-sm font-medium bg-[#0D0F12] hover:bg-zinc-800 text-white rounded-md transition-colors whitespace-nowrap"
            >
              <span>Create workspace</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
