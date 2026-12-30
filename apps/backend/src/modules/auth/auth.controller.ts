import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  AuthOriginGuard,
  LogoutOriginGuard,
  CsrfGuard,
} from '../../common/guards/csrf.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { extractRequestClientInfo } from '../../common/utils/request-client.util.js';
import { getBackendEnv } from '../../config/env.schema.js';
import {
  type AuthenticatedUserView,
  CSRF_COOKIE_NAME,
  extractCookieFromRequest,
  type ForgotPasswordInput,
  forgotPasswordSchema,
  ForgotPasswordSwaggerDto,
  type LoginInput,
  loginSchema,
  LoginSwaggerDto,
  type ResetPasswordInput,
  resetPasswordSchema,
  ResetPasswordSwaggerDto,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from './auth.schemas.js';
import { AuthService } from './auth.service.js';

const LOGIN_THROTTLE_LIMIT =
  process.env.E2E_TEST_MODE === 'true' ? 10_000 : 5;

function setSessionCookies(
  response: Response,
  sessionToken: string,
  csrfToken: string,
  isProd: boolean,
): void {
  response.cookie(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_MS,
  });

  response.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

function clearSessionCookies(response: Response, isProd: boolean): void {
  response.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  });
  response.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  });
}

@ApiTags('Auth')
@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthOriginGuard)
  @Throttle({ default: { limit: LOGIN_THROTTLE_LIMIT, ttl: 60_000 } })
  @UsePipes(new ZodValidationPipe(loginSchema))
  @ApiOperation({ summary: 'Authenticate administrator and create session cookie' })
  @ApiBody({ type: LoginSwaggerDto })
  @ApiResponse({ status: 200, description: 'Authenticated successfully' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  @ApiResponse({ status: 423, description: 'Account temporarily locked' })
  @ApiResponse({ status: 429, description: 'Too many login attempts' })
  async login(
    @Body() body: LoginInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: AuthenticatedUserView }> {
    const result = await this.authService.login(body, extractRequestClientInfo(request));
    setSessionCookies(
      response,
      result.sessionToken,
      result.csrfToken,
      getBackendEnv().NODE_ENV === 'production',
    );
    return { user: result.user };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @ApiCookieAuth('bsf_session')
  @ApiOperation({ summary: 'Rotate active session cookie and extend lifetime' })
  @ApiResponse({ status: 200, description: 'Session rotated successfully' })
  @ApiResponse({ status: 401, description: 'Session missing, invalid, or expired' })
  @ApiResponse({ status: 403, description: 'Missing or invalid origin or CSRF token' })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: AuthenticatedUserView }> {
    const rawToken = extractCookieFromRequest(request, SESSION_COOKIE_NAME);
    const result = await this.authService.refreshSession(
      rawToken,
      extractRequestClientInfo(request),
    );
    setSessionCookies(
      response,
      result.sessionToken,
      result.csrfToken,
      getBackendEnv().NODE_ENV === 'production',
    );
    return { user: result.user };
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthOriginGuard)
  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  @UsePipes(new ZodValidationPipe(forgotPasswordSchema))
  @ApiOperation({
    summary: 'Request password reset email (always returns generic 200 response)',
  })
  @ApiBody({ type: ForgotPasswordSwaggerDto })
  @ApiResponse({ status: 200, description: 'Generic reset acknowledgment' })
  @ApiResponse({ status: 429, description: 'Too many reset requests' })
  async forgotPassword(
    @Body() body: ForgotPasswordInput,
    @Req() request: Request,
  ): Promise<{ message: string }> {
    return this.authService.forgotPassword(body, extractRequestClientInfo(request));
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthOriginGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UsePipes(new ZodValidationPipe(resetPasswordSchema))
  @ApiOperation({
    summary: 'Reset password using single-use token and revoke all active sessions',
  })
  @ApiBody({ type: ResetPasswordSwaggerDto })
  @ApiResponse({ status: 200, description: 'Password reset and old sessions revoked' })
  @ApiResponse({ status: 400, description: 'Invalid or expired reset token' })
  @ApiResponse({ status: 422, description: 'Validation error on token or password' })
  async resetPassword(
    @Body() body: ResetPasswordInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ reset: true; message: string }> {
    const result = await this.authService.resetPassword(
      body,
      extractRequestClientInfo(request),
    );
    clearSessionCookies(response, getBackendEnv().NODE_ENV === 'production');
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(LogoutOriginGuard)
  @ApiCookieAuth('bsf_session')
  @ApiOperation({ summary: 'Revoke active session and clear session cookies' })
  @ApiResponse({ status: 200, description: 'Session revoked cleanly' })
  @ApiResponse({ status: 401, description: 'Not authenticated' })
  @ApiResponse({ status: 403, description: 'Missing or invalid request origin' })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ loggedOut: true }> {
    const rawToken = extractCookieFromRequest(request, SESSION_COOKIE_NAME);
    const isProd = getBackendEnv().NODE_ENV === 'production';

    try {
      return await this.authService.logout(rawToken, extractRequestClientInfo(request));
    } finally {
      clearSessionCookies(response, isProd);
    }
  }

  @Get('me')
  @ApiCookieAuth('bsf_session')
  @ApiOperation({ summary: 'Get authenticated administrator profile and permissions' })
  @ApiResponse({ status: 200, description: 'Authenticated user context' })
  @ApiResponse({ status: 401, description: 'Session missing, invalid, or expired' })
  async me(@Req() request: Request): Promise<AuthenticatedUserView> {
    const rawToken = extractCookieFromRequest(request, SESSION_COOKIE_NAME);
    const session = await this.authService.resolveSession(rawToken ?? '');
    return session.user;
  }
}
