import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import {
  ALLOW_AUTHENTICATED_METADATA_KEY,
  REQUIRED_PERMISSIONS_METADATA_KEY,
} from '../../src/common/decorators/require-permissions.decorator.js';
import {
  type AuthenticatedRequest,
  AuthGuard,
} from '../../src/common/guards/auth.guard.js';
import {
  AuthOriginGuard,
  CsrfGuard,
  LogoutOriginGuard,
} from '../../src/common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../src/common/guards/rbac.guard.js';
import type { AuthenticatedUserView } from '../../src/modules/auth/auth.schemas.js';
import type { AuthService } from '../../src/modules/auth/auth.service.js';

function createHttpContext(request: Partial<AuthenticatedRequest>): ExecutionContext {
  const handler = () => undefined;
  class DummyController {}

  return {
    switchToHttp: () => ({
      getRequest: <T = Request>() => request as unknown as T,
    }),
    getHandler: () => handler,
    getClass: () => DummyController,
  } as unknown as ExecutionContext;
}

const ENQUIRY_MANAGER_USER: AuthenticatedUserView = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'enquiries@bsf.local',
  fullName: 'Enquiry Manager',
  lastLoginAt: null,
  roles: ['ENQUIRY_MANAGER'],
  permissions: ['dashboard:read', 'enquiry:read', 'enquiry:update'],
};

describe('AuthGuard', () => {
  it('rejects requests missing the bsf_session cookie with 401 Unauthorized', async () => {
    const authService = {
      resolveSession: vi.fn(),
    } as unknown as AuthService;
    const guard = new AuthGuard(authService);

    await expect(
      guard.canActivate(createHttpContext({ headers: {} })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('validates session cookie via AuthService and attaches user + sessionId', async () => {
    const authService = {
      resolveSession: vi.fn().mockResolvedValue({
        sessionId: 'sess-123',
        user: ENQUIRY_MANAGER_USER,
      }),
    } as unknown as AuthService;
    const guard = new AuthGuard(authService);
    const request: Partial<AuthenticatedRequest> = {
      cookies: { bsf_session: 'raw-session-token' },
      headers: {},
    };

    const allowed = await guard.canActivate(createHttpContext(request));

    expect(allowed).toBe(true);
    expect(request.user).toEqual(ENQUIRY_MANAGER_USER);
    expect(request.sessionId).toBe('sess-123');
  });
});

describe('CsrfGuard', () => {
  const guard = new CsrfGuard();
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
    process.env.APP_URL = 'http://localhost:4000';
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('allows safe HTTP methods (GET, HEAD, OPTIONS) without Origin or CSRF headers', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const allowed = guard.canActivate(
        createHttpContext({ method, headers: {} }),
      );
      expect(allowed).toBe(true);
    }
  });

  it('blocks state-changing requests with missing or untrusted Origin', () => {
    expect(() =>
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          cookies: { bsf_csrf: 'token-abc' },
          headers: { 'x-csrf-token': 'token-abc' },
        }),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        createHttpContext({
          method: 'DELETE',
          cookies: { bsf_csrf: 'token-abc' },
          headers: {
            origin: 'https://evil.example',
            'x-csrf-token': 'token-abc',
          },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('blocks state-changing requests when bsf_csrf cookie and X-CSRF-Token header mismatch', () => {
    expect(() =>
      guard.canActivate(
        createHttpContext({
          method: 'PATCH',
          cookies: { bsf_csrf: 'cookie-token' },
          headers: {
            origin: 'http://localhost:3000',
            'x-csrf-token': 'different-token',
          },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows state-changing requests with trusted Origin/Referer and matching double-submit CSRF token', () => {
    const allowedWithOrigin = guard.canActivate(
      createHttpContext({
        method: 'POST',
        cookies: { bsf_csrf: 'csrf-secret-value' },
        headers: {
          origin: 'http://localhost:3000',
          'x-csrf-token': 'csrf-secret-value',
        },
      }),
    );
    expect(allowedWithOrigin).toBe(true);

    const allowedWithReferer = guard.canActivate(
      createHttpContext({
        method: 'PUT',
        cookies: { bsf_csrf: 'csrf-secret-value' },
        headers: {
          referer: 'http://localhost:4000/admin/users',
          'x-csrf-token': 'csrf-secret-value',
        },
      }),
    );
    expect(allowedWithReferer).toBe(true);
  });
});

describe('AuthOriginGuard (HIGH-S5)', () => {
  const guard = new AuthOriginGuard();
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
    process.env.APP_URL = 'http://localhost:4000';
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('allows non-browser callers omitting both Origin and Referer headers', () => {
    expect(
      guard.canActivate(createHttpContext({ method: 'POST', headers: {} })),
    ).toBe(true);
  });

  it('rejects untrusted or null Origin and untrusted Referer with 403 Forbidden', () => {
    expect(() =>
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { origin: 'https://evil.example' },
        }),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { origin: 'null' },
        }),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { referer: 'https://evil.example/phish' },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows trusted Origin or Referer matching FRONTEND_ORIGIN or APP_URL', () => {
    expect(
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { origin: 'http://localhost:3000' },
        }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { referer: 'http://localhost:4000/admin/login' },
        }),
      ),
    ).toBe(true);
  });
});

describe('LogoutOriginGuard (POST-H7)', () => {
  const guard = new LogoutOriginGuard();
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.FRONTEND_ORIGIN = 'http://localhost:3000';
    process.env.APP_URL = 'http://localhost:4000';
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('blocks missing, null, and cross-origin logout requests with 403', () => {
    for (const headers of [
      {},
      { origin: 'null' },
      { origin: 'https://evil.example' },
      { referer: 'https://evil.example/logout' },
    ]) {
      expect(() =>
        guard.canActivate(createHttpContext({ method: 'POST', headers })),
      ).toThrow(ForbiddenException);
    }
  });

  it('allows same-origin logout even when bsf_csrf cookie or X-CSRF-Token header is missing', () => {
    expect(
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { origin: 'http://localhost:3000' },
        }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        createHttpContext({
          method: 'POST',
          headers: { referer: 'http://localhost:4000/admin/dashboard' },
        }),
      ),
    ).toBe(true);
  });
});

describe('RbacPermissionsGuard', () => {
  it('denies access (fail-closed) when no permission metadata or @AllowAuthenticated is attached', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RbacPermissionsGuard(reflector);

    expect(() =>
      guard.canActivate(createHttpContext({ user: ENQUIRY_MANAGER_USER })),
    ).toThrow(ForbiddenException);
  });

  it('allows access when @AllowAuthenticated metadata is explicitly attached', () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: string) =>
        key === ALLOW_AUTHENTICATED_METADATA_KEY ? true : undefined,
      ),
    } as unknown as Reflector;
    const guard = new RbacPermissionsGuard(reflector);

    expect(
      guard.canActivate(createHttpContext({ user: ENQUIRY_MANAGER_USER })),
    ).toBe(true);
  });

  it('rejects unauthenticated context with 401 when permissions are required', () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: string) =>
        key === REQUIRED_PERMISSIONS_METADATA_KEY ? ['users:manage'] : undefined,
      ),
    } as unknown as Reflector;
    const guard = new RbacPermissionsGuard(reflector);

    expect(() => guard.canActivate(createHttpContext({}))).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects ENQUIRY_MANAGER accessing users:manage with 403 Forbidden', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['users:manage']),
    } as unknown as Reflector;
    const guard = new RbacPermissionsGuard(reflector);

    expect(() =>
      guard.canActivate(createHttpContext({ user: ENQUIRY_MANAGER_USER })),
    ).toThrow(ForbiddenException);
  });

  it('allows ENQUIRY_MANAGER when user holds all required permission codes', () => {
    const reflector = {
      getAllAndOverride: vi
        .fn()
        .mockReturnValue(['enquiry:read', 'enquiry:update']),
    } as unknown as Reflector;
    const guard = new RbacPermissionsGuard(reflector);

    expect(
      guard.canActivate(createHttpContext({ user: ENQUIRY_MANAGER_USER })),
    ).toBe(true);
  });
});
