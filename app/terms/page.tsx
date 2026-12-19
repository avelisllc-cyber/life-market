import LegalLayout from '../legal/layout';
import TermsPage, { metadata } from '../legal/terms/page';

export { metadata };

export default function Page() {
  return <LegalLayout><TermsPage /></LegalLayout>;
}
