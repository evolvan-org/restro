import type { Metadata } from 'next';
import { Suspense } from 'react';

import IngredientDetail from '@/containers/LossDetective/IngredientDetail';

export const metadata: Metadata = {
  title: 'Ingredient Variance | Loss Detective',
  description: 'Stock math waterfall, day by shift heatmap, dish usage and supplier receipts.',
};

export default async function LossIngredientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-6xl px-4 py-10 text-center text-sm text-muted-foreground">
          Loading ingredient breakdown…
        </div>
      }
    >
      <IngredientDetail stockItemId={id} />
    </Suspense>
  );
}
