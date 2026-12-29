import { headers } from "next/headers";
import { redirect } from "next/navigation";
import LandingHome from "./LandingHome";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const userAgent = (await headers()).get("user-agent") ?? "";
  if (/Android/i.test(userAgent) && /;\s*wv\)/i.test(userAgent)) {
    redirect("/app-start");
  }

  return <LandingHome />;
}
