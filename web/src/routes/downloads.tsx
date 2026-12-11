import { Link } from '@tanstack/react-router'
import { BackButton, Page, PageHeader, SealedLink } from '@/components/page'
import { RecentDownloadsList } from '@/features/downloads/RecentDownloads'

/** The phone's Downloads page (More tab): the member's newest downloads across all their files. */
export default function DownloadsRoute() {
  return (
    <Page fill>
      <PageHeader title="Downloads" back={<BackButton label="Back to More" render={<Link to="/more" />} />} actions={<SealedLink />} />
      <RecentDownloadsList />
    </Page>
  )
}
