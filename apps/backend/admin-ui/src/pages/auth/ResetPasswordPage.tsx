import * as React from 'react';
import { ArrowLeft, CheckCircle2, KeyRound, Lock } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { AuthShell } from '@/components/auth/AuthShell';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import { ApiClientError, submitPasswordReset } from '@/lib/api-client';

const resetFormSchema = z
  .object({
    token: z.string().trim().min(32, 'A valid reset token is required.'),
    newPassword: z
      .string()
      .min(12, 'New password must be at least 12 characters long.')
      .max(128, 'New password must not exceed 128 characters.'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const tokenFromUrl = searchParams.get('token') ?? '';

  const [token, setToken] = React.useState(tokenFromUrl);
  const [hasUrlToken, setHasUrlToken] = React.useState(
    () => tokenFromUrl.length > 0,
  );
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [completedMessage, setCompletedMessage] = React.useState<string | null>(
    null,
  );
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (tokenFromUrl) {
      setToken(tokenFromUrl);
      setHasUrlToken(true);
      if (typeof window !== 'undefined' && window.location.search) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  }, [tokenFromUrl]);

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const parsed = resetFormSchema.safeParse({
      token,
      newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? 'Please check the form fields.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitPasswordReset(
        parsed.data.token,
        parsed.data.newPassword,
      );
      setCompletedMessage(result.message);
      setNewPassword('');
      setConfirmPassword('');
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage('Unable to reset password. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Set New Password"
      subtitle="Choose a strong password (minimum 12 characters). All prior sessions will be signed out."
    >
      {errorMessage ? (
        <Alert variant="destructive">
          <span>{errorMessage}</span>
        </Alert>
      ) : null}

      {completedMessage ? (
        <div className="space-y-4">
          <Alert variant="success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{completedMessage}</span>
          </Alert>
          <Link to="/login" className="block">
            <Button className="w-full" size="lg">
              Proceed to Sign In
            </Button>
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {!hasUrlToken ? (
            <div className="space-y-1.5">
              <Label htmlFor="reset-token" requiredMark>
                Reset Token
              </Label>
              <div className="relative">
                <KeyRound
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
                  aria-hidden="true"
                />
                <Input
                  id="reset-token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste reset token from email"
                  className="pl-9 font-mono text-xs"
                  required
                />
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="new-password" requiredMark>
              New Password
            </Label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
                aria-hidden="true"
              />
              <PasswordInput
                id="new-password"
                autoComplete="new-password"
                placeholder="At least 12 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="pl-9"
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="confirm-password" requiredMark>
              Confirm New Password
            </Label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
                aria-hidden="true"
              />
              <PasswordInput
                id="confirm-password"
                autoComplete="new-password"
                placeholder="Re-enter new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="pl-9"
                required
              />
            </div>
          </div>

          <Button
            type="submit"
            className="w-full"
            size="lg"
            disabled={submitting}
          >
            {submitting ? 'Updating Password...' : 'Reset Password'}
          </Button>
        </form>
      )}

      <div className="pt-2 text-xs">
        <Link
          to="/login"
          className="inline-flex items-center gap-1 font-medium text-[#1E5F5B] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Sign In
        </Link>
      </div>
    </AuthShell>
  );
}
