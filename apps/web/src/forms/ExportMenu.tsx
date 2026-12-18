import { Download } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDownload } from '../api/hooks';
import { Button, useToast } from '../ui';

interface ExportMenuProps {
  /** API path of the export, without the format. */
  path: string;
  label?: string;
  small?: boolean;
}

/** Developer mode: download what an agent was given, said and did, for reading or for another tool. */
export function ExportMenu({ path, label = 'Export', small = false }: ExportMenuProps) {
  const download = useDownload();
  const toast = useToast();
  const start = (format: 'md' | 'json'): void => {
    void download
      .mutateAsync(`${path}?format=${format}`)
      .then(() => toast.success('Export downloaded'));
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button small={small} loading={download.isPending}>
          <Download /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => start('md')}>Report (Markdown)</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => start('json')}>Full data (JSON)</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
