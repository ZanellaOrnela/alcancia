import { ActionForm, Submit } from "@/components/forms";
import { PageHeader } from "@/components/ui";
import { HELP } from "@/lib/bot/handle";
import { aiModule, whatsappModule } from "@/lib/env";
import { recentMessages } from "@/lib/repo/messages";
import { appContext } from "@/lib/server";
import { sendChat } from "../actions";

export default async function Chat() {
  const { db } = await appContext();
  const messages = await recentMessages(db, 80);
  const wa = whatsappModule().status === "on";
  const ai = aiModule().status === "on";
  return (
    <>
      <PageHeader
        title="Chat"
        subtitle={`El mismo bot que en WhatsApp${wa ? " (conectado)" : " (WhatsApp todavía no está configurado)"}${ai ? ", con IA para los mensajes difíciles" : ""}.`}
      />
      <section className="card flex min-h-[60dvh] flex-col">
        <div className="flex flex-1 flex-col-reverse gap-2 overflow-y-auto pb-3">
          <div className="flex flex-col gap-2">
            {messages.length === 0 && <Bubble side="out" body={HELP} />}
            {messages.map((m) => (
              <Bubble key={m.id} side={m.direction} body={m.body} channel={m.channel} />
            ))}
          </div>
        </div>
        <ActionForm action={sendChat} className="flex gap-2 border-t border-borde pt-3">
          <input name="message" className="input" placeholder='Ej: "gasté 3500 en el super"' autoComplete="off" maxLength={500} required autoFocus />
          <Submit>Enviar</Submit>
        </ActionForm>
      </section>
    </>
  );
}

function Bubble({ side, body, channel }: { side: "in" | "out"; body: string; channel?: string }) {
  return (
    <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm ${side === "in" ? "self-end bg-tinta text-crema" : "self-start bg-crema"}`}>
      {body}
      {channel === "whatsapp" && <span className="ml-2 text-[10px] opacity-60">WhatsApp</span>}
    </div>
  );
}
