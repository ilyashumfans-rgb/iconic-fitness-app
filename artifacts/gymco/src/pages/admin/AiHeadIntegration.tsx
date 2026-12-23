import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Activity,
  AlertOctagon,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import Ai360CrmTaskboard from "./Ai360CrmTaskboard";
import Ai360OperationalPilotPanel from "./Ai360OperationalPilotPanel";
import Ai360StaffWorkshop from "./Ai360StaffWorkshop";
import Ai360WorkflowCentre from "./Ai360WorkflowCentre";

const apiBase = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api`;

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

interface AiHeadOverview {
  config: {
    emergencyKillSwitch: boolean;
    productionWriteEnabled: boolean;
    cfoFinancialLock: boolean;
    requireMdApprovalForSensitive: boolean;
    updatedAt: string;
  };
  endpoints: {
    productionBase: string;
    currentBase: string;
    openApiUrl: string;
    mcpUrl: string;
    healthUrl: string;
    protectedResourceUrl?: string;
    authServerMetadataUrl?: string;
    oauthRegisterUrl?: string;
    oauthAuthorizeUrl?: string;
    oauthTokenUrl?: string;
  };
  oauth?: {
    clients: Array<{
      id: number;
      client_id: string;
      client_name: string;
      redirect_uris: string[];
      token_endpoint_auth_method: string;
      scopes: string[];
      status: string;
      created_at: string;
    }>;
    tokens: Array<{
      id: number;
      client_id: string;
      client_name: string;
      access_token_prefix: string;
      scopes: string[];
      status: string;
      expires_at: string;
      last_used_at: string | null;
      created_at: string;
    }>;
  };
  tokens: Array<{
    id: number;
    name: string;
    service_account: string;
    token_prefix: string;
    scopes: string[];
    status: string;
    expires_at: string | null;
    last_used_at: string | null;
    created_at: string;
  }>;
  approvals: Array<{
    id: number;
    action_type: string;
    title: string;
    rationale: string;
    payload_json: Record<string, unknown>;
    requested_by_label: string;
    status: string;
    decision_note: string;
    created_at: string;
  }>;
  instructions: Array<{
    id: number;
    category: string;
    title: string;
    content: string;
    priority: string;
    updated_at: string;
  }>;
  techTasks: Array<{
    id: number;
    title: string;
    system_area: string;
    priority: string;
    description: string;
    status: string;
    requested_by: string;
    created_at: string;
  }>;
  auditLogs: Array<{
    id: number;
    token_name: string;
    transport: string;
    method: string;
    action: string;
    scope_used: string;
    status_code: number;
    outcome: string;
    sandbox_mode: boolean;
    summary: string;
    duration_ms: number;
    created_at: string;
  }>;
}

type TabId = "tokens" | "guide" | "approvals" | "instructions" | "tech" | "crm360" | "workshop" | "operational" | "audit";

export default function AiHeadIntegration() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabId>(new URLSearchParams(window.location.search).get("task") === "17" ? "tech" : "tokens");

  // Token mint state
  const [tokenName, setTokenName] = useState("ChatGPT Executive AI Head");
  const [scopeRead, setScopeRead] = useState(true);
  const [scopeWrite, setScopeWrite] = useState(true);
  const [scopeMcp, setScopeMcp] = useState(true);
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [newlyMintedToken, setNewlyMintedToken] = useState<string | null>(null);

  // Instruction state
  const [instCategory, setInstCategory] = useState("executive");
  const [instTitle, setInstTitle] = useState("");
  const [instContent, setInstContent] = useState("");
  const [instPriority, setInstPriority] = useState<"critical" | "high" | "medium" | "low">("high");

  // Connectivity test result
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    writeMode: string;
    checks: Array<{ name: string; ok: boolean; detail: string; ms: number }>;
  } | null>(null);

  const overviewQ = useQuery({
    queryKey: ["admin-ai-head-overview"],
    queryFn: () => adminFetch<AiHeadOverview>("/admin/ai-head/overview"),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-ai-head-overview"] });

  const configMutation = useMutation({
    mutationFn: (patch: Partial<AiHeadOverview["config"]>) =>
      adminFetch("/admin/ai-head/config", { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: () => {
      toast.success("AI Head security setting updated");
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const mintMutation = useMutation({
    mutationFn: () => {
      const scopes = [
        ...(scopeRead ? ["read"] : []),
        ...(scopeWrite ? ["write"] : []),
        ...(scopeMcp ? ["mcp"] : []),
      ];
      return adminFetch<{ plaintextToken: string; name: string }>("/admin/ai-head/tokens", {
        method: "POST",
        body: JSON.stringify({
          name: tokenName,
          scopes,
          expiresInDays: Number(expiresInDays) || 90,
        }),
      });
    },
    onSuccess: (res) => {
      setNewlyMintedToken(res.plaintextToken);
      toast.success(`Minted scoped token "${res.name}" — copy it now!`);
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: number) =>
      adminFetch(`/admin/ai-head/tokens/${id}/revoke`, { method: "POST" }),
    onSuccess: () => {
      toast.success("Token revoked immediately");
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeOAuthTokenMutation = useMutation({
    mutationFn: (id: number) =>
      adminFetch(`/admin/ai-head/oauth/tokens/${id}/revoke`, { method: "POST" }),
    onSuccess: () => {
      toast.success("OAuth session revoked immediately");
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeAllMutation = useMutation({
    mutationFn: () => adminFetch("/admin/ai-head/tokens/revoke-all", { method: "POST" }),
    onSuccess: () => {
      toast.success("EMERGENCY REVOKE: All AI Head tokens revoked and kill switch engaged.");
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const decideApprovalMutation = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: "approved" | "rejected" }) =>
      adminFetch(`/admin/ai-head/approvals/${id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      }),
    onSuccess: () => {
      toast.success("MD approval decision saved");
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const addInstructionMutation = useMutation({
    mutationFn: () =>
      adminFetch("/admin/ai-head/instructions", {
        method: "POST",
        body: JSON.stringify({
          category: instCategory,
          title: instTitle,
          content: instContent,
          priority: instPriority,
        }),
      }),
    onSuccess: () => {
      setInstTitle("");
      setInstContent("");
      toast.success("Management instruction added");
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteInstructionMutation = useMutation({
    mutationFn: (id: number) =>
      adminFetch(`/admin/ai-head/instructions/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Instruction archived");
      void refresh();
    },
  });

  const updateTechTaskMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "open" | "in_progress" | "done" }) =>
      adminFetch(`/admin/ai-head/tech-tasks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      toast.success("Technical task status updated");
      void refresh();
    },
  });

  const connectivityMutation = useMutation({
    mutationFn: () =>
      adminFetch<{
        ok: boolean;
        writeMode: string;
        checks: Array<{ name: string; ok: boolean; detail: string; ms: number }>;
      }>("/admin/ai-head/connectivity-test", { method: "POST" }),
    onSuccess: (res) => {
      setTestResult(res);
      toast.success(res.ok ? "All connectivity & sandbox checks passed!" : "Some checks failed");
      void refresh();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  };

  const data = overviewQ.data;
  const activeTokensCount = (data?.tokens ?? []).filter((t) => t.status === "active").length;
  const pendingApprovalsCount = (data?.approvals ?? []).filter((a) => a.status === "pending").length;

  return (
    <AdminLayout title="Iconic AI Head — External ChatGPT & MCP Integration">
      <div className="space-y-6">
        {/* Governance & Emergency Control Strip */}
        <Card className="p-5 border-border bg-card">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
                    data?.config.emergencyKillSwitch
                      ? "bg-red-600 text-white"
                      : "bg-emerald-600 text-white"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {data?.config.emergencyKillSwitch ? "KILL SWITCH ACTIVE" : "AI Head Active"}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border ${
                    data?.config.productionWriteEnabled
                      ? "bg-amber-50 text-amber-800 border-amber-300"
                      : "bg-blue-50 text-blue-800 border-blue-200"
                  }`}
                >
                  {data?.config.productionWriteEnabled
                    ? "Write Mode: PRODUCTION LIVE"
                    : "Write Mode: TESTING SANDBOX (Dry-Run)"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-800 border border-slate-200 px-3 py-1 text-xs font-bold">
                  <Lock className="h-3 w-3" />
                  CFO Financial Lock: ON (Read-Only)
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Verify connectivity in Testing Sandbox first before enabling Production Write Permissions. Financial &amp; Tally transactions remain strictly CFO-controlled.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  configMutation.mutate({
                    productionWriteEnabled: !data?.config.productionWriteEnabled,
                  })
                }
                disabled={configMutation.isPending}
              >
                {data?.config.productionWriteEnabled
                  ? "Switch to Testing Sandbox"
                  : "Enable Production Writes"}
              </Button>
              <Button
                variant={data?.config.emergencyKillSwitch ? "default" : "outline"}
                size="sm"
                onClick={() =>
                  configMutation.mutate({
                    emergencyKillSwitch: !data?.config.emergencyKillSwitch,
                  })
                }
                disabled={configMutation.isPending}
              >
                {data?.config.emergencyKillSwitch ? "Resume AI Head" : "Pause (Kill Switch)"}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  if (window.confirm("Revoke ALL active AI Head tokens and engage the Emergency Kill Switch immediately?")) {
                    revokeAllMutation.mutate();
                  }
                }}
                disabled={revokeAllMutation.isPending}
              >
                <AlertOctagon className="h-3.5 w-3.5 mr-1.5" />
                Emergency Revoke All
              </Button>
            </div>
          </div>
        </Card>

        {/* 4 Clickable KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => setTab("tokens")}
            className="rounded-2xl border border-border bg-card p-4 text-left hover:border-primary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-bold text-muted-foreground uppercase">
              Active Tokens <KeyRound className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-2 text-2xl font-black">{activeTokensCount}</p>
            <p className="text-xs text-muted-foreground">Scoped read / write / MCP</p>
          </button>

          <button
            type="button"
            onClick={() => setTab("approvals")}
            className="rounded-2xl border border-border bg-card p-4 text-left hover:border-primary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-bold text-muted-foreground uppercase">
              MD Approvals <ClipboardCheck className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-black">{pendingApprovalsCount}</p>
            <p className="text-xs text-muted-foreground">Pending sensitive actions</p>
          </button>

          <button
            type="button"
            onClick={() => setTab("instructions")}
            className="rounded-2xl border border-border bg-card p-4 text-left hover:border-primary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-bold text-muted-foreground uppercase">
              Instructions <BookOpen className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-2 text-2xl font-black">{data?.instructions.length ?? 0}</p>
            <p className="text-xs text-muted-foreground">Persistent company rules</p>
          </button>

          <button
            type="button"
            onClick={() => setTab("audit")}
            className="rounded-2xl border border-border bg-card p-4 text-left hover:border-primary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs font-bold text-muted-foreground uppercase">
              Audit Logs <Activity className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-2 text-2xl font-black">{data?.auditLogs.length ?? 0}</p>
            <p className="text-xs text-muted-foreground">Recent REST &amp; MCP calls</p>
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: "tokens", label: "Scoped Tokens" },
              { id: "guide", label: "ChatGPT & MCP Setup + Test" },
              { id: "approvals", label: `MD Approvals (${pendingApprovalsCount})` },
              { id: "instructions", label: "Company Knowledge" },
              { id: "tech", label: `Replit AI Tech Tasks (${data?.techTasks.length ?? 0})` },
              { id: "crm360", label: "CRM 360 Staging" },
              { id: "workshop", label: "AI Staff Workshop" },
              { id: "operational", label: "Operational Pilot" },
              { id: "audit", label: "Audit Logs" },
            ] as { id: TabId; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                tab === t.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-card border border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 1: SCOPED TOKENS */}
        {tab === "tokens" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-5 p-5 space-y-4">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                Mint Scoped AI Head Token
              </h3>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold mb-1">Token Label</label>
                  <Input value={tokenName} onChange={(e) => setTokenName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <label className="block text-xs font-bold">Permissions</label>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={scopeRead} onChange={(e) => setScopeRead(e.target.checked)} />
                    <strong>read</strong> — Executive, Branch, Finance (read-only), Sales, Maintenance &amp; Health reports
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={scopeWrite} onChange={(e) => setScopeWrite(e.target.checked)} />
                    <strong>write</strong> — Create Leads, Staff Tasks, Tech Tasks &amp; MD Approval requests
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={scopeMcp} onChange={(e) => setScopeMcp(e.target.checked)} />
                    <strong>mcp</strong> — Connect via Streamable HTTP MCP Server
                  </label>
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">Expiry (days)</label>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(e.target.value)}
                  />
                </div>
                <Button
                  className="w-full"
                  onClick={() => mintMutation.mutate()}
                  disabled={mintMutation.isPending || !tokenName.trim()}
                >
                  Mint Bearer Token
                </Button>
              </div>

              {newlyMintedToken && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-3.5 space-y-2">
                  <p className="text-xs font-extrabold text-emerald-900">
                    Copy this token now — it will never be shown again:
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-[11px] bg-white border border-emerald-200 rounded-lg p-2 break-all">
                      {newlyMintedToken}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => copyText(newlyMintedToken, "Bearer token")}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )}
            </Card>

            <Card className="lg:col-span-7 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-base">Service Account Tokens</h3>
                <Button size="sm" variant="ghost" onClick={() => void refresh()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="divide-y divide-border">
                {(data?.tokens ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">
                    No tokens minted yet. Create a scoped token on the left to connect ChatGPT.
                  </p>
                ) : (
                  (data?.tokens ?? []).map((t) => (
                    <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">
                          {t.name}{" "}
                          <span
                            className={`ml-1.5 text-[10px] uppercase px-2 py-0.5 rounded-full font-extrabold ${
                              t.status === "active"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-red-700"
                            }`}
                          >
                            {t.status}
                          </span>
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Prefix: <code>{t.token_prefix}…</code> · Scopes:{" "}
                          <strong>{(t.scopes ?? []).join(", ")}</strong>
                          {t.last_used_at
                            ? ` · Last used ${new Date(t.last_used_at).toLocaleString("en-IN")}`
                            : " · Never used"}
                        </p>
                      </div>
                      {t.status === "active" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => revokeMutation.mutate(t.id)}
                          disabled={revokeMutation.isPending}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        )}

        {/* TAB 2: CHATGPT & MCP SETUP + LIVE CONNECTIVITY TEST */}
        {tab === "guide" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-7 p-5 space-y-4">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <Terminal className="h-4 w-4 text-primary" />
                ChatGPT Custom GPT Actions &amp; MCP Connection Guide
              </h3>

              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-secondary/40 border border-border p-3.5 space-y-1.5">
                  <p className="font-extrabold text-sm">1. ChatGPT Custom GPT Actions (OpenAPI 3.1)</p>
                  <p className="text-muted-foreground">
                    In ChatGPT → <strong>Explore GPTs → Create → Configure → Actions → Import from URL</strong>:
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 bg-background border border-border rounded-lg px-2.5 py-1.5 break-all">
                      {data?.endpoints.openApiUrl || "https://iconicfitnessindia.com/api/ai-head/openapi.json"}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        copyText(
                          data?.endpoints.openApiUrl || "https://iconicfitnessindia.com/api/ai-head/openapi.json",
                          "OpenAPI URL",
                        )
                      }
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <p className="text-muted-foreground pt-1">
                    Set Authentication to <strong>API Key → Bearer</strong> and paste the scoped token minted in Tab 1.
                  </p>
                </div>

                <div className="rounded-xl bg-secondary/40 border border-border p-3.5 space-y-2">
                  <p className="font-extrabold text-sm">2. ChatGPT Custom MCP Connector (OAuth 2.1 + PKCE)</p>
                  <p className="text-muted-foreground">
                    In ChatGPT → <strong>Settings → Apps &amp; Connectors → Create Connector</strong>, set Authentication to <strong>OAuth</strong> and paste the MCP Server URL:
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 bg-background border border-border rounded-lg px-2.5 py-1.5 break-all">
                      {data?.endpoints.mcpUrl || "https://iconicfitnessindia.com/api/ai-head/mcp"}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        copyText(
                          data?.endpoints.mcpUrl || "https://iconicfitnessindia.com/api/ai-head/mcp",
                          "MCP URL",
                        )
                      }
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <div className="pt-1 space-y-1 text-[11px] text-muted-foreground">
                    <p>
                      <strong>Protected Resource Metadata:</strong>{" "}
                      <code>{data?.endpoints.protectedResourceUrl || "https://iconicfitnessindia.com/api/ai-head/.well-known/oauth-protected-resource"}</code>
                    </p>
                    <p>
                      <strong>Authorization Server Metadata:</strong>{" "}
                      <code>{data?.endpoints.authServerMetadataUrl || "https://iconicfitnessindia.com/api/ai-head/.well-known/oauth-authorization-server"}</code>
                    </p>
                    <p>
                      <strong>Dynamic Registration (RFC 7591):</strong>{" "}
                      <code>{data?.endpoints.oauthRegisterUrl || "https://iconicfitnessindia.com/api/ai-head/oauth/register"}</code>
                    </p>
                  </div>
                </div>

                {/* OAuth 2.1 Active Sessions & Troubleshooting */}
                <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-extrabold text-sm text-emerald-950">
                      OAuth 2.1 Connection Status &amp; Active Sessions
                    </p>
                    <span className="rounded-full bg-emerald-600 text-white px-2.5 py-0.5 text-[10px] font-extrabold">
                      {(data?.oauth?.clients ?? []).length} Clients ·{" "}
                      {(data?.oauth?.tokens ?? []).filter((t) => t.status === "active").length} Active
                    </span>
                  </div>
                  {(data?.oauth?.tokens ?? []).length === 0 ? (
                    <p className="text-muted-foreground">
                      No ChatGPT OAuth sessions authorized yet. Connect via ChatGPT → OAuth and sign in with your Admin/MD credentials to approve access.
                    </p>
                  ) : (
                    <div className="divide-y divide-emerald-200/70">
                      {(data?.oauth?.tokens ?? []).slice(0, 6).map((ot) => (
                        <div key={ot.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-emerald-950 truncate">
                              {ot.client_name}{" "}
                              <span className="text-[10px] uppercase font-extrabold">({ot.status})</span>
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              Scopes: {(ot.scopes ?? []).join(", ")} · Expires{" "}
                              {new Date(ot.expires_at).toLocaleString("en-IN")}
                            </p>
                          </div>
                          {ot.status === "active" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => revokeOAuthTokenMutation.mutate(ot.id)}
                              disabled={revokeOAuthTokenMutation.isPending}
                            >
                              Revoke
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="pt-2 border-t border-emerald-200/70 text-[11px] text-emerald-900 space-y-1">
                    <p className="font-bold">Troubleshooting Checklist:</p>
                    <p>• Always publish this project after code updates so <code>iconicfitnessindia.com</code> serves the new OAuth discovery endpoints.</p>
                    <p>• Unauthenticated calls to <code>/api/ai-head/mcp</code> return <code>401</code> with <code>WWW-Authenticate: Bearer resource_metadata=…</code>.</p>
                    <p>• If ChatGPT reports an expired session, re-authorize or verify the Emergency Kill Switch is OFF above.</p>
                  </div>
                </div>
              </div>
            </Card>

            <Card className="lg:col-span-5 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-base">Testing Environment &amp; Live Self-Test</h3>
                <Button
                  size="sm"
                  onClick={() => connectivityMutation.mutate()}
                  disabled={connectivityMutation.isPending}
                >
                  <Play className="h-3.5 w-3.5 mr-1.5" />
                  {connectivityMutation.isPending ? "Testing…" : "Run Test Suite"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Verifies OpenAPI schema, MCP tool catalog, live executive DB health, CFO read-only lock, and sandbox write dry-run without touching production data.
              </p>

              {testResult && (
                <div className="space-y-2">
                  {testResult.checks.map((c) => (
                    <div
                      key={c.name}
                      className={`rounded-xl border p-3 text-xs flex items-start justify-between gap-2 ${
                        c.ok ? "bg-emerald-50/70 border-emerald-200" : "bg-red-50 border-red-200"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {c.ok ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <p className="font-bold">{c.name}</p>
                          <p className="text-muted-foreground">{c.detail}</p>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                        {c.ms}ms
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {/* TAB 3: MD APPROVAL QUEUE */}
        {tab === "approvals" && (
          <Card className="p-5 space-y-4">
            <h3 className="font-extrabold text-base">MD Approval Queue (Sensitive Actions)</h3>
            {(data?.approvals ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">
                No sensitive action requests queued yet.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {(data?.approvals ?? []).map((a) => (
                  <div key={a.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-sm font-bold">
                        {a.title}{" "}
                        <span className="ml-1.5 text-[10px] uppercase px-2 py-0.5 rounded-full bg-secondary font-extrabold">
                          {a.status}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Type: <strong>{a.action_type}</strong> · Requested by {a.requested_by_label} ·{" "}
                        {new Date(a.created_at).toLocaleString("en-IN")}
                      </p>
                      {a.rationale && <p className="text-xs text-foreground">{a.rationale}</p>}
                    </div>
                    {a.status === "pending" && (
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          onClick={() => decideApprovalMutation.mutate({ id: a.id, decision: "approved" })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => decideApprovalMutation.mutate({ id: a.id, decision: "rejected" })}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        {/* TAB 4: COMPANY KNOWLEDGE & MANAGEMENT INSTRUCTIONS */}
        {tab === "instructions" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-5 p-5 space-y-3">
              <h3 className="font-extrabold text-base">Add Management Instruction</h3>
              <Input
                placeholder="Category (governance, sales, finance, operations)"
                value={instCategory}
                onChange={(e) => setInstCategory(e.target.value)}
              />
              <Input
                placeholder="Instruction title"
                value={instTitle}
                onChange={(e) => setInstTitle(e.target.value)}
              />
              <Textarea
                rows={4}
                placeholder="Persistent instruction or company policy for the AI Head…"
                value={instContent}
                onChange={(e) => setInstContent(e.target.value)}
              />
              <select
                value={instPriority}
                onChange={(e) => setInstPriority(e.target.value as "critical" | "high" | "medium" | "low")}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs font-semibold"
              >
                <option value="critical">Priority: Critical</option>
                <option value="high">Priority: High</option>
                <option value="medium">Priority: Medium</option>
                <option value="low">Priority: Low</option>
              </select>
              <Button
                className="w-full"
                onClick={() => addInstructionMutation.mutate()}
                disabled={addInstructionMutation.isPending || !instTitle.trim() || !instContent.trim()}
              >
                Save Instruction
              </Button>
            </Card>

            <Card className="lg:col-span-7 p-5 space-y-3">
              <h3 className="font-extrabold text-base">Active Company Knowledge</h3>
              <div className="space-y-3">
                {(data?.instructions ?? []).map((inst) => (
                  <div key={inst.id} className="rounded-xl border border-border p-3.5 flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-primary/15 text-primary">
                          {inst.category}
                        </span>
                        <span className="text-[10px] font-bold uppercase text-muted-foreground">
                          {inst.priority}
                        </span>
                      </div>
                      <p className="text-sm font-bold">{inst.title}</p>
                      <p className="text-xs text-muted-foreground leading-relaxed">{inst.content}</p>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => deleteInstructionMutation.mutate(inst.id)}
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* TAB 5: TECHNICAL TASK COORDINATION WITH REPLIT AI */}
        {tab === "tech" && (
          <Card className="p-5 space-y-4">
            <h3 className="font-extrabold text-base flex items-center gap-2">
              <Wrench className="h-4 w-4 text-primary" />
              Technical Coordination Queue (AI Head ↔ Replit AI)
            </h3>
            {(data?.techTasks ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">
                No technical tasks submitted by AI Head yet.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {(data?.techTasks ?? []).map((t) => (
                  <div id={`tech-${t.id}`} key={t.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold">{t.title}</p>
                      {t.id === 17 && /marketing|visibility|seo/i.test(`${t.system_area} ${t.title}`) && <a href="/admin/central-panel?view=visibility" className="underline">Search &amp; AI Visibility 360</a>}
                      <p className="text-xs text-muted-foreground">
                        Area: {t.system_area} · Priority: {t.priority} · Requested by {t.requested_by}
                      </p>
                      {t.description && <p className="text-xs mt-1">{t.description}</p>}
                    </div>
                    <select
                      value={t.status}
                      onChange={(e) =>
                        updateTechTaskMutation.mutate({
                          id: t.id,
                          status: e.target.value as "open" | "in_progress" | "done",
                        })
                      }
                      className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs font-bold"
                    >
                      <option value="open">Open</option>
                      <option value="in_progress">In Progress</option>
                      <option value="done">Done</option>
                    </select>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        {tab === "crm360" && (
          <div className="space-y-6">
            <Ai360CrmTaskboard />
            <Ai360WorkflowCentre />
          </div>
        )}

        {tab === "workshop" && <Ai360StaffWorkshop />}

        {tab === "operational" && <Ai360OperationalPilotPanel />}

        {/* TAB 6: COMPLETE AUDIT LOGS */}
        {tab === "audit" && (
          <Card className="p-5 space-y-4">
            <h3 className="font-extrabold text-base">Complete Activity &amp; Audit Logs</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-border text-muted-foreground uppercase text-[10px]">
                  <tr>
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 pr-3">Transport</th>
                    <th className="py-2 pr-3">Actor / Token</th>
                    <th className="py-2 pr-3">Action</th>
                    <th className="py-2 pr-3">Scope</th>
                    <th className="py-2 pr-3">Outcome</th>
                    <th className="py-2">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(data?.auditLogs ?? []).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">
                        {new Date(log.created_at).toLocaleString("en-IN")}
                      </td>
                      <td className="py-2.5 pr-3 uppercase font-bold">{log.transport}</td>
                      <td className="py-2.5 pr-3 font-semibold">{log.token_name}</td>
                      <td className="py-2.5 pr-3">
                        <code>{log.action}</code>
                        {log.sandbox_mode && (
                          <span className="ml-1.5 rounded bg-blue-100 text-blue-800 px-1.5 py-0.5 text-[10px] font-bold">
                            SANDBOX
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">{log.scope_used}</td>
                      <td className="py-2.5 pr-3 font-bold">
                        {log.status_code} · {log.outcome}
                      </td>
                      <td className="py-2.5 tabular-nums text-muted-foreground">
                        {log.duration_ms}ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </AdminLayout>
  );
}
