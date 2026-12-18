import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Human-Powered Digital Growth | Qeixova",
  description: "Launch community-powered campaigns, reach real audiences, and earn QLT rewards through verified participation on Qeixova.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Human-Powered Digital Growth | Qeixova",
    description: "Connect businesses and creators with verified growth partners for real community-powered reach.",
    url: "/",
    siteName: "Qeixova",
    type: "website",
  },
};

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
