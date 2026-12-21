import { ArrowRight, Check } from 'lucide-react';
import type { PublicScreen } from '../../core/publicSite';

interface PlatformScreenProps {
  onNavigateScreen: (screen: PublicScreen, authMode?: 'login' | 'register') => void;
}

export function PlatformScreen({ onNavigateScreen }: PlatformScreenProps) {
  const lifecycle = [
    {
      step: '01. Project Brief',
      title: 'Start from plain language or attachments',
      detail:
        'Describe goals, pages, workflows, or upload UI references. Choose between direct execution or reviewing a structured plan before edits begin.',
    },
    {
      step: '02. Coordinated Build',
      title: 'Specialized agent roles work across your repo',
      detail:
        'Architect, Builder, and Reviewer roles collaborate inside an isolated sandbox with real file edits, database schema setup, and dependency management.',
    },
    {
      step: '03. Automated Verification',
      title: 'Checks run before results reach you',
      detail:
        'Every run executes compiler, lint, test, and browser layout checks so broken screens and missing handlers are caught before completion.',
    },
    {
      step: '04. Snapshot & Hosting',
      title: 'Preview live, restore anytime, or publish',
      detail:
        'Review live application previews, browse saved database records, roll back to any snapshot revision, or deploy directly to GitHub and Vercel.',
    },
  ];

  const modelProviders = [
    {
      name: 'All Models Supported',
      summary: 'Connect any provider with your own API keys—no single-vendor lock-in.',
    },
    {
      name: 'Anthropic, OpenAI & Google',
      summary: 'Run Claude, GPT-4o, reasoning models, and Gemini side by side.',
    },
    {
      name: 'OpenRouter & Open Weights',
      summary: 'Access DeepSeek, Llama, Mistral, Qwen, and emerging open models.',
    },
    {
      name: 'Custom Compatible Endpoints',
      summary: 'Point workspaces at private gateways or enterprise-hosted model routers.',
    },
  ];

  return (
    <div className="px-4 sm:px-8 py-12 sm:py-16 max-w-6xl mx-auto space-y-16 sm:space-y-20">
      <section className="max-w-3xl space-y-4">
        <p className="text-xs sm:text-sm font-medium text-slate-500">Platform Architecture</p>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-slate-900 leading-[1.1] text-balance">
          From initial brief to verified live application.
        </h1>
        <p className="text-base sm:text-lg text-slate-600 leading-relaxed">
          Every stage of the workspace is designed to produce real, maintainable applications rather than disposable fragments.
        </p>
      </section>

      {/* Four-Stage Lifecycle */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {lifecycle.map((stage) => (
          <div key={stage.step} className="p-6 sm:p-8 bg-white border border-slate-200 rounded-2xl space-y-3">
            <div className="text-xs font-medium text-slate-500">{stage.step}</div>
            <h2 className="text-lg font-semibold text-slate-900">{stage.title}</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{stage.detail}</p>
          </div>
        ))}
      </section>

      {/* Model Ecosystem */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 space-y-8">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-medium text-slate-500">Model Freedom</p>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Bring every AI model into one studio.
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Route architecture planning, UI engineering, and verification to whichever models fit your quality and budget goals best.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
          {modelProviders.map((provider) => (
            <div key={provider.name} className="flex items-start gap-3">
              <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-1" aria-hidden="true" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900">{provider.name}</div>
                <p className="text-sm text-slate-600 leading-relaxed">{provider.summary}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Navigation Callout */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-6 border-t border-slate-200">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900">Inspect security &amp; data isolation</h3>
          <p className="text-sm text-slate-600">Review how sandboxes, credentials, and team permissions are protected.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateScreen('security')}
            className="px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            Security Overview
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
      </section>
    </div>
  );
}
