import type { ReactNode } from "react";

/** Status words with a tone. The word carries the meaning; colour only supports it. */
const TONE: Record<string, string> = {
  PASSED: "ok",
  SUCCEEDED: "ok",
  DELIVERED: "ok",
  CHANGES_APPROVED: "ok",
  approved: "ok",
  transformed: "ok",
  parsed: "ok",
  FAILED: "bad",
  CHANGES_REJECTED: "bad",
  rejected: "bad",
  failed: "bad",
  parse_failed: "bad",
  high: "bad",
  PARTIAL: "warn",
  BLOCKED: "warn",
  AWAITING_REVIEW: "warn",
  PLANNED: "warn",
  unsupported: "warn",
  medium: "warn",
  QUEUED: "warn",
  RUNNING: "warn",
  legacy: "legacy",
  new: "new",
};

export const words = (s: string) => {
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function Tag({ s, children }: { s: string; children?: ReactNode }) {
  return <span className={`tag ${TONE[s] ?? ""}`}>{children ?? words(s)}</span>;
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="group skel" role="status" aria-label={label}>
      <i />
      <i />
      <i />
    </div>
  );
}

export function Failed({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="notice bad row spread" role="alert">
      <span>{message}</span>
      {retry && (
        <button className="quiet" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Head({
  crumb,
  title,
  meta,
  aside,
}: {
  crumb?: ReactNode;
  title: string;
  meta?: ReactNode[];
  aside?: ReactNode;
}) {
  return (
    <header className="head">
      {crumb && <div className="crumb">{crumb}</div>}
      <div className="row spread">
        <h1>{title}</h1>
        {aside}
      </div>
      {meta && meta.length > 0 && (
        <div className="meta">
          {meta.map((m, i) => (
            <span key={i}>{m}</span>
          ))}
        </div>
      )}
    </header>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} role="tab" aria-selected={value === v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export const Chevron = () => (
  <svg className="chev" width="8" height="13" viewBox="0 0 8 13" aria-hidden="true">
    <path
      d="M1.5 1.5 6.5 6.5 1.5 11.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
