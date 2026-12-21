import { ArrowLeft } from 'lucide-react';
import type { PublicScreen } from '../../core/publicSite';

interface TermsScreenProps {
  onNavigateScreen: (screen: PublicScreen) => void;
}

export function TermsScreen({ onNavigateScreen }: TermsScreenProps) {
  return (
    <article className="max-w-4xl mx-auto px-6 sm:px-12 py-16 sm:py-24 space-y-12 text-slate-900 dark:text-slate-100">
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => onNavigateScreen('overview')}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to overview</span>
        </button>
        <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-balance">
          Terms of Service
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Last updated: December 2026 · By accessing or using Universal Agent Bridge, you agree to be bound by these terms of service and workspace governance standards.
        </p>
      </div>

      <div className="space-y-10 text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed border-t border-slate-200 dark:border-slate-800 pt-10">
        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            01. Acceptance of Terms &amp; Workspace Access
          </h2>
          <p>
            Universal Agent Bridge provides a multi-model software engineering platform with isolated sandboxes, live build verification, and persistent workspaces. Access requires valid user registration, secure personal access keys, or workspace administrator invitation.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            02. User Responsibilities &amp; API Keys
          </h2>
          <p>
            You are responsible for maintaining the confidentiality of your personal access keys and account credentials. When connecting third-party AI provider keys (Anthropic, OpenAI, Google, OpenRouter), you agree to comply with respective provider terms and usage policies.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            03. Intellectual Property &amp; Code Ownership
          </h2>
          <p>
            You retain 100% intellectual property ownership of all source code, applications, database schemas, and assets generated within your projects. The platform grants you perpetual rights to export, host, or distribute your built applications without restriction.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            04. Service Availability &amp; Sandbox Execution
          </h2>
          <p>
            While we strive for 99.9% reliability, isolated sandbox builds and AI model inference depend on upstream network availability and compute resources. We provide automated run recovery and git checkpoints to safeguard your work against interruptions.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            05. Limitation of Liability
          </h2>
          <p>
            The platform is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis. Universal Agent Bridge shall not be liable for indirect, incidental, or consequential damages arising from model outputs, build failures, or third-party API outages.
          </p>
        </section>
      </div>
    </article>
  );
}
