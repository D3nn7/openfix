import type { ReactNode } from 'react';

const FILL = '─'.repeat(320);

interface BoxProps {
  title: string;
  actions?: ReactNode;
  tone?: 'default' | 'accent' | 'error';
  children: ReactNode;
  className?: string;
}

export function Box({ title, actions, tone = 'default', children, className }: BoxProps) {
  const classes = ['box', tone !== 'default' ? `tone-${tone}` : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <section className={classes}>
      <div className="box-edge">
        <span aria-hidden="true">╭─ </span>
        <h2 className={['title', tone === 'accent' ? 'accent' : ''].filter(Boolean).join(' ')}>
          {title}
        </h2>
        <span aria-hidden="true"> </span>
        <span className="fill" aria-hidden="true">
          {FILL}
        </span>
        {actions ? (
          <>
            <span aria-hidden="true"> </span>
            <span className="actions">{actions}</span>
            <span aria-hidden="true"> ─</span>
          </>
        ) : null}
        <span aria-hidden="true">╮</span>
      </div>
      <div className="box-body">{children}</div>
      <div className="box-edge" aria-hidden="true">
        <span>╰</span>
        <span className="fill">{FILL}</span>
        <span>╯</span>
      </div>
    </section>
  );
}
