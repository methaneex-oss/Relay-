import { ArrowRight } from 'lucide-react';
import type { PublicScreen } from '../../core/publicSite';

interface PlatformScreenProps {
  onNavigateScreen: (screen: PublicScreen, authMode?: 'login' | 'register') => void;
}

export function PlatformScreen({ onNavigateScreen }: PlatformScreenProps) {
  const lifecycle = [
    {
      step: '01',
      title: 'Start from plain language or attachments',
      detail:
        'Describe goals, pages, workflows, or upload UI references. Choose between direct execution or reviewing a structured plan before edits begin.',
    },
    {
      step: '02',
      title: 'Specialized agent roles work across your repo',
      detail:
        'Architect, Builder, and Reviewer roles collaborate inside an isolated sandbox with real file edits, database schema setup, and dependency management.',
    },
    {
      step: '03',
      title: 'Checks run before results reach you',
      detail:
        'Every run executes compiler, lint, test, and browser layout checks so broken screens and missing handlers are caught before completion.',
    },
    {
      step: '04',
      title: 'Preview live, restore anytime, or publish',
      detail:
        'Review live application previews, browse saved database records, roll back to any snapshot revision, or deploy directly to GitHub and Vercel.',
    },
  ];

  const modelProviders = [
    {
      name: 'All models supported',
      summary: 'Connect any provider with your own API keys—no single-vendor lock-in.',
    },
    {
      name: 'Anthropic, OpenAI & Google',
      summary: 'Run Claude, GPT-4o, reasoning models, and Gemini side by side.',
    },
    {
      name: 'OpenRouter & open weights',
      summary: 'Access DeepSeek, Llama, Mistral, Qwen, and emerging open models.',
    },
    {
      name: 'Custom compatible endpoints',
      summary: 'Point workspaces at private gateways or enterprise-hosted model routers.',
    },
  ];

  return (
    <div className="px-4 sm:px-8 py-12 sm:py-16 max-w-7xl mx-auto space-y-16">
      <section className="max-w-3xl space-y-4">
        <p className="text-xs font-medium text-zinc-500">Platform architecture</p>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#0D0F12] leading-[1.08] text-balance">
          From initial brief to verified live application.
        </h1>
        <p className="text-base text-zinc-600 leading-relaxed">
          Every stage of the workspace is built to produce maintainable applications rather than disposable code fragments.
        </p>
      </section>

      <section className="border-t border-zinc-200 grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-8 pt-8">
        {lifecycle.map((stage) => (
          <div key={stage.step} className="pb-8 border-b border-zinc-200 space-y-2">
            <div className="font-mono text-xs text-zinc-400 tabular-nums">{stage.step}</div>
            <h2 className="text-lg font-semibold text-[#0D0F12]">{stage.title}</h2>
            <p className="text-sm text-zinc-600 leading-relaxed">{stage.detail}</p>
          </div>
        ))}
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
        <div className="lg:col-span-4 space-y-2">
          <p className="text-xs font-medium text-zinc-500">Model freedom</p>
          <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[#0D0F12]">
            Bring every AI model into one workspace.
          </h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Route architecture planning, UI engineering, and verification to whichever models fit your quality and budget goals.
          </p>
        </div>

        <div className="lg:col-span-8 border-t border-zinc-200 divide-y divide-zinc-200">
          {modelProviders.map((provider) => (
            <div key={provider.name} className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-5 text-sm font-semibold text-[#0D0F12]">{provider.name}</div>
              <p className="sm:col-span-7 text-sm text-zinc-600 leading-relaxed">{provider.summary}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-8 border-t border-zinc-200">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-[#0D0F12]">Inspect security &amp; data isolation</h3>
          <p className="text-sm text-zinc-600">Review how sandboxes, credentials, and team permissions are protected.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateScreen('security')}
            className="px-4 py-2 text-xs sm:text-sm font-medium text-[#0D0F12] bg-white hover:bg-zinc-100 border border-zinc-300 rounded-md transition-colors whitespace-nowrap"
          >
            Security overview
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
      </section>
    </div>
  );
}
