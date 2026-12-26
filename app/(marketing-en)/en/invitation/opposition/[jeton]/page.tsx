import { PageOppositionInvitation, metadonneesOpposition } from '@/components/pages/PageInvitation'

export const metadata = metadonneesOpposition('en')

export default function Page({ params }: { params: Promise<{ jeton: string }> }) {
  return <PageOppositionInvitation langue="en" params={params} />
}
