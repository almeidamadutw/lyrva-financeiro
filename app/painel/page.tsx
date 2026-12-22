import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LyvraApp } from "@/components/lyvra-app";
import { embeddedSessionCookie, readHubSession } from "@/lib/hub-entry";
import { hubApp } from "@/lib/hub-support";

export default async function Panel() {
  const destination = (await headers()).get("sec-fetch-dest");
  if (destination === "document") redirect(hubApp);
  const session = await readHubSession();
  if (session?.name !== embeddedSessionCookie) {
    redirect(destination === "iframe" ? "/hub/indisponivel" : hubApp);
  }
  return <LyvraApp hubManaged />;
}
