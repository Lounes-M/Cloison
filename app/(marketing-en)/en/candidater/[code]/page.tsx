import { PageCandidater, metadonneesCandidater } from '@/components/pages/PageCandidater'

type Parametres = {
  params: Promise<{ code: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export function generateMetadata({ params }: Pick<Parametres, 'params'>) {
  return metadonneesCandidater(params, 'en')
}

export default function Page({ params, searchParams }: Parametres) {
  return <PageCandidater langue="en" params={params} searchParams={searchParams} />
}
