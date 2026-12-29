import { redirect } from "next/navigation";
import { getBusinessSession } from "@/lib/businessAuth";
import { getSession } from "@/lib/auth";

/** App launcher route: resume a valid account, otherwise show sign in. */
export const dynamic = "force-dynamic";

export default async function AppStartPage() {
  const businessSession = await getBusinessSession();
  if (businessSession) redirect("/business/dashboard");

  const contributorSession = await getSession();
  if (contributorSession) redirect("/creator");

  redirect("/login");
}
