import { redirect } from "next/navigation";
import { hubSupportUrl } from "@/lib/hub-support";

export default function ActivateAccessPage() {
  redirect(hubSupportUrl("activate"));
}
