import { useEffect, useState, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  Layers,
  ArrowLeft,
  ArrowRight,
  MailCheck,
  KeyRound,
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
  onBack?: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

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

  return (
    <div className="w-full max-w-lg mx-auto">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to overview</span>
        </button>
      )}
      <div className="w-full bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm text-slate-900">
        <div className="flex items-center gap-3 mb-5">
          <div className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-slate-950 text-white shrink-0">
            <Layers className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              {mode === 'register'
                ? 'Create your workspace'
                : mode === 'email_code'
                ? 'Sign in with a 1-time email code'
                : mode === 'access_key'
                ? 'Sign in with Personal Access Key'
                : mode === 'reset'
                ? 'Reset password'
                : `Sign in to ${appName}`}
            </h1>
            <p className="text-xs text-slate-600">
              {mode === 'register' && !hasUsers
                ? 'First-time setup — create your owner workspace account.'
                : tagline || 'Sign in with password, 1-time email code, or Personal Access Key.'}
            </p>
          </div>
        </div>

        {/* Auth Tabs */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg mb-5"
          role="tablist"
          aria-label="Authentication method"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login' || mode === 'reset'}
            onClick={() => {
              setMode('login');
              setError(null);
              setNotice(null);
            }}
            className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'login' || mode === 'reset'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'email_code'}
            onClick={() => {
              setMode('email_code');
              setEmailCodeStep('request');
              setError(null);
              setNotice(null);
            }}
            className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'email_code'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Email Code
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'access_key'}
            onClick={() => {
              setMode('access_key');
              setError(null);
              setNotice(null);
            }}
            className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
              mode === 'access_key'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Access Key</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            onClick={() => {
              setMode('register');
              setError(null);
              setNotice(null);
            }}
            className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'register'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Create account
          </button>
        </div>

        {/* 1-Click OAuth Providers (Sign in & Create account) */}
        {(mode === 'login' || mode === 'register') && (
          <div className="space-y-2.5 mb-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={loading || Boolean(pendingOAuth)}
                onClick={() => void handleOAuthSignIn('google')}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] py-2.5 px-3 text-xs font-medium bg-slate-50 text-slate-900 border border-slate-200 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <span className="w-5 h-5 rounded-md bg-white border border-slate-200 flex items-center justify-center text-[11px] font-bold text-slate-900" aria-hidden="true">
                  G
                </span>
                <span>Continue with Google</span>
                {!authProviders.google && <span className="text-[11px] text-slate-500">(Setup)</span>}
              </button>
              <button
                type="button"
                disabled={loading || Boolean(pendingOAuth)}
                onClick={() => void handleOAuthSignIn('github')}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] py-2.5 px-3 text-xs font-medium bg-slate-50 text-slate-900 border border-slate-200 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <span className="w-5 h-5 rounded-md bg-white border border-slate-200 flex items-center justify-center text-[11px] font-bold text-slate-900" aria-hidden="true">
                  GH
                </span>
                <span>Continue with GitHub</span>
                {!authProviders.github && <span className="text-[11px] text-slate-500">(Setup)</span>}
              </button>
            </div>

            {pendingOAuth && (
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-2">
                <div className="font-semibold text-slate-900">
                  Waiting for {pendingOAuth.provider === 'google' ? 'Google' : 'GitHub'} sign-in in a new tab...
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Complete authorization in the opened tab, then switch back here if it doesn&apos;t return automatically. If your browser blocked opening the tab, tap below:
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={pendingOAuth.url}
                    target="_blank"
                    rel="opener"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-blue-600 hover:bg-blue-700 shadow-xs rounded-md"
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
                    className="px-2.5 py-1.5 text-[11px] border border-slate-200 text-slate-600 bg-white rounded-md hover:bg-slate-100 hover:text-slate-900"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {oauthSetupHint && (
              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] space-y-2">
                <div className="font-semibold text-slate-900">
                  Enable {oauthSetupHint === 'google' ? 'Google' : 'GitHub'} 1-click sign-in
                </div>
                <p className="text-slate-600">
                  Add these host environment variables and register the callback URL in your{' '}
                  {oauthSetupHint === 'google' ? 'Google Cloud OAuth' : 'GitHub OAuth App'} settings:
                </p>
                <div className="font-mono text-slate-900">
                  {oauthSetupHint === 'google'
                    ? 'GOOGLE_OAUTH_CLIENT_ID & GOOGLE_OAUTH_CLIENT_SECRET'
                    : 'GITHUB_OAUTH_CLIENT_ID & GITHUB_OAUTH_CLIENT_SECRET'}
                </div>
                {oauthCallbacks && (
                  <div className="flex items-center justify-between gap-2 p-2 bg-white border border-slate-200 rounded">
                    <code className="font-mono text-[11px] break-all text-slate-700">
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
                      className="px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 text-slate-900 rounded-md hover:bg-slate-100 shrink-0"
                    >
                      {copiedKeyId === `cb_${oauthSetupHint}` ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="px-2.5 text-[11px] text-slate-500">or use email</span>
              <div className="flex-grow border-t border-slate-200" />
            </div>
          </div>
        )}

        {mode === 'register' && inviteRequired && !workspaceInviteToken && (
          <div className="mb-4 p-3 text-xs bg-amber-50 border border-amber-200 text-amber-950 rounded-lg space-y-2">
            <p className="leading-relaxed">
              This host already has a workspace account and requires an invite code for new registrations. If this is your workspace, sign in instead.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-950 text-white rounded-md"
              >
                Switch to Sign in
              </button>
              {emailConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('email_code');
                    setEmailCodeStep('request');
                    setError(null);
                    setNotice(null);
                  }}
                  className="px-2.5 py-1 text-[11px] font-medium border border-amber-400 rounded-md hover:bg-amber-100"
                >
                  Sign in via Email Code
                </button>
              )}
            </div>
          </div>
        )}

        {workspaceInviteToken && mode === 'register' && (
          <div className="mb-4 p-3 text-xs bg-slate-100 border border-slate-200 text-slate-900 rounded-lg flex items-start gap-2">
            <MailCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>Workspace email invitation active. Register with the invited email address to join directly.</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'access_key' ? (
            <div>
              <label htmlFor="auth-access-key" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                className="w-full px-3 py-2.5 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
              />
              <p className="mt-1.5 text-[11px] text-slate-500">
                Generated when you created your account or rotated inside Settings. Works without a password.
              </p>
            </div>
          ) : (
            <>
              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                        className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    {!workspaceInviteToken && (
                      <div>
                        <label htmlFor="auth-ws" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                          className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="block text-xs font-medium text-slate-700 mb-1.5">
                      Choose your workspace experience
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
                            className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                              selected
                                ? 'bg-blue-50/70 border-blue-600 text-slate-900 shadow-2xs'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold">{title}</span>
                              {profile?.badgeText && (
                                <span className="text-[10px] font-medium text-slate-500">{profile.badgeText}</span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-600 leading-snug mt-0.5">
                              {desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {inviteRequired && !workspaceInviteToken && (
                    <div>
                      <label htmlFor="auth-invite" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                        className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  )}
                </>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                  className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              {mode === 'email_code' && emailCodeStep === 'verify' && (
                <div>
                  <label htmlFor="auth-email-login-code" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                    className="w-full px-3 py-2.5 font-mono text-sm uppercase bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              {mode === 'reset' && resetStep === 'confirm' && (
                <div>
                  <label htmlFor="auth-reset-code" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                    className="w-full px-3 py-2.5 font-mono text-sm uppercase bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              {mode !== 'email_code' && (mode !== 'reset' || resetStep === 'confirm') && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                      {mode === 'reset' ? 'New password' : 'Password'}{' '}
                      {(mode === 'register' || mode === 'reset') && (
                        <span className="text-slate-500">(minimum 8 characters)</span>
                      )}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('reset');
                          setResetStep('request');
                          setError(null);
                          setNotice(null);
                        }}
                        className="text-xs text-slate-600 hover:text-slate-900 underline underline-offset-2"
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
                      className="w-full px-3 py-2.5 pr-10 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200 transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {(mode === 'reset' || mode === 'email_code') && !emailConfigured && (
                <div className="p-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg">
                  Email sign-in is not enabled on this server yet. Use your password or saved Personal Access Key to sign in.
                </div>
              )}
            </>
          )}

          {notice && (
            <div role="status" className="p-3 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg">
              {notice}
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || ((mode === 'email_code' || mode === 'reset') && !emailConfigured)}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 shadow-xs disabled:opacity-50 rounded-lg transition-colors min-h-[42px]"
          >
            <span>
              {loading
                ? 'Authenticating...'
                : mode === 'access_key'
                ? 'Sign in with Access Key'
                : mode === 'email_code'
                ? emailCodeStep === 'request'
                  ? 'Email me a 1-time code'
                  : 'Verify code & sign in'
                : mode === 'register'
                ? 'Create workspace & continue'
                : mode === 'reset'
                ? resetStep === 'request'
                  ? 'Send verification code'
                  : 'Reset password'
                : 'Sign in'}
            </span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>

          {mode === 'email_code' && (
            <div className="flex items-center justify-between text-xs text-slate-600">
              <button
                type="button"
                onClick={() => setEmailCodeStep(emailCodeStep === 'request' ? 'verify' : 'request')}
                className="hover:text-slate-900 underline underline-offset-2"
              >
                {emailCodeStep === 'request' ? 'Already have a code?' : 'Request a new code'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className="hover:text-slate-900 underline underline-offset-2"
              >
                Sign in with password instead
              </button>
            </div>
          )}

          {mode === 'reset' && (
            <div className="flex items-center justify-between text-xs text-slate-600">
              <button
                type="button"
                onClick={() => setResetStep(resetStep === 'request' ? 'confirm' : 'request')}
                className="hover:text-slate-900 underline underline-offset-2"
              >
                {resetStep === 'request' ? 'Already have a code?' : 'Request a new code'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className="hover:text-slate-900 underline underline-offset-2"
              >
                Back to sign in
              </button>
            </div>
          )}
        </form>
      </div>

      {/* One-time Personal Access Key reveal modal on registration */}
      {createdKeyModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="created-access-key-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl text-slate-900">
            <div className="space-y-1">
              <h2 id="created-access-key-title" className="text-base font-semibold text-slate-900">
                Save your Personal Access Key
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Your workspace is ready. Save this one-time key so you can always sign back in quickly using the Access Key tab.
              </p>
            </div>
            <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <code className="font-mono text-xs break-all text-slate-900">
                {createdKeyModal.accessKey}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(createdKeyModal.accessKey);
                  setCreatedKeyModal((prev) => (prev ? { ...prev, copied: true } : prev));
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-white shrink-0"
              >
                {createdKeyModal.copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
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
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 shadow-xs rounded-lg transition-colors"
            >
              Continue to workspace
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
