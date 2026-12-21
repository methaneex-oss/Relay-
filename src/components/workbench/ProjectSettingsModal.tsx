import type { FormEvent } from 'react';
import { Trash2, X } from 'lucide-react';
import type { ExecutionDiscipline, PermissionMode, RuntimeProfile } from '../../core/types';

interface ProjectSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSave: (e: FormEvent) => void;
  onDelete: () => void;
  runtimeProfiles: RuntimeProfile[];
  editName: string;
  onChangeEditName: (val: string) => void;
  editGoal: string;
  onChangeEditGoal: (val: string) => void;
  editAcceptance: string;
  onChangeEditAcceptance: (val: string) => void;
  editInstructions: string;
  onChangeEditInstructions: (val: string) => void;
  editStackProfileId: string;
  onChangeEditStackProfileId: (val: string) => void;
  editPermissionMode: PermissionMode;
  onChangeEditPermissionMode: (val: PermissionMode) => void;
  editMaxSpendUsd: string;
  onChangeEditMaxSpendUsd: (val: string) => void;
  editExecutionDiscipline: ExecutionDiscipline;
  onChangeEditExecutionDiscipline: (val: ExecutionDiscipline) => void;
  editContinuousRecovery: boolean;
  onChangeEditContinuousRecovery: (val: boolean) => void;
  savingSettings: boolean;
  settingsError: string | null;
  confirmDeleteProject: boolean;
  onChangeConfirmDeleteProject: (val: boolean) => void;
  deletingProject: boolean;
}

export function ProjectSettingsModal({
  open,
  onClose,
  onSave,
  onDelete,
  runtimeProfiles,
  editName,
  onChangeEditName,
  editGoal,
  onChangeEditGoal,
  editAcceptance,
  onChangeEditAcceptance,
  editInstructions,
  onChangeEditInstructions,
  editStackProfileId,
  onChangeEditStackProfileId,
  editPermissionMode,
  onChangeEditPermissionMode,
  editMaxSpendUsd,
  onChangeEditMaxSpendUsd,
  editExecutionDiscipline,
  onChangeEditExecutionDiscipline,
  editContinuousRecovery,
  onChangeEditContinuousRecovery,
  savingSettings,
  settingsError,
  confirmDeleteProject,
  onChangeConfirmDeleteProject,
  deletingProject,
}: ProjectSettingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-settings-title"
    >
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 id="project-settings-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Project Settings
          </h2>
          <button
            type="button"
            aria-label="Close project settings"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSave} className="space-y-3.5">
          <div>
            <label htmlFor="edit-prj-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Project name
            </label>
            <input
              id="edit-prj-name"
              type="text"
              required
              value={editName}
              onChange={(e) => onChangeEditName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>

          <div>
            <label htmlFor="edit-prj-goal" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Goal
            </label>
            <textarea
              id="edit-prj-goal"
              required
              rows={3}
              value={editGoal}
              onChange={(e) => onChangeEditGoal(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>

          <div>
            <label htmlFor="edit-prj-ac" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Acceptance criteria
            </label>
            <textarea
              id="edit-prj-ac"
              rows={2}
              value={editAcceptance}
              onChange={(e) => onChangeEditAcceptance(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>

          <div>
            <label htmlFor="edit-prj-inst" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Project instructions
            </label>
            <textarea
              id="edit-prj-inst"
              rows={2}
              value={editInstructions}
              onChange={(e) => onChangeEditInstructions(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="edit-prj-stack" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Runtime profile
              </label>
              <select
                id="edit-prj-stack"
                value={editStackProfileId}
                onChange={(e) => onChangeEditStackProfileId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              >
                <option value="">Keep current</option>
                {runtimeProfiles.map((rp) => (
                  <option key={rp.id} value={rp.id}>
                    {rp.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="edit-prj-perm" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Permission mode
              </label>
              <select
                id="edit-prj-perm"
                value={editPermissionMode}
                onChange={(e) => onChangeEditPermissionMode(e.target.value as PermissionMode)}
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              >
                <option value="approval_required">Approval-based</option>
                <option value="bounded_auto">Bounded auto</option>
                <option value="plan_readonly">Plan &amp; read-only</option>
              </select>
            </div>

            <div>
              <label htmlFor="edit-prj-budget" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Spend limit (USD)
              </label>
              <input
                id="edit-prj-budget"
                type="number"
                step="0.05"
                min="0.10"
                value={editMaxSpendUsd}
                onChange={(e) => onChangeEditMaxSpendUsd(e.target.value)}
                className="w-full px-2.5 py-2 text-xs tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label htmlFor="edit-prj-discipline" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Execution &amp; reasoning discipline
              </label>
              <select
                id="edit-prj-discipline"
                value={editExecutionDiscipline}
                onChange={(e) => onChangeEditExecutionDiscipline(e.target.value as ExecutionDiscipline)}
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              >
                <option value="both">Strict + Reasoning (Both)</option>
                <option value="strict_adhesion">Strict Prompt Adhesion</option>
                <option value="ai_reasoning">Deep AI Reasoning</option>
              </select>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer sm:pt-5">
              <input
                type="checkbox"
                checked={editContinuousRecovery}
                onChange={(e) => onChangeEditContinuousRecovery(e.target.checked)}
                className="mt-0.5 accent-blue-600 dark:accent-blue-500"
              />
              <span>
                <span className="font-medium text-slate-900 dark:text-slate-100 block">
                  Continue until finished
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Auto-recover interrupted runs from saved checkpoints.
                </span>
              </span>
            </label>
          </div>

          {settingsError && (
            <div role="alert" className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg">
              {settingsError}
            </div>
          )}

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            {!confirmDeleteProject ? (
              <button
                type="button"
                onClick={() => onChangeConfirmDeleteProject(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Delete project</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={deletingProject}
                  onClick={onDelete}
                  className="px-3 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {deletingProject ? 'Deleting...' : 'Confirm delete'}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeConfirmDeleteProject(false)}
                  className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={savingSettings || !editName.trim() || !editGoal.trim()}
                className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs disabled:opacity-50 rounded-lg shadow-xs transition-colors"
              >
                {savingSettings ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
