import * as React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RequirePermission } from '@/components/auth/RequirePermission';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { AuthProvider, useAuth } from '@/context/auth-context';

const CHUNK_RELOAD_KEY = 'bsf_admin_chunk_reload_attempted';

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-[240px] items-center justify-center p-6 text-sm text-[#4A5D5B]"
      role="status"
      aria-live="polite"
    >
      Loading page...
    </div>
  );
}

function FinanceLandingRoute() {
  const { hasPermission } = useAuth();
  if (hasPermission('finance:read')) {
    return <PatientFinancePage />;
  }
  if (hasPermission('finance:statements:read')) {
    return <Navigate to="/finance/statements" replace />;
  }
  if (hasPermission('finance:email:read')) {
    return <Navigate to="/finance/campaigns" replace />;
  }
  if (hasPermission('finance:settings:manage')) {
    return <Navigate to="/finance/settings" replace />;
  }
  return (
    <RequirePermission anyOf={['finance:read']}>
      <PatientFinancePage />
    </RequirePermission>
  );
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
}

class ChunkErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ChunkErrorBoundaryState
> {
  state: ChunkErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChunkErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    const isChunkError =
      /failed to fetch dynamically imported module|loading chunk|importing a module script failed/i.test(
        error.message,
      );
    if (!isChunkError) return;
    try {
      if (sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1') return;
      sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
      window.location.reload();
    } catch {
      // Fall through to manual reload button below.
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm font-medium text-[#1A2423]">
            This page could not be loaded (a new version of the portal may have been deployed).
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-md bg-[#1E5F5B] px-4 py-2 text-sm font-medium text-white hover:bg-[#164845]"
          >
            Reload Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const LoginPage = React.lazy(() =>
  import('@/pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const ForgotPasswordPage = React.lazy(() =>
  import('@/pages/auth/ForgotPasswordPage').then((m) => ({
    default: m.ForgotPasswordPage,
  })),
);
const ResetPasswordPage = React.lazy(() =>
  import('@/pages/auth/ResetPasswordPage').then((m) => ({
    default: m.ResetPasswordPage,
  })),
);
const DashboardPage = React.lazy(() =>
  import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const AdmissionArchivesPage = React.lazy(() =>
  import('@/pages/admissions/AdmissionArchivesPage').then((m) => ({
    default: m.AdmissionArchivesPage,
  })),
);
const AdmissionEpisodesPage = React.lazy(() =>
  import('@/pages/admissions/AdmissionEpisodesPage').then((m) => ({
    default: m.AdmissionEpisodesPage,
  })),
);
const ArchiveOperationsHistoryPage = React.lazy(() =>
  import('@/pages/admissions/ArchiveOperationsHistoryPage').then((m) => ({
    default: m.ArchiveOperationsHistoryPage,
  })),
);
const AdmissionsPage = React.lazy(() =>
  import('@/pages/admissions/AdmissionsPage').then((m) => ({
    default: m.AdmissionsPage,
  })),
);
const AnnouncementsAdminPage = React.lazy(() =>
  import('@/pages/announcements/AnnouncementsAdminPage').then((m) => ({
    default: m.AnnouncementsAdminPage,
  })),
);
const AuditLogsPage = React.lazy(() =>
  import('@/pages/audit-logs/AuditLogsPage').then((m) => ({
    default: m.AuditLogsPage,
  })),
);
const BlogAdminPage = React.lazy(() =>
  import('@/pages/blog/BlogAdminPage').then((m) => ({
    default: m.BlogAdminPage,
  })),
);
const EnquiriesListPage = React.lazy(() =>
  import('@/pages/enquiries/EnquiriesListPage').then((m) => ({
    default: m.EnquiriesListPage,
  })),
);
const EnquiryDetailPage = React.lazy(() =>
  import('@/pages/enquiries/EnquiryDetailPage').then((m) => ({
    default: m.EnquiryDetailPage,
  })),
);
const FaqsAdminPage = React.lazy(() =>
  import('@/pages/faqs/FaqsAdminPage').then((m) => ({
    default: m.FaqsAdminPage,
  })),
);
const EmailCampaignsPage = React.lazy(() =>
  import('@/pages/finance/EmailCampaignsPage').then((m) => ({
    default: m.EmailCampaignsPage,
  })),
);
const EmailDeliveryLogsPage = React.lazy(() =>
  import('@/pages/finance/EmailDeliveryLogsPage').then((m) => ({
    default: m.EmailDeliveryLogsPage,
  })),
);
const FinanceStatementsPage = React.lazy(() =>
  import('@/pages/finance/FinanceStatementsPage').then((m) => ({
    default: m.FinanceStatementsPage,
  })),
);
const InvoiceBatchesPage = React.lazy(() =>
  import('@/pages/finance/InvoiceBatchesPage').then((m) => ({
    default: m.InvoiceBatchesPage,
  })),
);
const PatientFinanceOverviewPage = React.lazy(() =>
  import('@/pages/finance/PatientFinanceOverviewPage').then((m) => ({
    default: m.PatientFinanceOverviewPage,
  })),
);
const PatientFinancePage = React.lazy(() =>
  import('@/pages/finance/PatientFinancePage').then((m) => ({
    default: m.PatientFinancePage,
  })),
);
const StatementSettingsPage = React.lazy(() =>
  import('@/pages/finance/StatementSettingsPage').then((m) => ({
    default: m.StatementSettingsPage,
  })),
);
const GalleryAdminPage = React.lazy(() =>
  import('@/pages/gallery/GalleryAdminPage').then((m) => ({
    default: m.GalleryAdminPage,
  })),
);
const MediaLibraryPage = React.lazy(() =>
  import('@/pages/media/MediaLibraryPage').then((m) => ({
    default: m.MediaLibraryPage,
  })),
);
const PagesEditorPage = React.lazy(() =>
  import('@/pages/pages/PagesEditorPage').then((m) => ({
    default: m.PagesEditorPage,
  })),
);
const ServicesAdminPage = React.lazy(() =>
  import('@/pages/services/ServicesAdminPage').then((m) => ({
    default: m.ServicesAdminPage,
  })),
);
const SettingsPage = React.lazy(() =>
  import('@/pages/settings/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
);
const StaffAdminPage = React.lazy(() =>
  import('@/pages/staff/StaffAdminPage').then((m) => ({
    default: m.StaffAdminPage,
  })),
);
const TestimonialsAdminPage = React.lazy(() =>
  import('@/pages/testimonials/TestimonialsAdminPage').then((m) => ({
    default: m.TestimonialsAdminPage,
  })),
);
const UsersPage = React.lazy(() =>
  import('@/pages/users/UsersPage').then((m) => ({ default: m.UsersPage })),
);

function withLazyRoute(node: React.ReactNode) {
  return (
    <ChunkErrorBoundary>
      <React.Suspense fallback={<RouteLoadingFallback />}>
        {node}
      </React.Suspense>
    </ChunkErrorBoundary>
  );
}

export function App() {
  return (
    <BrowserRouter basename="/admin">
      <AuthProvider>
        <Routes>
          <Route path="/login" element={withLazyRoute(<LoginPage />)} />
          <Route
            path="/forgot-password"
            element={withLazyRoute(<ForgotPasswordPage />)}
          />
          <Route
            path="/reset-password"
            element={withLazyRoute(<ResetPasswordPage />)}
          />

          <Route element={<AdminLayout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route
              path="/dashboard"
              element={withLazyRoute(
                <RequirePermission anyOf={['dashboard:read']}>
                  <DashboardPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/enquiries"
              element={withLazyRoute(
                <RequirePermission anyOf={['enquiry:read']}>
                  <EnquiriesListPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/enquiries/:id"
              element={withLazyRoute(
                <RequirePermission anyOf={['enquiry:read']}>
                  <EnquiryDetailPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions"
              element={withLazyRoute(
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions/search"
              element={withLazyRoute(
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions/new"
              element={withLazyRoute(
                <RequirePermission anyOf={['admission:write']}>
                  <AdmissionsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions/episodes"
              element={withLazyRoute(
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionEpisodesPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions/archives"
              element={withLazyRoute(
                <RequirePermission anyOf={['admission:archive:read']}>
                  <AdmissionArchivesPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions/archive-history"
              element={withLazyRoute(
                <RequirePermission anyOf={['admission:archive:read']}>
                  <ArchiveOperationsHistoryPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions/:patientName"
              element={withLazyRoute(
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/admissions/:patientName/finance"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:read']}>
                  <PatientFinancePage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance"
              element={withLazyRoute(<FinanceLandingRoute />)}
            />
            <Route
              path="/finance/search"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:read']}>
                  <PatientFinancePage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance/new"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:write']}>
                  <PatientFinancePage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance/overview"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:read']}>
                  <PatientFinanceOverviewPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance/statements"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:statements:read']}>
                  <FinanceStatementsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance/batches"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:statements:read']}>
                  <InvoiceBatchesPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance/campaigns"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:email:read']}>
                  <EmailCampaignsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance/delivery-logs"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:email:read']}>
                  <EmailDeliveryLogsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/finance/settings"
              element={withLazyRoute(
                <RequirePermission anyOf={['finance:settings:manage']}>
                  <StatementSettingsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/pages/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft']}>
                  <PagesEditorPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/services/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft']}>
                  <ServicesAdminPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/staff/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['staff:manage']}>
                  <StaffAdminPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/gallery/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft']}>
                  <GalleryAdminPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/testimonials/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft']}>
                  <TestimonialsAdminPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/announcements/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft']}>
                  <AnnouncementsAdminPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/blog/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft']}>
                  <BlogAdminPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/faqs/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft']}>
                  <FaqsAdminPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/media/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['content:read_draft', 'media:upload']}>
                  <MediaLibraryPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/settings/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['settings:manage']}>
                  <SettingsPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/users/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['users:manage', 'roles:manage']}>
                  <UsersPage />
                </RequirePermission>,
              )}
            />
            <Route
              path="/audit-logs/*"
              element={withLazyRoute(
                <RequirePermission anyOf={['audit:read']}>
                  <AuditLogsPage />
                </RequirePermission>,
              )}
            />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
