import { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, Search } from 'lucide-react';
import {
  PUBLIC_FAQ_CATEGORIES,
  PUBLIC_FAQ_ENTRIES,
  filterFaqEntries,
  type FaqCategory,
  type PublicScreen,
} from '../../core/publicSite';

interface FaqScreenProps {
  onNavigateScreen: (screen: PublicScreen, authMode?: 'login' | 'register') => void;
}

export function FaqScreen({ onNavigateScreen }: FaqScreenProps) {
  const [category, setCategory] = useState<FaqCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(PUBLIC_FAQ_ENTRIES[1]?.id ?? null);

  const visibleFaqs = useMemo(
    () => filterFaqEntries(PUBLIC_FAQ_ENTRIES, category, searchQuery),
    [category, searchQuery]
  );

  return (
    <div className="px-4 sm:px-8 py-12 sm:py-16 max-w-4xl mx-auto space-y-10">
      <header className="space-y-4">
        <p className="text-xs sm:text-sm font-medium text-slate-500">Frequently Asked Questions</p>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-slate-900 leading-[1.1] text-balance">
          Answers about models, security, and publishing.
        </h1>
        <p className="text-base text-slate-600 leading-relaxed">
          Find clear answers on supported AI models, workspace isolation, and deployment options.
        </p>
      </header>

      {/* Search & Category Filter */}
      <div className="space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <label htmlFor="faq-search" className="sr-only">
            Search frequently asked questions
          </label>
          <input
            id="faq-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search questions..."
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="FAQ categories">
          {PUBLIC_FAQ_CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(cat.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-950 text-white border-blue-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Accordion List */}
      {visibleFaqs.length === 0 ? (
        <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center space-y-3">
          <p className="text-sm text-slate-600">No questions matched &ldquo;{searchQuery}&rdquo;.</p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setSearchQuery('');
            }}
            className="text-xs font-medium text-slate-900 underline underline-offset-4"
          >
            Reset search and show all questions
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-200 overflow-hidden">
          {visibleFaqs.map((item) => {
            const isOpen = openId === item.id;
            return (
              <div key={item.id}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenId(isOpen ? null : item.id)}
                  className="w-full px-5 sm:px-6 py-4 sm:py-5 text-left flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                >
                  <span className="text-sm sm:text-base font-medium text-slate-900">{item.question}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-150 ${
                      isOpen ? 'rotate-180 text-slate-900' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <div className="px-5 sm:px-6 pb-5 text-sm text-slate-600 leading-relaxed">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Still have questions */}
      <div className="p-6 sm:p-8 bg-white border border-slate-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">Ready to test it inside your own workspace?</h2>
          <p className="text-sm text-slate-600">Create an account to connect your preferred models and start building.</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateScreen('auth', 'register')}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white shadow-xs rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <span>Create workspace</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
