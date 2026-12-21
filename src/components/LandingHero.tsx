import { useEffect, useState } from 'react';
import { Layers, Menu, X } from 'lucide-react';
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
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col selection:bg-blue-600 selection:text-white">
      {/* Strict 3-Zone Single-Row Top Bar */}
      <header className="sticky top-0 z-40 h-14 bg-slate-50/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Clean single-line Brand Wordmark */}
        <a
          href="#overview"
          onClick={(e) => {
            e.preventDefault();
            navigateScreen('overview');
          }}
          className="inline-flex items-center gap-2.5 text-slate-900 whitespace-nowrap shrink-0"
        >
          <img
            src="/icon.svg"
            alt=""
            className="w-7 h-7 rounded-lg shadow-xs shrink-0"
          />
          <span className="sm:hidden text-sm font-semibold tracking-tight whitespace-nowrap">
            {shortName || appName}
          </span>
          <span className="hidden sm:inline text-sm font-semibold tracking-tight whitespace-nowrap">
            {appName}
          </span>
        </a>

        {/* Zone 2: Clean Typography Nav Links (Desktop) */}
        <nav className="hidden md:flex items-center gap-7 text-sm" aria-label="Public site navigation">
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
                    ? 'text-slate-900 font-medium border-blue-600'
                    : 'text-slate-600 hover:text-slate-900 border-transparent'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Quiet Sign in & Compact Primary Action / Mobile Menu */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <PWAInstallButton compact />

          <button
            type="button"
            onClick={() => navigateScreen('auth', 'login')}
            className="text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 px-2.5 py-2 transition-colors whitespace-nowrap shrink-0"
          >
            Sign in
          </button>

          <button
            type="button"
            onClick={() => navigateScreen('auth', 'register')}
            className="hidden sm:inline-flex items-center justify-center px-3.5 py-2 text-xs font-medium text-slate-900 bg-white hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Create workspace
          </button>

          <button
            type="button"
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((v) => !v)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-900 hover:bg-slate-200 transition-colors shrink-0"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <nav
          className="md:hidden bg-white border-b border-slate-200 px-4 py-4 space-y-1"
          aria-label="Mobile navigation"
        >
          {PUBLIC_NAV_ITEMS.map((item) => {
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateScreen(item.id)}
                className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active ? 'bg-slate-100 text-slate-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <div className="pt-2 mt-2 border-t border-slate-200 flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateScreen('auth', 'register')}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 shadow-xs rounded-lg transition-colors"
            >
              Create workspace
            </button>
          </div>
        </nav>
      )}

      {/* Multi-Screen Content Area */}
      <main className="flex-1">
        {screen === 'overview' && (
          <OverviewScreen
            tagline={tagline}
            draftPrompt={effectivePrompt}
            onChangeDraftPrompt={updatePrompt}
            onSubmitPrompt={handleHeroPromptSubmit}
            onNavigateScreen={navigateScreen}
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
              onBack={() => navigateScreen('overview')}
              onAuthenticated={onAuthenticated}
            />
          </section>
        )}
      </main>

      {/* Quiet Multi-Column Editorial Footer */}
      <footer className="border-t border-slate-200 bg-white px-4 sm:px-8 py-12">
        <div className="max-w-6xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 text-sm">
          <div className="space-y-2">
            <div className="font-semibold text-slate-900">{appName}</div>
            <p className="text-xs text-slate-500 leading-relaxed max-w-xs">
              Multi-model software engineering workspace with isolated sandboxes, revisions, and live previews.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-900">Product</div>
            <ul className="space-y-2 text-xs text-slate-600">
              <li>
                <button type="button" onClick={() => navigateScreen('overview')} className="hover:text-slate-900">
                  Overview
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('platform')} className="hover:text-slate-900">
                  Platform
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-900">Trust &amp; Answers</div>
            <ul className="space-y-2 text-xs text-slate-600">
              <li>
                <button type="button" onClick={() => navigateScreen('security')} className="hover:text-slate-900">
                  Security
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('faq')} className="hover:text-slate-900">
                  FAQ
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('privacy')} className="hover:text-slate-900">
                  Privacy Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('terms')} className="hover:text-slate-900">
                  Terms of Service
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-900">Workspace</div>
            <ul className="space-y-2 text-xs text-slate-600">
              <li>
                <button type="button" onClick={() => navigateScreen('auth', 'login')} className="hover:text-slate-900">
                  Sign in
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateScreen('auth', 'register')} className="hover:text-slate-900">
                  Create workspace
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
