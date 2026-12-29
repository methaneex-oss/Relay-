import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import type { ExperienceMode, ExperienceModeProfile } from '../core/types';
import { AuthScreen, type AuthUser } from './AuthScreen';
import {
  PUBLIC_NAV_ITEMS,
  formatPublicHashRoute,
  parsePublicHashRoute,
  type PublicScreen,
} from '../core/publicSite';
import { OverviewScreen } from './public/OverviewScreen';
import { PlatformScreen } from './public/PlatformScreen';
import { SecurityScreen } from './public/SecurityScreen';
import { FaqScreen } from './public/FaqScreen';
import { PrivacyScreen } from './public/PrivacyScreen';
import { TermsScreen } from './public/TermsScreen';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';

interface LandingHeroProps {
  hasUsers: boolean;
  inviteRequired?: boolean;
  emailConfigured?: boolean;
  authProviders?: {
    emailPassword: boolean;
    accessKey: boolean;
    google: boolean;
    github: boolean;
  };
  oauthCallbacks?: {
    google: string;
    github: string;
  };
  experienceModes?: Record<string, ExperienceModeProfile>;
  defaultExperienceMode?: ExperienceMode;
  appName: string;
  shortName?: string;
  tagline: string;
  draftPrompt?: string;
  onChangeDraftPrompt?: (val: string) => void;
  onOpenOfflineTool?: (tool: 'terminal' | 'local_models') => void;
  onAuthenticated: (user: AuthUser) => void;
}

export function LandingHero({
  hasUsers,
  inviteRequired,
  emailConfigured,
  authProviders,
  oauthCallbacks,
  experienceModes,
  defaultExperienceMode,
  appName,
  shortName,
  tagline,
  draftPrompt = '',
  onChangeDraftPrompt,
  onOpenOfflineTool,
  onAuthenticated,
}: LandingHeroProps) {
  const [screen, setScreen] = useState<PublicScreen>(() => {
    const parsed = parsePublicHashRoute(window.location.hash);
    return parsed.screen;
  });
  const [authMode, setAuthMode] = useState<'login' | 'register'>(() => {
    const parsed = parsePublicHashRoute(window.location.hash);
    return parsed.authMode ?? (hasUsers ? 'login' : 'register');
  });
  const [localPrompt, setLocalPrompt] = useState(draftPrompt);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const effectivePrompt = onChangeDraftPrompt ? draftPrompt : localPrompt;
  const updatePrompt = (next: string) => {
    setLocalPrompt(next);
    onChangeDraftPrompt?.(next);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('invite')?.trim()) {
      setScreen('auth');
      setAuthMode('register');
    }
  }, []);

  useEffect(() => {
    const handleHashChange = () => {
      const parsed = parsePublicHashRoute(window.location.hash);
      setScreen(parsed.screen);
      if (parsed.authMode) {
        setAuthMode(parsed.authMode);
      }
      setMobileNavOpen(false);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  function navigateScreen(nextScreen: PublicScreen, nextAuthMode?: 'login' | 'register') {
    const resolvedAuthMode = nextAuthMode ?? (hasUsers ? 'login' : 'register');
    setScreen(nextScreen);
    if (nextScreen === 'auth') {
      setAuthMode(resolvedAuthMode);
    }
    setMobileNavOpen(false);
    window.location.hash = formatPublicHashRoute(nextScreen, resolvedAuthMode);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleHeroPromptSubmit(promptValue: string) {
    updatePrompt(promptValue);
    navigateScreen('auth', hasUsers ? 'login' : 'register');
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0D0F12] flex flex-col">
      {/* Strict 3-zone top bar */}
      <header className="sticky top-0 z-40 border-b border-zinc-200 bg-[#F8F9FA]/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto h-14 px-4 sm:px-8 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              navigateScreen('overview');
            }}
            className="text-[15px] font-semibold tracking-[-0.02em] text-[#0D0F12] whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            <span className="sm:hidden">{shortName || appName}</span>
            <span className="hidden sm:inline">{appName}</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-[13px]" aria-label="Public site navigation">
            {PUBLIC_NAV_ITEMS.map((item) => {
              const active = screen === item.id;
              return (
                <a
                  key={item.id}
                  href={formatPublicHashRoute(item.id)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigateScreen(item.id);
                  }}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b ${
                    active
                      ? 'text-[#0D0F12] font-medium border-[#0D0F12]'
                      : 'text-zinc-600 hover:text-[#0D0F12] border-transparent'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <PWAInstallButton compact />

            {!(screen === 'auth' && authMode === 'login') && (
              <button
                type="button"
                onClick={() => navigateScreen('auth', 'login')}
                className="hidden sm:inline-flex text-[13px] font-medium text-zinc-600 hover:text-[#0D0F12] px-2 py-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            )}

            {!(screen === 'auth' && authMode === 'register') && (
              <button
                type="button"
                onClick={() => navigateScreen('auth', 'register')}
                className="hidden sm:inline-flex items-center justify-center px-3.5 py-2 text-xs font-medium text-white bg-[#0D0F12] hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Create workspace
              </button>
            )}

            {screen !== 'auth' ? (
              <button
                type="button"
                onClick={() => navigateScreen('auth', 'login')}
                className="sm:hidden text-xs font-medium text-[#0D0F12] px-2.5 py-2 transition-colors whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigateScreen('auth', authMode === 'login' ? 'register' : 'login')}
                className="sm:hidden text-xs font-medium text-[#0D0F12] px-2.5 py-2 transition-colors whitespace-nowrap shrink-0"
              >
                {authMode === 'login' ? 'Create account' : 'Sign in'}
              </button>
            )}

            <button
              type="button"
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen((v) => !v)}
              className="md:hidden inline-flex items-center justify-center w-10 h-10 -mr-1.5 rounded-md text-[#0D0F12] hover:bg-zinc-200/70 transition-colors shrink-0"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <nav
          className="md:hidden bg-white border-b border-zinc-200 px-4 py-4 space-y-1"
          aria-label="Mobile navigation"
        >
          {PUBLIC_NAV_ITEMS.map((item) => {
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateScreen(item.id)}
                className={`w-full text-left px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                  active ? 'bg-zinc-100 text-[#0D0F12]' : 'text-zinc-600 hover:bg-zinc-50 hover:text-[#0D0F12]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          {onOpenOfflineTool && (
            <div className="pt-2 mt-2 border-t border-zinc-200 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  onOpenOfflineTool('terminal');
                }}
                className="px-3 py-2 text-xs font-medium text-zinc-700 border border-zinc-200 rounded-md hover:bg-zinc-50"
              >
                Offline terminal
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  onOpenOfflineTool('local_models');
                }}
                className="px-3 py-2 text-xs font-medium text-zinc-700 border border-zinc-200 rounded-md hover:bg-zinc-50"
              >
                Local AI
              </button>
            </div>
          )}
          <div className="pt-2 mt-2 border-t border-zinc-200">
            <button
              type="button"
              onClick={() => navigateScreen('auth', 'register')}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#0D0F12] hover:bg-zinc-800 rounded-md transition-colors"
            >
              Create workspace
            </button>
          </div>
        </nav>
      )}

      <main className="flex-1">
        {screen === 'overview' && (
          <OverviewScreen
            tagline={tagline}
            draftPrompt={effectivePrompt}
            onChangeDraftPrompt={updatePrompt}
            onSubmitPrompt={handleHeroPromptSubmit}
            onNavigateScreen={navigateScreen}
            onOpenOfflineTool={onOpenOfflineTool}
          />
        )}

        {screen === 'platform' && <PlatformScreen onNavigateScreen={navigateScreen} />}

        {screen === 'security' && <SecurityScreen onNavigateScreen={navigateScreen} />}

        {screen === 'faq' && <FaqScreen onNavigateScreen={navigateScreen} />}

        {screen === 'privacy' && <PrivacyScreen onNavigateScreen={navigateScreen} />}

        {screen === 'terms' && <TermsScreen onNavigateScreen={navigateScreen} />}

        {screen === 'auth' && (
          <section className="px-4 sm:px-8 py-10 sm:py-16">
            <AuthScreen
              hasUsers={hasUsers}
              inviteRequired={inviteRequired}
              emailConfigured={emailConfigured}
              authProviders={authProviders}
              oauthCallbacks={oauthCallbacks}
              experienceModes={experienceModes}
              defaultExperienceMode={defaultExperienceMode}
              appName={appName}
              tagline={tagline}
              initialMode={authMode}
              onAuthModeChange={(nextMode) => {
                setAuthMode(nextMode);
                window.history.replaceState(null, '', formatPublicHashRoute('auth', nextMode));
              }}
              onBack={() => navigateScreen('overview')}
              onAuthenticated={onAuthenticated}
            />
          </section>
        )}
      </main>

      {/* Quiet hairline footer (includes offline tools cleanly in flow — zero floating overlap) */}
      <footer className="border-t border-zinc-200 bg-white px-4 sm:px-8 py-12">
        <div className="max-w-7xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-8 text-xs">
          <div className="col-span-2 sm:col-span-3 lg:col-span-2 space-y-2.5">
            <div className="text-sm font-semibold tracking-[-0.02em] text-[#0D0F12]" style={{ fontFamily: 'var(--font-display)' }}>
              {appName}
            </div>
            <p className="text-zinc-500 leading-relaxed max-w-xs">
              Multi-model software engineering workspace with isolated sandboxes, revision diffs, and live previews.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="font-semibold text-[#0D0F12]">Product</div>
            <ul className="space-y-2 text-zinc-600">
              <li>
                <button type="button" onClick={() => navigateScreen('overview')} className="hover:text-[#0D0F12]">
                  Overview
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('platform')} className="hover:text-[#0D0F12]">
                  Platform
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('security')} className="hover:text-[#0D0F12]">
                  Security
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('faq')} className="hover:text-[#0D0F12]">
                  FAQ
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <div className="font-semibold text-[#0D0F12]">Local tools</div>
            <ul className="space-y-2 text-zinc-600">
              {onOpenOfflineTool && (
                <>
                  <li>
                    <button type="button" onClick={() => onOpenOfflineTool('terminal')} className="hover:text-[#0D0F12]">
                      Offline terminal
                    </button>
                  </li>
                  <li>
                    <button type="button" onClick={() => onOpenOfflineTool('local_models')} className="hover:text-[#0D0F12]">
                      Local AI models
                    </button>
                  </li>
                </>
              )}
              <li>
                <button type="button" onClick={() => navigateScreen('auth', 'login')} className="hover:text-[#0D0F12]">
                  Sign in
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('auth', 'register')} className="hover:text-[#0D0F12]">
                  Create workspace
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <div className="font-semibold text-[#0D0F12]">Legal</div>
            <ul className="space-y-2 text-zinc-600">
              <li>
                <button type="button" onClick={() => navigateScreen('privacy')} className="hover:text-[#0D0F12]">
                  Privacy Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('terms')} className="hover:text-[#0D0F12]">
                  Terms of Service
                </button>
              </li>
            </ul>
          </div>
        </div>
      </footer>
      <OfflineIndicator />
    </div>
  );
}
