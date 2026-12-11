import { useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import type { YoactivMemberDetail } from "@/lib/adminApi";

export const NA = "Not available from member directory";

export function Field({
  label,
  value,
  required,
  onEdit,
}: {
  label: string;
  value?: string | null;
  required?: boolean;
  onEdit?: () => void;
}) {
  const has = !!value && value.trim() !== "";
  return (
    <div className="mp-row">
      <span className="mp-label">
        {label}
        {required && <span className="mp-req">*</span>}
      </span>
      <div className="mp-field-value">
        <span className={`mp-val ${has ? "" : "mp-na"}`} data-testid={`field-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
          {has ? value : onEdit ? "Not set" : NA}
        </span>
        {onEdit && (
          <button
            type="button"
            className="mp-field-edit mp-noprint"
            onClick={onEdit}
            aria-label={`${has ? "Edit" : "Add"} ${label}`}
            data-testid={`edit-field-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}
          >
            <Pencil aria-hidden="true" />
            {has ? "Edit" : "Add"}
          </button>
        )}
      </div>
    </div>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mp-section">
      <h3 className="mp-h">{title}</h3>
      {children}
    </section>
  );
}

export function MemberPhoto({ url, name }: { url: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
  return (
    <div className="mp-photo" data-testid="img-member-photo">
      {url && !failed ? <img src={url} alt={name || "Member"} onError={() => setFailed(true)} /> : <span aria-label="No photo">{initials || "?"}</span>}
    </div>
  );
}

function fmt(iso: string | null) {
  if (!iso) return "-";
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

export function MembershipTable({ rows }: { rows: YoactivMemberDetail["memberships"] }) {
  if (rows.length === 0) return <div className="mp-empty">No plan history found for this member at this branch.</div>;
  return (
    <div className="overflow-x-auto">
      <table className="mp-table" data-testid="table-membership-history">
        <caption className="sr-only">Membership history for this branch</caption>
        <thead>
          <tr><th scope="col">Plan</th><th scope="col">Status</th><th scope="col">Start</th><th scope="col">Expiry</th><th scope="col">Sessions</th><th scope="col">Amount</th></tr>
        </thead>
        <tbody>
          {rows.map((m, i) => (
            <tr key={i}>
              <td>
                <div style={{ fontWeight: 600 }}>{m.planName}</div>
                {m.serviceName && m.serviceName !== m.planName && <div style={{ color: "var(--mp-muted)", fontSize: 11 }}>{m.serviceName}</div>}
              </td>
              <td>{m.status}</td>
              <td>{fmt(m.startDate)}</td>
              <td>{fmt(m.expiryDate)}</td>
              <td>{m.sessionsTotal !== null ? `${m.sessionsUsed ?? 0}/${m.sessionsTotal}` : "-"}</td>
              <td>{m.amountInr !== null ? `\u20B9${m.amountInr.toLocaleString("en-IN")}` : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
