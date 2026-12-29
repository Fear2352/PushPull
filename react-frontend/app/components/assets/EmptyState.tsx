import Link from "next/link";
import { ReactNode } from "react";

/**
 * Centered placeholder used when a list is empty (no exercises in library,
 * no starred assets, no drafts in workspace, etc.). The icon is optional
 * and falls back to no icon — callers should provide one for visual rhythm.
 */
export interface EmptyStateAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export function EmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon?: ReactNode;
  title?: string;
  message: string;
  action?: EmptyStateAction;
}) {
  return (
    <div className="empty-state" role="status">
      {icon ? (
        <span className="empty-state-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {title ? <h2 className="empty-state-title">{title}</h2> : null}
      <p className="empty-state-message">{message}</p>
      {action ? (
        action.href ? (
          <Link href={action.href} className="btn-primary">
            {action.label}
          </Link>
        ) : (
          <button
            type="button"
            onClick={action.onClick}
            className="btn-primary"
          >
            {action.label}
          </button>
        )
      ) : null}
    </div>
  );
}
