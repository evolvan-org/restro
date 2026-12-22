import { Card, CardContent } from '@rms/ui/card';
import type { ReactElement } from 'react';

/** Holds a screen's place in the shell until REST-170 builds it. */
export function PlaceholderPage({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}): ReactElement {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[26px] leading-tight font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          This screen isn&apos;t ready yet.
        </CardContent>
      </Card>
    </div>
  );
}
