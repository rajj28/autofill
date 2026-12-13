import Link from "next/link";
import type { ReactNode } from "react";

const VARIANTS = {
  primary: "bg-accent text-white hover:bg-[#0064c8]",
  ghost: "border border-black/15 bg-white/70 text-ink hover:bg-white",
  danger: "text-bad hover:bg-black/[.04]",
};

export function Button({
  children,
  href,
  variant = "primary",
  ...props
}: {
  children: ReactNode;
  href?: string;
  variant?: keyof typeof VARIANTS;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const className = `inline-flex min-h-9 items-center justify-center rounded-full px-4 py-1.5 text-sm font-medium ${VARIANTS[variant]}`;
  if (href) {
    // OAuth starts and other API routes must be real navigations, never prefetched.
    return (
      <Link href={href} className={className} prefetch={href.startsWith("/api/") ? false : undefined}>
        {children}
      </Link>
    );
  }
  return (
    <button className={className} {...props}>
      {children}
    </button>
  );
}

export function Field({
  label,
  name,
  type = "text",
  placeholder,
  defaultValue,
  required,
  textarea,
  hint,
  autoComplete,
  minLength,
}: {
  label: string;
  name: string;
  type?: string;
  placeholder?: string;
  defaultValue?: string;
  required?: boolean;
  textarea?: boolean;
  hint?: ReactNode;
  autoComplete?: string;
  minLength?: number;
}) {
  return (
    <label className="block text-sm">
      {label}
      {textarea ? (
        <textarea name={name} defaultValue={defaultValue} placeholder={placeholder} className="input min-h-24" />
      ) : (
        <input
          name={name}
          type={type}
          defaultValue={defaultValue}
          placeholder={placeholder}
          required={required}
          autoComplete={autoComplete}
          minLength={minLength}
          className="input"
        />
      )}
      {hint ? <span className="mt-1 block text-[13px] text-soft">{hint}</span> : null}
    </label>
  );
}

/** One line of feedback. Errors interrupt a screen reader, confirmations do not. */
export function Notice({ tone = "ok", children }: { tone?: "ok" | "bad"; children: ReactNode }) {
  return (
    <p role={tone === "bad" ? "alert" : "status"} className={`text-sm ${tone === "bad" ? "text-bad" : "text-ok"}`}>
      {children}
    </p>
  );
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-8">
      <h1>{title}</h1>
      {children ? <div className="mt-1 text-soft">{children}</div> : null}
    </div>
  );
}
