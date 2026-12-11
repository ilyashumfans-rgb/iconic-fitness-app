import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useListBiometricMappings, useSearchBiometricMembers, useSaveBiometricMapping, getListBiometricMappingsQueryKey, getSearchBiometricMembersQueryKey, type BiometricDevice } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const request = { credentials: "include" as RequestCredentials };
const time = (value: string) => new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
export function BiometricMappings({ device, onClose }: { device: BiometricDevice; onClose: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [search, setSearch] = useState("");
  const [userId, setUserId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState("");
  const history = useListBiometricMappings(device.id, { request, query: { queryKey: getListBiometricMappingsQueryKey(device.id), staleTime: 0, gcTime: 0, refetchInterval: 15000 } });
  const members = useSearchBiometricMembers(device.id, { search }, { request, query: { queryKey: getSearchBiometricMembersQueryKey(device.id, { search }), enabled: search.length >= 2, gcTime: 0, staleTime: 0 } });
  const save = useSaveBiometricMapping({ request });
  const current = history.data?.find(m => m.memberCode === code && !m.validTo);
  const chosen = members.data?.find(m => m.id === Number(userId));
  const changeCode = (value: string) => { setCode(value); setConfirmed(false); setUserId(""); setMessage(""); };
  const submit = (remove = false) => {
    if (!confirmed || (!remove && !chosen)) return;
    setMessage("");
    save.mutate({ id: device.id, data: { memberCode: code, userId: remove ? null : chosen!.id, expectedMappingId: current?.id ?? null } }, {
      onSuccess: () => {
        setConfirmed(false); setUserId(""); setMessage("Saved. Earlier punches have not been changed.");
        void qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/admin/biometric/") });
      },
      onError: (error) => {
        const data = (error as { data?: { error?: string } }).data;
        setMessage(data?.error ?? "Could not save mapping. Please retry.");
        setConfirmed(false); void history.refetch();
      },
    });
  };
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent className="theme-portal max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Member mappings · {device.name}</DialogTitle>
        <DialogDescription>Device {device.serialNumber} · Branch #{device.gymId}. Only members with an explicit local association to this branch can be selected.</DialogDescription>
      </DialogHeader>
      <p className="text-sm">Assignments start now. Old punches remain unchanged, including unresolved ones. Delayed punches use the assignment valid at the punch time. Keep leading zeroes and spaces exactly as received. Never upload fingerprint or face templates.</p>
      {history.isLoading ? <p role="status">Loading mappings…</p> : history.isError ? <p role="alert">Could not load mappings. <Button onClick={() => void history.refetch()}>Retry</Button></p> : <>
        <fieldset disabled={save.isPending} className="space-y-3">
          <Label htmlFor="mapping-code">Exact device enrolment code</Label>
          <Input id="mapping-code" maxLength={64} value={code} onChange={e => changeCode(e.target.value)} />
          <p className="text-sm">Current assignment: {current ? `${current.memberName} · ${current.memberReference} · local #${current.userId}` : "Unassigned"}</p>
          <Label htmlFor="mapping-search">Find a branch member by name or reference</Label>
          <Input id="mapping-search" maxLength={100} value={search} onChange={e => { setSearch(e.target.value); setUserId(""); setConfirmed(false); }} />
          {search.length >= 2 && (members.isLoading ? <p>Searching…</p> : members.isError ? <p role="alert">Member search failed. <Button onClick={() => void members.refetch()}>Retry</Button></p> : <>
            <Label htmlFor="mapping-member">Verified local member</Label>
            <select id="mapping-member" className="w-full rounded border p-2" value={userId} onChange={e => { setUserId(e.target.value); setConfirmed(false); }}>
              <option value="">Select member</option>
              {members.data?.map(m => <option key={m.id} value={m.id}>{m.name} · {m.memberReference} · local #{m.id}</option>)}
            </select>
            {!members.data?.length && <p className="text-sm">No authorized local members found. Establish the member's branch association first; device IDs alone are not proof.</p>}
            {members.data?.length === 50 && <p className="text-sm">First 50 results. Refine your search.</p>}
          </>)}
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I verified this physical device code and understand changes apply from now, not to existing punches.</label>
          <div className="flex gap-2">
            <Button disabled={!code.trim() || !chosen || !confirmed || history.isFetching} onClick={() => submit()}>Save assignment</Button>
            <Button variant="outline" disabled={!current || !confirmed || history.isFetching} onClick={() => submit(true)}>End assignment</Button>
          </div>
        </fieldset>
        {message && <p role="status" className="text-sm">{message}</p>}
        <h3 className="font-semibold">Assignment history (IST)</h3>
        {!history.data?.length ? <p>No mappings yet.</p> : <div className="space-y-2">{history.data.map(m => <div key={m.id} className="rounded border p-3 text-sm">
          <button className="font-mono underline whitespace-pre-wrap" onClick={() => changeCode(m.memberCode)}>{m.memberCode}</button> → {m.memberName} · {m.memberReference} · local #{m.userId}
          <p>{time(m.validFrom)} — {m.validTo ? time(m.validTo) : "Current"}</p>
          <p className="text-xs text-muted-foreground">Assigned by admin #{m.createdBy}{m.endedBy ? ` · Ended by admin #${m.endedBy}` : ""}</p>
        </div>)}</div>}
      </>}
    </DialogContent>
  </Dialog>;
}
