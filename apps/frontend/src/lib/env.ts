import { z } from 'zod';

const clientEnvSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url({ message: 'NEXT_PUBLIC_SITE_URL must be a valid URL' }),
  NEXT_PUBLIC_API_URL: z.url({ message: 'NEXT_PUBLIC_API_URL must be a valid URL' }),
});

const serverEnvSchema = clientEnvSchema.extend({
  API_BASE_URL: z.url({ message: 'API_BASE_URL must be a valid URL' }),
  REVALIDATE_SECRET: z
    .string()
    .min(32, 'REVALIDATE_SECRET must be at least 32 characters long'),
  PREVIEW_SECRET: z
    .string()
    .min(32, 'PREVIEW_SECRET must be at least 32 characters long'),
});

export type ClientEnv = z.infer<typeof clientEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

function formatZodIssues(issues: z.core.$ZodIssue[]): string {
  return issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
}

/**
 * Validates browser-safe NEXT_PUBLIC_* environment variables.
 */
export function getClientEnv(): ClientEnv {
  const parsed = clientEnvSchema.safeParse({
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid frontend public environment configuration:\n${formatZodIssues(parsed.error.issues)}`,
    );
  }

  return parsed.data;
}

/**
 * Validates all frontend server-only and public environment variables.
 * Throws immediately if called in a browser context or if variables are missing/invalid.
 */
export function getServerEnv(): ServerEnv {
  if (typeof window !== 'undefined') {
    throw new Error('getServerEnv() must never be called in browser code.');
  }

  const parsed = serverEnvSchema.safeParse({
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    API_BASE_URL: process.env.API_BASE_URL,
    REVALIDATE_SECRET: process.env.REVALIDATE_SECRET,
    PREVIEW_SECRET: process.env.PREVIEW_SECRET,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid frontend server environment configuration:\n${formatZodIssues(parsed.error.issues)}`,
    );
  }

  return parsed.data;
}

/**
 * Returns the configured public website origin for same-site redirects.
 * This deliberately avoids request.url, which can expose an internal origin
 * (for example, http://127.0.0.1:3000) behind a reverse proxy.
 */
export function getCanonicalSiteOrigin(): string {
  const configuredUrl = new URL(getClientEnv().NEXT_PUBLIC_SITE_URL);
  if (
    configuredUrl.protocol !== 'http:' &&
    configuredUrl.protocol !== 'https:'
  ) {
    throw new Error('NEXT_PUBLIC_SITE_URL must use http or https');
  }
  if (configuredUrl.username || configuredUrl.password) {
    throw new Error('NEXT_PUBLIC_SITE_URL must not contain credentials');
  }
  return configuredUrl.origin;
}
