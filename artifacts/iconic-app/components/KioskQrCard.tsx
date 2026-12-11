import { customFetch } from "@workspace/api-client-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert, Platform, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";

type KioskQr = { token: string; svg: string; version: number; issuedAt: string };

/**
 * Personal attendance QR for branch kiosks. The code holds only an opaque,
 * server-signed reference; never cached to disk (personal data is memory-only).
 */
export function KioskQrCard({ accountId }: { accountId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["/api/attendance/kiosk-qr", accountId];
  const query = useQuery({
    queryKey,
    queryFn: () => customFetch<KioskQr>("/api/attendance/kiosk-qr", { method: "GET" }),
    staleTime: 5 * 60_000,
  });
  const [busy, setBusy] = useState(false);

  const rotate = async () => {
    setBusy(true);
    try {
      const next = await customFetch<KioskQr>("/api/attendance/kiosk-qr/rotate", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      queryClient.setQueryData(queryKey, next);
    } catch {
      Alert.alert("Could not replace your QR", "Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const confirmRotate = () => {
    const message = "Your current code will stop working at every kiosk.";
    if (Platform.OS === "web") {
      if (window.confirm(`Create a new QR code? ${message}`)) void rotate();
      return;
    }
    Alert.alert("Create a new QR code?", message, [
      { text: "Cancel", style: "cancel" },
      { text: "Replace", style: "destructive", onPress: () => void rotate() },
    ]);
  };

  return <Card style={{ gap: 12, alignItems: "center" }}>
    <AppText weight="700" size={18} style={{ alignSelf: "flex-start" }}>Kiosk attendance QR</AppText>
    <AppText muted style={{ alignSelf: "flex-start" }}>Choose Member on the branch kiosk and show this code. Scan once when you arrive and again when you leave.</AppText>
    <View style={{ backgroundColor: "#ffffff", padding: 12, borderRadius: 16, borderWidth: 4, borderColor: "#7FC240" }}>
      {query.data ? <SvgXml xml={query.data.svg} width={200} height={200} testID="img-kiosk-qr" />
        : <View style={{ width: 200, height: 200, alignItems: "center", justifyContent: "center" }}>
          <AppText muted>{query.isError ? "Could not load your QR." : "Loading…"}</AppText>
        </View>}
    </View>
    {query.isError ? <Button label="Retry" variant="secondary" onPress={() => { void query.refetch(); }} /> : null}
    <AppText muted size={12}>The code contains no personal details. If someone else has a copy, replace it.</AppText>
    <Button label={busy ? "Replacing…" : "Replace code"} variant="secondary" disabled={busy || !query.data} onPress={confirmRotate} />
  </Card>;
}
