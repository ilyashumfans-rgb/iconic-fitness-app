import type { ImgHTMLAttributes } from "react";

/** The supplied CRM mark is shared by all staff and branch portal surfaces. */
export function CrmLogo({
  className = "",
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "alt">) {
  return (
    <img
      {...props}
      src={`${import.meta.env.BASE_URL.replace(/\/$/, "")}/media/iconic-crm-logo.webp`}
      alt="Iconic Fitness"
      className={`object-contain ${className}`}
    />
  );
}
