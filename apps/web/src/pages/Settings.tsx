import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { GithubPanel } from '../forms/GithubPanel';
import { PageHead, Tabs } from '../ui';
import { AccountTab } from './settings/AccountTab';
import { AutofixTab } from './settings/AutofixTab';
import { LlmTab } from './settings/LlmTab';
import { PromptTab } from './settings/PromptTab';
import { ScheduleTab } from './settings/ScheduleTab';
import { SourcesTab } from './settings/SourcesTab';

const TABS = [
  { id: 'sources', label: 'Sources' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'llm', label: 'LLM' },
  { id: 'prompt', label: 'System prompt' },
  { id: 'github', label: 'GitHub' },
  { id: 'autofix', label: 'Auto-fix' },
  { id: 'account', label: 'Account' },
] as const;
type TabId = (typeof TABS)[number]['id'];

function isTab(value: string | undefined): value is TabId {
  return TABS.some((tab) => tab.id === value);
}

export function SettingsPage() {
  const { tab } = useParams();
  const navigate = useNavigate();
  if (!isTab(tab)) return <Navigate to="/settings/sources" replace />;

  return (
    <>
      <PageHead title="Settings" />
      <Tabs
        label="Settings sections"
        items={[...TABS]}
        value={tab}
        onChange={(id) => navigate(`/settings/${id}`)}
      />
      {tab === 'sources' ? <SourcesTab /> : null}
      {tab === 'schedule' ? <ScheduleTab /> : null}
      {tab === 'llm' ? <LlmTab /> : null}
      {tab === 'prompt' ? <PromptTab /> : null}
      {tab === 'github' ? <GithubPanel /> : null}
      {tab === 'autofix' ? <AutofixTab /> : null}
      {tab === 'account' ? <AccountTab /> : null}
    </>
  );
}
