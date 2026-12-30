import * as React from 'react';
import {
  ApiClientError,
  fetchCurrentAdmin,
  loginAdmin,
  logoutAdmin,
} from '@/lib/api-client';
import type { AuthenticatedUserView } from '@/types/auth';

interface AuthContextValue {
  user: AuthenticatedUserView | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<AuthenticatedUserView>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<AuthenticatedUserView | null>;
  hasPermission: (permission: string) => boolean;
  hasAnyPermission: (permissions: readonly string[]) => boolean;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<AuthenticatedUserView | null>(null);
  const [isLoading, setIsLoading] = React.useState<boolean>(true);

  const refreshUser = React.useCallback(async () => {
    try {
      const currentUser = await fetchCurrentAdmin();
      setUser(currentUser);
      return currentUser;
    } catch {
      setUser(null);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = React.useCallback(async (email: string, password: string) => {
    const loggedInUser = await loginAdmin(email, password);
    setUser(loggedInUser);
    return loggedInUser;
  }, []);

  const logout = React.useCallback(async () => {
    try {
      await logoutAdmin();
      setUser(null);
    } catch (error) {
      // If session is already expired/revoked (401), treat as signed out safely;
      // otherwise surface the failure so shared-PC users are never tricked into a fake logout.
      if (error instanceof ApiClientError && error.status === 401) {
        setUser(null);
        return;
      }
      throw error;
    }
  }, []);

  const permissionSet = React.useMemo(
    () => new Set(user?.permissions ?? []),
    [user],
  );

  const hasPermission = React.useCallback(
    (permission: string) => permissionSet.has(permission),
    [permissionSet],
  );

  const hasAnyPermission = React.useCallback(
    (permissions: readonly string[]) =>
      permissions.some((permission) => permissionSet.has(permission)),
    [permissionSet],
  );

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: Boolean(user),
      login,
      logout,
      refreshUser,
      hasPermission,
      hasAnyPermission,
    }),
    [user, isLoading, login, logout, refreshUser, hasPermission, hasAnyPermission],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return context;
}
