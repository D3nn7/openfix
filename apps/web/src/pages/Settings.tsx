import { NavLink, Navigate, useParams } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { GithubPanel } from '../forms/GithubPanel';
import { PageHead } from '../ui';
import { AccountTab } from './settings/AccountTab';
import { AiSection } from './settings/AiSection';
import { AutofixTab } from './settings/AutofixTab';
import { DeveloperSection } from './settings/DeveloperSection';
import { FindingsSection } from './settings/FindingsSection';
import { NotificationsSection } from './settings/NotificationsSection';
import { SkillsSection } from './settings/SkillsSection';
import { SourcesSection } from './settings/SourcesSection';

const SECTIONS = [
  { id: 'sources', label: 'Sources' },
  { id: 'ai', label: 'AI model' },
  { id: 'github', label: 'GitHub' },
  { id: 'findings', label: 'Findings' },
  { id: 'fixing', label: 'Fixing' },
  { id: 'skills', label: 'Skills' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'account', label: 'Account' },
  { id: 'developer', label: 'Developer' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

/** Settings pages of earlier versions. */
const LEGACY: Record<string, SectionId> = {
  schedule: 'sources',
  llm: 'ai',
  prompt: 'ai',
  autofix: 'fixing',
};

function isSection(value: string | undefined): value is SectionId {
  return SECTIONS.some((section) => section.id === value);
}

export function SettingsPage() {
  const { tab } = useParams();
  if (tab && LEGACY[tab]) return <Navigate to={`/settings/${LEGACY[tab]}`} replace />;
  if (!isSection(tab)) return <Navigate to="/settings/sources" replace />;

  return (
    <>
      <PageHead title="Settings" />
      <div className="grid gap-6 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
        <nav aria-label="Settings sections" className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <ul className="flex gap-1 md:grid">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <NavLink
                  to={`/settings/${section.id}`}
                  className={({ isActive }) =>
                    cn(
                      'block rounded-md px-3 py-1.5 text-sm whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      isActive
                        ? 'bg-accent font-medium text-accent-foreground shadow-[inset_2px_0_0_var(--brand)]'
                        : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                    )
                  }
                >
                  {section.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid min-w-0 content-start gap-6">
          {tab === 'sources' ? <SourcesSection /> : null}
          {tab === 'ai' ? <AiSection /> : null}
          {tab === 'github' ? <GithubPanel /> : null}
          {tab === 'findings' ? <FindingsSection /> : null}
          {tab === 'fixing' ? <AutofixTab /> : null}
          {tab === 'skills' ? <SkillsSection /> : null}
          {tab === 'notifications' ? <NotificationsSection /> : null}
          {tab === 'account' ? <AccountTab /> : null}
          {tab === 'developer' ? <DeveloperSection /> : null}
        </div>
      </div>
    </>
  );
}
