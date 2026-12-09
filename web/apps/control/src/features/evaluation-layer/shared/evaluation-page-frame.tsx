import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/page-header";

export function EvaluationLayerPageFrame({
  title,
  description,
  action,
  children,
  compact = false,
}: {
  title: string;
  description: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <section className={compact ? "space-y-2" : "space-y-3 max-sm:[&_[data-slot=button]]:min-h-11 max-sm:[&_select]:min-h-11"}>
      <PageHeader
        title={title}
        description={description}
        actions={action}
        compact={compact}
      />
      {children}
    </section>
  );
}
