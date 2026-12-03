import { ChevronDown } from 'lucide-react';
import {
  createContext,
  useContext,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import {
  Field as ShadField,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input as ShadInput } from '@/components/ui/input';
import { Textarea as ShadTextarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface FieldContextValue {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | null | undefined;
  children: ReactNode;
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : '']
    .filter(Boolean)
    .join(' ');
  return (
    <FieldContext.Provider
      value={{ id, describedBy: describedBy || undefined, invalid: Boolean(error) }}
    >
      <ShadField data-invalid={error ? true : undefined} className="min-w-0 gap-1.5">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {children}
        {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
        {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      </ShadField>
    </FieldContext.Provider>
  );
}

function useFieldProps(): { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean } {
  const field = useContext(FieldContext);
  if (!field) return {};
  return {
    id: field.id,
    ...(field.describedBy ? { 'aria-describedby': field.describedBy } : {}),
    ...(field.invalid ? { 'aria-invalid': true } : {}),
  };
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <ShadInput spellCheck={false} autoComplete="off" {...useFieldProps()} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        {...useFieldProps()}
        {...props}
        className={cn(
          'h-9 w-full appearance-none rounded-md border border-input bg-transparent pr-9 pl-3 text-sm shadow-xs outline-none transition-[color,box-shadow] dark:bg-input/30',
          'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
          'disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive',
          className,
        )}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <ShadTextarea
      spellCheck={false}
      {...useFieldProps()}
      {...props}
      className={cn('field-sizing-fixed min-w-0 break-all', props.className)}
    />
  );
}
