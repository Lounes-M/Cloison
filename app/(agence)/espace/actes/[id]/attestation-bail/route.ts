import { telechargerAttestationBail } from '@/lib/signature/lecture'
export const runtime = 'nodejs'
export const maxDuration = 15
export async function GET(_requete: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return telechargerAttestationBail(id)
}
