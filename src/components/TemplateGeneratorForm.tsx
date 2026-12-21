import { useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRight, Sparkles, X } from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { classifyTemplatePromptIntent } from '../core/templateGuard';
import type { StarterTemplateMeta } from '../core/templates';
import type { SystemAiPromptAnalysis } from '../core/types';

interface GuardrailPromptState {
  verdict: 'borderline_confirm' | 'advanced_app_blocked';
  reason: string;
  detectedSignals: string[];
  originalPrompt: string;
}

interface TemplateGeneratorFormProps {
  hasActiveKey: boolean;
  experienceMode?: 'non_coder' | 'coder';
  onClose: () => void;
  onGenerated: (template: StarterTemplateMeta) => void;
  onSwitchToFullBuild: (prompt: string) => void;
  onGoToConnections: () => void;
}

export function TemplateGeneratorForm({
  hasActiveKey,
  experienceMode = 'non_coder',
  onClose,
  onGenerated,
  onSwitchToFullBuild,
  onGoToConnections,
}: TemplateGeneratorFormProps) {
  const [generatePrompt, setGeneratePrompt] = useState('');
  const [generateCategory, setGenerateCategory] = useState<'auto' | 'ecommerce' | 'landing' | 'ai' | 'saas' | 'mobile'>('auto');
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [guardrailState, setGuardrailState] = useState<GuardrailPromptState | null>(null);
  const [priorTechnicalAttempts, setPriorTechnicalAttempts] = useState(0);

  async function submitGeneration(promptText: string, allowSimplifiedTemplate: boolean) {
    if (!promptText.trim() || generating) return;

    if (!hasActiveKey) {
      if (!allowSimplifiedTemplate) {
        const localCheck = classifyTemplatePromptIntent(promptText, priorTechnicalAttempts);
        if (localCheck.verdict !== 'template_ok') {
          if (localCheck.verdict === 'borderline_confirm') {
            setPriorTechnicalAttempts((n) => n + 1);
          }
          setGuardrailState({
            verdict: localCheck.verdict,
            reason: localCheck.reason,
            detectedSignals: localCheck.detectedSignals,
            originalPrompt: promptText,
          });
          return;
        }
      }
      setErrorMsg('Connect an AI provider key in Integrations first before generating a starter design.');
      return;
    }

    setGenerating(true);
    setErrorMsg(null);
    setGuardrailState(null);

    if (!allowSimplifiedTemplate) {
      try {
        const aiRes = await apiFetch<{ analysis: SystemAiPromptAnalysis }>('/api/system-ai/analyze-prompt', {
          method: 'POST',
          body: JSON.stringify({ prompt: promptText, priorTechnicalAttempts }),
        });
        const analysis = aiRes.analysis;
        if (analysis.verdict === 'advanced_app_blocked' || analysis.verdict === 'borderline_confirm') {
          if (analysis.verdict === 'borderline_confirm') {
            setPriorTechnicalAttempts((n) => n + 1);
          }
          setGuardrailState({
            verdict: analysis.verdict,
            reason: analysis.reason,
            detectedSignals: analysis.detectedSignals,
            originalPrompt: promptText,
          });
          setGenerating(false);
          return;
        }
      } catch {
        // Proceed cleanly to generation if pre-check errors transiently
      }
    }

    setGenerating(true);

    try {
      const res = await apiFetch<{ template: StarterTemplateMeta }>('/api/templates/generate', {
        method: 'POST',
        body: JSON.stringify({
          prompt: promptText,
          ...(generateCategory !== 'auto' ? { category: generateCategory } : {}),
          allowSimplifiedTemplate,
          priorTechnicalAttempts,
        }),
      });
      setGeneratePrompt('');
      onGenerated(res.template);
    } catch (err) {
      if (err instanceof ApiError && err.payload?.requiresModeChoice) {
        const verdict =
          err.payload.verdict === 'advanced_app_blocked'
            ? 'advanced_app_blocked'
            : 'borderline_confirm';
        const signals = Array.isArray(err.payload.detectedSignals)
          ? err.payload.detectedSignals.map((s) => String(s))
          : [];
        if (verdict === 'borderline_confirm') {
          setPriorTechnicalAttempts((n) => n + 1);
        }
        setGuardrailState({
          verdict,
          reason: err.message,
          detectedSignals: signals,
          originalPrompt: promptText,
        });
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to generate custom template.');
      }
    } finally {
      setGenerating(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitGeneration(generatePrompt.trim(), false);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3.5 shadow-xs"
      aria-label="Generate template with AI"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Generate a starter template with demo data
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
            {experienceMode === 'non_coder'
              ? 'Creates an interactive visual starter with ready-to-edit sample content. Need accounts, payments, or custom workflows? '
              : 'Creates a responsive starter template with seeded demo data. Need full software engineering? '}
            <button
              type="button"
              onClick={() => onSwitchToFullBuild(generatePrompt.trim())}
              className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              Use Full App Build →
            </button>
          </p>
        </div>
        <button
          type="button"
          aria-label="Close template generator"
          onClick={onClose}
          className="inline-flex items-center justify-center w-8 h-8 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <textarea
        rows={2}
        value={generatePrompt}
        onChange={(e) => {
          setGeneratePrompt(e.target.value);
          if (guardrailState) setGuardrailState(null);
          if (errorMsg) setErrorMsg(null);
        }}
        placeholder="Describe your starter design (e.g., GracePoint Church website with Sunday schedule, sermon highlights, and upcoming events)"
        aria-label="Template generation prompt"
        className="w-full px-3 py-2.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
      />

      {guardrailState && (
        <div
          role="alert"
          className={`p-3.5 rounded-lg border text-xs space-y-2.5 ${
            guardrailState.verdict === 'advanced_app_blocked'
              ? 'bg-red-50/80 dark:bg-red-950/35 border-red-200 dark:border-red-900/60 text-red-900 dark:text-red-200'
              : 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1 flex-1">
              <div className="font-semibold">
                {guardrailState.verdict === 'advanced_app_blocked'
                  ? 'Recommended: Full App Build'
                  : 'Would you prefer a Full App Build or a Demo Template?'}
              </div>
              <p className="leading-relaxed opacity-90">{guardrailState.reason}</p>
              {guardrailState.detectedSignals.length > 0 && (
                <div className="text-[11px] opacity-80">
                  Detected: {guardrailState.detectedSignals.join(' · ')}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => onSwitchToFullBuild(guardrailState.originalPrompt)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 rounded-lg transition-colors"
            >
              <span>Move to Full App Build</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>

            {guardrailState.verdict === 'borderline_confirm' && (
              <button
                type="button"
                disabled={generating}
                onClick={() => void submitGeneration(guardrailState.originalPrompt, true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50"
              >
                <span>Keep as Demo Template</span>
              </button>
            )}
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="px-3 py-2.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg flex flex-wrap items-center justify-between gap-2"
        >
          <span>{errorMsg}</span>
          {!hasActiveKey && (
            <button
              type="button"
              onClick={onGoToConnections}
              className="font-semibold underline hover:no-underline shrink-0"
            >
              Open Integrations →
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <label htmlFor="tpl-gen-cat" className="text-xs text-slate-600 dark:text-slate-400">
            Category
          </label>
          <select
            id="tpl-gen-cat"
            value={generateCategory}
            onChange={(e) => setGenerateCategory(e.target.value as typeof generateCategory)}
            className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
          >
            <option value="auto">Auto-detect</option>
            <option value="ecommerce">E-Commerce</option>
            <option value="landing">Landing</option>
            <option value="ai">AI Tools</option>
            <option value="saas">SaaS</option>
            <option value="mobile">Mobile</option>
          </select>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={generating || generatePrompt.trim().length < 5}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:opacity-50 rounded-lg transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{generating ? 'Generating...' : 'Generate template'}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
