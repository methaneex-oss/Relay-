import { ArrowLeft } from 'lucide-react';
import type { PublicScreen } from '../../core/publicSite';

interface PrivacyScreenProps {
  onNavigateScreen: (screen: PublicScreen) => void;
}

export function PrivacyScreen({ onNavigateScreen }: PrivacyScreenProps) {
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
          Privacy Policy
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Last updated: December 2026 · Universal Agent Bridge is committed to protecting your project source code, data, and credentials with enterprise-grade encryption and isolation.
        </p>
      </div>

      <div className="space-y-10 text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed border-t border-slate-200 dark:border-slate-800 pt-10">
        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            01. Information We Collect &amp; Process
          </h2>
          <p>
            When you register a workspace or connect AI model providers, we collect account credentials (email address, display name, and securely hashed personal access keys), workspace configurations, and project source files. All platform data is stored securely in encrypted local SQLite or PostgreSQL databases with strict tenant isolation.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            02. AI Provider Interaction &amp; API Keys
          </h2>
          <p>
            Your API keys for connected model providers (Anthropic, OpenAI, Google, OpenRouter) are encrypted at rest and transmitted solely to authorized upstream provider APIs when generating code or answering queries. We never use your proprietary code or prompts to train public AI models.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            03. Sandbox Isolation &amp; Git Snapshots
          </h2>
          <p>
            Every project build runs inside an isolated sandbox directory or container. Completed runs generate immutable git snapshots allowing you to review file diffs, roll back changes, or export clean repositories at any time.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            04. Data Retention &amp; Security Controls
          </h2>
          <p>
            You retain full ownership of all generated applications, source code, and data. You can delete projects, revoke access keys, or purge workspace records instantly through your settings dashboard. We enforce role-based access control (RBAC) and comprehensive audit logging for all sensitive actions.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
            05. Contact &amp; Privacy Inquiries
          </h2>
          <p>
            For questions regarding data governance, export requests, or security compliance, please reach out through your workspace administrator or review our security documentation.
          </p>
        </section>
      </div>
    </article>
  );
}
