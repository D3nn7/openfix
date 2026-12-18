import { Typewriter } from '../ui';

const LOGO = ['█▀█ █▀█ █▀▀ █▄ █ █▀▀ █ ▀▄▀', '█▄█ █▀▀ ██▄ █ ▀█ █▀  █ █ █'].join('\n');

export function Banner({
  tagline = 'Autonomous fixes for your deployments',
}: {
  tagline?: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-2">
      <pre
        aria-label="OpenFix"
        className="w-fit font-mono text-[15px] leading-[1.1] font-bold tracking-tight text-link select-none"
      >
        {LOGO}
      </pre>
      <p className="text-base text-muted-foreground">
        <Typewriter text={tagline} speedMs={22} />
      </p>
    </div>
  );
}
