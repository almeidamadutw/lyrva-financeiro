import { redirect } from "next/navigation";
import { formerSupportUrl, hubApp } from "@/lib/hub-support";

export default async function Home({ searchParams }: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  // Do not carry over patient searches, codes or other legacy parameters.
  const { view } = await searchParams;
  const root = new URL("/", hubApp);
  if (typeof view === "string") root.searchParams.set("view", view);
  redirect(formerSupportUrl(root) ?? hubApp);
}
