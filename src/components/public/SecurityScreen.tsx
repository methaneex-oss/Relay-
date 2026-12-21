import { ArrowRight, KeyRound, Lock, ShieldCheck, Users } from 'lucide-react';
import type { PublicScreen } from '../../core/publicSite';

interface SecurityScreenProps {
  onNavigateScreen: (screen: PublicScreen, authMode?: 'login' | 'register') => void;
}

export function SecurityScreen({ onNavigateScreen }: SecurityScreenProps) {
  const pillars = [
    {
      icon: Lock,
      title: 'Server-side encrypted secrets',
      description:
        'Provider API keys, deployment tokens, and database connection strings are encrypted on the server and scrubbed before any sandbox command executes.',
    },
    {
      icon: ShieldCheck,
      title: 'Isolated project sandboxes',
      description:
        'Each application builds and runs in its own sandboxed directory or container boundary so projects never interfere with host credentials or neighboring workspaces.',
    },
    {
      icon: Users,
      title: 'Role-based workspace permissions',
      description:
        'Granular presets separate Owners, Reviewers, and Viewers. Invite-gated registration and 1-time email login codes keep access under your team’s control.',
    },
    {
      icon: KeyRound,
      title: 'Auditable checkpoints & rollbacks',
      description:
        'Every agent run produces an immutable snapshot revision and activity record, allowing teams to inspect diffs or revert unwanted edits instantaneously.',
    },
  ];

  return (
    <div className="px-4 sm:px-8 py-12 sm:py-16 max-w-6xl mx-auto space-y-14 sm:space-y-18">
      <section className="max-w-3xl space-y-4">
        <p className="text-xs sm:text-sm font-medium text-slate-500">Trust &amp; Security</p>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-slate-900 leading-[1.1] text-balance">
          Built with strict credential and runtime boundaries.
        </h1>
        <p className="text-base sm:text-lg text-slate-600 leading-relaxed">
          Generated applications never inherit your workspace API keys, and every change is backed by verifiable checkpoints.
        </p>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {pillars.map((pillar) => {
          const Icon = pillar.icon;
          return (
            <div key={pillar.title} className="p-6 sm:p-8 bg-white border border-slate-200 rounded-2xl space-y-4">
              <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-900">
                <Icon className="w-5 h-5" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900">{pillar.title}</h2>
              <p className="text-sm text-slate-600 leading-relaxed">{pillar.description}</p>
            </div>
          );
        })}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900">Have specific compliance or model questions?</h3>
          <p className="text-sm text-slate-600">Browse answers on model support, hosting, and account access in our FAQ.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateScreen('faq')}
            className="px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-900 bg-slate-50 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            Open FAQ
          </button>
          <button
            type="button"
            onClick={() => onNavigateScreen('auth', 'register')}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white shadow-xs rounded-lg transition-colors whitespace-nowrap"
          >
            <span>Start workspace</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  );
}
