import type { BackgroundCheckStatus } from '../../types/lifemarket';

export function isBackgroundCheckStatus(value: unknown): value is BackgroundCheckStatus {
  return value === 'not_documented' || value === 'pending' || value === 'completed';
}

export function backgroundCheckDisclosure(status: BackgroundCheckStatus | null | undefined): string {
  return status === 'completed'
    ? 'Background check status: Completed (status recorded). Does not guarantee future conduct or job outcome.'
    : 'Background check pending — upload your consent or wait for review to start. Verification status is shown as reported.';
}
