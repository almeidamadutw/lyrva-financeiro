import { redirect } from "next/navigation";
import { hubApp } from "@/lib/hub-support";

export default function Login() {
  redirect(hubApp);
}
