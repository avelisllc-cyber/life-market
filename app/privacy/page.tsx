import LegalLayout from '../legal/layout';
import PrivacyPage, { metadata } from '../legal/privacy/page';

export { metadata };

export default function Page() {
  return <LegalLayout><PrivacyPage /></LegalLayout>;
}
