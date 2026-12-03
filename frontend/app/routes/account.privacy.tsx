import { LegalDocumentPage } from "~/components/account";
import { content_en } from "~/constants/content_en";

export default function AccountPrivacyPage() {
  return <LegalDocumentPage content={content_en.pages.accountPrivacy} />;
}
