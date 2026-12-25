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
        <p className="text-xs font-medium text-zinc-500">Frequently asked questions</p>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[#0D0F12] leading-[1.08] text-balance">
          Answers about models, security, and publishing.
        </h1>
        <p className="text-base text-zinc-600 leading-relaxed">
          Clear answers on supported AI models, workspace isolation, and deployment options.
        </p>
      </header>

      <div className="space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <label htmlFor="faq-search" className="sr-only">
            Search frequently asked questions
          </label>
          <input
            id="faq-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search questions..."
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-zinc-300 rounded-md text-[#0D0F12] placeholder:text-zinc-400 focus:outline-none focus:border-[#0D0F12]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4 border-b border-zinc-200" role="tablist" aria-label="FAQ categories">
          {PUBLIC_FAQ_CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(cat.id)}
                className={`pb-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#0D0F12] text-[#0D0F12]'
                    : 'border-transparent text-zinc-500 hover:text-[#0D0F12]'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {visibleFaqs.length === 0 ? (
        <div className="py-10 text-center space-y-3 border-b border-zinc-200">
          <p className="text-sm text-zinc-600">No questions matched &ldquo;{searchQuery}&rdquo;.</p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setSearchQuery('');
            }}
            className="text-xs font-medium text-[#0D0F12] underline underline-offset-4"
          >
            Reset search and show all questions
          </button>
        </div>
      ) : (
        <div className="border-t border-zinc-200 divide-y divide-zinc-200">
          {visibleFaqs.map((item) => {
            const isOpen = openId === item.id;
            return (
              <div key={item.id}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenId(isOpen ? null : item.id)}
                  className="w-full py-4 sm:py-5 text-left flex items-center justify-between gap-4 hover:text-[#0D0F12] transition-colors"
                >
                  <span className="text-sm sm:text-base font-medium text-[#0D0F12]">{item.question}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-zinc-500 shrink-0 transition-transform duration-150 ${
                      isOpen ? 'rotate-180 text-[#0D0F12]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <div className="pb-5 text-sm text-zinc-600 leading-relaxed max-w-2xl">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="pt-8 border-t border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#0D0F12]">Ready to test it inside your own workspace?</h2>
          <p className="text-sm text-zinc-600">Create an account to connect your preferred models and start building.</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateScreen('auth', 'register')}
          className="inline-flex items-center justify-center gap-2 px-5 py-2 text-xs sm:text-sm font-medium bg-[#0D0F12] hover:bg-zinc-800 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <span>Create workspace</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
