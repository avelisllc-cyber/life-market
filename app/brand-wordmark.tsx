import { Fragment } from 'react';

export function BrandWordmark() {
  return (
    <span className="whitespace-nowrap" style={{ textTransform: 'none' }}>
      <span style={{ color: '#0D9458' }}>Life</span>
      <span style={{ color: '#0F172A' }}>Crew</span>
    </span>
  );
}

export function BrandText({ text }: { text: string }) {
  return (
    <span>
      {text.split('LifeCrew').map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <BrandWordmark />}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
