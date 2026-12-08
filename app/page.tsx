import { LyvraApp } from "@/components/lyvra-app";
import { redirect } from "next/navigation";
import { hubOnly, hubWorkspace, storedHubSession } from "@/lib/hub-entry";

export default async function Home() {
  if (await storedHubSession()) redirect("/painel");
  if (await hubOnly()) redirect(hubWorkspace);
  return <LyvraApp />;
}
