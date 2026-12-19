import LegalLayout from '../legal/layout';
import ProCompliancePage, { metadata } from '../legal/pro-compliance/page';

export { metadata };

export default function Page() {
  return <LegalLayout><ProCompliancePage /></LegalLayout>;
}
