'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { getSupabaseClient } from '@/lib/supabase/client';
import { useLanguage } from '../language-provider';

type ResetStatus = 'checking' | 'ready' | 'invalid' | 'complete';

export default function ResetPasswordPage() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<ResetStatus>('checking');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const supabase = getSupabaseClient();

    async function verifyResetSession() {
      if (!supabase) {
        setNotice(t('Supabase is not configured. Continue as a guest or add the required environment variables.'));
        setStatus('invalid');
        return;
      }

      try {
        const { data, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error) {
          setNotice(t('Could not verify your reset link: {error}', { error: error.message }));
          setStatus('invalid');
          return;
        }
        if (!data.session) {
          setStatus('invalid');
          return;
        }

        setStatus('ready');
      } catch (error) {
        if (!active) return;
        setNotice(
          error instanceof Error
            ? t('Could not verify your reset link: {error}', { error: error.message })
            : t('Could not verify your reset link. Check your connection and try again.')
        );
        setStatus('invalid');
      }
    }

    void verifyResetSession();
    return () => {
      active = false;
    };
  }, [t]);

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setNotice(t('Passwords do not match.'));
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setNotice(t('Supabase is not configured. Continue as a guest or add the required environment variables.'));
      return;
    }

    setIsSaving(true);
    setNotice('');
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setNotice(t('Could not update your password: {error}', { error: error.message }));
        return;
      }

      setPassword('');
      setConfirmPassword('');
      setStatus('complete');
    } catch (error) {
      setNotice(
        error instanceof Error
          ? t('Could not update your password: {error}', { error: error.message })
          : t('Could not update your password. Check your connection and try again.')
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 items-center px-4 py-12">
      <section className="w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-extrabold text-slate-900">
          {status === 'complete' ? t('Password updated') : t('Reset your password')}
        </h1>

        {status === 'checking' && (
          <p role="status" className="mt-4 text-sm text-slate-600">{t('Verifying your reset link…')}</p>
        )}

        {status === 'invalid' && (
          <>
            <p className="mt-4 text-sm leading-relaxed text-slate-600">
              {notice || t('This password reset link is invalid or expired. Request a new link and try again.')}
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-800"
            >
              {t('Back to marketplace')}
            </Link>
          </>
        )}

        {status === 'ready' && (
          <>
            <p className="mt-2 text-sm text-slate-600">{t('Choose a new password for your account.')}</p>
            <form onSubmit={updatePassword} className="mt-6 space-y-4">
              <label className="block text-sm font-semibold text-slate-700">
                {t('New password')}
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                {t('Confirm new password')}
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </label>
              {notice && (
                <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{notice}</p>
              )}
              <button
                type="submit"
                disabled={isSaving}
                className="w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSaving ? t('Please wait…') : t('Update password')}
              </button>
            </form>
          </>
        )}

        {status === 'complete' && (
          <>
            <p role="status" className="mt-4 text-sm leading-relaxed text-slate-600">
              {t('Your password has been updated. You can now sign in with your new password.')}
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-800"
            >
              {t('Back to marketplace')}
            </Link>
          </>
        )}
      </section>
    </main>
  );
}
