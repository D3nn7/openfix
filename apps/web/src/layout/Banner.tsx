import { Typewriter } from '../ui';

const LOGO = ['█▀█ █▀█ █▀▀ █▄ █ █▀▀ █ ▀▄▀', '█▄█ █▀▀ ██▄ █ ▀█ █▀  █ █ █'].join('\n');

export function Banner({
  tagline = 'Autonomous fixes for your deployments',
}: {
  tagline?: string;
}) {
  return (
    <div className="grid gap-2">
      <pre
        aria-label="OpenFix"
        className="font-mono text-[15px] leading-[1.1] font-bold tracking-tight text-brand select-none"
      >
        {LOGO}
      </pre>
      <p className="font-serif text-lg text-muted-foreground">
        <Typewriter text={tagline} speedMs={22} />
      </p>
    </div>
  );
}
