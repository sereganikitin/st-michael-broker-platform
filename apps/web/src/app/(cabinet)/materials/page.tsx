import { MaterialsBrowser } from '@/components/materials/MaterialsBrowser';
import { splitMaterialPath } from '@/lib/materials-folder-tree';

export default async function MaterialsPage({ searchParams }: {
  searchParams: Promise<{ folder?: string | string[] }>;
}) {
  const { folder } = await searchParams;
  const parts = splitMaterialPath(typeof folder === 'string' ? folder : '');
  return <MaterialsBrowser surface="cabinet" embedded parts={parts} />;
}
