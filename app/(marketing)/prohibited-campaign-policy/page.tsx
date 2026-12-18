import type { Metadata } from "next";
import LegalDocumentPage from "@/components/LegalDocumentPage";
import { legalDocuments } from "@/lib/legalContent";

export const metadata: Metadata = {
  title: "Prohibited Campaign Policy | Qeixova",
  description: "See the content and campaign activities that are not allowed on Qeixova.",
  alternates: { canonical: "/prohibited-campaign-policy" },
};

export default function ProhibitedCampaignPolicyPage() {
  return <LegalDocumentPage document={legalDocuments.prohibited} />;
}
