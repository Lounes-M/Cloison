import { telechargerBail } from '@/lib/signature/lecture'
export const runtime = 'nodejs'
export const maxDuration = 60
export async function GET(
  requete: Request,
  { params }: { params: Promise<{ id: string; bail: string }> },
) {
  const { id, bail } = await params
  return telechargerBail(requete, id, bail, 'agence')
}
