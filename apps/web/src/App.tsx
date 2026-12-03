import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth } from './layout/Guards';
import { Shell } from './layout/Shell';
import { ApplicationDetailPage } from './pages/ApplicationDetail';
import { ApplicationsPage } from './pages/Applications';
import { DashboardPage } from './pages/Dashboard';
import { FindingsPage } from './pages/Findings';
import { LoginPage } from './pages/Login';
import { NotificationsPage } from './pages/Notifications';
import { RunDetailPage } from './pages/RunDetail';
import { RunsPage } from './pages/Runs';
import { SetupPage } from './pages/Setup';
import { SettingsPage } from './pages/Settings';
import { PageHead } from './ui';

function NotFound() {
  return (
    <>
      <PageHead title="Not found" sub="This page does not exist." />
      <Link to="/dashboard" className="text-link underline-offset-4 hover:underline">
        Back to the dashboard
      </Link>
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/setup" element={<SetupPage />} />
      <Route
        element={
          <RequireAuth>
            <Shell />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="findings" element={<FindingsPage />} />
        <Route path="applications" element={<ApplicationsPage />} />
        <Route path="applications/:id" element={<ApplicationDetailPage />} />
        <Route path="runs" element={<RunsPage />} />
        <Route path="runs/:id" element={<RunDetailPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="settings" element={<Navigate to="/settings/sources" replace />} />
        <Route path="settings/:tab" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
