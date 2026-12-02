import { redirect } from "next/navigation";
import { isSetupComplete } from "@/server/modules/auth/service";
import { getCurrentContext } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (!(await isSetupComplete())) redirect("/setup");
  redirect((await getCurrentContext()) ? "/dashboard" : "/login");
}
