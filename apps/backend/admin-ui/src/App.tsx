import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RequirePermission } from '@/components/auth/RequirePermission';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { AuthProvider } from '@/context/auth-context';
import { DashboardPage } from '@/pages/DashboardPage';
import { AdmissionArchivesPage } from '@/pages/admissions/AdmissionArchivesPage';
import { AdmissionEpisodesPage } from '@/pages/admissions/AdmissionEpisodesPage';
import { ArchiveOperationsHistoryPage } from '@/pages/admissions/ArchiveOperationsHistoryPage';
import { AdmissionsPage } from '@/pages/admissions/AdmissionsPage';
import { AnnouncementsAdminPage } from '@/pages/announcements/AnnouncementsAdminPage';
import { AuditLogsPage } from '@/pages/audit-logs/AuditLogsPage';
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage';
import { BlogAdminPage } from '@/pages/blog/BlogAdminPage';
import { EnquiriesListPage } from '@/pages/enquiries/EnquiriesListPage';
import { EnquiryDetailPage } from '@/pages/enquiries/EnquiryDetailPage';
import { FaqsAdminPage } from '@/pages/faqs/FaqsAdminPage';
import { EmailCampaignsPage } from '@/pages/finance/EmailCampaignsPage';
import { EmailDeliveryLogsPage } from '@/pages/finance/EmailDeliveryLogsPage';
import { FinanceStatementsPage } from '@/pages/finance/FinanceStatementsPage';
import { InvoiceBatchesPage } from '@/pages/finance/InvoiceBatchesPage';
import { PatientFinanceOverviewPage } from '@/pages/finance/PatientFinanceOverviewPage';
import { PatientFinancePage } from '@/pages/finance/PatientFinancePage';
import { StatementSettingsPage } from '@/pages/finance/StatementSettingsPage';
import { GalleryAdminPage } from '@/pages/gallery/GalleryAdminPage';
import { MediaLibraryPage } from '@/pages/media/MediaLibraryPage';
import { PagesEditorPage } from '@/pages/pages/PagesEditorPage';
import { ServicesAdminPage } from '@/pages/services/ServicesAdminPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';
import { StaffAdminPage } from '@/pages/staff/StaffAdminPage';
import { TestimonialsAdminPage } from '@/pages/testimonials/TestimonialsAdminPage';
import { UsersPage } from '@/pages/users/UsersPage';

export function App() {
  return (
    <BrowserRouter basename="/admin">
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />

          <Route element={<AdminLayout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route
              path="/dashboard"
              element={
                <RequirePermission anyOf={['dashboard:read']}>
                  <DashboardPage />
                </RequirePermission>
              }
            />
            <Route
              path="/enquiries"
              element={
                <RequirePermission anyOf={['enquiry:read']}>
                  <EnquiriesListPage />
                </RequirePermission>
              }
            />
            <Route
              path="/enquiries/:id"
              element={
                <RequirePermission anyOf={['enquiry:read']}>
                  <EnquiryDetailPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions"
              element={
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions/search"
              element={
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions/new"
              element={
                <RequirePermission anyOf={['admission:write']}>
                  <AdmissionsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions/episodes"
              element={
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionEpisodesPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions/archives"
              element={
                <RequirePermission anyOf={['admission:archive:read']}>
                  <AdmissionArchivesPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions/archive-history"
              element={
                <RequirePermission anyOf={['admission:archive:read']}>
                  <ArchiveOperationsHistoryPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions/:patientName"
              element={
                <RequirePermission anyOf={['admission:read']}>
                  <AdmissionsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/admissions/:patientName/finance"
              element={
                <RequirePermission anyOf={['finance:read']}>
                  <PatientFinancePage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance"
              element={
                <RequirePermission anyOf={['finance:read']}>
                  <PatientFinancePage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/search"
              element={
                <RequirePermission anyOf={['finance:read']}>
                  <PatientFinancePage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/new"
              element={
                <RequirePermission anyOf={['finance:write']}>
                  <PatientFinancePage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/overview"
              element={
                <RequirePermission anyOf={['finance:read']}>
                  <PatientFinanceOverviewPage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/statements"
              element={
                <RequirePermission anyOf={['finance:statements:read']}>
                  <FinanceStatementsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/batches"
              element={
                <RequirePermission anyOf={['finance:statements:read']}>
                  <InvoiceBatchesPage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/campaigns"
              element={
                <RequirePermission anyOf={['finance:email:read']}>
                  <EmailCampaignsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/delivery-logs"
              element={
                <RequirePermission anyOf={['finance:email:read']}>
                  <EmailDeliveryLogsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/finance/settings"
              element={
                <RequirePermission anyOf={['finance:settings:manage']}>
                  <StatementSettingsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/pages/*"
              element={
                <RequirePermission anyOf={['content:read_draft']}>
                  <PagesEditorPage />
                </RequirePermission>
              }
            />
            <Route
              path="/services/*"
              element={
                <RequirePermission anyOf={['content:read_draft']}>
                  <ServicesAdminPage />
                </RequirePermission>
              }
            />
            <Route
              path="/staff/*"
              element={
                <RequirePermission anyOf={['staff:manage']}>
                  <StaffAdminPage />
                </RequirePermission>
              }
            />
            <Route
              path="/gallery/*"
              element={
                <RequirePermission anyOf={['content:read_draft']}>
                  <GalleryAdminPage />
                </RequirePermission>
              }
            />
            <Route
              path="/testimonials/*"
              element={
                <RequirePermission anyOf={['content:read_draft']}>
                  <TestimonialsAdminPage />
                </RequirePermission>
              }
            />
            <Route
              path="/announcements/*"
              element={
                <RequirePermission anyOf={['content:read_draft']}>
                  <AnnouncementsAdminPage />
                </RequirePermission>
              }
            />
            <Route
              path="/blog/*"
              element={
                <RequirePermission anyOf={['content:read_draft']}>
                  <BlogAdminPage />
                </RequirePermission>
              }
            />
            <Route
              path="/faqs/*"
              element={
                <RequirePermission anyOf={['content:read_draft']}>
                  <FaqsAdminPage />
                </RequirePermission>
              }
            />
            <Route
              path="/media/*"
              element={
                <RequirePermission anyOf={['content:read_draft', 'media:upload']}>
                  <MediaLibraryPage />
                </RequirePermission>
              }
            />
            <Route
              path="/settings/*"
              element={
                <RequirePermission anyOf={['settings:manage']}>
                  <SettingsPage />
                </RequirePermission>
              }
            />
            <Route
              path="/users/*"
              element={
                <RequirePermission anyOf={['users:manage', 'roles:manage']}>
                  <UsersPage />
                </RequirePermission>
              }
            />
            <Route
              path="/audit-logs/*"
              element={
                <RequirePermission anyOf={['audit:read']}>
                  <AuditLogsPage />
                </RequirePermission>
              }
            />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
