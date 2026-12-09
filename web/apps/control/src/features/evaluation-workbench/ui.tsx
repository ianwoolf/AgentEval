import {
  cloneElement,
  isValidElement,
  useId,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EvaluationLayerPageFrame } from "../evaluation-layer/shared/evaluation-page-frame";
import { evaluationRuntime } from './runtime';
export { Button };
export { Input } from "@/components/ui/input";
export { Textarea } from "@/components/ui/textarea";
export {
  EvaluationTable as Table,
  EvaluationMetric as Metric,
  EvaluationSection as Section,
  JsonPreview,
} from "../evaluation-layer/shared/evaluation-ui";
export function Frame({
  title,
  description,
  action,
  children,
  compact = false,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <EvaluationLayerPageFrame
      title={title}
      description={description}
      action={action}
      compact={compact}
    >
      {!evaluationRuntime().standalone&&<div className="flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-2 text-xs text-muted-foreground">
        <FlaskConical className="size-4 shrink-0 text-amber-600" />
        <span>
          {evaluationRuntime().standalone ? <>Datasets, evaluator specifications, environments and evaluation results are saved to the backend.</> : <><strong className="text-foreground">Configuration preview</strong> · Datasets, evaluator specifications, environments and live results are saved to the backend. Demo reports remain simulated.</>}
        </span>
      </div>}
      {children}
    </EvaluationLayerPageFrame>
  );
}
export function Field({
  label,
  displayLabel,
  hint,
  children,
}: {
  label: string;
  displayLabel?: string;
  hint?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <label className="grid gap-2 text-sm">
      {displayLabel && <span aria-hidden="true" className="font-medium">{displayLabel}</span>}
      <span id={id} className={displayLabel ? "sr-only" : "font-medium"}>
        {label}
      </span>
      {isValidElement(children)
        ? cloneElement(
            children as ReactElement<{
              "aria-labelledby"?: string;
              "aria-describedby"?: string;
            }>,
            {
              "aria-labelledby": id,
              ...(hint ? { "aria-describedby": `${id}-hint` } : {}),
            },
          )
        : children}
      {hint && (
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </span>
      )}
    </label>
  );
}
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`h-10 min-w-0 rounded-md border bg-background px-3 text-sm ${props.className ?? ""}`}
    />
  );
}
export function ErrorText({ message }: { message: string }) {
  return message ? (
    <p
      role="alert"
      className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
    >
      {message}
    </p>
  ) : null;
}
export function Pill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "bad";
}) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${tone === "good" ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : tone === "bad" ? "border-red-500/25 bg-red-500/10 text-red-600" : "border-border bg-muted/50 text-muted-foreground"}`}
    >
      {children}
    </span>
  );
}
export function Modal({
  title,
  description,
  onClose,
  children,
  footer,
  onCloseAutoFocus,
  compact = false,
}: {
  title: string;
  description: string;
  onClose(): void;
  children: ReactNode;
  footer?: ReactNode;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>['onCloseAutoFocus'];
  compact?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className={`sm:w-[min(calc(100%-2rem),60rem)] ${footer ? "grid-rows-[auto_minmax(0,1fr)_auto]" : "grid-rows-[auto_minmax(0,1fr)]"}`}>
        <DialogHeader className={compact ? "px-4 py-3 pr-14" : undefined}>
          <DialogTitle className={compact ? "text-lg" : undefined}>{title}</DialogTitle>
          <DialogDescription className={compact ? "text-xs leading-4" : undefined}>{description}</DialogDescription>
        </DialogHeader>
        <div className={`min-h-0 overflow-y-auto ${compact ? "space-y-2.5 px-4 py-3" : "space-y-3 p-4"}`}>{children}</div>
        {footer && <div className={`shrink-0 border-t bg-background ${compact ? "px-4 py-2" : "space-y-3 px-6 py-4"}`}>{footer}</div>}
      </DialogContent>
    </Dialog>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed p-12 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}
export function CatalogTable({children}: {children: ReactNode}) {
  return <div className="overflow-x-auto rounded-md border bg-card">
    <table className="w-full min-w-[32rem] table-fixed border-collapse text-sm [&_td]:border-t [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:bg-muted/35 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground">
      {children}
    </table>
  </div>;
}
export function Tabs({
  items,
  active,
  onChange,
  compact = false,
}: {
  items: string[];
  active: string;
  onChange(value: string): void;
  compact?: boolean;
}) {
  return (
    <div role="tablist" className={`flex flex-wrap gap-1 border-b ${compact ? "pb-1" : "pb-2"}`}>
      {items.map((item) => (
        <Button
          key={item}
          role="tab"
          size={compact ? "sm" : "default"}
          aria-selected={active === item}
          variant={active === item ? "secondary" : "ghost"}
          onClick={() => onChange(item)}
        >
          {item}
        </Button>
      ))}
    </div>
  );
}
export function download(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function textValue(value: unknown) {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? "—");
}
