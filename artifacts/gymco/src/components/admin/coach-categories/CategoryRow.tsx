import { ArrowDown, ArrowUp, Eye, EyeOff, Layers, Loader2, Pencil, Trash2 } from "lucide-react";
import type { CoachCategory } from "@workspace/api-client-react";
import { AdminCard } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/button";

export function CategoryRow({ c, child, busy, deleting, canUp, canDown, onMove, onToggle, onEdit, onDelete, footer }: {
  c: CoachCategory; child?: boolean; busy: boolean; deleting: boolean; canUp: boolean; canDown: boolean;
  onMove: (delta: number) => void; onToggle: () => void; onEdit: () => void; onDelete: () => void; footer?: React.ReactNode;
}) {
  return <AdminCard className={`p-4 ${c.published ? "" : "opacity-70"} ${child ? "border-l-4 border-l-lime-300" : ""}`} data-testid={`card-category-${c.id}`}>
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className={`${child ? "h-14 sm:w-20" : "h-20 sm:w-32"} w-full shrink-0 overflow-hidden rounded-xl bg-lime-50`}>
        {c.imageUrl ? <img src={c.imageUrl} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><Layers className="h-6 w-6 text-lime-600" /></div>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {child && <span className="rounded-full bg-lime-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-lime-800">Subcategory</span>}
          <h3 className="truncate font-semibold" data-testid={`text-category-title-${c.id}`}>{c.title}</h3>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.published ? "bg-lime-100 text-lime-800" : "bg-slate-100 text-slate-600"}`} data-testid={`status-category-${c.id}`}>{c.published ? "Published" : "Hidden"}</span>
          {c.networkCoach && !child && <a href="/admin/network-coach" className="rounded-full bg-slate-900 px-2 py-0.5 text-xs font-medium text-lime-300" data-testid={`badge-network-${c.id}`}>Online · all branches</a>}
        </div>
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{c.summary || "No description."}</p>
        <p className="mt-1 text-xs text-muted-foreground">{c.benefits.length} benefit{c.benefits.length === 1 ? "" : "s"}</p>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="icon" variant="ghost" aria-label={`Move ${c.title} up`} disabled={busy || !canUp} onClick={() => onMove(-1)} data-testid={`button-move-up-${c.id}`}><ArrowUp className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" aria-label={`Move ${c.title} down`} disabled={busy || !canDown} onClick={() => onMove(1)} data-testid={`button-move-down-${c.id}`}><ArrowDown className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" aria-label={c.published ? `Hide ${c.title}` : `Publish ${c.title}`} disabled={busy} onClick={onToggle} data-testid={`button-toggle-${c.id}`}>{c.published ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</Button>
        <Button size="icon" variant="ghost" aria-label={`Edit ${c.title}`} onClick={onEdit} data-testid={`button-edit-${c.id}`}><Pencil className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" aria-label={`Delete ${c.title}`} disabled={busy} onClick={onDelete} data-testid={`button-delete-${c.id}`}>{deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4 text-red-600" />}</Button>
      </div>
    </div>
    {footer}
  </AdminCard>;
}
