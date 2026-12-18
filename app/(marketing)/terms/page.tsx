import type { Metadata } from "next";
import LegalDocumentPage from "@/components/LegalDocumentPage";
import { legalDocuments } from "@/lib/legalContent";

export const metadata: Metadata = {
  title: "Terms of Service | Qeixova",
  description: "Read the terms that govern the use of Qeixova accounts, campaigns, missions, and platform services.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return <LegalDocumentPage document={legalDocuments.terms} />;
}
