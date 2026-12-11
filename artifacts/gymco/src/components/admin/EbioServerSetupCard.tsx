import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Eye, EyeOff, Loader2 } from "lucide-react";

type Setup = { webhookUrl: string; password: string };

async function loadSetup(): Promise<Setup> {
  const res = await fetch(`${import.meta.env.BASE_URL}api/admin/biometric/ebioserver`, { credentials: "include" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<Setup>;
}

function CopyRow({ label, value, secret, testId }: { label: string; value: string; secret?: boolean; testId: string }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-28 shrink-0 text-[11px] font-medium text-slate-600">{label}</span>
      <code data-testid={`text-${testId}`} className="min-w-0 flex-1 break-all rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800">
        {shown ? value : "•".repeat(32)}
      </code>
      {secret && (
        <button type="button" data-testid={`button-toggle-${testId}`} aria-label={shown ? "Hide" : "Show"} onClick={() => setShown(!shown)} className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-50">
          {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      )}
      <button type="button" data-testid={`button-copy-${testId}`} onClick={() => { void navigator.clipboard.writeText(value).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }); }} className="inline-flex items-center rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50">
        <Copy className="mr-1 h-3 w-3" />{copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function EbioServerSetupCard() {
  const q = useQuery({ queryKey: ["admin", "biometric", "ebioserver"], queryFn: loadSetup, staleTime: Infinity });
  return (
    <section data-testid="card-ebioserver" className="rounded border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-3 py-2">
        <h2 className="text-sm font-semibold text-slate-800">eSSL eBioServer connection</h2>
        <p className="text-[11px] text-slate-500">
          In eBioServer go to Utilities &gt; Web Hook, paste this URL and password, turn encryption on, and save. Each punch's device serial number must be registered below; punches from unregistered devices are held in eBioServer and retried.
        </p>
      </div>
      <div className="space-y-2 px-3 py-3">
        {q.isLoading ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" /> : q.isError ? (
          <p role="alert" className="text-xs text-red-600">Couldn't load connection details. <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button></p>
        ) : q.data ? <>
          <CopyRow label="Web Hook URL" value={q.data.webhookUrl} secret testId="ebio-url" />
          <CopyRow label="Password" value={q.data.password} secret testId="ebio-password" />
          <p className="text-[11px] text-slate-500">Expected response text: <code>Success</code>. Use the published app's address for the live setup.</p>
        </> : null}
      </div>
    </section>
  );
}
