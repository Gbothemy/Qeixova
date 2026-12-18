import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Administrator Sign In | Qeixova",
  description: "Secure administrator access to the Qeixova platform.",
  alternates: { canonical: "/admin-login" },
  robots: { index: false, follow: false },
};

export default function AdminLoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
