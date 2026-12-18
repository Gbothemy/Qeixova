import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Reset Your Password | Qeixova",
  description: "Request a secure password reset for your Qeixova account.",
  alternates: { canonical: "/forgot-password" },
  robots: { index: false, follow: false },
};

export default function ForgotPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
