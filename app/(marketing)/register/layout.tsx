import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Create an Account | Qeixova",
  description: "Join Qeixova as a growth partner or business and take part in community-powered digital growth.",
  alternates: { canonical: "/register" },
  robots: { index: false, follow: false },
};

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
