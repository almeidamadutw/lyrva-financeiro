import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LyvraApp } from "@/components/lyvra-app";
import { hubWorkspace, storedHubSession } from "@/lib/hub-entry";

export default async function Panel() {
  if (!await storedHubSession()) {
    const framed = (await headers()).get("sec-fetch-dest") === "iframe";
    redirect(framed ? "/hub/indisponivel" : hubWorkspace);
  }
  return <LyvraApp hubManaged />;
}
