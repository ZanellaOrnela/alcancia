import { ActionForm, Submit } from "@/components/forms";
import { PageHeader } from "@/components/ui";
import { HELP } from "@/lib/bot/handle";
import { aiModule, whatsappModule } from "@/lib/env";
import { recentMessages } from "@/lib/repo/messages";
import { appContext } from "@/lib/server";
import { sendChat } from "../actions";

const EJEMPLOS = ["gasté 3500 en el super", "cobré 850k de sueldo", "resumen", "cuotas"];

export default async function Chat() {
  const { db } = await appContext();
  const messages = await recentMessages(db, 80);
  const wa = whatsappModule().status === "on";
  const ai = aiModule().status === "on";
  return (
    <div className="entrar grid gap-12 lg:grid-cols-[1fr_18rem]">
      <div>
        <PageHeader title="Chat" kicker={wa ? "Lo mismo que por WhatsApp" : "WhatsApp todavía no está conectado"} />
        <section aria-label="Conversación" className="hoja flex min-h-[62dvh] flex-col">
          <div className="flex flex-1 flex-col-reverse overflow-y-auto px-5 py-6 md:px-8">
            <ol className="flex flex-col gap-3">
              {messages.length === 0 && <Bubble side="out" body={HELP} />}
              {messages.map((m) => (
                <Bubble key={m.id} side={m.direction} body={m.body} channel={m.channel} />
              ))}
            </ol>
          </div>
          <ActionForm action={sendChat} className="flex gap-2 border-t border-linea p-3 md:p-4">
            <label htmlFor="message" className="sr-only">Mensaje</label>
            <input id="message" name="message" className="campo border-0 bg-transparent focus:shadow-none" placeholder="Escribí como le hablarías a una amiga" autoComplete="off" maxLength={500} required autoFocus />
            <Submit>Enviar</Submit>
          </ActionForm>
        </section>
      </div>
      <aside className="text-sm lg:pt-24">
        <p className="rotulo">Para probar</p>
        <ul className="mt-3 space-y-2">
          {EJEMPLOS.map((e) => (
            <li key={e} className="text-tinta-2">“{e}”</li>
          ))}
        </ul>
        <p className="mt-6 leading-relaxed text-gris">
          Entiende “lucas”, “k” y “palos”, fechas como “ayer” o “el 15”, y cuotas. {ai ? "Si algo no le cierra, le pregunta a Claude." : "Escribí “ayuda” para ver todo."}
        </p>
      </aside>
    </div>
  );
}

function Bubble({ side, body, channel }: { side: "in" | "out"; body: string; channel?: string }) {
  return (
    <li className={`max-w-[85%] whitespace-pre-wrap text-[0.95rem] leading-relaxed ${side === "in" ? "self-end rounded-[14px_14px_3px_14px] bg-tinta px-4 py-2.5 text-crema" : "self-start border-l-2 border-coral pl-4"}`}>
      {body}
      {channel === "whatsapp" && <span className="ml-2 align-middle text-[10px] opacity-60">por WhatsApp</span>}
    </li>
  );
}
