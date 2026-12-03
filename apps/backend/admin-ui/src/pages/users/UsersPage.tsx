import * as React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  KeyRound,
  LockOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth-context';
import {
  ApiClientError,
  createAdminUser,
  deactivateAdminUser,
  fetchAdminRoles,
  fetchAdminUsers,
  updateAdminUser,
  updateAdminUserRoles,
} from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { formatAdminTimestamp } from '@/types/cms';
import type {
  AdminUserSummaryView,
  RoleWithPermissionsView,
  UsersFilterParams,
} from '@/types/governance';

const SELECT_CLASSES =
  'h-10 w-full rounded-md border border-[#D8E3E1] bg-white px-3 text-sm text-[#1A2423] focus:border-[#1E5F5B] focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15';

const INITIAL_FILTERS: UsersFilterParams = {
  page: 1,
  limit: 20,
  search: '',
  isActive: '',
  role: '',
};

function isCurrentlyLocked(user: AdminUserSummaryView): boolean {
  if (!user.lockedUntil) return false;
  return new Date(user.lockedUntil).getTime() > Date.now();
}

function formatApiError(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) {
    if (err.details && err.details.length > 0) {
      return `${err.message} (${err.details
        .map((d) => `${d.field}: ${d.message}`)
        .join('; ')})`;
    }
    return err.message;
  }
  return fallback;
}

export function UsersPage() {
  const { user: currentUser, hasPermission } = useAuth();
  const canManageUsers = hasPermission('users:manage');
  const canManageRoles = hasPermission('roles:manage');

  const [activeTab, setActiveTab] = React.useState<'users' | 'roles'>(
    canManageUsers ? 'users' : 'roles',
  );

  const [filters, setFilters] =
    React.useState<UsersFilterParams>(INITIAL_FILTERS);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [users, setUsers] = React.useState<AdminUserSummaryView[]>([]);
  const [roles, setRoles] = React.useState<RoleWithPermissionsView[]>([]);
  const [meta, setMeta] = React.useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });

  const [loadingUsers, setLoadingUsers] = React.useState(canManageUsers);
  const [loadingRoles, setLoadingRoles] = React.useState(canManageRoles);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Create User Modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [createEmail, setCreateEmail] = React.useState('');
  const [createFullName, setCreateFullName] = React.useState('');
  const [createPassword, setCreatePassword] = React.useState('');
  const [createRoleNames, setCreateRoleNames] = React.useState<string[]>([]);
  const [createIsActive, setCreateIsActive] = React.useState(true);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  // Edit User Modal
  const [editingUser, setEditingUser] =
    React.useState<AdminUserSummaryView | null>(null);
  const [editFullName, setEditFullName] = React.useState('');
  const [editIsActive, setEditIsActive] = React.useState(true);
  const [editUnlock, setEditUnlock] = React.useState(false);
  const [editError, setEditError] = React.useState<string | null>(null);
  const [savingEdit, setSavingEdit] = React.useState(false);

  // Assign Roles Modal
  const [rolesTargetUser, setRolesTargetUser] =
    React.useState<AdminUserSummaryView | null>(null);
  const [selectedRoleNames, setSelectedRoleNames] = React.useState<string[]>(
    [],
  );
  const [rolesError, setRolesError] = React.useState<string | null>(null);
  const [savingRoles, setSavingRoles] = React.useState(false);

  // Quick row actions
  const [confirmDeactivateId, setConfirmDeactivateId] = React.useState<
    string | null
  >(null);
  const [busyUserId, setBusyUserId] = React.useState<string | null>(null);

  const loadRoles = React.useCallback(async () => {
    if (!canManageRoles) return;
    setLoadingRoles(true);
    try {
      const data = await fetchAdminRoles();
      setRoles(data);
    } catch (err) {
      setError(formatApiError(err, 'Unable to load RBAC roles.'));
    } finally {
      setLoadingRoles(false);
    }
  }, [canManageRoles]);

  const loadUsers = React.useCallback(
    async (activeFilters: UsersFilterParams) => {
      if (!canManageUsers) return;
      setLoadingUsers(true);
      setError(null);
      try {
        const res = await fetchAdminUsers(activeFilters);
        setUsers(res.data);
        if (res.meta) setMeta(res.meta);
      } catch (err) {
        setError(formatApiError(err, 'Unable to load administrator accounts.'));
      } finally {
        setLoadingUsers(false);
      }
    },
    [canManageUsers],
  );

  React.useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  React.useEffect(() => {
    void loadUsers(filters);
  }, [filters, loadUsers]);

  function openCreateModal() {
    setCreateEmail('');
    setCreateFullName('');
    setCreatePassword('');
    setCreateRoleNames(roles[0] ? [roles[0].name] : ['CONTENT_MANAGER']);
    setCreateIsActive(true);
    setCreateError(null);
    setCreateOpen(true);
  }

  function openEditModal(target: AdminUserSummaryView) {
    setEditingUser(target);
    setEditFullName(target.fullName);
    setEditIsActive(target.isActive);
    setEditUnlock(false);
    setEditError(null);
  }

  function openRolesModal(target: AdminUserSummaryView) {
    setRolesTargetUser(target);
    setSelectedRoleNames(target.roles);
    setRolesError(null);
  }

  function toggleRoleInList(
    roleName: string,
    current: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
  ) {
    if (current.includes(roleName)) {
      setter(current.filter((r) => r !== roleName));
    } else {
      setter([...current, roleName]);
    }
  }

  async function handleCreateSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createRoleNames.length === 0) {
      setCreateError('Select at least one role for the new user.');
      return;
    }
    setCreating(true);
    setCreateError(null);
    setNotice(null);
    try {
      const created = await createAdminUser({
        email: createEmail.trim(),
        fullName: createFullName.trim(),
        password: createPassword,
        roleNames: createRoleNames,
        isActive: createIsActive,
      });
      setCreateOpen(false);
      setNotice(`Administrator account created for ${created.email}.`);
      await loadUsers(filters);
    } catch (err) {
      setCreateError(
        formatApiError(err, 'Unable to create administrator account.'),
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleEditSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    setEditError(null);
    setNotice(null);

    try {
      const isSelf = editingUser.id === currentUser?.id;
      const updated = await updateAdminUser(editingUser.id, {
        fullName: editFullName.trim(),
        ...(!isSelf ? { isActive: editIsActive } : {}),
        ...(editUnlock ? { unlockAccount: true } : {}),
      });
      setEditingUser(null);
      setNotice(`Updated account settings for ${updated.email}.`);
      await loadUsers(filters);
    } catch (err) {
      setEditError(formatApiError(err, 'Unable to update administrator.'));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleRolesSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rolesTargetUser) return;
    if (selectedRoleNames.length === 0) {
      setRolesError('At least one role must remain assigned.');
      return;
    }
    setSavingRoles(true);
    setRolesError(null);
    setNotice(null);

    try {
      const updated = await updateAdminUserRoles(
        rolesTargetUser.id,
        selectedRoleNames,
      );
      setRolesTargetUser(null);
      setNotice(`Updated RBAC roles for ${updated.email}.`);
      await loadUsers(filters);
    } catch (err) {
      setRolesError(formatApiError(err, 'Unable to update user roles.'));
    } finally {
      setSavingRoles(false);
    }
  }

  async function handleUnlockUser(target: AdminUserSummaryView) {
    setBusyUserId(target.id);
    setError(null);
    setNotice(null);
    try {
      await updateAdminUser(target.id, { unlockAccount: true });
      setNotice(`Unlocked account and reset failed attempts for ${target.email}.`);
      await loadUsers(filters);
    } catch (err) {
      setError(formatApiError(err, 'Unable to unlock account.'));
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleDeactivateUser(target: AdminUserSummaryView) {
    setBusyUserId(target.id);
    setError(null);
    setNotice(null);
    try {
      await deactivateAdminUser(target.id);
      setConfirmDeactivateId(null);
      setNotice(`Deactivated ${target.email} and revoked active sessions.`);
      await loadUsers(filters);
    } catch (err) {
      setError(formatApiError(err, 'Unable to deactivate account.'));
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-wider text-[#1E5F5B] uppercase">
            Access Governance (Super Admin)
          </p>
          <h1 className="mt-1 text-2xl font-bold text-[#1A2423]">
            Users &amp; Roles
          </h1>
          <p className="mt-1 text-sm text-[#4A5D5B]">
            Create staff administrator accounts, assign RBAC roles, unlock
            accounts, and inspect role permissions.
          </p>
        </div>

        {canManageUsers && activeTab === 'users' ? (
          <Button onClick={openCreateModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New Admin User</span>
          </Button>
        ) : null}
      </div>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {/* View Switcher */}
      <div className="flex flex-wrap gap-2 rounded-lg border border-[#D8E3E1] bg-white p-2">
        {canManageUsers ? (
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={cn(
              'inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors',
              activeTab === 'users'
                ? 'bg-[#1E5F5B] text-white shadow-xs'
                : 'text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]',
            )}
          >
            <Users className="h-4 w-4" aria-hidden="true" />
            <span>Administrator Accounts ({meta.total})</span>
          </button>
        ) : null}
        {canManageRoles ? (
          <button
            type="button"
            onClick={() => setActiveTab('roles')}
            className={cn(
              'inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors',
              activeTab === 'roles'
                ? 'bg-[#1E5F5B] text-white shadow-xs'
                : 'text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]',
            )}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>RBAC Roles &amp; Permissions ({roles.length})</span>
          </button>
        ) : null}
      </div>

      {/* Users Tab */}
      {activeTab === 'users' && canManageUsers ? (
        <>
          <Card>
            <CardContent className="pt-5">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  setFilters((prev) => ({
                    ...prev,
                    page: 1,
                    search: searchDraft,
                  }));
                }}
                className="grid gap-3 md:grid-cols-12"
              >
                <div className="md:col-span-5">
                  <Label htmlFor="user-search" className="sr-only">
                    Search users
                  </Label>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A8C89]"
                      aria-hidden="true"
                    />
                    <Input
                      id="user-search"
                      className="pl-9"
                      placeholder="Search by full name or email..."
                      value={searchDraft}
                      onChange={(e) => setSearchDraft(e.target.value)}
                    />
                  </div>
                </div>

                <div className="md:col-span-3">
                  <Label htmlFor="user-role-filter" className="sr-only">
                    Filter by role
                  </Label>
                  <select
                    id="user-role-filter"
                    className={SELECT_CLASSES}
                    value={filters.role ?? ''}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        page: 1,
                        role: e.target.value,
                      }))
                    }
                  >
                    <option value="">All Roles</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <Label htmlFor="user-active-filter" className="sr-only">
                    Filter by status
                  </Label>
                  <select
                    id="user-active-filter"
                    className={SELECT_CLASSES}
                    value={filters.isActive ?? ''}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        page: 1,
                        isActive: e.target.value as '' | 'true' | 'false',
                      }))
                    }
                  >
                    <option value="">All Statuses</option>
                    <option value="true">Active</option>
                    <option value="false">Inactive</option>
                  </select>
                </div>

                <div className="flex gap-2 md:col-span-2">
                  <Button type="submit" variant="default" className="flex-1">
                    Filter
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Reset filters"
                    onClick={() => {
                      setSearchDraft('');
                      setFilters(INITIAL_FILTERS);
                    }}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-0">
              {loadingUsers ? (
                <div className="space-y-2 p-6">
                  <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
                  <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
                  <div className="h-10 animate-pulse rounded bg-[#EEF4F3]" />
                </div>
              ) : users.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#4A5D5B]">
                  No administrator accounts match the current filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#D8E3E1] bg-[#F8FAF9] text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                        <th className="px-4 py-3">Administrator</th>
                        <th className="px-4 py-3">Roles</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Last Login</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {users.map((entry) => {
                        const isSelf = entry.id === currentUser?.id;
                        const locked = isCurrentlyLocked(entry);
                        const busy = busyUserId === entry.id;

                        return (
                          <tr key={entry.id} className="hover:bg-[#F8FAF9]">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-[#1A2423]">
                                  {entry.fullName}
                                </span>
                                {isSelf ? (
                                  <Badge variant="brand">You</Badge>
                                ) : null}
                              </div>
                              <p className="text-xs text-[#4A5D5B]">
                                {entry.email}
                              </p>
                            </td>

                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1.5">
                                {entry.roles.map((roleName) => (
                                  <Badge
                                    key={roleName}
                                    variant={
                                      roleName === 'SUPER_ADMIN'
                                        ? 'brand'
                                        : 'neutral'
                                    }
                                    className="font-mono text-[11px]"
                                  >
                                    {roleName}
                                  </Badge>
                                ))}
                              </div>
                            </td>

                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {entry.isActive ? (
                                  <Badge variant="success">Active</Badge>
                                ) : (
                                  <Badge variant="danger">Inactive</Badge>
                                )}
                                {locked ? (
                                  <Badge variant="warning">Locked</Badge>
                                ) : entry.failedLoginAttempts > 0 ? (
                                  <Badge variant="neutral">
                                    {entry.failedLoginAttempts} failed
                                  </Badge>
                                ) : null}
                              </div>
                            </td>

                            <td className="whitespace-nowrap px-4 py-3 text-xs text-[#4A5D5B]">
                              {entry.lastLoginAt
                                ? formatAdminTimestamp(entry.lastLoginAt)
                                : 'Never'}
                            </td>

                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                {locked || entry.failedLoginAttempts > 0 ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => void handleUnlockUser(entry)}
                                    title="Unlock account & reset failed login count"
                                  >
                                    <LockOpen
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Unlock</span>
                                  </Button>
                                ) : null}

                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => openEditModal(entry)}
                                >
                                  <Pencil
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Edit</span>
                                </Button>

                                {canManageRoles ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => openRolesModal(entry)}
                                  >
                                    <KeyRound
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Roles</span>
                                  </Button>
                                ) : null}

                                {!isSelf ? (
                                  confirmDeactivateId === entry.id ? (
                                    <div className="inline-flex items-center gap-1 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-2 py-1">
                                      <span className="text-xs font-medium text-[#991B1B]">
                                        Deactivate?
                                      </span>
                                      <Button
                                        type="button"
                                        variant="destructive"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() =>
                                          void handleDeactivateUser(entry)
                                        }
                                      >
                                        Confirm
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() =>
                                          setConfirmDeactivateId(null)
                                        }
                                      >
                                        Cancel
                                      </Button>
                                    </div>
                                  ) : (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      disabled={busy}
                                      onClick={() =>
                                        setConfirmDeactivateId(entry.id)
                                      }
                                      title="Deactivate administrator account"
                                    >
                                      <UserMinus
                                        className="h-3.5 w-3.5 text-[#991B1B]"
                                        aria-hidden="true"
                                      />
                                    </Button>
                                  )
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {meta.totalPages > 1 ? (
                <div className="flex items-center justify-between border-t border-[#D8E3E1] px-4 py-3 text-xs text-[#4A5D5B]">
                  <span>
                    Page {meta.page} of {meta.totalPages} ({meta.total} users)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={meta.page <= 1}
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          page: (prev.page ?? 1) - 1,
                        }))
                      }
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      <span>Prev</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={meta.page >= meta.totalPages}
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          page: (prev.page ?? 1) + 1,
                        }))
                      }
                    >
                      <span>Next</span>
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* Roles Matrix Tab */}
      {activeTab === 'roles' && canManageRoles ? (
        <div className="grid gap-4 md:grid-cols-2">
          {loadingRoles ? (
            <div className="h-40 animate-pulse rounded-lg bg-[#EEF4F3] md:col-span-2" />
          ) : (
            roles.map((role) => (
              <Card key={role.id}>
                <CardHeader className="border-b border-[#F1F5F9] pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="font-mono text-base">
                      {role.name}
                    </CardTitle>
                    <Badge variant={role.isSystem ? 'brand' : 'neutral'}>
                      {role.isSystem ? 'System Role' : 'Custom Role'}
                    </Badge>
                  </div>
                  <CardDescription>
                    {role.description ?? 'No description provided.'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-4">
                  <p className="mb-2 text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
                    Assigned Permissions ({role.permissions.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {role.permissions.map((perm) => (
                      <Badge
                        key={perm.id}
                        variant="neutral"
                        className="font-mono text-[11px]"
                        title={perm.description ?? perm.code}
                      >
                        {perm.code}
                      </Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      ) : null}

      {/* Create User Modal */}
      {createOpen ? (
        <ModalDialog
          title="Create Administrator Account"
          onClose={() => !creating && setCreateOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="space-y-4"
          >
            {createError ? (
              <Alert variant="destructive">{createError}</Alert>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="create-user-name">Full Name *</Label>
              <Input
                id="create-user-name"
                value={createFullName}
                onChange={(e) => setCreateFullName(e.target.value)}
                required
                minLength={2}
                maxLength={150}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="create-user-email">Email Address *</Label>
              <Input
                id="create-user-email"
                type="email"
                value={createEmail}
                onChange={(e) => setCreateEmail(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="create-user-password">
                Temporary Password * (min 12 characters)
              </Label>
              <Input
                id="create-user-password"
                type="password"
                value={createPassword}
                onChange={(e) => setCreatePassword(e.target.value)}
                required
                minLength={12}
                maxLength={128}
              />
            </div>

            <div className="space-y-2">
              <Label>Assign Roles *</Label>
              <div className="space-y-2 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
                {roles.map((role) => (
                  <label
                    key={role.id}
                    className="flex items-start gap-2.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={createRoleNames.includes(role.name)}
                      onChange={() =>
                        toggleRoleInList(
                          role.name,
                          createRoleNames,
                          setCreateRoleNames,
                        )
                      }
                      className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B]"
                    />
                    <span>
                      <span className="font-mono text-xs font-semibold text-[#1A2423]">
                        {role.name}
                      </span>
                      {role.description ? (
                        <span className="block text-xs text-[#4A5D5B]">
                          {role.description}
                        </span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-[#1A2423]">
              <input
                type="checkbox"
                checked={createIsActive}
                onChange={(e) => setCreateIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B]"
              />
              <span>Account active immediately</span>
            </label>

            <div className="flex justify-end gap-2 border-t border-[#F1F5F9] pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={creating}
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                <span>{creating ? 'Creating...' : 'Create User'}</span>
              </Button>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Edit User Modal */}
      {editingUser ? (
        <ModalDialog
          title={`Edit ${editingUser.email}`}
          onClose={() => !savingEdit && setEditingUser(null)}
        >
          <form
            onSubmit={(e) => void handleEditSubmit(e)}
            className="space-y-4"
          >
            {editError ? <Alert variant="destructive">{editError}</Alert> : null}

            <div className="space-y-1.5">
              <Label htmlFor="edit-user-name">Full Name *</Label>
              <Input
                id="edit-user-name"
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                required
                minLength={2}
                maxLength={150}
              />
            </div>

            <label className="flex items-center gap-2 text-sm text-[#1A2423]">
              <input
                type="checkbox"
                checked={editIsActive}
                disabled={editingUser.id === currentUser?.id}
                onChange={(e) => setEditIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B]"
              />
              <span>
                Account Active
                {editingUser.id === currentUser?.id
                  ? ' (cannot deactivate your own account)'
                  : ''}
              </span>
            </label>

            {isCurrentlyLocked(editingUser) ||
            editingUser.failedLoginAttempts > 0 ? (
              <label className="flex items-center gap-2 text-sm text-[#92400E]">
                <input
                  type="checkbox"
                  checked={editUnlock}
                  onChange={(e) => setEditUnlock(e.target.checked)}
                  className="h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B]"
                />
                <span>
                  Unlock account &amp; clear {editingUser.failedLoginAttempts}{' '}
                  failed login attempts
                </span>
              </label>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-[#F1F5F9] pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={savingEdit}
                onClick={() => setEditingUser(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </ModalDialog>
      ) : null}

      {/* Assign Roles Modal */}
      {rolesTargetUser ? (
        <ModalDialog
          title={`Assign Roles — ${rolesTargetUser.fullName}`}
          onClose={() => !savingRoles && setRolesTargetUser(null)}
        >
          <form
            onSubmit={(e) => void handleRolesSubmit(e)}
            className="space-y-4"
          >
            {rolesError ? (
              <Alert variant="destructive">{rolesError}</Alert>
            ) : null}

            <p className="text-xs text-[#4A5D5B]">
              Account: <span className="font-medium">{rolesTargetUser.email}</span>
            </p>

            <div className="space-y-2 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] p-3">
              {roles.map((role) => {
                const isSelfSuperAdmin =
                  rolesTargetUser.id === currentUser?.id &&
                  role.name === 'SUPER_ADMIN' &&
                  rolesTargetUser.roles.includes('SUPER_ADMIN');
                return (
                  <label
                    key={role.id}
                    className="flex items-start gap-2.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={selectedRoleNames.includes(role.name)}
                      disabled={isSelfSuperAdmin}
                      onChange={() =>
                        toggleRoleInList(
                          role.name,
                          selectedRoleNames,
                          setSelectedRoleNames,
                        )
                      }
                      className="mt-0.5 h-4 w-4 rounded border-[#D8E3E1] text-[#1E5F5B]"
                    />
                    <span>
                      <span className="font-mono text-xs font-semibold text-[#1A2423]">
                        {role.name}
                      </span>
                      {isSelfSuperAdmin ? (
                        <span className="ml-1.5 text-xs text-[#4A5D5B]">
                          (cannot remove from yourself)
                        </span>
                      ) : null}
                      {role.description ? (
                        <span className="block text-xs text-[#4A5D5B]">
                          {role.description}
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#F1F5F9] pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={savingRoles}
                onClick={() => setRolesTargetUser(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingRoles}>
                {savingRoles ? 'Saving...' : 'Update Roles'}
              </Button>
            </div>
          </form>
        </ModalDialog>
      ) : null}
    </div>
  );
}

function ModalDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2423]/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[#D8E3E1] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#D8E3E1] bg-[#F8FAF9] px-5 py-3.5">
          <h2 className="text-base font-semibold text-[#1A2423]">{title}</h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}
