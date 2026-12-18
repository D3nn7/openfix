import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { RequireAuth } from './layout/Guards';
import { Shell } from './layout/Shell';
import { ApplicationsPage } from './pages/Applications';
import { DashboardPage } from './pages/Dashboard';
import { FindingsPage } from './pages/Findings';
import { LoginPage } from './pages/Login';
import { RunDetailPage } from './pages/RunDetail';
import { RunsPage } from './pages/Runs';
import { SetupPage } from './pages/Setup';
import { SettingsPage } from './pages/Settings';
import { PageHead } from './ui';

/** The old application page is gone; its findings are the useful part. */
function ApplicationRedirect() {
  const { id = '' } = useParams();
  return <Navigate to={`/findings?resource=${encodeURIComponent(id)}`} replace />;
}

function NotFound() {
  return (
    <>
      <PageHead title="Not found" sub="This page does not exist." />
      <Link to="/overview" className="text-link underline-offset-4 hover:underline">
        Back to the overview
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
        <Route index element={<Navigate to="/overview" replace />} />
        <Route path="overview" element={<DashboardPage />} />
        <Route path="dashboard" element={<Navigate to="/overview" replace />} />
        <Route path="findings" element={<FindingsPage />} />
        <Route path="applications" element={<ApplicationsPage />} />
        <Route path="applications/:id" element={<ApplicationRedirect />} />
        <Route path="runs" element={<RunsPage />} />
        <Route path="runs/:id" element={<RunDetailPage />} />
        <Route path="notifications" element={<Navigate to="/settings/notifications" replace />} />
        <Route path="settings" element={<Navigate to="/settings/sources" replace />} />
        <Route path="settings/:tab" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
