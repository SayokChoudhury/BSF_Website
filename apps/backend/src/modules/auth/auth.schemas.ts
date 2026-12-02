import { ApiProperty } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';

export const SESSION_COOKIE_NAME = 'bsf_session';
export const CSRF_COOKIE_NAME = 'bsf_csrf';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const PASSWORD_RESET_TTL_MS = 20 * 60 * 1000; // 20 minutes
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const ACCOUNT_LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export const loginSchema = z.object({
  email: z.email({ message: 'Enter a valid email address.' }).trim().toLowerCase(),
  password: z.string().min(1, 'Password is required.'),
});

export const forgotPasswordSchema = z.object({
  email: z.email({ message: 'Enter a valid email address.' }).trim().toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(32, 'Invalid or malformed reset token.'),
  newPassword: z
    .string()
    .min(12, 'New password must be at least 12 characters long.')
    .max(128, 'New password must not exceed 128 characters.'),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export class LoginSwaggerDto {
  @ApiProperty({ example: 'superadmin@bsf.local' })
  email!: string;

  @ApiProperty({ example: 'DevAdmin@12345' })
  password!: string;
}

export class ForgotPasswordSwaggerDto {
  @ApiProperty({ example: 'superadmin@bsf.local' })
  email!: string;
}

export class ResetPasswordSwaggerDto {
  @ApiProperty({ example: '64_char_hex_token_from_email' })
  token!: string;

  @ApiProperty({ example: 'NewStrongPassword@123' })
  newPassword!: string;
}

export interface AuthenticatedUserView {
  id: string;
  email: string;
  fullName: string;
  lastLoginAt: string | null;
  roles: string[];
  permissions: string[];
}

export interface ResolvedSessionContext {
  sessionId: string;
  user: AuthenticatedUserView;
}

export function extractCookieFromRequest(
  request: Request,
  cookieName: string,
): string | null {
  const cookies = request.cookies as Record<string, unknown> | undefined;
  const fromParser = cookies?.[cookieName];
  if (typeof fromParser === 'string' && fromParser.length > 0) {
    return fromParser;
  }

  const rawHeader = request.headers.cookie;
  if (typeof rawHeader !== 'string' || rawHeader.length === 0) {
    return null;
  }

  for (const part of rawHeader.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (rawKey === cookieName && rest.length > 0) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}
