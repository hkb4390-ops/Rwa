import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Phone,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  BRAND_LOGO_URL,
  BRAND_NAME,
  LoginResponse,
  TELEGRAM_CHANNEL_URL,
  TELEGRAM_HANDLE,
  normalizePhoneInput,
  verifyStudentLogin,
} from '../services/portalApi';

interface LoginViewProps {
  sessionExpiredNotice?: string | null;
  onLoginSuccess: (response: LoginResponse) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  sessionExpiredNotice,
  onLoginSuccess,
}) => {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizePhoneInput(phone);
    if (!cleaned || cleaned.length < 10) {
      setError('Please enter your 10-digit registered mobile number.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await verifyStudentLogin(cleaned, password);
      onLoginSuccess(response);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Invalid mobile number or password. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="portal-canvas relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-4 py-8 text-slate-100">
      <div aria-hidden="true" className="portal-grid-bg pointer-events-none fixed inset-0" />

      <div className="relative z-10 w-full max-w-md">
        {/* Top Brand Lockup (Original Dark Remix Style + HRRY RWA Branding) */}
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-3.5 h-16 w-16 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl shadow-indigo-500/20">
            <img
              src={BRAND_LOGO_URL}
              alt={BRAND_NAME}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
            {BRAND_NAME}
          </h1>
          <p className="mt-1 text-xs font-medium text-slate-400 sm:text-sm">
            Student Learning Portal · Sign in to access your batches
          </p>
        </div>

        {/* Dark Glass Login Card */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#0d1326]/90 p-6 shadow-2xl backdrop-blur-xl sm:p-7">
          {sessionExpiredNotice && !error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>{sessionExpiredNotice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-phone"
                className="mb-1.5 block text-xs font-semibold text-slate-300"
              >
                Mobile Number
              </label>
              <div className="relative flex items-center">
                <Phone className="pointer-events-none absolute left-3.5 h-4 w-4 text-indigo-400" />
                <input
                  id="login-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  placeholder="Enter 10-digit mobile number"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="h-12 w-full rounded-xl border border-slate-700/80 bg-slate-900/80 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition-colors outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-semibold text-slate-300"
              >
                Password
              </label>
              <div className="relative flex items-center">
                <Lock className="pointer-events-none absolute left-3.5 h-4 w-4 text-indigo-400" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-12 w-full rounded-xl border border-slate-700/80 bg-slate-900/80 pr-11 pl-10 text-sm text-white placeholder-slate-500 transition-colors outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="accent-btn flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-70"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Signing In...</span>
                </>
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>Encrypted Student Session</span>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-center gap-2 text-xs text-slate-400">
          <span>Powered By</span>
          <a
            href={TELEGRAM_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-bold text-cyan-400 hover:text-cyan-300 hover:underline"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{TELEGRAM_HANDLE}</span>
          </a>
        </div>
      </div>
    </div>
  );
};
