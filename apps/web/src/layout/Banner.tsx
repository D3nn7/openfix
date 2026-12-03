import { Typewriter } from '../ui';

const LOGO = ['█▀█ █▀█ █▀▀ █▄ █ █▀▀ █ ▀▄▀', '█▄█ █▀▀ ██▄ █ ▀█ █▀  █ █ █'].join('\n');

export function Banner({
  tagline = 'Autonomous fixes for your deployments',
}: {
  tagline?: string;
}) {
  return (
    <div className="stack-sm">
      <pre className="banner" aria-label="OpenFix">
        {LOGO}
      </pre>
      <p className="dim">
        <Typewriter text={tagline} speedMs={22} />
      </p>
    </div>
  );
}
