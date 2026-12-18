import type { Metadata } from "next";
import LegalDocumentPage from "@/components/LegalDocumentPage";
import { legalDocuments } from "@/lib/legalContent";

export const metadata: Metadata = {
  title: "Refund Policy | Qeixova",
  description: "Review Qeixova's campaign funding, cancellation, and refund terms.",
  alternates: { canonical: "/refund-policy" },
};

export default function RefundPolicyPage() {
  return <LegalDocumentPage document={legalDocuments.refund} />;
}
