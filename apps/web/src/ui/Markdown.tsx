import { Fragment, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { parseMarkdown, type InlineToken } from '../lib/markdown';
import { linkClass } from './links';

function Inline({ tokens }: { tokens: InlineToken[] }) {
  return (
    <>
      {tokens.map((token, index) => {
        switch (token.type) {
          case 'code':
            return (
              <code key={index} className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.85em]">
                {token.text}
              </code>
            );
          case 'bold':
            return <strong key={index}>{token.text}</strong>;
          case 'link':
            return (
              <a
                key={index}
                href={token.href}
                target="_blank"
                rel="noreferrer noopener"
                className={linkClass}
              >
                {token.text}
              </a>
            );
          case 'text':
            return <Fragment key={index}>{token.text}</Fragment>;
        }
      })}
    </>
  );
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className={cn('grid min-w-0 gap-2.5 leading-relaxed', className)}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'paragraph':
            return (
              <p key={index} className="whitespace-pre-line">
                <Inline tokens={block.tokens} />
              </p>
            );
          case 'heading':
            return (
              <p key={index} className="font-semibold">
                <Inline tokens={block.tokens} />
              </p>
            );
          case 'list': {
            const List = block.ordered ? 'ol' : 'ul';
            return (
              <List
                key={index}
                className={cn('grid gap-1 pl-5', block.ordered ? 'list-decimal' : 'list-disc')}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    <Inline tokens={item} />
                  </li>
                ))}
              </List>
            );
          }
          case 'code':
            return (
              <pre
                key={index}
                className="max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed"
                tabIndex={0}
              >
                {block.text}
              </pre>
            );
        }
      })}
    </div>
  );
}
