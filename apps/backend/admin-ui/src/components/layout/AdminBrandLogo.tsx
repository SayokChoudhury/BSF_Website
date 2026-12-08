import * as React from 'react';
import { HeartHandshake } from 'lucide-react';
import { fetchPublicSettings } from '@/lib/api-client';
import { syncDocumentFavicon } from '@/lib/favicon';
import { cn } from '@/lib/utils';

export interface AdminSiteIdentityState {
  name: string;
  establishedYear: number;
  logoUrl: string | null;
  faviconUrl: string | null;
}

const DEFAULT_ADMIN_SITE_IDENTITY: AdminSiteIdentityState = {
  name: 'Bolpur Shanti Foundation',
  establishedYear: 2018,
  logoUrl: null,
  faviconUrl: null,
};

const SITE_IDENTITY_EVENT = 'bsf:site-identity-updated';

/**
 * Broadcasts saved Identity & Logo changes inside the Admin UI so the sidebar
 * logo, brand title, and browser tab favicon update immediately without a reload.
 */
export function notifySiteIdentityUpdated(
  next: Partial<AdminSiteIdentityState>,
): void {
  if (next.faviconUrl !== undefined) {
    syncDocumentFavicon(next.faviconUrl);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<Partial<AdminSiteIdentityState>>(SITE_IDENTITY_EVENT, {
        detail: next,
      }),
    );
  }
}

export function useAdminSiteIdentity(): AdminSiteIdentityState {
  const [identity, setIdentity] = React.useState<AdminSiteIdentityState>(
    DEFAULT_ADMIN_SITE_IDENTITY,
  );

  React.useEffect(() => {
    let active = true;

    void fetchPublicSettings()
      .then((settings) => {
        if (!active) return;
        const resolved: AdminSiteIdentityState = {
          name: settings.site_identity.name || DEFAULT_ADMIN_SITE_IDENTITY.name,
          establishedYear:
            settings.site_identity.establishedYear ||
            DEFAULT_ADMIN_SITE_IDENTITY.establishedYear,
          logoUrl: settings.site_identity.logoUrl ?? null,
          faviconUrl: settings.site_identity.faviconUrl ?? null,
        };
        setIdentity(resolved);
        syncDocumentFavicon(resolved.faviconUrl);
      })
      .catch(() => {
        // Keep safe defaults if public settings are temporarily unreachable.
      });

    function onUpdated(event: Event) {
      const detail = (event as CustomEvent<Partial<AdminSiteIdentityState>>)
        .detail;
      if (!detail) return;
      setIdentity((prev) => ({
        name: detail.name ?? prev.name,
        establishedYear: detail.establishedYear ?? prev.establishedYear,
        logoUrl: detail.logoUrl !== undefined ? detail.logoUrl : prev.logoUrl,
        faviconUrl:
          detail.faviconUrl !== undefined ? detail.faviconUrl : prev.faviconUrl,
      }));
    }

    window.addEventListener(SITE_IDENTITY_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(SITE_IDENTITY_EVENT, onUpdated);
    };
  }, []);

  return identity;
}

interface AdminBrandLogoProps {
  logoUrl: string | null;
  name: string;
  sizeClassName?: string;
  iconClassName?: string;
}

/**
 * Renders the foundation logo uploaded in Settings (Identity & Logo), or falls
 * back to the HeartHandshake emblem consistent with the public frontend.
 */
export function AdminBrandLogo({
  logoUrl,
  name,
  sizeClassName = 'h-10 w-10 rounded-lg',
  iconClassName = 'h-5 w-5',
}: AdminBrandLogoProps) {
  if (logoUrl) {
    return (
      <div
        className={cn(
          'relative shrink-0 overflow-hidden border border-[#D8E3E1] bg-[#EEF4F3]',
          sizeClassName,
        )}
      >
        <img
          src={logoUrl}
          alt={`${name} logo`}
          className="h-full w-full object-contain p-1"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center bg-[#1E5F5B] text-white',
        sizeClassName,
      )}
    >
      <HeartHandshake className={iconClassName} aria-hidden="true" />
    </div>
  );
}
