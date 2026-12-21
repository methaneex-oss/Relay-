import { Eye, Rocket, Trash2 } from 'lucide-react';
import { buildTemplatePreviewSrcDoc } from '../core/templatePreviewRuntime';
import type { StarterTemplateMeta } from '../core/templates';

const CATEGORY_LABELS: Record<string, string> = {
  ecommerce: 'E-Commerce',
  landing: 'Landing',
  ai: 'AI Tools',
  saas: 'SaaS',
  mobile: 'Mobile',
  saved: 'Saved',
};

interface TemplateCardProps {
  template: StarterTemplateMeta;
  suggestedLaunchName: string;
  experienceMode?: 'non_coder' | 'coder';
  isLaunching: boolean;
  disabled: boolean;
  deletingId: string | null;
  onPreview: (template: StarterTemplateMeta) => void;
  onLaunch: (template: StarterTemplateMeta, suggestedName: string) => void;
  onDeleteCustom?: (id: string) => void;
}

export function TemplateCard({
  template,
  suggestedLaunchName,
  experienceMode = 'coder',
  isLaunching,
  disabled,
  deletingId,
  onPreview,
  onLaunch,
  onDeleteCustom,
}: TemplateCardProps) {
  const categoryText = template.isCustom
    ? 'Saved'
    : CATEGORY_LABELS[template.category] ?? 'Starter';

  const displayFeatures =
    experienceMode === 'non_coder'
      ? template.features.map((f) =>
          /\bsqlite\b/i.test(f) ? f.replace(/\bSQLite\b/gi, 'Sample Data') : f
        )
      : template.features;

  const displayTagline =
    experienceMode === 'non_coder'
      ? template.tagline.replace(/\bSQLite\b/gi, 'built-in').replace(/\bREST API\b/gi, 'live updates')
      : template.tagline;

  const previewDoc = buildTemplatePreviewSrcDoc(template.id, template.name, template.tagline, {
    initialRole: 'admin',
    stripeConfigured: false,
    compactCard: true,
    customFiles: template.files,
  });

  return (
    <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden hover:border-indigo-500/60 dark:hover:border-indigo-400/60 transition-colors flex flex-col justify-between shadow-xs">
      {/* Live Miniature UI Preview Stage */}
      <div className="bg-slate-100/80 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 p-3 h-48 sm:h-52 overflow-hidden flex items-start justify-center select-none">
        {template.id === 'mobile_pwa_app' || template.category === 'mobile' ? (
          <div className="w-[178px] h-full bg-slate-900 dark:bg-black p-1.5 rounded-[18px] border border-slate-700 shadow-sm overflow-hidden">
            <div className="w-full h-full rounded-[12px] overflow-hidden bg-white">
              <iframe
                title={`${template.name} miniature preview`}
                sandbox="allow-scripts"
                tabIndex={-1}
                srcDoc={previewDoc ?? undefined}
                className="w-[200%] h-[200%] origin-top-left scale-[0.5] pointer-events-none border-0 bg-white"
              />
            </div>
          </div>
        ) : (
          <div className="w-full h-full bg-white rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
            <iframe
              title={`${template.name} miniature preview`}
              sandbox="allow-scripts"
              tabIndex={-1}
              srcDoc={previewDoc ?? undefined}
              className="w-[180.18%] h-[180.18%] origin-top-left scale-[0.555] pointer-events-none border-0 bg-white"
            />
          </div>
        )}
      </div>

      {/* Card Details & Actions */}
      <div className="p-4 flex flex-col justify-between flex-1 gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
              {categoryText}
            </span>
            {template.isCustom && onDeleteCustom && (
              <button
                type="button"
                disabled={deletingId === template.id}
                aria-label={`Delete template ${template.name}`}
                onClick={() => onDeleteCustom(template.id)}
                className="inline-flex items-center justify-center w-7 h-7 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
            {template.name}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
            {displayTagline}
          </p>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-0.5 flex flex-wrap items-center gap-1.5">
            {displayFeatures.map((feat, idx) => (
              <span key={feat} className="inline-flex items-center gap-1.5">
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span>{feat}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label={`Preview ${template.name}`}
            onClick={() => onPreview(template)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap min-h-[38px]"
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Preview</span>
          </button>
          <button
            type="button"
            aria-label={`Use template ${template.name}`}
            disabled={disabled}
            onClick={() => onLaunch(template, suggestedLaunchName)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap min-h-[38px]"
          >
            <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isLaunching ? 'Launching...' : 'Use template'}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
