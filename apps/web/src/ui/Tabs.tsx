import { Tabs as ShadTabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface TabItem<T extends string> {
  id: T;
  label: string;
}

interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}

export function Tabs<T extends string>({ items, value, onChange, label }: TabsProps<T>) {
  return (
    <ShadTabs value={value} onValueChange={(next) => onChange(next as T)}>
      <TabsList aria-label={label} className="h-auto flex-wrap justify-start">
        {items.map((item) => (
          <TabsTrigger key={item.id} value={item.id} className="px-2 sm:px-3.5">
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </ShadTabs>
  );
}
