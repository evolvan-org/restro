import type { Metadata } from 'next';

import CaseFile from '@/containers/LossDetective/CaseFile';

export const metadata: Metadata = {
  title: 'Case File | Loss Detective',
  description: 'Case dossier, evidence chain, actions, notes and PDF export.',
};

export default async function LossCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CaseFile caseId={id} />;
}
