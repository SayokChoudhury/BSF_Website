import * as React from 'react';
import { ArrowLeft, Mail } from 'lucide-react';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { AuthShell } from '@/components/auth/AuthShell';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiClientError, requestPasswordReset } from '@/lib/api-client';

const forgotSchema = z.object({
  email: z.email('Enter a valid administrator email address.').trim().toLowerCase(),
});

export function ForgotPasswordPage() {
  const [email, setEmail] = React.useState('');
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const parsed = forgotSchema.safeParse({ email });
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? 'Invalid email.');
      return;
    }

    setSubmitting(true);
    try {
      const msg = await requestPasswordReset(parsed.data.email);
      setSuccessMessage(msg);
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage('Unable to process password reset request.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Forgot / Change Password"
      subtitle="Enter your email to receive a single-use password reset/change link valid for 20 minutes."
    >
      {errorMessage ? (
        <Alert variant="destructive">
          <span>{errorMessage}</span>
        </Alert>
      ) : null}

      {successMessage ? (
        <Alert variant="success">
          <span>{successMessage}</span>
        </Alert>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="forgot-email" requiredMark>
            Registered Email Address
          </Label>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
              aria-hidden="true"
            />
            <Input
              id="forgot-email"
              type="email"
              autoComplete="email"
              placeholder="name@bsf.local"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="pl-9"
              required
            />
          </div>
        </div>

        <Button type="submit" className="w-full" size="lg" disabled={submitting}>
          {submitting ? 'Sending Reset Link...' : 'Send Reset Instructions'}
        </Button>
      </form>

      <div className="flex items-center justify-between pt-2 text-xs">
        <Link
          to="/login"
          className="inline-flex items-center gap-1 font-medium text-[#1E5F5B] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Sign In
        </Link>
        <Link
          to="/reset-password"
          className="font-medium text-[#4A5D5B] hover:text-[#1E5F5B] hover:underline"
        >
          Already have a token?
        </Link>
      </div>
    </AuthShell>
  );
}
