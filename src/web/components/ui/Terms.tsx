import { Fragment } from "react";

export type TermRows = readonly (readonly [label: string, value: string])[];

interface TermsProps {
  readonly id?: string;
  readonly rows: TermRows;
}

export function Terms({ id, rows }: TermsProps) {
  return (
    <dl id={id}>
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
