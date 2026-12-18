import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign In | Qeixova",
  description: "Sign in to your Qeixova account to manage campaigns, missions, and earnings.",
  alternates: { canonical: "/login" },
  robots: { index: false, follow: false },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
