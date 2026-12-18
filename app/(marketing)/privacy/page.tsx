import type { Metadata } from "next";
import LegalDocumentPage from "@/components/LegalDocumentPage";
import { legalDocuments } from "@/lib/legalContent";

export const metadata: Metadata = {
  title: "Privacy Policy | Qeixova",
  description: "Learn how Qeixova collects, uses, stores, and protects account and campaign information.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return <LegalDocumentPage document={legalDocuments.privacy} />;
}
