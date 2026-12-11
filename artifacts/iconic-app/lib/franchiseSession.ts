import AsyncStorage from "@react-native-async-storage/async-storage";

import { staffFetch } from "@/lib/staffSession";

/**
 * Franchisee login session. Like the studio login it is a cookie session on the API
 * (`POST /api/franchise/login`); the profile is cached so the dashboard can paint
 * immediately, while `/franchise/me` stays the source of truth (401 → back to login).
 */
export type FranchiseBranch = { id: number; name: string; area: string };
export type FranchiseProfile = {
  id: number;
  name: string;
  username: string;
  email: string;
  phone: string;
  utilizationTarget: number;
  branches: FranchiseBranch[];
};

const STORE_KEY = "franchiseSession:v1";
const BRANCH_KEY = "franchiseBranch:v1";

export const franchiseFetch = staffFetch;

export async function saveFranchiseProfile(p: FranchiseProfile): Promise<void> {
  await AsyncStorage.setItem(STORE_KEY, JSON.stringify(p)).catch(() => undefined);
}

export async function loadFranchiseProfile(): Promise<FranchiseProfile | null> {
  try {
    const raw = await AsyncStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<FranchiseProfile>;
    if (typeof p?.id !== "number" || typeof p?.name !== "string" || !Array.isArray(p.branches)) return null;
    return p as FranchiseProfile;
  } catch {
    return null;
  }
}

export async function clearFranchiseProfile(): Promise<void> {
  await AsyncStorage.multiRemove([STORE_KEY, BRANCH_KEY]).catch(() => undefined);
}

export async function saveFranchiseBranch(id: number): Promise<void> {
  await AsyncStorage.setItem(BRANCH_KEY, String(id)).catch(() => undefined);
}

export async function loadFranchiseBranch(): Promise<number | null> {
  const raw = await AsyncStorage.getItem(BRANCH_KEY).catch(() => null);
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : null;
}
