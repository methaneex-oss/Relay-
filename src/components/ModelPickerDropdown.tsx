import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, Check, ChevronDown, X } from 'lucide-react';
import { sanitizeConnectionLabel } from '../core/teamAssembly';
import type { CatalogModelWithRec } from './ModelCatalogScreen';

interface ModelPickerDropdownProps {
  modelPool: CatalogModelWithRec[];
  selectedRouteId: string;
  onSelect: (routeId: string) => void;
  label?: string;
  placeholder?: string;
}

export function ModelPickerDropdown({
  modelPool,
  selectedRouteId,
  onSelect,
  placeholder = 'Select a model...',
}: ModelPickerDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [capabilityFilter, setCapabilityFilter] = useState<string>('all');
  const [connectionFilter, setConnectionFilter] = useState<string>('all');
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedModel = modelPool.find((m) => m.routeId === selectedRouteId);

  const connectionOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of modelPool) {
      if (m.connectionId && !map.has(m.connectionId)) {
        map.set(m.connectionId, sanitizeConnectionLabel(m.connectionLabel, m.providerId));
      }
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [modelPool]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Lock body scroll when mobile sheet is open
  useEffect(() => {
    if (isOpen && window.innerWidth < 640) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  const filteredModels = modelPool.filter((m) => {
    if (connectionFilter !== 'all' && m.connectionId !== connectionFilter) {
      return false;
    }

    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      m.displayName.toLowerCase().includes(q) ||
      m.connectionLabel.toLowerCase().includes(q) ||
      m.developer.toLowerCase().includes(q) ||
      m.providerModelId.toLowerCase().includes(q);

    if (!matchesSearch) return false;

    if (capabilityFilter === 'reasoning') return m.capabilities.reasoning;
    if (capabilityFilter === 'vision') return m.capabilities.vision;
    if (capabilityFilter === 'tools') return m.capabilities.tools;
    if (capabilityFilter === 'structured') return m.capabilities.structuredOutput;
    if (capabilityFilter === 'free') return m.pricingCategory === 'free';

    return true;
  });

  const renderModelList = (isMobile: boolean) => (
    <div
      className={`overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 ${
        isMobile ? 'flex-1 max-h-[60vh] p-2' : 'max-h-64 p-1.5'
      }`}
    >
      {filteredModels.length === 0 ? (
        <div className={`text-center text-slate-500 dark:text-slate-400 ${isMobile ? 'py-10 text-sm' : 'py-6 text-xs'}`}>
          No models match your search or capability filters.
        </div>
      ) : (
        filteredModels.map((m) => {
          const isSelected = m.routeId === selectedRouteId;
          const isUnavailable = m.available === false;
          return (
            <button
              key={m.routeId}
              type="button"
              disabled={isUnavailable}
              onClick={() => {
                onSelect(m.routeId);
                setIsOpen(false);
              }}
              className={`w-full text-left rounded-lg transition-colors flex items-center justify-between gap-3 ${
                isMobile ? 'p-3.5 min-h-[56px]' : 'p-2.5 min-h-[44px]'
              } ${
                isSelected
                  ? 'bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
              } ${isUnavailable ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`font-medium text-slate-900 dark:text-slate-100 truncate ${isMobile ? 'text-sm' : 'text-xs'}`}>
                    {m.displayName}
                  </span>
                  {m.pricingCategory === 'free' ? (
                    <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      Free
                    </span>
                  ) : m.inputPricePerM ? (
                    <span className={`text-slate-500 dark:text-slate-400 tabular-nums shrink-0 ${isMobile ? 'text-xs' : 'text-[10px]'}`}>
                      ${m.inputPricePerM}/${m.outputPricePerM} /M
                    </span>
                  ) : null}
                </div>

                <div className={`flex items-center gap-2 mt-0.5 text-slate-500 dark:text-slate-400 ${isMobile ? 'text-xs' : 'text-[11px]'}`}>
                  <span className="truncate">{sanitizeConnectionLabel(m.connectionLabel, m.providerId)}</span>
                  {m.contextLength ? (
                    <span className="tabular-nums shrink-0">· {Math.round(m.contextLength / 1000)}k ctx</span>
                  ) : null}
                  {isUnavailable && <span className="text-amber-600 dark:text-amber-400 font-medium">· Unavailable</span>}
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  {[
                    m.capabilities.reasoning && 'Reasoning',
                    m.capabilities.vision && 'Vision',
                    m.capabilities.tools && 'Tools',
                    m.capabilities.structuredOutput && 'JSON',
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Text'}
                </div>
              </div>

              {isSelected && (
                <Check
                  className={`text-blue-600 dark:text-blue-400 shrink-0 ${isMobile ? 'w-5 h-5' : 'w-4 h-4'}`}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })
      )}
    </div>
  );

  const renderFilterControls = (isMobile: boolean) => (
    <div className="space-y-2">
      <div className={`flex items-center gap-1.5 overflow-x-auto no-scrollbar ${isMobile ? 'py-0.5' : ''}`}>
        {[
          { id: 'all', label: 'All' },
          { id: 'free', label: 'Free ($0)' },
          { id: 'reasoning', label: 'Reasoning' },
          { id: 'vision', label: 'Vision' },
          { id: 'tools', label: 'Tools' },
          { id: 'structured', label: 'JSON' },
        ].map((btn) => (
          <button
            key={btn.id}
            type="button"
            onClick={() => setCapabilityFilter(btn.id)}
            className={`shrink-0 font-medium rounded-md transition-colors whitespace-nowrap ${
              isMobile ? 'px-3 py-1.5 text-xs' : 'px-2.5 py-1 text-[11px]'
            } ${
              capabilityFilter === btn.id
                ? 'bg-blue-600 text-white dark:bg-blue-500'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500'
            }`}
          >
            {btn.label}
          </button>
        ))}
      </div>

      {connectionOptions.length > 1 && (
        <div className="flex items-center gap-2">
          <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
            Key / Route:
          </label>
          <select
            aria-label="Filter models by connection key"
            value={connectionFilter}
            onChange={(e) => setConnectionFilter(e.target.value)}
            className="flex-1 min-w-0 px-2 py-1 text-[11px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-600 dark:focus:ring-blue-400"
          >
            <option value="all">All connected keys ({connectionOptions.length})</option>
            {connectionOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );

  return (
    <div className="relative w-full" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className="w-full flex items-center justify-between px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-slate-400 dark:focus:border-slate-500 hover:border-slate-300 dark:hover:border-slate-600 text-left transition-colors min-h-[42px]"
      >
        <span className="truncate flex items-center gap-2">
          {selectedModel ? (
            <>
              <span className="font-semibold text-slate-900 dark:text-slate-100 text-xs truncate">
                {selectedModel.displayName}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                · {sanitizeConnectionLabel(selectedModel.connectionLabel, selectedModel.providerId)}
              </span>
              {selectedModel.pricingCategory === 'free' && (
                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                  Free
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-400 dark:text-slate-500">{placeholder}</span>
          )}
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {/* DESKTOP POPOVER (screens >= 640px) */}
      {isOpen && (
        <div className="hidden sm:block absolute z-50 left-0 right-0 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden">
          <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search models, providers, or keys..."
                autoFocus
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 dark:focus:border-blue-400 text-slate-900 dark:text-slate-100 placeholder-slate-400"
              />
            </div>
            {renderFilterControls(false)}
          </div>
          {renderModelList(false)}
        </div>
      )}

      {/* MOBILE BOTTOM SHEET (screens < 640px) */}
      {isOpen && (
        <div className="sm:hidden fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-h-[85vh] bg-white dark:bg-slate-900 rounded-t-2xl border-t border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="pt-3 pb-1 flex justify-center">
              <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full" />
            </div>

            <div className="px-4 py-2 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Select Chat Model
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {filteredModels.length} active model routes available
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close model picker"
                className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg min-w-[44px] min-h-[44px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2.5">
              <div className="relative">
                <Search className="absolute left-3 top-3 w-4 h-4 text-slate-400" aria-hidden="true" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search models, providers, or keys..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 dark:focus:border-blue-400 text-slate-900 dark:text-slate-100 placeholder-slate-400"
                />
              </div>
              {renderFilterControls(true)}
            </div>

            {renderModelList(true)}
          </div>
        </div>
      )}
    </div>
  );
}
