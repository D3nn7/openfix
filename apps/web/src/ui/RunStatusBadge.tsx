import type { RunStatus } from '@openfix/shared';
import {
  CircleSlash,
  CircleX,
  Clock,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  MessageCircleQuestion,
  ShieldQuestion,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { RUN_STATUS_LABEL } from '../lib/format';
import { Spinner } from './Spinner';

interface StatusStyle {
  icon: LucideIcon | null;
  className: string;
}

const MUTED = 'border-border bg-muted text-muted-foreground';
const BUSY = 'border-brand/40 bg-brand/10 text-brand';
const ATTENTION = 'border-warning/40 bg-warning/15 text-warning';

const STYLE: Record<RunStatus, StatusStyle> = {
  queued: { icon: Clock, className: MUTED },
  provisioning: { icon: null, className: BUSY },
  running: { icon: null, className: BUSY },
  finalizing: { icon: null, className: BUSY },
  awaiting_approval: { icon: ShieldQuestion, className: ATTENTION },
  waiting: { icon: MessageCircleQuestion, className: ATTENTION },
  completed: { icon: GitPullRequest, className: 'border-link/40 bg-link/10 text-link' },
  merged: { icon: GitMerge, className: 'border-success/40 bg-success/15 text-success' },
  closed: { icon: GitPullRequestClosed, className: MUTED },
  failed: { icon: CircleX, className: 'border-destructive/40 bg-destructive/15 text-destructive' },
  cancelled: { icon: CircleSlash, className: MUTED },
};

export function RunStatusBadge({ status, className }: { status: RunStatus; className?: string }) {
  const style = STYLE[status];
  const Icon = style.icon;
  return (
    <Badge variant="outline" className={cn('gap-1.5 font-medium', style.className, className)}>
      {Icon ? <Icon aria-hidden="true" /> : <Spinner label="" className="size-3 text-current" />}
      {RUN_STATUS_LABEL[status]}
    </Badge>
  );
}
