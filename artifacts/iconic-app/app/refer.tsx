import { useAuth } from "@clerk/expo";
import { Feather } from "@expo/vector-icons";
import {
  getGetMyIconicRewardsQueryKey,
  getGetMyReferralInfoQueryKey,
  useApplyIconicRewardsReferralCode,
  useApplyReferralCode,
  useClaimIconicRewardsGift,
  useGetMyIconicRewards,
  useGetMyReferralInfo,
  useListGyms,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, Share, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Field } from "@/components/Field";
import { ModalHeader } from "@/components/ModalHeader";
import { Screen } from "@/components/Screen";
import { EmptyState, ErrorView, LoadingView } from "@/components/ui-bits";
import { useColors } from "@/hooks/useColors";
import { memberAuthHref } from "@/lib/memberAuth";

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

export default function ReferScreen() {
  const colors = useColors();
  const { isLoaded, isSignedIn } = useAuth();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ code?: string }>();

  const infoQuery = useGetMyReferralInfo({
    query: {
      enabled: isLoaded && !!isSignedIn,
      queryKey: getGetMyReferralInfoQueryKey(),
    },
  });
  const rewardsQuery = useGetMyIconicRewards({
    query: {
      enabled: isLoaded && !!isSignedIn,
      queryKey: getGetMyIconicRewardsQueryKey(),
    },
  });
  const gymsQuery = useListGyms({});
  const applyCode = useApplyReferralCode();
  const applyIconicCode = useApplyIconicRewardsReferralCode();
  const claimGift = useClaimIconicRewardsGift();
  const [codeInput, setCodeInput] = useState("");
  const [applying, setApplying] = useState(false);
  const [iconicCodeInput, setIconicCodeInput] = useState("");
  const [applyingIconic, setApplyingIconic] = useState(false);
  const [selectedGymId, setSelectedGymId] = useState<number | null>(null);

  useEffect(() => {
    const code = Array.isArray(params.code) ? params.code[0] : params.code;
    if (code) setIconicCodeInput((current) => current || code.toUpperCase());
  }, [params.code]);

  if (isLoaded && !isSignedIn) {
    const code = Array.isArray(params.code) ? params.code[0] : params.code;
    const returnPath = code ? `/refer?code=${encodeURIComponent(code)}` : "/refer";
    return <Redirect href={memberAuthHref(returnPath)} />;
  }

  const info = infoQuery.data;
  const rewards = rewardsQuery.data;

  async function onShare() {
    if (!info) return;
    try {
      await Share.share({
        message: `Join me on Iconic Fitness! Use my referral code ${info.code} when you sign up and I earn rewards when you make your first purchase. Download the Iconic Fitness app to get started.`,
      });
    } catch {
      // user dismissed the share sheet — nothing to do
    }
  }

  async function onShareIconicRewards() {
    if (!rewards) return;
    try {
      await Share.share({
        message: `Join Iconic Fitness and use my ICONIC REWARDS code ${rewards.referralCode} before your first membership purchase. ${rewards.shareLink}`,
      });
    } catch {
      // The share sheet was dismissed.
    }
  }

  async function onApply() {
    const code = codeInput.trim().toUpperCase();
    if (code.length < 4) {
      Alert.alert("Enter a code", "Please enter a valid referral code.");
      return;
    }
    setApplying(true);
    try {
      await applyCode.mutateAsync({ data: { code } });
      setCodeInput("");
      await queryClient.invalidateQueries({
        queryKey: getGetMyReferralInfoQueryKey(),
      });
      Alert.alert(
        "Code applied",
        "Your friend will earn rewards when you make your first purchase.",
      );
    } catch (err) {
      Alert.alert(
        "Could not apply code",
        err instanceof Error ? err.message : "Please try again.",
      );
    } finally {
      setApplying(false);
    }
  }

  async function onApplyIconicRewardsCode() {
    const code = iconicCodeInput.trim().toUpperCase();
    if (code.length < 4) {
      Alert.alert("Enter a code", "Please enter a valid ICONIC REWARDS code.");
      return;
    }
    setApplyingIconic(true);
    try {
      await applyIconicCode.mutateAsync({ data: { code } });
      setIconicCodeInput("");
      await queryClient.invalidateQueries({
        queryKey: getGetMyIconicRewardsQueryKey(),
      });
      Alert.alert(
        "Code registered",
        "Your friend's referral is recorded. Their rewards depend on a verified membership payment.",
      );
    } catch (err) {
      Alert.alert(
        "Could not apply code",
        err instanceof Error ? err.message : "Please try again.",
      );
    } finally {
      setApplyingIconic(false);
    }
  }

  async function onClaimGift(claimId: number) {
    if (!selectedGymId) {
      Alert.alert("Choose a branch", "Select the branch where you want to collect the gift.");
      return;
    }
    try {
      await claimGift.mutateAsync({
        claimId,
        data: { gymId: selectedGymId },
      });
      await queryClient.invalidateQueries({
        queryKey: getGetMyIconicRewardsQueryKey(),
      });
      Alert.alert("Gift requested", "The selected branch will prepare your gift.");
    } catch (err) {
      Alert.alert(
        "Could not request gift",
        err instanceof Error ? err.message : "Please try again.",
      );
    }
  }

  return (
    <Screen contentContainerStyle={{ paddingBottom: 40 }}>
      <ModalHeader title="Refer & Earn" />

      {infoQuery.isLoading || rewardsQuery.isLoading ? (
        <LoadingView />
      ) : infoQuery.isError || rewardsQuery.isError || !info || !rewards ? (
        <ErrorView
          onRetry={() => {
            void infoQuery.refetch();
            void rewardsQuery.refetch();
          }}
        />
      ) : (
        <View style={{ gap: 14 }}>
          <Card>
            <View
              style={{
                borderRadius: 16,
                padding: 18,
                backgroundColor: "#0B0B0B",
                borderWidth: 1,
                borderColor: "#B6FF35",
                gap: 14,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Feather name="award" size={22} color="#B6FF35" />
                <View>
                  <AppText weight="700" size={16} color="#B6FF35">
                    ICONIC REWARDS
                  </AppText>
                  <AppText size={10} color="#C0C0C0">
                    YOUR LOYALTY. YOUR REWARDS.
                  </AppText>
                </View>
              </View>
              <View
                style={{
                  borderRadius: 14,
                  padding: 16,
                  backgroundColor: "#151515",
                  borderLeftWidth: 4,
                  borderLeftColor: rewards.tier.color,
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <AppText muted size={11}>DIGITAL TIER CARD</AppText>
                    <AppText weight="700" size={18} color={rewards.tier.color}>
                      {rewards.tier.label}
                    </AppText>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <AppText muted size={11}>SUCCESSFUL REFERRALS</AppText>
                    <AppText weight="700" size={20}>
                      {rewards.qualifiedReferrals}
                    </AppText>
                  </View>
                </View>
                <AppText muted size={11} style={{ marginTop: 12 }}>
                  {rewards.referralCode}
                </AppText>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {[
                  ["Available", rewards.pointsAvailable],
                  ["Pending", rewards.pointsPending],
                  ["Earned", rewards.pointsEarned],
                  ["Redeemed", rewards.pointsRedeemed],
                ].map(([label, amount]) => (
                  <View
                    key={String(label)}
                    style={{
                      width: "48%",
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: "#151515",
                    }}
                  >
                    <AppText muted size={11}>{label}</AppText>
                    <AppText weight="700" size={18} color={label === "Available" ? "#B6FF35" : undefined}>
                      {Number(amount).toLocaleString("en-IN")}
                    </AppText>
                  </View>
                ))}
              </View>
              <AppText muted size={11}>
                100 Iconic Rewards = ₹10 · membership redemption is capped at 20% of the invoice.
              </AppText>
              {rewards.pointsDebt > 0 ? (
                <AppText size={11} color="#F2B84B">
                  Future reward credits will first recover {rewards.pointsDebt.toLocaleString("en-IN")} reversed points.
                </AppText>
              ) : null}
              {rewards.nextMilestoneCount ? (
                <View style={{ gap: 6 }}>
                  <AppText size={12}>
                    {rewards.qualifiedReferrals} of {rewards.nextMilestoneCount} referrals toward the next reward milestone
                  </AppText>
                  <View style={{ height: 7, borderRadius: 8, backgroundColor: "#333", overflow: "hidden" }}>
                    <View
                      style={{
                        height: "100%",
                        width: `${Math.min(100, (rewards.qualifiedReferrals / rewards.nextMilestoneCount) * 100)}%`,
                        backgroundColor: "#B6FF35",
                      }}
                    />
                  </View>
                  <AppText muted size={11}>
                    Milestone total: {rewards.nextMilestoneTotalPoints?.toLocaleString("en-IN")} points
                  </AppText>
                </View>
              ) : (
                <AppText size={12} color="#B6FF35">
                  You reached the 100-referral Iconic milestone.
                </AppText>
              )}
              <Button label="Share your ICONIC REWARDS code" onPress={onShareIconicRewards} icon="share-2" />
            </View>
          </Card>

          {!rewards.appliedReferralCode ? (
            <Card>
              <AppText weight="700" size={15} style={{ marginBottom: 4 }}>
                Use a friend’s ICONIC REWARDS code
              </AppText>
              <AppText muted size={12} style={{ marginBottom: 12 }}>
                Register it before buying a membership. Existing members and customers with a prior membership purchase are not eligible.
              </AppText>
              <Field
                label="ICONIC REWARDS code"
                value={iconicCodeInput}
                onChangeText={setIconicCodeInput}
                placeholder="IR-XXXXXXXX"
                autoCapitalize="characters"
              />
              <View style={{ height: 12 }} />
              <Button
                label="Register code"
                onPress={onApplyIconicRewardsCode}
                loading={applyingIconic}
              />
            </Card>
          ) : (
            <Card>
              <AppText weight="600" size={13}>
                Your ICONIC REWARDS referral is registered
              </AppText>
              <AppText muted size={12} style={{ marginTop: 4 }}>
                Code {rewards.appliedReferralCode} was recorded before purchase.
              </AppText>
            </Card>
          )}

          <Card>
            <AppText weight="700" size={15} style={{ marginBottom: 10 }}>
              Rewards expiring soon
            </AppText>
            {rewards.expiring.length === 0 ? (
              <AppText muted size={12}>No available credits are close to expiry.</AppText>
            ) : (
              <View style={{ gap: 10 }}>
                {rewards.expiring.map((credit, index) => (
                  <View key={`${credit.expiresAt}-${index}`} style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <AppText size={13}>{credit.points.toLocaleString("en-IN")} points</AppText>
                    <AppText muted size={12}>Expires {formatWhen(credit.expiresAt)}</AppText>
                  </View>
                ))}
              </View>
            )}
          </Card>

          <Card>
            <AppText weight="700" size={15} style={{ marginBottom: 10 }}>
              Referral payment status
            </AppText>
            {rewards.referrals.length === 0 ? (
              <AppText muted size={12}>No ICONIC REWARDS referrals yet.</AppText>
            ) : (
              <View style={{ gap: 12 }}>
                {rewards.referrals.map((referral) => (
                  <View key={referral.id} style={{ borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 10 }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                      <AppText weight="600" size={13} style={{ flex: 1 }}>{referral.referredName}</AppText>
                      <AppText size={11} color={referral.status === "qualified" ? colors.success : colors.mutedForeground}>
                        {referral.status.replaceAll("_", " ")}
                      </AppText>
                    </View>
                    <AppText muted size={11} style={{ marginTop: 3 }}>
                      {referral.branchName || "Membership not purchased"} · payment {referral.paymentStatus.replaceAll("_", " ")}
                    </AppText>
                    {referral.eligibleAt ? (
                      <AppText muted size={11}>Validation ends {formatWhen(referral.eligibleAt)}</AppText>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
          </Card>

          <Card>
            <AppText weight="700" size={15} style={{ marginBottom: 10 }}>
              Physical gifts
            </AppText>
            {gymsQuery.data?.length ? (
              <View style={{ gap: 6, marginBottom: 12 }}>
                <AppText muted size={11}>Choose a collection branch for your gift request</AppText>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {gymsQuery.data.map((gym) => (
                    <Pressable
                      key={gym.id}
                      onPress={() => setSelectedGymId(gym.id)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        borderRadius: 20,
                        borderWidth: 1,
                        borderColor: selectedGymId === gym.id ? colors.primary : colors.border,
                        backgroundColor: selectedGymId === gym.id ? `${colors.primary}18` : "transparent",
                      }}
                    >
                      <AppText size={11} color={selectedGymId === gym.id ? colors.primary : undefined}>
                        {gym.name}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            <View style={{ gap: 12 }}>
              {rewards.gifts.map((gift) => (
                <View
                  key={gift.milestoneCount}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: colors.border,
                    gap: 5,
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <AppText weight="600" size={13} style={{ flex: 1 }}>{gift.name}</AppText>
                    <AppText muted size={11}>{gift.milestoneCount} referrals</AppText>
                  </View>
                  <AppText muted size={11}>{gift.description}</AppText>
                  <AppText size={11} color={gift.status === "locked" ? colors.mutedForeground : colors.primary}>
                    {gift.status.replaceAll("_", " ")}
                    {gift.status === "unlocked" ? ` · ${gift.inventory} in stock` : ""}
                  </AppText>
                  {gift.status === "requested" || gift.status === "ready" || gift.status === "collected" ? (
                    <AppText muted size={11}>
                      {gift.note || (gift.status === "ready" ? "Ready for collection" : "")}
                    </AppText>
                  ) : null}
                  {gift.status === "unlocked" && gift.claimId ? (
                    <Button
                      label={gift.inventory > 0 ? "Request this gift" : "Out of stock"}
                      onPress={() => void onClaimGift(gift.claimId!)}
                      loading={claimGift.isPending}
                      disabled={gift.inventory < 1 || !selectedGymId}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          </Card>

          <Card>
            <AppText weight="700" size={15} style={{ marginBottom: 10 }}>
              ICONIC REWARDS transactions
            </AppText>
            {rewards.transactions.length === 0 ? (
              <AppText muted size={12}>Your reward credits and redemptions will appear here.</AppText>
            ) : (
              <View style={{ gap: 10 }}>
                {rewards.transactions.map((transaction) => (
                  <View key={transaction.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <AppText size={12}>{transaction.note}</AppText>
                      <AppText muted size={10}>{formatWhen(transaction.createdAt)}</AppText>
                    </View>
                    <AppText
                      weight="700"
                      size={13}
                      color={transaction.pointsDelta > 0 ? colors.success : colors.foreground}
                    >
                      {transaction.pointsDelta > 0 ? "+" : "−"}
                      {Math.abs(transaction.pointsDelta).toLocaleString("en-IN")}
                    </AppText>
                  </View>
                ))}
              </View>
            )}
          </Card>

          {/* Points balance */}
          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.accent,
                }}
              >
                <Feather name="award" size={22} color={colors.accentForeground} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText muted size={12}>
                  Existing rupee wallet
                </AppText>
                <AppText weight="700" size={26}>
                  {info.balanceInr.toLocaleString("en-IN")}
                </AppText>
                <AppText muted size={11}>
                  1 point = ₹1 · redeem on packages and store orders
                </AppText>
              </View>
            </View>
          </Card>

          {/* Share code */}
          <Card>
            <AppText weight="700" size={15} style={{ marginBottom: 4 }}>
              Your referral code
            </AppText>
            <AppText muted size={12} style={{ marginBottom: 12 }}>
              {info.isActive
                ? info.rewardType === "percent"
                  ? `Earn ${info.rewardValue}% of your friend's first purchase in points.`
                  : `Earn ${info.rewardValue.toLocaleString("en-IN")} points when a friend makes their first purchase.`
                : "The referral program is currently paused — codes can still be shared."}
            </AppText>
            <Pressable
              onPress={onShare}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                padding: 14,
                borderRadius: 12,
                borderWidth: 1,
                borderStyle: "dashed",
                borderColor: colors.primary,
                backgroundColor: `${colors.primary}0D`,
                marginBottom: 12,
              }}
            >
              <AppText weight="700" size={18} color={colors.primary}>
                {info.code}
              </AppText>
              <Feather name="share-2" size={18} color={colors.primary} />
            </Pressable>
            <Button label="Share your code" onPress={onShare} icon="share-2" />
            {info.referredCount > 0 ? (
              <AppText muted size={12} style={{ marginTop: 10, textAlign: "center" }}>
                {info.referredCount} friend{info.referredCount === 1 ? "" : "s"} joined
                with your code
              </AppText>
            ) : null}
          </Card>

          {/* Apply someone's code */}
          {!info.appliedCode ? (
            <Card>
              <AppText weight="700" size={15} style={{ marginBottom: 4 }}>
                Use a legacy Refer & Earn code
              </AppText>
              <AppText muted size={12} style={{ marginBottom: 12 }}>
                This separate code credits your existing ₹1-per-point rupee wallet.
              </AppText>
              <Field
                label="Referral code"
                value={codeInput}
                onChangeText={setCodeInput}
                placeholder="ICN-XXXXXX"
                autoCapitalize="characters"
              />
              <View style={{ height: 12 }} />
              <Button label="Apply code" onPress={onApply} loading={applying} />
            </Card>
          ) : null}

          {/* History */}
          <Card>
            <AppText weight="700" size={15} style={{ marginBottom: 10 }}>
              Points history
            </AppText>
            {info.history.length === 0 ? (
              <EmptyState
                icon="clock"
                title="No activity yet"
                message="Rewards you earn and points you spend will show up here."
              />
            ) : (
              <View style={{ gap: 12 }}>
                {info.history.map((t) => (
                  <View
                    key={t.id}
                    style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
                  >
                    <Feather
                      name={t.amountInr >= 0 ? "arrow-down-left" : "arrow-up-right"}
                      size={16}
                      color={t.amountInr >= 0 ? colors.success : colors.mutedForeground}
                    />
                    <View style={{ flex: 1 }}>
                      <AppText size={13}>{t.label}</AppText>
                      <AppText muted size={11}>
                        {formatWhen(t.createdAt)}
                      </AppText>
                    </View>
                    <AppText
                      weight="700"
                      size={14}
                      color={t.amountInr >= 0 ? colors.success : colors.foreground}
                    >
                      {t.amountInr >= 0 ? "+" : "−"}
                      {Math.abs(t.amountInr).toLocaleString("en-IN")}
                    </AppText>
                  </View>
                ))}
              </View>
            )}
          </Card>
        </View>
      )}
    </Screen>
  );
}
