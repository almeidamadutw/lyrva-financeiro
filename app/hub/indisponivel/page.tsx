import { hubWorkspace } from "@/lib/hub-entry";
import { hubSupportUrl } from "@/lib/hub-support";

export default function HubUnavailablePage() {
  return (
    <main className="login-shell grid place-items-center p-5">
      <section className="surface-card grid max-w-md gap-4 rounded-[24px] p-6">
        <h1 className="text-xl font-semibold">Não foi possível abrir o LYVRA</h1>
        <p>Abra o sistema pelo CEO Club Hub. Se o acesso continuar indisponível, fale com o suporte.</p>
        <a href={hubWorkspace}>Voltar ao Hub</a>
        <a href={hubSupportUrl("newTicket")}>Falar com suporte</a>
      </section>
    </main>
  );
}
