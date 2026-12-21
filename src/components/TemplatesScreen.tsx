import { useState } from 'react';
import { Plus, Search, Sparkles, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { TEMPLATE_CATEGORY_TABS, filterStarterTemplates } from '../core/formatting';
import { deriveUniqueProjectName } from '../core/orchestration';
import {
  PROJECT_STARTER_TEMPLATES,
  type StarterTemplateMeta,
  type TemplateCategory,
} from '../core/templates';
import type { ExperienceModeProfile, SystemAiAdaptation } from '../core/types';
import { TemplateCard } from './TemplateCard';
import { TemplateGeneratorForm } from './TemplateGeneratorForm';
import { TemplatePreviewModal } from './TemplatePreviewModal';

interface TemplatesScreenProps {
  customTemplates: StarterTemplateMeta[];
  existingProjectNames: string[];
  hasActiveKey: boolean;
  effectiveMode?: 'non_coder' | 'coder';
  experienceModes?: Record<string, ExperienceModeProfile>;
  systemAiAdaptation?: SystemAiAdaptation | null;
  onRefreshTemplates: () => Promise<void>;
  onLaunchTemplate: (
    templateId: string,
    name: string,
    tagline: string,
    customTemplateId?: string
  ) => Promise<void>;
  onSwitchToFullBuild: (prompt: string) => void;
  onGoToConnections: () => void;
}

export function TemplatesScreen({
  customTemplates,
  existingProjectNames,
  hasActiveKey,
  effectiveMode = 'non_coder',
  experienceModes,
  systemAiAdaptation,
  onRefreshTemplates,
  onLaunchTemplate,
  onSwitchToFullBuild,
  onGoToConnections,
}: TemplatesScreenProps) {
  const [templateCategory, setTemplateCategory] = useState<TemplateCategory>('all');
  const [templateSearch, setTemplateSearch] = useState('');
  const [generateOpen, setGenerateOpen] = useState(false);
  const [previewingTemplate, setPreviewingTemplate] = useState<StarterTemplateMeta | null>(null);
  const [launchingTemplateId, setLaunchingTemplateId] = useState<string | null>(null);
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allMergedTemplates = [...customTemplates, ...PROJECT_STARTER_TEMPLATES];
  const filteredTemplates = filterStarterTemplates(allMergedTemplates, templateCategory, templateSearch);
  const blankTemplate = PROJECT_STARTER_TEMPLATES.find((t) => t.id === 'blank');

  async function handleUseTemplate(
    templateId: string,
    name: string,
    tagline: string,
    customTemplateId?: string
  ) {
    if (launchingTemplateId) return;
    setLaunchingTemplateId(templateId);
    setErrorMsg(null);
    try {
      await onLaunchTemplate(templateId, name, tagline, customTemplateId);
      setPreviewingTemplate(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to launch starter template.');
    } finally {
      setLaunchingTemplateId(null);
    }
  }

  async function handleDeleteCustomTemplate(id: string) {
    if (deletingTemplateId) return;
    setDeletingTemplateId(id);
    setErrorMsg(null);
    try {
      await apiFetch(`/api/templates/${id}`, { method: 'DELETE' });
      await onRefreshTemplates();
      if (previewingTemplate?.id === id) {
        setPreviewingTemplate(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete saved template.');
    } finally {
      setDeletingTemplateId(null);
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Templates
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {systemAiAdaptation?.templateSectionSubtitle ||
              experienceModes?.[effectiveMode]?.templateSectionSubtitle ||
              (effectiveMode === 'non_coder'
                ? 'Explore interactive website and app starters with sample content, then customize any design with a prompt.'
                : 'Browse runnable full-stack starters with live previews, schemas, and tests — or switch to Build mode.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setGenerateOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap transition-colors border min-h-[38px] ${
              generateOpen
                ? 'bg-indigo-600 text-white border-indigo-600 dark:bg-indigo-500 dark:border-indigo-500'
                : 'text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Sparkles
              className={`w-3.5 h-3.5 ${generateOpen ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'}`}
              aria-hidden="true"
            />
            <span>Generate with AI</span>
          </button>

          {blankTemplate && (
            <button
              type="button"
              disabled={Boolean(launchingTemplateId)}
              onClick={() =>
                void handleUseTemplate(
                  'blank',
                  deriveUniqueProjectName(blankTemplate.name, existingProjectNames),
                  blankTemplate.tagline
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors min-h-[38px]"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{launchingTemplateId === 'blank' ? 'Starting...' : 'Start blank'}</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="px-4 py-2.5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl">
          {errorMsg}
        </div>
      )}

      {generateOpen && (
        <TemplateGeneratorForm
          hasActiveKey={hasActiveKey}
          experienceMode={effectiveMode}
          onClose={() => setGenerateOpen(false)}
          onGenerated={(tpl) => {
            void onRefreshTemplates();
            setGenerateOpen(false);
            setPreviewingTemplate(tpl);
          }}
          onSwitchToFullBuild={onSwitchToFullBuild}
          onGoToConnections={onGoToConnections}
        />
      )}

      {/* Category Filter Tabs & Template Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl sm:overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="Template categories"
        >
          {TEMPLATE_CATEGORY_TABS.map((cat) => {
            const active = templateCategory === cat.id;
            const label = cat.id === 'saved' ? `Saved (${customTemplates.length})` : cat.label;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTemplateCategory(cat.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-64 shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={templateSearch}
            onChange={(e) => setTemplateSearch(e.target.value)}
            placeholder="Search templates..."
            aria-label="Search starter templates"
            className="w-full pl-8 pr-7 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 dark:focus:border-indigo-400"
          />
          {templateSearch && (
            <button
              type="button"
              aria-label="Clear template search"
              onClick={() => setTemplateSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {filteredTemplates.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {templateCategory === 'saved' && customTemplates.length === 0
              ? 'No saved workspace templates yet'
              : 'No templates match your current filter'}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {templateCategory === 'saved' && customTemplates.length === 0
              ? 'Generate a new starter template with AI or save any built app as a template from its More actions menu.'
              : 'Try a different category tab or clear your search query.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {templateCategory === 'saved' && customTemplates.length === 0 && (
              <button
                type="button"
                onClick={() => setGenerateOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 rounded-lg"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Generate with AI</span>
              </button>
            )}
            {(templateCategory !== 'all' || templateSearch) && (
              <button
                type="button"
                onClick={() => {
                  setTemplateCategory('all');
                  setTemplateSearch('');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Show all templates
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredTemplates.map((tpl) => {
            const suggestedLaunchName = deriveUniqueProjectName(tpl.name, existingProjectNames);
            return (
              <TemplateCard
                key={tpl.id}
                template={tpl}
                suggestedLaunchName={suggestedLaunchName}
                experienceMode={effectiveMode}
                isLaunching={launchingTemplateId === tpl.id}
                disabled={Boolean(launchingTemplateId)}
                deletingId={deletingTemplateId}
                onPreview={setPreviewingTemplate}
                onLaunch={(item, name) =>
                  void handleUseTemplate(
                    item.id,
                    name,
                    item.tagline,
                    item.isCustom ? item.id : undefined
                  )
                }
                onDeleteCustom={tpl.isCustom ? (id) => void handleDeleteCustomTemplate(id) : undefined}
              />
            );
          })}
        </div>
      )}

      {previewingTemplate && (
        <TemplatePreviewModal
          template={previewingTemplate}
          existingProjectNames={existingProjectNames}
          experienceMode={effectiveMode}
          onClose={() => setPreviewingTemplate(null)}
          onLaunch={(id, name, tagline, customId) => void handleUseTemplate(id, name, tagline, customId)}
          launching={launchingTemplateId === previewingTemplate.id}
        />
      )}
    </div>
  );
}
