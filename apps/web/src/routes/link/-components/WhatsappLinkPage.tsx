import type { WhatsappLinkResult } from '@/features/whatsapp/whatsapp-link.functions'
import { m } from '#/paraglide/messages'
import { Card, CardContent } from '@/components/ui/card'

const messages = {
  linked: '✅ Listo, tu cuenta quedó vinculada. Ya podés volver al chat con Norte.',
  invalid: 'Este enlace no es válido. Escribile de nuevo a Norte en el chat para recibir uno nuevo.',
  expired: 'Este enlace venció. Escribile de nuevo a Norte en el chat para recibir uno nuevo.',
  conflict: 'Tu cuenta ya tiene otro chat vinculado.',
} as const

export function WhatsappLinkPage({ result }: { result: WhatsappLinkResult | null }) {
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center sm:p-8">
      <Card className="min-h-dvh w-full justify-center rounded-none bg-card/70 backdrop-blur-md sm:min-h-[500px] sm:w-[70%] sm:rounded-xl">
        <CardContent className="text-center text-lg">{result ? messages[result] : m.chat_link_instructions({}, { locale: 'es' })}</CardContent>
      </Card>
    </main>
  )
}
