import { useState, type ChangeEvent, type FormEvent } from 'react';
import { X, Upload, ChevronDown, ChevronRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { PROJECT_STARTER_TEMPLATES, type StarterTemplateMeta } from '../core/templates';
import { deriveUniqueProjectName } from '../core/orchestration';
import type { PermissionMode, RuntimeProfile } from '../core/types';

interface ProjectSetupModalProps {
  runtimeProfiles: RuntimeProfile[];
  customTemplates?: StarterTemplateMeta[];
  existingProjectNames?: string[];
  onClose: () => void;
  onCreated: (projectId: string) => void;
}

export function ProjectSetupModal({
  runtimeProfiles,
  customTemplates = [],
  existingProjectNames = [],
  onClose,
  onCreated,
}: ProjectSetupModalProps) {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [sourceType, setSourceType] = useState<'idea' | 'upload' | 'repository'>('idea');
  const [templateId, setTemplateId] = useState<string>('blank');
  const [repoUrl, setRepoUrl] = useState('');
  const [uploadedFiles, setUploadedFiles] = useState<Array<{ path: string; content: string }>>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [stackProfileId, setStackProfileId] = useState('');
  const [instructions, setInstructions] = useState('');
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('bounded_auto');
  const [maxSpendUsd, setMaxSpendUsd] = useState('2.50');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allTemplates = [...PROJECT_STARTER_TEMPLATES, ...customTemplates];

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const collected: Array<{ path: string; content: string }> = [];
    for (const file of Array.from(fileList)) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      if (rel.includes('node_modules/') || rel.includes('.git/') || file.size > 512 * 1024) continue;
      const text = await file.text();
      collected.push({ path: rel.replace(/^[^/]+\//, '') || file.name, content: text });
    }
    setUploadedFiles(collected);
    if (!name.trim() && collected.length > 0) {
      setName('Imported Project');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedGoal = goal.trim();
    if (!trimmedGoal) return;
    const derivedName =
      name.trim() ||
      trimmedGoal
        .replace(/[^a-zA-Z0-9\s-]+/g, ' ')
        .trim()
        .split(/\s+/)
        .slice(0, 4)
        .join(' ') ||
      'New App';

    const selectedTpl = allTemplates.find((t) => t.id === templateId);

    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ id: string }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: derivedName,
          goal: trimmedGoal,
          acceptanceCriteria: acceptanceCriteria.trim(),
          sourceType,
          templateId: sourceType === 'idea' ? templateId : 'blank',
          customTemplateId: sourceType === 'idea' && selectedTpl?.isCustom ? selectedTpl.id : undefined,
          repoUrl: sourceType === 'repository' ? repoUrl.trim() : '',
          stackProfileId: stackProfileId || undefined,
          instructions: instructions.trim(),
          permissionMode,
          budget: { maxSpendUsd: Number(maxSpendUsd) || 2.5 },
          initialFiles: sourceType === 'upload' && uploadedFiles.length > 0 ? uploadedFiles : undefined,
        }),
      });
      onCreated(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create app.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-project-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-xl">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="create-project-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Create a new app
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Start from a description, import existing files, or clone a repository.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="inline-flex items-center justify-center w-9 h-9 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl">
            {(
              [
                ['idea', 'From idea'],
                ['upload', 'Upload files'],
                ['repository', 'Git repository'],
              ] as const
            ).map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setSourceType(val)}
                className={`py-2 px-1.5 sm:px-3 text-[11px] sm:text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  sourceType === val
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {sourceType === 'idea' && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Starting template
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-0.5">
                {allTemplates.map((tpl) => {
                  const selected = templateId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setTemplateId(tpl.id);
                        if (!goal.trim() && tpl.id !== 'blank') {
                          setGoal(tpl.tagline);
                        }
                        if (!name.trim() && tpl.id !== 'blank') {
                          setName(deriveUniqueProjectName(tpl.name, existingProjectNames));
                        }
                      }}
                      className={`text-left p-2.5 rounded-lg border transition-colors ${
                        selected
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-blue-600 dark:border-blue-500 ring-1 ring-blue-500/20'
                          : 'bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">
                        {tpl.name}
                      </div>
                      <div className="text-[11px] mt-0.5 line-clamp-1 text-slate-500 dark:text-slate-400">
                        {tpl.features.join(' · ')}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="prj-goal" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              What do you want to build?
            </label>
            <textarea
              id="prj-goal"
              required
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Describe the app, features, and design you want..."
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>

          <div>
            <label htmlFor="prj-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              App name <span className="text-slate-500 font-normal">(optional — auto-named if left blank)</span>
            </label>
            <input
              id="prj-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My New App"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>

          {sourceType === 'upload' && (
            <div className="p-4 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg space-y-2 bg-slate-50 dark:bg-slate-950">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-slate-100 cursor-pointer">
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Choose files to upload</span>
                <input type="file" multiple onChange={handleFileUpload} className="sr-only" />
              </label>
              {uploadedFiles.length > 0 && (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  {uploadedFiles.length} file(s) ready to import.
                </div>
              )}
            </div>
          )}

          {sourceType === 'repository' && (
            <div>
              <label htmlFor="prj-repo" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Repository URL
              </label>
              <input
                id="prj-repo"
                type="url"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/org/repo"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
          >
            {showAdvanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <span>Advanced options (runtime, approvals &amp; spend limit)</span>
          </button>

          {showAdvanced && (
            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prj-stack" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Runtime profile
                  </label>
                  <select
                    id="prj-stack"
                    value={stackProfileId}
                    onChange={(e) => setStackProfileId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="">Auto-detect from manifests</option>
                    {runtimeProfiles.map((rp) => (
                      <option key={rp.id} value={rp.id}>
                        {rp.name} ({rp.verificationStatus === 'verified_in_container' ? 'Local Verified' : 'External Runner'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="prj-perm" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Permission mode
                  </label>
                  <select
                    id="prj-perm"
                    value={permissionMode}
                    onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="approval_required">Approval-Based Work</option>
                    <option value="bounded_auto">Bounded Automatic Execution</option>
                    <option value="plan_readonly">Plan &amp; Read-Only</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="prj-ac" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Acceptance criteria
                </label>
                <textarea
                  id="prj-ac"
                  rows={2}
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                  placeholder="Unit tests pass, HTTP /health returns 200, accessible layout..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prj-inst" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Project instructions
                  </label>
                  <input
                    id="prj-inst"
                    type="text"
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="Coding standards or architectural constraints"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="prj-budget" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Run spend limit (USD)
                  </label>
                  <input
                    id="prj-budget"
                    type="number"
                    step="0.05"
                    min="0.10"
                    value={maxSpendUsd}
                    onChange={(e) => setMaxSpendUsd(e.target.value)}
                    className="w-full px-3 py-2 text-xs tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !goal.trim()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg transition-colors"
            >
              {submitting ? 'Creating app...' : 'Create app'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
