import * as React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/context/auth-context';

interface RequirePermissionProps {
  anyOf: readonly string[];
  children: React.ReactNode;
}

export function RequirePermission({
  anyOf,
  children,
}: RequirePermissionProps) {
  const { hasAnyPermission } = useAuth();

  if (!hasAnyPermission(anyOf)) {
    return (
      <Card>
        <CardHeader className="flex flex-row items-center gap-2.5">
          <ShieldAlert className="h-5 w-5 text-[#991B1B]" aria-hidden="true" />
          <CardTitle>Access Restricted</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-[#4A5D5B]">
            Your assigned role does not include permission to open this module.
            Contact a Super Administrator if access is required.
          </p>
        </CardContent>
      </Card>
    );
  }

  return <>{children}</>;
}
