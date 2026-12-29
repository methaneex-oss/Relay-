import { useEffect, useState, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  ArrowLeft,
  MailCheck,
  ExternalLink,
  Copy,
  Check,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { apiFetch, setAuthToken } from '../lib/api';
import { auth, googleAuthProvider, isFirebaseClientReady } from '../lib/firebase';

import type { ExperienceMode, ExperienceModeProfile } from '../core/types';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  themePreference: string;
  experienceMode: ExperienceMode;
  workspaceId: string;
  presetRole: string;
  capabilities: string[];
}

interface AuthScreenProps {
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
  tagline: string;
  initialMode?: 'login' | 'register';
  onAuthModeChange?: (mode: 'login' | 'register') => void;
  onBack?: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

function GoogleLogo() {
  return (
    <svg
      className="w-[18px] h-[18px] shrink-0"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function GitHubLogo() {
  return (
    <svg
      className="w-[18px] h-[18px] shrink-0"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

const INPUT_CLASS =
  'w-full h-11 px-3 text-sm bg-white border border-zinc-300 rounded-md text-[#0D0F12] placeholder:text-zinc-400 focus:outline-none focus:border-[#0D0F12] focus:ring-1 focus:ring-[#0D0F12]/15 transition-colors';

export function AuthScreen({
  hasUsers,
  inviteRequired = false,
  emailConfigured = false,
  authProviders = { emailPassword: true, accessKey: true, google: false, github: false },
  oauthCallbacks,
  experienceModes,
  defaultExperienceMode = 'non_coder',
  appName,
  tagline,
  initialMode,
  onAuthModeChange,
  onBack,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'email_code' | 'access_key' | 'register' | 'reset'>(
    initialMode ?? (hasUsers ? 'login' : 'register')
  );

  useEffect(() => {
    if (initialMode) {
      setMode(initialMode);
    }
  }, [initialMode]);
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [emailCodeStep, setEmailCodeStep] = useState<'request' | 'verify'>('request');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('Personal Workspace');
  const [selectedExperienceMode, setSelectedExperienceMode] = useState<ExperienceMode>(defaultExperienceMode);
  const [inviteCode, setInviteCode] = useState('');
  const [workspaceInviteToken, setWorkspaceInviteToken] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [emailLoginCode, setEmailLoginCode] = useState('');
  const [password, setPassword] = useState('');
  const [accessKeyInput, setAccessKeyInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    setSelectedExperienceMode(defaultExperienceMode);
  }, [defaultExperienceMode]);
  const [loading, setLoading] = useState(false);
  const [oauthSetupHint, setOauthSetupHint] = useState<'google' | 'github' | null>(null);
  const [pendingOAuth, setPendingOAuth] = useState<{
    provider: 'google' | 'github';
    url: string;
    pollToken: string;
  } | null>(null);
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // One-time access key shown after creating a workspace
  const [createdKeyModal, setCreatedKeyModal] = useState<{
    accessKey: string;
    user: AuthUser;
    copied: boolean;
  } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get('invite');
    if (inv?.trim()) {
      setWorkspaceInviteToken(inv.trim());
      setMode('register');
    }
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const msg = ev.data as {
        type?: string;
        ok?: boolean;
        message?: string;
        data?: { token: string; user: AuthUser };
      } | null;
      if (!msg || msg.type !== 'uab_auth_oauth') return;
      setPendingOAuth(null);
      setLoading(false);
      if (msg.ok && msg.data?.token && msg.data?.user) {
        setAuthToken(msg.data.token);
        onAuthenticated(msg.data.user);
      } else {
        setError(msg.message || 'OAuth sign-in could not complete.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onAuthenticated]);

  useEffect(() => {
    if (!pendingOAuth) return;
    let cancelled = false;
    const pollId = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const res = await apiFetch<{ pending?: boolean; token?: string; user?: AuthUser }>('/api/auth/oauth/complete', {
          method: 'POST',
          body: JSON.stringify({ pollToken: pendingOAuth.pollToken }),
        });
        if (!cancelled && res.pending === false && res.token && res.user) {
          setPendingOAuth(null);
          setLoading(false);
          setAuthToken(res.token);
          onAuthenticated(res.user);
        }
      } catch (err) {
        if (!cancelled) {
          setPendingOAuth(null);
          setLoading(false);
          setError(err instanceof Error ? err.message : 'OAuth sign-in timed out. Please try again.');
        }
      }
    }, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(pollId);
    };
  }, [pendingOAuth, onAuthenticated]);

  function copyValue(id: string, val: string) {
    void navigator.clipboard?.writeText(val);
    setCopiedKeyId(id);
    window.setTimeout(() => setCopiedKeyId((cur) => (cur === id ? null : cur)), 1800);
  }

  function switchMode(nextMode: 'login' | 'email_code' | 'access_key' | 'register' | 'reset') {
    setMode(nextMode);
    if (nextMode === 'register') onAuthModeChange?.('register');
    if (nextMode === 'login' || nextMode === 'email_code' || nextMode === 'access_key') {
      onAuthModeChange?.('login');
    }
    if (nextMode === 'email_code') setEmailCodeStep('request');
    if (nextMode === 'reset') setResetStep('request');
    setOauthSetupHint(null);
    setError(null);
    setNotice(null);
  }

  async function handleOAuthSignIn(provider: 'google' | 'github') {
    setError(null);
    setNotice(null);

    if (provider === 'google' && isFirebaseClientReady) {
      setLoading(true);
      try {
        const credential = await signInWithPopup(auth, googleAuthProvider);
        const idToken = await credential.user.getIdToken();
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/firebase', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            workspaceName: mode === 'register' ? workspaceName : undefined,
            experienceMode: mode === 'register' ? selectedExperienceMode : undefined,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } catch (err: unknown) {
        const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: string }).code) : '';
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          setError('Google sign-in was cancelled before finishing.');
        } else if (code === 'auth/popup-blocked') {
          setError('Your browser blocked the Google sign-in popup. Allow popups for this site and try again.');
        } else {
          setError(err instanceof Error ? err.message : 'Unable to complete Google sign-in.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!authProviders[provider]) {
      setOauthSetupHint((cur) => (cur === provider ? null : provider));
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch<{ url: string; pollToken: string }>(`/api/auth/oauth/${provider}/start`);
      setPendingOAuth({ provider, url: res.url, pollToken: res.pollToken });
      const link = document.createElement('a');
      link.href = res.url;
      link.target = '_blank';
      link.rel = 'opener';
      link.click();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to start ${provider} sign-in.`);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setPendingOAuth(null);
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      if (mode === 'access_key') {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/token-login', {
          method: 'POST',
          body: JSON.stringify({ accessKey: accessKeyInput }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
        return;
      }

      if (mode === 'email_code') {
        if (emailCodeStep === 'request') {
          const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/email-code/request', {
            method: 'POST',
            body: JSON.stringify({ email }),
          });
          setNotice(res.message);
          setEmailCodeStep('verify');
        } else {
          const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/email-code/verify', {
            method: 'POST',
            body: JSON.stringify({ email, code: emailLoginCode }),
          });
          setAuthToken(res.token);
          onAuthenticated(res.user);
        }
        return;
      }

      if (mode === 'reset') {
        if (resetStep === 'request') {
          const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/forgot-password', {
            method: 'POST',
            body: JSON.stringify({ email }),
          });
          setNotice(res.message);
          setResetStep('confirm');
        } else {
          const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/reset-password', {
            method: 'POST',
            body: JSON.stringify({ email, code: resetCode, newPassword: password }),
          });
          setNotice(res.message);
          setPassword('');
          setResetCode('');
          setResetStep('request');
          setMode('login');
        }
        return;
      }

      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? {
              email,
              name,
              password,
              workspaceName,
              experienceMode: selectedExperienceMode,
              ...(inviteRequired && !workspaceInviteToken ? { inviteCode } : {}),
              ...(workspaceInviteToken ? { workspaceInviteToken } : {}),
            }
          : { email, password };

      const res = await apiFetch<{ token: string; accessKey?: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      if (workspaceInviteToken && window.location.search.includes('invite=')) {
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      }

      if (mode === 'register' && res.accessKey) {
        setCreatedKeyModal({
          accessKey: res.accessKey,
          user: res.user,
          copied: false,
        });
        return;
      }

      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  const googleNeedsSetup = !authProviders.google && !isFirebaseClientReady;
  const githubNeedsSetup = !authProviders.github;
  const showOAuth = mode === 'login' || mode === 'register';
  const showSignInTabs = mode === 'login' || mode === 'email_code' || mode === 'access_key';

  const heading =
    mode === 'register'
      ? 'Create your workspace'
      : mode === 'email_code'
      ? 'Sign in with email code'
      : mode === 'access_key'
      ? 'Sign in with Access Key'
      : mode === 'reset'
      ? 'Reset password'
      : `Sign in to ${appName}`;

  const subtitle =
    mode === 'register' && !hasUsers
      ? 'First-time setup — create your owner workspace account.'
      : mode === 'register'
      ? 'Start a new workspace with isolated sandboxes and diffs.'
      : mode === 'email_code'
      ? 'We will send a one-time 8-character code to your email.'
      : mode === 'access_key'
      ? 'Authenticate directly using a Personal Access Key.'
      : mode === 'reset'
      ? 'Enter your email to receive a password reset code.'
      : tagline || 'Continue with your account to open your workspace.';

  return (
    <div className="w-full max-w-[420px] mx-auto">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="mb-5 inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-[#0D0F12] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to overview</span>
        </button>
      )}

      <div className="w-full bg-white border border-zinc-200 rounded-md p-6 sm:p-8 text-[#0D0F12]">
        <div className="mb-6">
          <h1
            className="text-[22px] font-semibold tracking-[-0.025em] text-[#0D0F12] leading-tight"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {heading}
          </h1>
          <p className="mt-1.5 text-[13px] text-zinc-500 leading-relaxed">
            {subtitle}
          </p>
        </div>

        {/* 1-Click OAuth Providers (Sign in & Create account) */}
        {showOAuth && (
          <div className="space-y-2.5 mb-6">
            <button
              type="button"
              disabled={loading || Boolean(pendingOAuth)}
              onClick={() => void handleOAuthSignIn('google')}
              className="w-full h-11 inline-flex items-center justify-center gap-2.5 px-4 text-[13px] font-medium bg-white text-[#0D0F12] border border-zinc-300 hover:bg-zinc-50 hover:border-zinc-400 disabled:opacity-50 rounded-md transition-colors"
            >
              <GoogleLogo />
              <span>Continue with Google</span>
              {googleNeedsSetup && (
                <span className="text-[11px] font-normal text-zinc-400">(Setup)</span>
              )}
            </button>

            <button
              type="button"
              disabled={loading || Boolean(pendingOAuth)}
              onClick={() => void handleOAuthSignIn('github')}
              className="w-full h-11 inline-flex items-center justify-center gap-2.5 px-4 text-[13px] font-medium bg-white text-[#0D0F12] border border-zinc-300 hover:bg-zinc-50 hover:border-zinc-400 disabled:opacity-50 rounded-md transition-colors"
            >
              <GitHubLogo />
              <span>Continue with GitHub</span>
              {githubNeedsSetup && (
                <span className="text-[11px] font-normal text-zinc-400">(Setup)</span>
              )}
            </button>

            {pendingOAuth && (
              <div className="mt-3 p-3.5 rounded-md bg-zinc-50 border border-zinc-200 text-xs space-y-2">
                <div className="font-medium text-[#0D0F12]">
                  Waiting for {pendingOAuth.provider === 'google' ? 'Google' : 'GitHub'} sign-in...
                </div>
                <p className="text-[11px] text-zinc-600 leading-relaxed">
                  Complete authorization in the opened tab, then switch back here if it does not return automatically.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <a
                    href={pendingOAuth.url}
                    target="_blank"
                    rel="opener"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-[#0D0F12] hover:bg-zinc-800 rounded-md transition-colors"
                  >
                    <span>Open {pendingOAuth.provider === 'google' ? 'Google' : 'GitHub'} sign-in</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingOAuth(null);
                      setLoading(false);
                    }}
                    className="px-2.5 py-1.5 text-[11px] font-medium border border-zinc-300 text-zinc-700 bg-white rounded-md hover:bg-zinc-50 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {oauthSetupHint && (
              <div className="mt-3 p-3.5 rounded-md bg-zinc-50 border border-zinc-200 text-[11px] space-y-2">
                <div className="font-medium text-[#0D0F12]">
                  Enable {oauthSetupHint === 'google' ? 'Google' : 'GitHub'} sign-in
                </div>
                <p className="text-zinc-600 leading-relaxed">
                  Add these host environment variables and register the callback URL in your{' '}
                  {oauthSetupHint === 'google' ? 'Google Cloud OAuth' : 'GitHub OAuth App'} settings:
                </p>
                <div className="font-mono text-[10px] text-[#0D0F12]">
                  {oauthSetupHint === 'google'
                    ? 'GOOGLE_OAUTH_CLIENT_ID & GOOGLE_OAUTH_CLIENT_SECRET'
                    : 'GITHUB_OAUTH_CLIENT_ID & GITHUB_OAUTH_CLIENT_SECRET'}
                </div>
                {oauthCallbacks && (
                  <div className="flex items-center justify-between gap-2 p-2 bg-white border border-zinc-200 rounded-md">
                    <code className="font-mono text-[10px] break-all text-zinc-700">
                      {oauthSetupHint === 'google' ? oauthCallbacks.google : oauthCallbacks.github}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(
                          `cb_${oauthSetupHint}`,
                          oauthSetupHint === 'google' ? oauthCallbacks.google : oauthCallbacks.github
                        )
                      }
                      className="px-2 py-1 text-[11px] font-medium border border-zinc-300 text-[#0D0F12] rounded-md hover:bg-zinc-50 shrink-0"
                    >
                      {copiedKeyId === `cb_${oauthSetupHint}` ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="relative flex items-center pt-3">
              <div className="flex-grow border-t border-zinc-200" />
              <span className="px-3 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400">
                or
              </span>
              <div className="flex-grow border-t border-zinc-200" />
            </div>
          </div>
        )}

        {/* Single-row hairline sign-in method tabs */}
        {showSignInTabs && (
          <div
            className="flex items-center gap-5 border-b border-zinc-200 mb-5 overflow-x-auto"
            role="tablist"
            aria-label="Sign-in method"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login')}
              className={`pb-2.5 text-xs whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                mode === 'login'
                  ? 'border-[#0D0F12] text-[#0D0F12] font-medium'
                  : 'border-transparent text-zinc-500 hover:text-[#0D0F12]'
              }`}
            >
              Password
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'email_code'}
              onClick={() => switchMode('email_code')}
              className={`pb-2.5 text-xs whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                mode === 'email_code'
                  ? 'border-[#0D0F12] text-[#0D0F12] font-medium'
                  : 'border-transparent text-zinc-500 hover:text-[#0D0F12]'
              }`}
            >
              Email Code
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'access_key'}
              onClick={() => switchMode('access_key')}
              className={`pb-2.5 text-xs whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors ${
                mode === 'access_key'
                  ? 'border-[#0D0F12] text-[#0D0F12] font-medium'
                  : 'border-transparent text-zinc-500 hover:text-[#0D0F12]'
              }`}
            >
              Access Key
            </button>
          </div>
        )}

        {mode === 'register' && inviteRequired && !workspaceInviteToken && (
          <div className="mb-5 p-3 text-xs bg-amber-50/70 border border-amber-200 text-amber-950 rounded-md space-y-2.5">
            <p className="leading-relaxed">
              This host already has a workspace account and requires an invite code for new registrations. If this is your workspace, sign in instead.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="px-2.5 py-1.5 text-[11px] font-medium bg-[#0D0F12] text-white rounded-md hover:bg-zinc-800 transition-colors"
              >
                Switch to Sign in
              </button>
              {emailConfigured && (
                <button
                  type="button"
                  onClick={() => switchMode('email_code')}
                  className="px-2.5 py-1.5 text-[11px] font-medium border border-amber-300 bg-white text-amber-950 rounded-md hover:bg-amber-50 transition-colors"
                >
                  Sign in via Email Code
                </button>
              )}
            </div>
          </div>
        )}

        {workspaceInviteToken && mode === 'register' && (
          <div className="mb-5 p-3 text-xs bg-zinc-50 border border-zinc-200 text-[#0D0F12] rounded-md flex items-start gap-2">
            <MailCheck className="w-4 h-4 shrink-0 mt-0.5 text-zinc-600" aria-hidden="true" />
            <span>Workspace email invitation active. Register with the invited email address to join directly.</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'access_key' ? (
            <div>
              <label htmlFor="auth-access-key" className="block text-xs font-medium text-zinc-700 mb-1.5">
                Personal Access Key
              </label>
              <input
                id="auth-access-key"
                name="relay_access_key"
                type="password"
                required
                autoComplete="off"
                value={accessKeyInput}
                onChange={(e) => setAccessKeyInput(e.target.value)}
                placeholder="rly_..."
                className={`${INPUT_CLASS} font-mono`}
              />
              <p className="mt-1.5 text-[11px] text-zinc-500 leading-relaxed">
                Generated when you created your account or rotated inside Settings. Works without a password.
              </p>
            </div>
          ) : (
            <>
              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label htmlFor="auth-name" className="block text-xs font-medium text-zinc-700 mb-1.5">
                        Your name
                      </label>
                      <input
                        id="auth-name"
                        name="display_name"
                        type="text"
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Alex Rivera"
                        className={INPUT_CLASS}
                      />
                    </div>
                    {!workspaceInviteToken && (
                      <div>
                        <label htmlFor="auth-ws" className="block text-xs font-medium text-zinc-700 mb-1.5">
                          Workspace name
                        </label>
                        <input
                          id="auth-ws"
                          name="workspace_name"
                          type="text"
                          autoComplete="organization"
                          value={workspaceName}
                          onChange={(e) => setWorkspaceName(e.target.value)}
                          placeholder="Personal Workspace"
                          className={INPUT_CLASS}
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="block text-xs font-medium text-zinc-700 mb-1.5">
                      Workspace experience
                    </div>
                    <div
                      className="space-y-2"
                      role="radiogroup"
                      aria-label="Workspace experience mode"
                    >
                      {(['non_coder', 'coder', 'adaptive'] as const).map((modeId) => {
                        const profile = experienceModes?.[modeId];
                        const title =
                          profile?.label ??
                          (modeId === 'non_coder'
                            ? 'Non-Coder (Guided Studio)'
                            : modeId === 'coder'
                            ? 'Coder (Full Engineering)'
                            : 'Adaptive (System AI Managed)');
                        const desc =
                          profile?.description ??
                          (modeId === 'non_coder'
                            ? 'Clean visual studio for websites and apps with zero engineering jargon.'
                            : modeId === 'coder'
                            ? 'Full multi-agent workbench with model routing, squad controls, and schemas.'
                            : 'Adapts automatically with System AI based on what you build.');
                        const selected = selectedExperienceMode === modeId;
                        return (
                          <button
                            key={modeId}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => setSelectedExperienceMode(modeId)}
                            className={`w-full text-left px-3 py-2.5 rounded-md border transition-colors flex items-start gap-2.5 ${
                              selected
                                ? 'bg-zinc-50 border-[#0D0F12] text-[#0D0F12]'
                                : 'bg-white border-zinc-200 text-zinc-700 hover:border-zinc-300'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-3.5 h-3.5 rounded-full border shrink-0 flex items-center justify-center ${
                                selected ? 'border-[#0D0F12]' : 'border-zinc-300'
                              }`}
                              aria-hidden="true"
                            >
                              {selected && <span className="w-1.5 h-1.5 rounded-full bg-[#0D0F12]" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-[#0D0F12]">{title}</span>
                                {profile?.badgeText && (
                                  <span className="text-[10px] font-medium text-zinc-500 shrink-0">
                                    {profile.badgeText}
                                  </span>
                                )}
                              </span>
                              <span className="block text-[11px] text-zinc-500 leading-snug mt-0.5">
                                {desc}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {inviteRequired && !workspaceInviteToken && (
                    <div>
                      <label htmlFor="auth-invite" className="block text-xs font-medium text-zinc-700 mb-1.5">
                        Invite code
                      </label>
                      <input
                        id="auth-invite"
                        name="signup_invite_code"
                        type="text"
                        required
                        autoComplete="one-time-code"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder="Enter workspace invite code"
                        className={INPUT_CLASS}
                      />
                    </div>
                  )}
                </>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Email address
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className={INPUT_CLASS}
                />
              </div>

              {mode === 'email_code' && emailCodeStep === 'verify' && (
                <div>
                  <label htmlFor="auth-email-login-code" className="block text-xs font-medium text-zinc-700 mb-1.5">
                    1-time sign-in code (from email)
                  </label>
                  <input
                    id="auth-email-login-code"
                    name="email_login_code"
                    type="text"
                    required
                    autoComplete="one-time-code"
                    value={emailLoginCode}
                    onChange={(e) => setEmailLoginCode(e.target.value)}
                    placeholder="8-character code"
                    className={`${INPUT_CLASS} font-mono uppercase`}
                  />
                </div>
              )}

              {mode === 'reset' && resetStep === 'confirm' && (
                <div>
                  <label htmlFor="auth-reset-code" className="block text-xs font-medium text-zinc-700 mb-1.5">
                    Verification code (from email)
                  </label>
                  <input
                    id="auth-reset-code"
                    name="reset_code"
                    type="text"
                    required
                    autoComplete="one-time-code"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="8-character code"
                    className={`${INPUT_CLASS} font-mono uppercase`}
                  />
                </div>
              )}

              {mode !== 'email_code' && (mode !== 'reset' || resetStep === 'confirm') && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-700">
                      {mode === 'reset' ? 'New password' : 'Password'}
                      {(mode === 'register' || mode === 'reset') && (
                        <span className="font-normal text-zinc-400"> (min. 8 characters)</span>
                      )}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('reset')}
                        className="text-xs text-zinc-500 hover:text-[#0D0F12] transition-colors"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="auth-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className={`${INPUT_CLASS} pr-10`}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-zinc-400 hover:text-[#0D0F12] hover:bg-zinc-100 transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {(mode === 'reset' || mode === 'email_code') && !emailConfigured && (
                <div className="p-3 text-xs text-amber-900 bg-amber-50/70 border border-amber-200 rounded-md leading-relaxed">
                  Email sign-in is not enabled on this server yet. Use your password or saved Personal Access Key to sign in.
                </div>
              )}
            </>
          )}

          {notice && (
            <div role="status" className="p-3 text-xs text-zinc-800 bg-zinc-50 border border-zinc-300 rounded-md">
              {notice}
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 text-xs text-red-700 bg-red-50/70 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || ((mode === 'email_code' || mode === 'reset') && !emailConfigured)}
            className="w-full h-11 inline-flex items-center justify-center px-4 text-[13px] font-medium text-white bg-[#0D0F12] hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors"
          >
            {loading
              ? 'Authenticating...'
              : mode === 'access_key'
              ? 'Sign in with Access Key'
              : mode === 'email_code'
              ? emailCodeStep === 'request'
                ? 'Send 1-time code'
                : 'Verify code & sign in'
              : mode === 'register'
              ? 'Create workspace'
              : mode === 'reset'
              ? resetStep === 'request'
                ? 'Send verification code'
                : 'Reset password'
              : 'Sign in'}
          </button>

          {mode === 'email_code' && (
            <div className="flex items-center justify-between text-xs text-zinc-500 pt-1">
              <button
                type="button"
                onClick={() => setEmailCodeStep(emailCodeStep === 'request' ? 'verify' : 'request')}
                className="hover:text-[#0D0F12] transition-colors"
              >
                {emailCodeStep === 'request' ? 'Already have a code?' : 'Request a new code'}
              </button>
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="hover:text-[#0D0F12] transition-colors"
              >
                Use password instead
              </button>
            </div>
          )}

          {mode === 'reset' && (
            <div className="flex items-center justify-between text-xs text-zinc-500 pt-1">
              <button
                type="button"
                onClick={() => setResetStep(resetStep === 'request' ? 'confirm' : 'request')}
                className="hover:text-[#0D0F12] transition-colors"
              >
                {resetStep === 'request' ? 'Already have a code?' : 'Request a new code'}
              </button>
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="hover:text-[#0D0F12] transition-colors"
              >
                Back to sign in
              </button>
            </div>
          )}
        </form>

        {/* Clean mode switcher footer */}
        {mode !== 'reset' && (
          <div className="mt-6 pt-5 border-t border-zinc-200 text-center text-xs text-zinc-500">
            {mode === 'register' ? (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-[#0D0F12] hover:underline underline-offset-2"
                >
                  Sign in
                </button>
              </>
            ) : (
              <>
                New to {appName}?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="font-medium text-[#0D0F12] hover:underline underline-offset-2"
                >
                  Create account
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* One-time Personal Access Key reveal modal on registration */}
      {createdKeyModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="created-access-key-title"
        >
          <div className="w-full max-w-md bg-white border border-zinc-200 rounded-md p-6 space-y-4 text-[#0D0F12]">
            <div className="space-y-1">
              <h2
                id="created-access-key-title"
                className="text-base font-semibold tracking-[-0.01em] text-[#0D0F12]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Save your Personal Access Key
              </h2>
              <p className="text-xs text-zinc-600 leading-relaxed">
                Your workspace is ready. Save this one-time key so you can always sign back in quickly using the Access Key tab.
              </p>
            </div>
            <div className="flex items-center justify-between gap-2 p-3 rounded-md bg-zinc-50 border border-zinc-200">
              <code className="font-mono text-xs break-all text-[#0D0F12]">
                {createdKeyModal.accessKey}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(createdKeyModal.accessKey);
                  setCreatedKeyModal((prev) => (prev ? { ...prev, copied: true } : prev));
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border border-zinc-300 rounded-md hover:bg-zinc-50 shrink-0 transition-colors"
              >
                {createdKeyModal.copied ? <Check className="w-3.5 h-3.5 text-[#0D0F12]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{createdKeyModal.copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const usr = createdKeyModal.user;
                setCreatedKeyModal(null);
                onAuthenticated(usr);
              }}
              className="w-full h-11 px-4 text-[13px] font-medium text-white bg-[#0D0F12] hover:bg-zinc-800 rounded-md transition-colors"
            >
              Continue to workspace
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
