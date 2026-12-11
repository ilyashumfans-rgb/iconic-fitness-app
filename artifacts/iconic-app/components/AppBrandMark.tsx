import { useEffect, useState } from "react";
import { AppState, type ImageStyle, type StyleProp } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import {
  getGetAppIconSettingsQueryKey,
  useGetAppIconSettings,
} from "@workspace/api-client-react";
import { resolveImageUrl } from "@/lib/images";

const DEFAULT_MARK = require("@/assets/images/auth-logo-mark.png");

export function AppBrandMark({
  style,
  accessibilityLabel = "Iconic Fitness",
}: {
  style: StyleProp<ImageStyle>;
  accessibilityLabel?: string;
}) {
  const queryClient = useQueryClient();
  const settings = useGetAppIconSettings({
    query: {
      queryKey: getGetAppIconSettingsQueryKey(),
      staleTime: 0,
      refetchOnMount: "always",
      refetchOnReconnect: "always",
      refetchInterval: 30_000,
      refetchIntervalInBackground: false,
    },
  });
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const remoteUrl = resolveImageUrl(settings.data?.iconUrl);
  const useRemote = Boolean(remoteUrl && remoteUrl !== failedUrl);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void queryClient.invalidateQueries({
          queryKey: getGetAppIconSettingsQueryKey(),
        });
      }
    });
    return () => subscription.remove();
  }, [queryClient]);

  return (
    <Image
      source={useRemote ? { uri: remoteUrl! } : DEFAULT_MARK}
      style={style}
      contentFit="contain"
      accessibilityLabel={accessibilityLabel}
      onError={useRemote ? () => setFailedUrl(remoteUrl ?? null) : undefined}
    />
  );
}
