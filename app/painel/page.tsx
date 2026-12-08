import { redirect } from "next/navigation";
import { LyvraApp } from "@/components/lyvra-app";
import { hubWorkspace, storedHubSession } from "@/lib/hub-entry";

export default async function Panel() {
  if (!await storedHubSession()) redirect(hubWorkspace);
  return <LyvraApp hubManaged />;
}
