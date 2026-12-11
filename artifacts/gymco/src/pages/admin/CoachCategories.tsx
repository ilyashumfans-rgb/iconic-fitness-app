import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Info, Layers, Plus, RefreshCw, UserPlus } from "lucide-react";
import {
  getListAdminCoachCategoriesQueryKey, useCreateAdminCoachCategory, useDeleteAdminCoachCategory,
  useListAdminCoachCategories, useReorderAdminCoachCategories, useUpdateAdminCoachCategory,
  type CoachCategory, type CoachCategoryInput,
} from "@workspace/api-client-react";
import { AdminCard, AdminLayout } from "@/components/admin/AdminLayout";
import { CategoryRow } from "@/components/admin/coach-categories/CategoryRow";
import { CoachCategoryEditor } from "@/components/admin/coach-categories/CoachCategoryEditor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

const errorMessage = (e: unknown) => {
  const data = (e as { data?: { error?: string } } | null)?.data;
  return data?.error ?? (e instanceof Error ? e.message : "Unable to complete this request.");
};
// parentId is preserved as-is (never reparented); roots omit it.
const withParent = (input: CoachCategoryInput, parentId?: string | null): CoachCategoryInput => parentId ? { ...input, parentId } : input;
const toInput = (c: CoachCategory): CoachCategoryInput => withParent({ title: c.title, summary: c.summary, benefits: c.benefits, details: c.details, imageUrl: c.imageUrl, published: c.published }, c.parentId);

type Editing = { category: CoachCategory } | { newParentId: string | null } | null;

export default function AdminCoachCategories() {
  return <AdminLayout title="Coach Categories"><Content /></AdminLayout>;
}

function Content() {
  const client = useQueryClient();
  const query = useListAdminCoachCategories();
  const create = useCreateAdminCoachCategory();
  const update = useUpdateAdminCoachCategory();
  const remove = useDeleteAdminCoachCategory();
  const reorder = useReorderAdminCoachCategories();
  const [editing, setEditing] = useState<Editing>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const categories = useMemo(() => query.data ?? [], [query.data]);
  const ids = useMemo(() => new Set(categories.map(c => c.id)), [categories]);
  const roots = useMemo(() => categories.filter(c => !c.parentId || !ids.has(c.parentId)), [categories, ids]);
  const childrenOf = (id: string) => categories.filter(c => c.parentId === id);
  useEffect(() => { document.title = "Coach Categories | Iconic Fitness Admin"; }, []);
  const refresh = () => client.invalidateQueries({ queryKey: getListAdminCoachCategoriesQueryKey() });
  const busy = update.isPending || remove.isPending || reorder.isPending;
  const parentTitle = editing && "newParentId" in editing && editing.newParentId ? categories.find(c => c.id === editing.newParentId)?.title : undefined;

  const save = (input: CoachCategoryInput) => {
    if (!editing) return;
    setFormError(null);
    const done = { onSuccess: () => { setEditing(null); void refresh(); }, onError: (e: unknown) => setFormError(errorMessage(e)) };
    if ("newParentId" in editing) create.mutate({ data: withParent(input, editing.newParentId) }, done);
    else update.mutate({ categoryId: editing.category.id, data: withParent(input, editing.category.parentId) }, done);
  };
  const toggle = (c: CoachCategory) => { setRowError(null); update.mutate({ categoryId: c.id, data: { ...toInput(c), published: !c.published } }, { onSuccess: () => void refresh(), onError: (e) => setRowError(errorMessage(e)) }); };
  const del = (c: CoachCategory) => {
    const kids = c.parentId ? [] : childrenOf(c.id);
    const msg = kids.length
      ? `Delete "${c.title}" and its ${kids.length} subcategor${kids.length === 1 ? "y" : "ies"} (${kids.map(k => k.title).join(", ")})?\n\nAll coach links to these categories are removed at every branch. Trainer profiles themselves are NOT deleted.`
      : `Delete "${c.title}"? Coaches assigned to it will be unlinked at every branch. Trainer profiles are not deleted.`;
    if (!window.confirm(msg)) return;
    setRowError(null);
    remove.mutate({ categoryId: c.id }, { onSuccess: () => void refresh(), onError: (e) => setRowError(errorMessage(e)) });
  };
  // Swap two siblings by their positions in the GLOBAL list, always sending every ID.
  const move = (siblings: CoachCategory[], index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= siblings.length) return;
    const all = categories.map(c => c.id);
    const a = all.indexOf(siblings[index].id), b = all.indexOf(siblings[target].id);
    if (a < 0 || b < 0) return;
    [all[a], all[b]] = [all[b], all[a]];
    setRowError(null);
    reorder.mutate({ data: { ids: all } }, {
      onSuccess: (rows) => client.setQueryData(getListAdminCoachCategoriesQueryKey(), rows),
      onError: (e) => { setRowError(errorMessage(e)); void refresh(); },
    });
  };
  const rowProps = (c: CoachCategory, siblings: CoachCategory[], i: number) => ({
    c, busy, deleting: remove.isPending && remove.variables?.categoryId === c.id,
    canUp: i > 0, canDown: i < siblings.length - 1,
    onMove: (d: number) => move(siblings, i, d), onToggle: () => toggle(c),
    onEdit: () => { setFormError(null); setEditing({ category: c }); }, onDelete: () => del(c),
  });

  return <div className="space-y-5">
    <AdminCard className="p-5">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <h2 className="text-lg font-semibold">Get a Coach categories</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Cards members see on the app's Get a Coach tab. Order here is the order shown. Subcategories appear as chips under their parent.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" aria-label="Refresh categories" data-testid="button-refresh-categories" onClick={() => void query.refetch()}><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /></Button>
          <Button data-testid="button-add-category" onClick={() => { setFormError(null); setEditing({ newParentId: null }); }}><Plus className="mr-2 h-4 w-4" />Add category</Button>
        </div>
      </div>
      <div className="mt-4 flex gap-3 rounded-xl border border-lime-200 bg-lime-50 p-4 text-sm text-lime-900" data-testid="text-category-help">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>Coaches appear in a category <strong>only at the branch where you linked them</strong>. Link coaches from <a href="/admin/trainer-profiles" className="font-medium underline">Trainer Profiles</a> (pick trainer + branch, tick categories and subcategories). Ticking a subcategory also links its parent. Hidden categories disappear from the app immediately.</p>
      </div>
    </AdminCard>

    {rowError && <p role="alert" className="text-sm text-red-600" data-testid="error-category-action">{rowError}</p>}

    {query.isLoading ? <div className="space-y-3" data-testid="status-categories-loading">{[0, 1, 2].map(i => <Skeleton key={i} className="h-24 w-full rounded-2xl" />)}</div>
      : query.isError ? <AdminCard className="space-y-3 p-8 text-center"><p role="alert" data-testid="error-categories">{errorMessage(query.error)}</p><Button variant="outline" onClick={() => void query.refetch()} data-testid="button-retry-categories">Retry</Button></AdminCard>
      : roots.length === 0 ? <AdminCard className="flex flex-col items-center gap-3 p-12 text-center" data-testid="text-categories-empty">
        <Layers className="h-10 w-10 text-lime-600" />
        <p className="font-medium">No categories yet</p>
        <p className="max-w-md text-sm text-muted-foreground">The app shows an honest "coming soon" state until you add and publish a category, e.g. Personal Training or Online Training.</p>
        <Button onClick={() => setEditing({ newParentId: null })} data-testid="button-add-first-category"><Plus className="mr-2 h-4 w-4" />Add the first category</Button>
      </AdminCard>
      : <ol className="space-y-4">
        {roots.map((c, i) => {
          const kids = childrenOf(c.id);
          return <li key={c.id} className="space-y-2">
            <CategoryRow {...rowProps(c, roots, i)} footer={
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="text-xs text-muted-foreground" data-testid={`text-subcategory-count-${c.id}`}>{kids.length ? `${kids.length} subcategor${kids.length === 1 ? "y" : "ies"}` : "No subcategories. Members browse this category directly."}</span>
                <Button size="sm" variant="outline" onClick={() => { setFormError(null); setEditing({ newParentId: c.id }); }} data-testid={`button-add-subcategory-${c.id}`}><Plus className="mr-1 h-4 w-4" />Add subcategory</Button>
              </div>
            } />
            {kids.length > 0 && <ol className="ml-4 space-y-2 border-l-2 border-dashed border-lime-200 pl-4 sm:ml-8" data-testid={`list-subcategories-${c.id}`}>
              {kids.map((k, j) => <li key={k.id}>
                <CategoryRow child {...rowProps(k, kids, j)} footer={
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                    <span>Only coaches linked to this subcategory appear when members select it.</span>
                    <a href="/admin/trainer-profiles" className="inline-flex items-center gap-1 font-medium text-lime-700 underline" data-testid={`link-assign-profiles-${k.id}`}><UserPlus className="h-3.5 w-3.5" />Assign profiles</a>
                  </div>
                } />
              </li>)}
            </ol>}
          </li>;
        })}
      </ol>}

    <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>{
          editing && "category" in editing ? (editing.category.parentId ? "Edit subcategory" : "Edit category")
            : parentTitle ? `New subcategory in ${parentTitle}` : "New category"
        }</DialogTitle></DialogHeader>
        {editing !== null && <CoachCategoryEditor category={"category" in editing ? editing.category : null} saving={create.isPending || update.isPending} error={formError} onSave={save} onCancel={() => setEditing(null)} />}
      </DialogContent>
    </Dialog>
  </div>;
}
