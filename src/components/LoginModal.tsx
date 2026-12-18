import React, { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { apiJson } from '../lib/api';
import type { StudentProfile } from '../shared/types';
import { BalixaLogo } from './BalixaLogo';

export interface AdminUser {
  id: number;
  email: string;
  name: string;
  role: string;
}

interface LoginViewProps {
  initialTab?: 'student' | 'admin';
  onBack: () => void;
  onStudentSuccess: (token: string, student: StudentProfile) => void;
  onAdminSuccess: (token: string, admin: AdminUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  initialTab = 'student',
  onBack,
  onStudentSuccess,
  onAdminSuccess,
}) => {
  const [tab, setTab] = useState<'student' | 'admin'>(initialTab);

  // Student form state (strictly blank by default)
  const [studentId, setStudentId] = useState('');
  const [studentPassword, setStudentPassword] = useState('');
  const [showStudentPass, setShowStudentPass] = useState(false);

  // Admin form state (strictly blank by default, never persisted in storage)
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPass, setShowAdminPass] = useState(false);

  // First-run admin claim state
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [serverlessEnvHint, setServerlessEnvHint] = useState(false);
  const [setupName, setSetupName] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    apiJson<{ needsSetup: boolean; serverlessEnvHint?: boolean }>('/api/auth/admin-status')
      .then((res) => {
        if (mounted) {
          setNeedsAdminSetup(Boolean(res.needsSetup));
          setServerlessEnvHint(Boolean(res.serverlessEnvHint));
        }
      })
      .catch(() => {
        // ignore status check failure
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleStudentLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiJson<{ token: string; student: StudentProfile }>('/api/auth/student-login', {
        method: 'POST',
        body: JSON.stringify({ studentId: studentId.trim(), password: studentPassword }),
      });
      onStudentSuccess(res.token, res.student);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsAdminSetup) {
        if (adminPassword !== setupConfirmPassword) {
          setError('Passwords do not match.');
          setSubmitting(false);
          return;
        }
        const res = await apiJson<{ token: string; admin: AdminUser }>('/api/auth/admin-setup', {
          method: 'POST',
          body: JSON.stringify({
            email: adminEmail.trim(),
            name: setupName.trim() || 'BALIXA Administrator',
            password: adminPassword,
          }),
        });
        onAdminSuccess(res.token, res.admin);
      } else {
        const res = await apiJson<{ token: string; admin: AdminUser }>('/api/auth/admin-login', {
          method: 'POST',
          body: JSON.stringify({ email: adminEmail.trim(), password: adminPassword }),
        });
        onAdminSuccess(res.token, res.admin);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in as administrator.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#F5F5F5] flex flex-col justify-between p-4 sm:p-6">
      <div className="max-w-7xl w-full mx-auto">
        <button
          type="button"
          onClick={onBack}
          className="neu-btn-secondary inline-flex items-center gap-2 text-xs font-medium px-3.5 py-2 rounded-xl"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to BALIXA STUDIO
        </button>
      </div>

      <div className="w-full max-w-md mx-auto my-8">
        <div className="liquid-glass-floating bx-modal-enter rounded-3xl p-7 sm:p-9">
          <div className="flex flex-col items-center text-center mb-7">
            <div className="neu-inset rounded-2xl p-2.5">
              <BalixaLogo size={50} />
            </div>
            <h1 className="mt-4 font-display text-xl font-bold tracking-[0.14em] text-white">
              BALIXA STUDIO
            </h1>
            <p className="mt-1 text-[11px] tracking-[0.28em] text-[#BFC3C9]">
              CREATE • LEARN • INNOVATE
            </p>
          </div>

          <div className="neu-inset grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl mb-6" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'student'}
              onClick={() => {
                setTab('student');
                setError(null);
              }}
              className={`py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                tab === 'student'
                  ? 'neu-btn-primary'
                  : 'text-[#BFC3C9] hover:text-white'
              }`}
            >
              Student Portal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'admin'}
              onClick={() => {
                setTab('admin');
                setError(null);
              }}
              className={`py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                tab === 'admin'
                  ? 'neu-btn-primary'
                  : 'text-[#BFC3C9] hover:text-white'
              }`}
            >
              Admin Console
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-200 leading-relaxed"
            >
              {error}
            </div>
          )}

          {tab === 'student' ? (
            <form onSubmit={handleStudentLogin} className="space-y-4">
              <div>
                <label htmlFor="login-student-id" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Student ID
                </label>
                <input
                  id="login-student-id"
                  type="text"
                  required
                  autoComplete="username"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  placeholder="Enter assigned Student ID"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono"
                />
              </div>

              <div>
                <label htmlFor="login-student-password" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-student-password"
                    type={showStudentPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={studentPassword}
                    onChange={(e) => setStudentPassword(e.target.value)}
                    placeholder="Enter password"
                    className="neu-input w-full px-3.5 py-2.5 pr-10 rounded-xl text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowStudentPass((v) => !v)}
                    aria-label={showStudentPass ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#BFC3C9] hover:text-white"
                  >
                    {showStudentPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="neu-btn-primary w-full py-2.5 px-4 rounded-xl text-sm font-semibold disabled:opacity-50"
              >
                {submitting ? 'Signing In...' : 'Sign In to Student Portal'}
              </button>

              <p className="pt-2 text-[11px] text-[#BFC3C9] text-center leading-relaxed">
                <Lock className="inline w-3 h-3 mr-1.5 -mt-0.5" aria-hidden="true" />
                Provisioned exclusively by BALIXA STUDIO administration.
              </p>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} autoComplete="off" className="space-y-4">
              {needsAdminSetup && (
                <div className="neu-inset p-3.5 rounded-xl text-xs text-[#F5F5F5] space-y-1">
                  <p className="font-semibold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    First-Run Administrator Setup
                  </p>
                  <p className="text-[#BFC3C9]">
                    No administrator account exists yet. Claim your primary administrator credentials below.
                  </p>
                  {serverlessEnvHint && (
                    <p className="text-[#BFC3C9] pt-1">
                      Note: On Vercel serverless deployments, also set <span className="font-mono text-white">ADMIN_EMAIL</span>, <span className="font-mono text-white">ADMIN_PASSWORD</span>, and <span className="font-mono text-white">SESSION_SECRET</span> in Project Environment Variables so admin sessions persist across instances.
                    </p>
                  )}
                </div>
              )}

              {needsAdminSetup && (
                <div>
                  <label htmlFor="admin-setup-name" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Administrator Name
                  </label>
                  <input
                    id="admin-setup-name"
                    type="text"
                    required
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    placeholder="Administrator name"
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
              )}

              <div>
                <label htmlFor="login-admin-email" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Administrator Email
                </label>
                <input
                  id="login-admin-email"
                  type="email"
                  required
                  autoComplete="off"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="Enter administrator email"
                  className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div>
                <label htmlFor="login-admin-password" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-admin-password"
                    type={showAdminPass ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter administrator password"
                    className="neu-input w-full px-3.5 py-2.5 pr-10 rounded-xl text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPass((v) => !v)}
                    aria-label={showAdminPass ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#BFC3C9] hover:text-white"
                  >
                    {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {needsAdminSetup && (
                <div>
                  <label htmlFor="admin-setup-confirm" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
                    Confirm Password (min 8 chars)
                  </label>
                  <input
                    id="admin-setup-confirm"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={setupConfirmPassword}
                    onChange={(e) => setSetupConfirmPassword(e.target.value)}
                    placeholder="Confirm password"
                    className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="neu-btn-primary w-full py-2.5 px-4 rounded-xl text-sm font-semibold disabled:opacity-50"
              >
                {submitting
                  ? 'Verifying...'
                  : needsAdminSetup
                    ? 'Claim Administrator Account'
                    : 'Sign In to Admin Console'}
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="text-center text-[11px] text-[#8E939B]">
        BALIXA STUDIO Security Perimeter · Session tokens verified server-side
      </div>
    </div>
  );
};

export const ForcePasswordChangeModal: React.FC<{
  studentId: string;
  onCompleted: () => void;
  onLogout: () => void;
}> = ({ studentId, onCompleted, onLogout }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await apiJson('/api/auth/student/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bx-ambient-canvas text-[#F5F5F5] flex items-center justify-center p-4">
      <div className="liquid-glass-floating bx-modal-enter w-full max-w-md rounded-3xl p-7 sm:p-9">
        <div className="flex items-center gap-3.5 mb-5">
          <div className="w-11 h-11 rounded-2xl neu-inset flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-white">Change Temporary Password</h1>
            <p className="text-xs font-mono text-[#BFC3C9]">{studentId}</p>
          </div>
        </div>

        <p className="text-xs text-[#BFC3C9] leading-relaxed mb-5">
          For account security, you must replace your administrator-issued temporary password before accessing your courses and notes.
        </p>

        {error && (
          <div role="alert" className="mb-4 px-3.5 py-2.5 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="fp-current" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
              Current Temporary Password
            </label>
            <input
              id="fp-current"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <div>
            <label htmlFor="fp-new" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
              New Password (minimum 8 characters)
            </label>
            <input
              id="fp-new"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>
          <div>
            <label htmlFor="fp-confirm" className="block text-xs font-medium text-[#F5F5F5] mb-1.5">
              Confirm New Password
            </label>
            <input
              id="fp-confirm"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="neu-input w-full px-3.5 py-2.5 rounded-xl text-sm"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={onLogout}
              className="neu-btn-secondary px-4 py-2.5 rounded-xl text-xs font-medium"
            >
              Sign Out
            </button>
            <button
              type="submit"
              disabled={saving}
              className="neu-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Updating...' : 'Save Password & Continue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
