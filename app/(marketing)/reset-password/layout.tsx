import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Choose a New Password | Qeixova",
  description: "Set a new password for your Qeixova account.",
  alternates: { canonical: "/reset-password" },
  robots: { index: false, follow: false },
};

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
