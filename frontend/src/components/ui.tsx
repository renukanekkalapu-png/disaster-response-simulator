import { motion } from "motion/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { EmergencyStatus, Severity } from "../types/api";

export const SEVERITY_COLOR: Record<Severity, string> = {
  Critical: "#9B4A25",
  High: "#B56928",
  Medium: "#C6AF21",
  Low: "#3E7D7D",
};

export const STATUS_ORDER: EmergencyStatus[] = ["Reported", "Queued", "Prioritised", "Assigned", "In Progress", "Completed"];

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-chestnut text-white hover:bg-chestnut-dark shadow-[0_1px_0_rgba(0,0,0,0.08)]",
  secondary: "bg-white text-charcoal border border-line hover:border-charcoal/30 hover:bg-paper",
  ghost: "text-charcoal hover:bg-charcoal/5",
  danger: "bg-white text-chestnut border border-chestnut/30 hover:bg-chestnut/5",
  success: "bg-green text-white hover:bg-green/90",
};

export function Button({
  variant = "secondary", size = "md", icon, children, className = "", ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; icon?: ReactNode }) {
  const sz = size === "sm" ? "h-8 px-3 text-[13px] gap-1.5" : "h-10 px-4 text-sm gap-2";
  return (
    <button
      className={`inline-flex shrink-0 items-center justify-center rounded-lg font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${sz} ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

export function Panel({ title, eyebrow, action, children, className = "", bodyClass = "p-4" }: {
  title?: ReactNode; eyebrow?: string; action?: ReactNode; children: ReactNode; className?: string; bodyClass?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
          <div>
            {eyebrow && <div className="eyebrow mb-1">{eyebrow}</div>}
            {title && <h3 className="text-lg font-medium leading-tight">{title}</h3>}
          </div>
          {action}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const c = SEVERITY_COLOR[severity];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
      style={{ color: severity === "Medium" ? "#7d6e12" : c, background: `${c}14`, boxShadow: `inset 0 0 0 1px ${c}33` }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
      {severity}
    </span>
  );
}

const STATUS_STYLE: Record<EmergencyStatus, string> = {
  Reported: "text-muted bg-charcoal/5",
  Queued: "text-teal bg-teal/10",
  Prioritised: "text-copper bg-copper/10",
  Assigned: "text-chestnut bg-chestnut/10",
  "In Progress": "text-chestnut bg-chestnut/10",
  Completed: "text-green bg-green/10",
};

export function StatusBadge({ status, onScene = false }: { status: EmergencyStatus; onScene?: boolean }) {
  return (
    <motion.span
      key={status}
      initial={{ opacity: 0, y: -3 }}
      animate={{ opacity: 1, y: 0 }}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status]}`}
    >
      {status === "In Progress" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-chestnut" />}
      {onScene ? "On scene" : status}
    </motion.span>
  );
}

export function AvailabilityBadge({ value }: { value: "Available" | "Assigned" }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${value === "Available" ? "bg-green/10 text-green" : "bg-copper/10 text-copper"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${value === "Available" ? "bg-green" : "bg-copper"}`} />
      {value}
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-charcoal">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center">
      <div className="font-serif text-base">{title}</div>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: {
  eyebrow: string; title: string; description?: string; actions?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-4xl">
        <div className="eyebrow mb-1">{eyebrow}</div>
        <h1 className="text-[28px] font-normal leading-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function LocationKindDot({ kind }: { kind: string }) {
  const color = kind === "rescue_centre" ? "#356A48" : kind === "hospital" ? "#9B4A25" : kind === "junction" ? "#77766F" : "#3E7D7D";
  return <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />;
}

export function kindLabel(kind: string) {
  return kind === "rescue_centre" ? "Rescue centre" : kind === "hospital" ? "Hospital" : kind === "junction" ? "Junction" : "Settlement";
}
