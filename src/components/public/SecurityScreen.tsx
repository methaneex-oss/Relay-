import { ArrowRight } from 'lucide-react';
import type { PublicScreen } from '../../core/publicSite';

interface SecurityScreenProps {
  onNavigateScreen: (screen: PublicScreen, authMode?: 'login' | 'register') => void;
}

export function SecurityScreen({ onNavigateScreen }: SecurityScreenProps) {
  const pillars = [
    {
      index: '01',
      title: 'Server-side encrypted secrets',
      description:
        'Provider API keys, deployment tokens, and database connection strings are encrypted on the server and scrubbed before any sandbox command executes.',
    },
    {
      index: '02',
      title: 'Isolated project sandboxes',
      description:
        'Each application builds and runs in its own sandboxed directory or container boundary so projects never interfere with host credentials or neighboring workspaces.',
    },
    {
      index: '03',
      title: 'Role-based workspace permissions',
      description:
        'Granular presets separate Owners, Reviewers, and Viewers. Invite-gated registration and one-time email login codes keep access under your team’s control.',
    },
    {
      index: '04',
      title: 'Auditable checkpoints & rollbacks',
      description:
        'Every agent run produces an immutable snapshot revision and activity record, allowing teams to inspect diffs or revert unwanted edits immediately.',
    },
  ];

  return (
    <div className="px-4 sm:px-8 py-12 sm:py-16 max-w-7xl mx-auto space-y-14">
      <section className="max-w-3xl space-y-4">
        <p className="text-xs font-medium text-zinc-500">Trust &amp; security</p>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#0D0F12] leading-[1.08] text-balance">
          Built with strict credential and runtime boundaries.
        </h1>
        <p className="text-base text-zinc-600 leading-relaxed">
          Generated applications never inherit your workspace API keys, and every change is backed by verifiable checkpoints.
        </p>
      </section>

      <section className="border-t border-zinc-200 grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-8 pt-8">
        {pillars.map((pillar) => (
          <div key={pillar.index} className="pb-8 border-b border-zinc-200 space-y-2">
            <div className="font-mono text-xs text-zinc-400 tabular-nums">{pillar.index}</div>
            <h2 className="text-lg font-semibold text-[#0D0F12]">{pillar.title}</h2>
            <p className="text-sm text-zinc-600 leading-relaxed">{pillar.description}</p>
          </div>
        ))}
      </section>

      <section className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-[#0D0F12]">Have compliance or model questions?</h3>
          <p className="text-sm text-zinc-600">Browse answers on model support, hosting, and account access in the FAQ.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateScreen('faq')}
            className="px-4 py-2 text-xs sm:text-sm font-medium text-[#0D0F12] bg-white hover:bg-zinc-100 border border-zinc-300 rounded-md transition-colors whitespace-nowrap"
          >
            Open FAQ
          </button>
          <button
            type="button"
            onClick={() => onNavigateScreen('auth', 'register')}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs sm:text-sm font-medium bg-[#0D0F12] hover:bg-zinc-800 text-white rounded-md transition-colors whitespace-nowrap"
          >
            <span>Start workspace</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  );
}
