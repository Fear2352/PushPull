import type { ReactNode } from "react";
import { InfoPopover } from "@/components/ui/InfoPopover";

export interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  social?: ReactNode;
}

export function PageHeader({
  title,
  subtitle,
  description,
  actions,
  social,
}: PageHeaderProps) {
  const hasRight = Boolean(actions) || Boolean(social);
  return (
    <header className="page-header">
      <div className="page-header-text">
        <div className="page-header-title-row">
          <h1 className="page-header-title">{title}</h1>
          {description ? (
            <InfoPopover label={`About ${title}`}>{description}</InfoPopover>
          ) : null}
        </div>
        {subtitle ? <p className="page-header-subtitle">{subtitle}</p> : null}
      </div>
      {hasRight ? (
        <div className="page-header-right">
          {social ? (
            <div className="page-header-social btn-row btn-row--inline">
              {social}
            </div>
          ) : null}
          {actions ? (
            <div className="page-header-actions btn-row">{actions}</div>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
