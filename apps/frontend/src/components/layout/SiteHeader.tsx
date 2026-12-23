"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Menu, Phone, X } from "lucide-react";
import { BrandLogoMark } from "@/components/layout/BrandLogoMark";
import { cn } from "@/lib/utils";
import type { PublicSiteIdentity } from "@/types/settings";

interface NavItem {
  label: string;
  href: string;
}

const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
  { label: "Home", href: "/" },
  { label: "About", href: "/about" },
  { label: "Services", href: "/services" },
  { label: "Admission Process", href: "/process" },
  { label: "Our Team", href: "/team" },
  { label: "Gallery", href: "/gallery" },
  { label: "Contact", href: "/contact" },
];

interface SiteHeaderProps {
  siteIdentity: PublicSiteIdentity;
  primaryPhone: string | null;
  locationLabel?: string;
}

function isNavItemActive(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteHeader({
  siteIdentity,
  primaryPhone,
  locationLabel = "Bolpur, Birbhum",
}: SiteHeaderProps) {
  const pathname = usePathname();
  const [openForPathname, setOpenForPathname] = React.useState<string | null>(
    null,
  );
  const mobileOpen = openForPathname === pathname;

  const menuButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = React.useRef(false);

  React.useEffect(() => {
    if (!mobileOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        menuButtonRef.current?.focus();
      }
      return undefined;
    }

    wasOpenRef.current = true;
    closeButtonRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenForPathname(null);
      }
    };

    const desktopMedia = window.matchMedia("(min-width: 1024px)");
    const handleViewportChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setOpenForPathname(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    desktopMedia.addEventListener("change", handleViewportChange);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      desktopMedia.removeEventListener("change", handleViewportChange);
    };
  }, [mobileOpen]);

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[#D8E3E1]/85 bg-white/88 shadow-[0_1px_12px_-2px_rgba(20,69,66,0.06)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-6 xl:px-8">
          {/* Brand Identity */}
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2.5 rounded-lg py-1 pr-2 transition-colors hover:opacity-90 sm:gap-3 lg:shrink-0"
          >
            <BrandLogoMark siteIdentity={siteIdentity} />

            <div className="min-w-0">
              <span className="block font-[family-name:var(--font-plus-jakarta)] text-[15px] font-bold leading-tight tracking-tight text-[#1A2423] max-[380px]:truncate sm:whitespace-nowrap sm:text-base xl:text-lg">
                {siteIdentity.name}
              </span>
              <span className="block truncate text-[11px] font-medium text-[#4A5D5B] sm:text-xs">
                Estd. {siteIdentity.establishedYear} &middot; {locationLabel}
              </span>
            </div>
          </Link>

          {/* Desktop Navigation */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-1 lg:flex xl:gap-2"
          >
            {PRIMARY_NAV_ITEMS.map((item) => {
              const active = isNavItemActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "whitespace-nowrap rounded-lg px-2.5 py-2 text-base font-medium tracking-[-0.01em] transition-colors lg:px-3 xl:px-3.5 xl:text-[17px]",
                    active
                      ? "bg-[#EEF4F3] font-semibold text-[#144542]"
                      : "text-[#4A5D5B] hover:bg-[#EEF4F3]/70 hover:text-[#1A2423]",
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {/* Desktop CTA & Mobile Menu Toggle */}
          <div className="flex shrink-0 items-center gap-2">
            {primaryPhone ? (
              <a
                href={`tel:${primaryPhone.replace(/[^\d+]/g, "")}`}
                className="hidden items-center gap-1.5 rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-3 py-2 text-xs font-semibold text-[#144542] transition-colors hover:bg-[#EEF4F3] 2xl:inline-flex"
              >
                <Phone className="h-3.5 w-3.5 text-[#1E5F5B]" aria-hidden="true" />
                <span>{primaryPhone}</span>
              </a>
            ) : null}

            <Link
              href="/enquire"
              className="hidden min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-4 py-2 text-[15px] font-semibold text-white transition-colors hover:bg-[#2A7B76] sm:inline-flex"
            >
              <span>Enquire Now</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setOpenForPathname(pathname)}
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-drawer"
              aria-label="Open navigation menu"
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] text-[#1A2423] transition-colors hover:bg-[#EEF4F3] lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Rendered outside <header> because header backdrop-blur-sm creates a fixed containing block */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile site navigation"
        >
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-[#1A2423]/45 backdrop-blur-[1px]"
            onClick={() => setOpenForPathname(null)}
            aria-hidden="true"
          />

          {/* Drawer Panel */}
          <div
            id="mobile-nav-drawer"
            className="fixed inset-y-0 right-0 flex w-full max-w-xs flex-col border-l border-[#D8E3E1] bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#D8E3E1] bg-[#F8FAF9] px-5 py-4">
              <span className="font-[family-name:var(--font-plus-jakarta)] text-base font-bold text-[#1A2423]">
                Navigation
              </span>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => setOpenForPathname(null)}
                aria-label="Close navigation menu"
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#D8E3E1] bg-white text-[#1A2423] transition-colors hover:bg-[#EEF4F3]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <nav
              aria-label="Mobile navigation links"
              className="flex-1 space-y-1 overflow-y-auto px-4 py-4"
            >
              {PRIMARY_NAV_ITEMS.map((item) => {
                const active = isNavItemActive(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpenForPathname(null)}
                    className={cn(
                      "flex min-h-11 items-center rounded-lg px-3.5 py-2.5 text-base font-medium transition-colors",
                      active
                        ? "bg-[#EEF4F3] font-semibold text-[#144542]"
                        : "text-[#1A2423] hover:bg-[#F8FAF9]",
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}

              <div className="my-3 border-t border-[#D8E3E1] pt-3">
                <Link
                  href="/announcements"
                  onClick={() => setOpenForPathname(null)}
                  className="flex min-h-11 items-center rounded-lg px-3.5 py-2 text-sm font-medium text-[#4A5D5B] hover:bg-[#F8FAF9] hover:text-[#1A2423]"
                >
                  Announcements
                </Link>
                <Link
                  href="/blog"
                  onClick={() => setOpenForPathname(null)}
                  className="flex min-h-11 items-center rounded-lg px-3.5 py-2 text-sm font-medium text-[#4A5D5B] hover:bg-[#F8FAF9] hover:text-[#1A2423]"
                >
                  Recovery Resources &amp; Blog
                </Link>
                <Link
                  href="/faq"
                  onClick={() => setOpenForPathname(null)}
                  className="flex min-h-11 items-center rounded-lg px-3.5 py-2 text-sm font-medium text-[#4A5D5B] hover:bg-[#F8FAF9] hover:text-[#1A2423]"
                >
                  FAQs
                </Link>
                <Link
                  href="/donate"
                  onClick={() => setOpenForPathname(null)}
                  className="flex min-h-11 items-center rounded-lg px-3.5 py-2 text-sm font-medium text-[#4A5D5B] hover:bg-[#F8FAF9] hover:text-[#1A2423]"
                >
                  Support &amp; Donate
                </Link>
              </div>
            </nav>

            <div className="space-y-2.5 border-t border-[#D8E3E1] bg-[#F8FAF9] p-4">
              {primaryPhone ? (
                <a
                  href={`tel:${primaryPhone.replace(/[^\d+]/g, "")}`}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#1E5F5B] bg-white px-4 py-2 text-sm font-semibold text-[#1E5F5B] transition-colors hover:bg-[#EEF4F3]"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>Call {primaryPhone}</span>
                </a>
              ) : null}
              <Link
                href="/enquire"
                onClick={() => setOpenForPathname(null)}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#1E5F5B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2A7B76]"
              >
                <span>Enquire Confidentially</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
