import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowRight, Power } from "lucide-react";
import { adminApi } from "@/lib/adminApi";
import "./central-branch-selection.css";
import { CrmLogo } from "@/components/CrmLogo";

type GymRow = {
  id: number;
  branchCode: number;
  name: string;
  area: string | null;
  city: string | null;
  yoactivBranchId: number | null;
  ownerPartnerId: number | null;
};

export default function CentralBranchSelection() {
  const [, navigate] = useLocation();
  const [gyms, setGyms] = useState<GymRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [city, setCity] = useState("");
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});

  const load = useCallback(() => {
    setLoadError(null);
    setGyms(null);
    adminApi.gyms.list()
      .then((rows) => setGyms((rows as GymRow[]).sort((a, b) => (a.yoactivBranchId ?? Number.MAX_SAFE_INTEGER) - (b.yoactivBranchId ?? Number.MAX_SAFE_INTEGER))))
      .catch((err: unknown) => setLoadError(err instanceof Error ? err.message : "Branches could not be loaded."));
  }, []);
  useEffect(() => { load(); }, [load]);

  const cities = useMemo(
    () => Array.from(new Set((gyms ?? []).map((g) => g.city).filter((c): c is string => !!c))).sort(),
    [gyms],
  );
  const visible = useMemo(() => (gyms ?? []).filter((g) => !city || g.city === city), [gyms, city]);

  const enter = async (row: GymRow) => {
    if (pendingId !== null) return;
    if (!row.ownerPartnerId) {
      setRowErrors((e) => ({ ...e, [row.id]: "No owner account linked to this branch." }));
      return;
    }
    setRowErrors((e) => { const n = { ...e }; delete n[row.id]; return n; });
    setPendingId(row.id);
    try {
      const res = await adminApi.partners.impersonate(row.ownerPartnerId, row.id);
      window.location.assign(res.redirectTo);
    } catch (err) {
      setRowErrors((e) => ({ ...e, [row.id]: err instanceof Error ? err.message : "Login failed. Try again." }));
      setPendingId(null);
    }
  };

  const logout = async () => {
    try { await adminApi.logout(); } catch { /* still leave */ }
    navigate("/admin/login");
  };

  return (
    <div className="cbs-root" data-testid="central-branch-selection">
      <header className="cbs-header">
        <a href={`${import.meta.env.BASE_URL}admin`} className="cbs-logo" onClick={(e) => { e.preventDefault(); navigate("/admin"); }}>
          <CrmLogo />
        </a>
        <div className="cbs-actions">
          <button type="button" className="cbs-central" onClick={() => navigate("/admin/central-panel?view=dashboard")} data-testid="button-open-central-dashboard">Central Panel</button>
          <button type="button" className="cbs-power" onClick={logout} aria-label="Log out" data-testid="button-branch-logout"><Power size={16} /></button>
        </div>
      </header>
      <div className="cbs-divider" />
      <section className="cbs-select-band">
        <label htmlFor="cbs-city">Select Branch</label>
        <select id="cbs-city" value={city} onChange={(e) => setCity(e.target.value)} data-testid="select-branch-city">
          <option value="">Select City</option>
          {cities.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </section>
      <div className="cbs-divider" />
      <section className="cbs-body">
        {loadError && (
          <div className="cbs-alert" role="alert">{loadError} <button type="button" onClick={load}>Retry</button></div>
        )}
        <div className="cbs-table-wrap" tabIndex={0} role="region" aria-label="Branches">
          <table className="cbs-table">
            <colgroup>
              <col style={{ width: "6%" }} /><col style={{ width: "16%" }} />
              <col style={{ width: "24%" }} /><col style={{ width: "23%" }} />
              <col style={{ width: "11%" }} /><col style={{ width: "14%" }} />
              <col style={{ width: "6%" }} />
            </colgroup>
            <thead><tr><th>S.No</th><th>Branch ID</th><th>Studio</th><th>Locality</th><th>City</th><th>Role</th><th>Login</th></tr></thead>
            <tbody>
              {gyms === null && !loadError && Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}>{Array.from({ length: 7 }).map((__, j) => <td key={j}><div className="cbs-skel" /></td>)}</tr>
              ))}
              {gyms !== null && visible.length === 0 && (
                <tr><td colSpan={7} className="cbs-empty">No saved branches{city ? ` in ${city}` : ""}.</td></tr>
              )}
              {visible.map((g, i) => (
                <tr key={g.id} data-testid={`row-branch-${g.id}`}>
                  <td data-label="S.No">{i + 1}</td>
                  <td data-label="Branch ID">{g.branchCode}</td>
                  <td data-label="Studio">Iconic Fitness</td>
                  <td data-label="Locality" className="cbs-locality">{g.name || g.area || "-"}</td>
                  <td data-label="City">{g.city || "-"}</td>
                  <td data-label="Role">Owner/Admin</td>
                  <td data-label="Login" className="cbs-login">
                    <button
                      type="button"
                      className={`cbs-arrow${pendingId === g.id ? " pending" : ""}`}
                       disabled={pendingId !== null}
                      onClick={() => void enter(g)}
                      aria-label={`Enter ${g.name} ${g.area ?? ""}`}
                      data-testid={`button-enter-branch-${g.id}`}
                    ><ArrowRight size={10} /></button>
                    {rowErrors[g.id] && <span className="cbs-row-error" role="alert">{rowErrors[g.id]}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
