import { PageAccessibilite } from '@/components/pages/PageAccessibilite'
import { metadonnees } from '@/lib/seo/pages'

export const metadata = metadonnees('en', 'accessibilite')

export default function Page() {
  return <PageAccessibilite langue="en" />
}
