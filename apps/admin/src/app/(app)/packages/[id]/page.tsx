import { EditPackage } from '@/containers/Packages/PackageEditor';

export default async function EditPackagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditPackage id={id} />;
}
