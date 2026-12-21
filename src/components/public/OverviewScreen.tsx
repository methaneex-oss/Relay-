import { useState, type FormEvent } from 'react';
import { ArrowRight, Check, Eye, FolderCheck, Layers3, Users } from 'lucide-react';
import { HERO_PROMPT_STARTERS, type PublicScreen } from '../../core/publicSite';

interface OverviewScreenProps {
  tagline: string;
  draftPrompt: string;
  onChangeDraftPrompt: (val: string) => void;
  onSubmitPrompt: (prompt: string) => void;
  onNavigateScreen: (screen: PublicScreen, authMode?: 'login' | 'register') => void;
}

type ShowcaseView = 'preview' | 'team' | 'revisions';

export function OverviewScreen({
  tagline,
  draftPrompt,
  onChangeDraftPrompt,
  onSubmitPrompt,
  onNavigateScreen,
}: OverviewScreenProps) {
  const [showcase, setShowcase] = useState<ShowcaseView>('preview');

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmitPrompt(draftPrompt.trim());
  }

  return (
    <div className="space-y-20 sm:space-y-28 pb-20">
      {/* Hero Section */}
      <section className="pt-10 sm:pt-16 lg:pt-20 px-4 sm:px-8 max-w-5xl mx-auto">
        <div className="max-w-3xl mx-auto text-center space-y-5">
          <p className="text-xs sm:text-sm font-medium text-slate-600 tracking-normal">
            Multi-model software engineering workspace
          </p>

          <h1 className="text-3xl sm:text-5xl lg:text-[3.25rem] font-semibold tracking-tight text-slate-900 leading-[1.08] text-balance">
            Software built from intent, verified before you ship.
          </h1>

          <p className="text-base sm:text-lg text-slate-600 max-w-2xl mx-auto leading-relaxed text-balance">
            {tagline}
          </p>
        </div>

        {/* Interactive Brief Composer Hook */}
        <form
          onSubmit={handleFormSubmit}
          className="mt-8 sm:mt-10 max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl shadow-sm p-3 sm:p-4 space-y-3"
        >
          <label htmlFor="hero-project-brief" className="sr-only">
            Describe what you want to build
          </label>
          <textarea
            id="hero-project-brief"
            rows={3}
            value={draftPrompt}
            onChange={(e) => onChangeDraftPrompt(e.target.value)}
            placeholder="Describe the web application, internal tool, or customer portal you want to build..."
            className="w-full resize-none bg-transparent px-2 py-1.5 text-sm sm:text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />

          <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 mr-1">Examples:</span>
              {HERO_PROMPT_STARTERS.map((starter) => (
                <button
                  key={starter.id}
                  type="button"
                  onClick={() => onChangeDraftPrompt(starter.prompt)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {starter.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white shadow-xs rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <span>Start building</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </form>

        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-y-2 sm:gap-x-5 text-xs sm:text-sm text-slate-600">
          <button
            type="button"
            onClick={() => onNavigateScreen('platform')}
            className="font-medium text-slate-900 hover:underline underline-offset-4 whitespace-nowrap"
          >
            Explore how the platform works
          </button>
          <span aria-hidden="true" className="hidden sm:inline text-slate-300">·</span>
          <button
            type="button"
            onClick={() => onNavigateScreen('auth', 'login')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap"
          >
            Sign in to existing workspace
          </button>
        </div>
      </section>

      {/* Interactive Product Screen Showcase (Visual UI — Zero Raw Code) */}
      <section className="px-4 sm:px-8 max-w-6xl mx-auto">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 sm:px-6 py-3.5 bg-slate-100 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
              <Layers3 className="w-4 h-4 text-slate-900" aria-hidden="true" />
              <span>Workspace Preview</span>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-200 rounded-lg self-start sm:self-auto max-w-full overflow-x-auto no-scrollbar" role="tablist" aria-label="Workspace preview modes">
              <button
                type="button"
                role="tab"
                aria-selected={showcase === 'preview'}
                onClick={() => setShowcase('preview')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  showcase === 'preview' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Live App View
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={showcase === 'team'}
                onClick={() => setShowcase('team')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  showcase === 'team' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Team Routing
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={showcase === 'revisions'}
                onClick={() => setShowcase('revisions')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  showcase === 'revisions' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Checkpoints
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Left Side: Conversational Brief & Progress */}
            <div className="lg:col-span-5 p-6 sm:p-8 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/60 space-y-5">
              <div className="space-y-1">
                <div className="text-xs font-medium text-slate-500">Active Project Brief</div>
                <p className="text-sm font-medium text-slate-900 leading-relaxed">
                  &ldquo;Create a client membership portal with subscription billing, shared deliverables, and account settings.&rdquo;
                </p>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="text-xs font-medium text-slate-500">Verified Milestones</div>
                <ul className="space-y-2.5 text-xs sm:text-sm text-slate-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Workspace structure &amp; database schema created</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Member sign-in &amp; billing workflow connected</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Desktop &amp; mobile preview verified ready to share</span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Right Side: Visual Product State */}
            <div className="lg:col-span-7 p-6 sm:p-8 bg-white flex flex-col justify-between space-y-6">
              {showcase === 'preview' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">Isolated Workspace Preview</div>
                      <div className="text-xs text-slate-500">Interactive desktop &amp; 390px mobile preview backed by real build artifacts</div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Desktop &amp; mobile</span>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-xs text-slate-500">Backend &amp; Data</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">SQLite &amp; API routes</div>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-xs text-slate-500">Security</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">Role-gated actions</div>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-xs text-slate-500">Verification</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900">Build &amp; unit checks</div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 divide-y divide-slate-200 text-xs sm:text-sm">
                    <div className="px-4 py-3 flex items-center justify-between gap-3">
                      <span className="font-medium text-slate-900">Tap-to-edit visual inspector</span>
                      <span className="text-slate-600">Click any preview element</span>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between gap-3">
                      <span className="font-medium text-slate-900">Browser console &amp; layout audit</span>
                      <span className="text-slate-600">Desktop + 390px check</span>
                    </div>
                  </div>
                </div>
              )}

              {showcase === 'team' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">Multi-Model Team Orchestration</div>
                      <div className="text-xs text-slate-500">Assign your preferred AI models to specialized roles</div>
                    </div>
                    <Users className="w-4 h-4 text-slate-600" aria-hidden="true" />
                  </div>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl text-xs sm:text-sm">
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium text-slate-900">Systems Architect</div>
                        <div className="text-xs text-slate-500">Structures pages, data models, and security checks</div>
                      </div>
                      <span className="text-xs font-medium text-slate-600 whitespace-nowrap">Any connected model</span>
                    </div>
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium text-slate-900">Application Builder</div>
                        <div className="text-xs text-slate-500">Implements UI screens, forms, and live endpoints</div>
                      </div>
                      <span className="text-xs font-medium text-slate-600 whitespace-nowrap">Parallel execution</span>
                    </div>
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium text-slate-900">Verification Reviewer</div>
                        <div className="text-xs text-slate-500">Checks responsiveness, accessibility, and tests</div>
                      </div>
                      <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">Automated audit</span>
                    </div>
                  </div>
                </div>
              )}

              {showcase === 'revisions' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">Snapshot Checkpoints &amp; Hosting</div>
                      <div className="text-xs text-slate-500">Every change is saved so you can restore or publish safely</div>
                    </div>
                    <FolderCheck className="w-4 h-4 text-slate-600" aria-hidden="true" />
                  </div>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl text-xs sm:text-sm">
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium text-slate-900">Checkpoint 4 · Client billing &amp; mobile layout</div>
                        <div className="text-xs text-slate-500">Current active snapshot · Build verified</div>
                      </div>
                      <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">Active</span>
                    </div>
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium text-slate-900">Checkpoint 3 · Portal navigation &amp; dashboard</div>
                        <div className="text-xs text-slate-500">Saved 18 minutes ago</div>
                      </div>
                      <span className="text-xs text-slate-500 whitespace-nowrap">Restore ready</span>
                    </div>
                    <div className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium text-slate-900">Direct Export</div>
                        <div className="text-xs text-slate-500">Push to GitHub repository or publish live URL</div>
                      </div>
                      <span className="text-xs text-slate-600 whitespace-nowrap">One-click publish</span>
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4 text-xs">
                <span className="text-slate-500">Explore full workflow details on the Platform page</span>
                <button
                  type="button"
                  onClick={() => onNavigateScreen('platform')}
                  className="font-medium text-slate-900 hover:underline underline-offset-4 whitespace-nowrap"
                >
                  View Platform &rarr;
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Asymmetric Capabilities Overview (Clean Editorial Numbering, No Triad Clichés) */}
      <section className="px-4 sm:px-8 max-w-6xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-slate-500">Core capabilities</p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 leading-snug text-balance">
              Built for teams that ship real software.
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Combine your preferred AI models with real build verification, persistent databases, and instant previews in one place.
            </p>
          </div>

          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-8 border-t border-slate-200 pt-8 lg:border-t-0 lg:pt-0">
            <div className="space-y-2 pb-6 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">01. Every AI model, unified</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Connect OpenAI, Anthropic, Google, OpenRouter, or custom model endpoints with your own keys and route tasks to the strongest model for each step.
              </p>
            </div>

            <div className="space-y-2 pb-6 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">02. Isolated sandboxes &amp; previews</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Every application installs dependencies, builds, and runs inside an isolated workspace so you can inspect the live site before sharing.
              </p>
            </div>

            <div className="space-y-2 pb-6 border-b border-slate-200 sm:border-b-0 sm:pb-0">
              <h3 className="text-base font-semibold text-slate-900">03. Safe snapshot checkpoints</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Every completed task stores a clean snapshot revision. Compare changes side-by-side or revert to an earlier milestone at any moment.
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="text-base font-semibold text-slate-900">04. Own your code &amp; hosting</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Export clean repositories directly to GitHub, deploy to Vercel, or publish on custom domains with server-side secret protection.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Editorial Closing Band */}
      <section className="px-4 sm:px-8 max-w-6xl mx-auto">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 text-balance">
              Ready to launch your workspace?
            </h2>
            <p className="text-sm text-slate-600">
              Create an account to start building with isolated workspaces, or review security and frequently asked questions first.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateScreen('faq')}
              className="px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-900 bg-slate-50 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              Read FAQ
            </button>
            <button
              type="button"
              onClick={() => onNavigateScreen('auth', 'register')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white shadow-xs rounded-lg transition-colors whitespace-nowrap"
            >
              <span>Create workspace</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
