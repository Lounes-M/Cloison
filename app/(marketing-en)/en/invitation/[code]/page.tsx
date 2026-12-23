import { PageInvitation, metadonneesInvitation } from '@/components/pages/PageInvitation'

export const metadata = metadonneesInvitation('en')

export default function Page({ params }: { params: Promise<{ code: string }> }) {
  return <PageInvitation langue="en" params={params} />
}
