import type { ReactNode } from "react";

interface SuccessStateProps {
  title: string;
  message?: string;
  children?: ReactNode;
}

export function SuccessState({
  title,
  message,
  children
}: SuccessStateProps) {
  return (
    <section className="state-panel state-panel-success" role="status" aria-live="polite">
      <div>
        <h2>{title}</h2>
        {message ? <p>{message}</p> : null}
        {children}
      </div>
    </section>
  );
}
