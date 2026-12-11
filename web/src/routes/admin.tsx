import { Link } from '@tanstack/react-router'
import { BackButton } from '@/components/page'
import AdminPage from '@/features/admin/AdminPage'

/** Admin (admin only; the router redirects everyone else). The page lives in src/features/admin; on a phone its back button leads to More. */
export default function AdminRoute() {
  return <AdminPage back={<BackButton label="Back to More" render={<Link to="/more" />} />} />
}
