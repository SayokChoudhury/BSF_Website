import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  AdminBrandLogo,
  useAdminSiteIdentity,
} from '@/components/layout/AdminBrandLogo';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

export function AuthShell({ title, subtitle, children }: AuthShellProps) {
  const siteIdentity = useAdminSiteIdentity();

  return (
    <div className="min-h-screen bg-[#F8FAF9] px-4 py-8 sm:py-12 flex flex-col items-center justify-center">
      <div className="w-full max-w-md space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <AdminBrandLogo
            logoUrl={siteIdentity.logoUrl}
            name={siteIdentity.name}
            sizeClassName="h-14 w-14 rounded-xl shadow-xs"
            iconClassName="h-7 w-7"
          />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#1A2423]">
              {siteIdentity.name}
            </h1>
            <p className="mt-0.5 text-xs font-semibold tracking-wider text-[#4A5D5B] uppercase">
              Administrative &amp; CMS Portal • Estd.{' '}
              {siteIdentity.establishedYear}
            </p>
          </div>
        </div>

        <Alert variant="info">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-[#1E5F5B]"
            aria-hidden="true"
          />
          <div className="text-xs leading-relaxed text-[#4A5D5B]">
            <span className="font-semibold text-[#1E5F5B] uppercase tracking-wide">
              Authorised Personnel Only:
            </span>{' '}
            Administrative sign-in, session activity, and content actions are
            audited for institutional confidentiality.
          </div>
        </Alert>

        <Card className="relative overflow-hidden shadow-sm">
          <div className="h-1.5 w-full bg-[#1E5F5B]" />
          <div className="p-6 sm:p-7 space-y-5">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-[#1A2423]">{title}</h2>
              <p className="text-sm text-[#4A5D5B]">{subtitle}</p>
            </div>
            {children}
          </div>
        </Card>

        <p className="text-center text-xs text-[#4A5D5B]">
          Bolpur, Birbhum, West Bengal • Session cookies &amp; CSRF protected
        </p>
      </div>
    </div>
  );
}
