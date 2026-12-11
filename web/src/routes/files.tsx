import { useParams } from '@tanstack/react-router'
import { FilesPage } from '@/features/files/FilesPage'

/** My files (`/`) and a folder (`/f/$folderId`). */
export default function FilesRoute() {
  const { folderId } = useParams({ strict: false }) as { folderId?: string }
  return <FilesPage folderId={folderId ?? ''} />
}
