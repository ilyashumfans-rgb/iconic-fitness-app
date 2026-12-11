import { useState } from "react";
import { Check, Image as ImageIcon, Loader2, RotateCcw } from "lucide-react";
import {
  getGetAppIconSettingsQueryKey,
  useGetAppIconSettings,
  useSetAppIconSettings,
} from "@workspace/api-client-react";
import { AdminCard, AdminLayout } from "@/components/admin/AdminLayout";
import FileUpload from "@/components/FileUpload";
import { useQueryClient } from "@tanstack/react-query";

type Notice = { kind: "success" | "error"; text: string };

export default function AdminAppBranding() {
  const queryClient = useQueryClient();
  const settings = useGetAppIconSettings({
    query: {
      queryKey: getGetAppIconSettingsQueryKey(),
      staleTime: 0,
    },
  });
  const update = useSetAppIconSettings();
  const [notice, setNotice] = useState<Notice | null>(null);
  const iconUrl = settings.data?.iconUrl ?? null;

  const saveIcon = (nextIconUrl: string | null) => {
    setNotice(null);
    update.mutate(
      { data: { iconUrl: nextIconUrl } },
      {
        onSuccess: (saved) => {
          queryClient.setQueryData(getGetAppIconSettingsQueryKey(), saved);
          setNotice({
            kind: "success",
            text: nextIconUrl
              ? "App icon updated. Compatible mobile apps will refresh it automatically."
              : "The built-in app icon is active again.",
          });
        },
        onError: (error) => {
          setNotice({
            kind: "error",
            text: error instanceof Error ? error.message : "Could not update the app icon.",
          });
        },
      },
    );
  };

  return (
    <AdminLayout title="App branding">
      <div className="mx-auto max-w-4xl">
        <AdminCard className="p-5 sm:p-7">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lime-100 text-lime-700">
              <ImageIcon className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Iconic Fitness app icon</h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
                For best results, upload a square PNG, JPG, or WebP. The mobile app needs one version with live branding first; after that, new uploads update in-app marks remotely. The phone’s home-screen icon does not change here.
              </p>
            </div>
          </div>

          <div className="mt-6 grid gap-6 sm:grid-cols-[180px_1fr] sm:items-center">
            <div
              className="flex aspect-square w-40 items-center justify-center overflow-hidden rounded-3xl border border-slate-200 bg-slate-950 p-4 shadow-sm"
              role="img"
              aria-label="Current app icon preview"
            >
              {settings.isLoading ? (
                <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-label="Loading app icon" />
              ) : iconUrl ? (
                <img src={iconUrl} alt="Current Iconic Fitness app icon" className="h-full w-full object-contain" />
              ) : (
                <div className="flex h-full w-full items-center justify-center rounded-2xl border border-white/10 bg-gradient-to-br from-lime-400 to-green-800 text-white">
                  <ImageIcon className="h-12 w-12" aria-hidden="true" />
                </div>
              )}
            </div>

            <div className="space-y-3">
              <FileUpload
                label={update.isPending ? "Updating icon…" : "Upload new icon"}
                accept="image/png,image/jpeg,image/webp"
                onUploaded={(urls) => {
                  const uploadedUrl = urls[0];
                  if (uploadedUrl) saveIcon(uploadedUrl);
                }}
              />
              <p className="text-xs leading-5 text-slate-500">
                Uploading saves and activates the icon automatically. Open apps refresh within 30 seconds or when they return to the foreground; other devices fetch it the next time they connect.
              </p>
              {iconUrl && (
                <button
                  type="button"
                  onClick={() => saveIcon(null)}
                  disabled={update.isPending}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  data-testid="button-reset-app-icon"
                >
                  <RotateCcw className="h-4 w-4" />
                  Reset to built-in icon
                </button>
              )}
            </div>
          </div>

          {settings.isError && (
            <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              Could not load the current app icon. Retry by refreshing this page.
            </p>
          )}
          {notice && (
            <p
              role={notice.kind === "error" ? "alert" : "status"}
              className={`mt-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                notice.kind === "success"
                  ? "border-green-200 bg-green-50 text-green-800"
                  : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {notice.kind === "success" && <Check className="h-4 w-4 shrink-0" />}
              {notice.text}
            </p>
          )}
        </AdminCard>
      </div>
    </AdminLayout>
  );
}
