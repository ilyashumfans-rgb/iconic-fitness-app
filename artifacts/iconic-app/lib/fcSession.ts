import AsyncStorage from "@react-native-async-storage/async-storage";

import { staffFetch } from "@/lib/staffSession";

/**
 * Franchise Consultant login session: cookie session on the API (`POST /api/fc/login`).
 * The profile is cached only so the dashboard paints immediately; `/fc/me` stays the
 * source of truth (401 → back to the login screen).
 */
export type FcProfile = {
  id: number;
  name: string;
  username: string;
  email: string;
  mobile: string;
  designation: string;
  city: string;
  monthlyTarget: number;
};

const STORE_KEY = "fcSession:v1";

export const fcFetch = staffFetch;

export async function saveFcProfile(p: FcProfile): Promise<void> {
  await AsyncStorage.setItem(STORE_KEY, JSON.stringify(p)).catch(() => undefined);
}

export async function loadFcProfile(): Promise<FcProfile | null> {
  try {
    const raw = await AsyncStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<FcProfile>;
    if (typeof p?.id !== "number" || typeof p?.name !== "string") return null;
    return p as FcProfile;
  } catch {
    return null;
  }
}

export async function clearFcProfile(): Promise<void> {
  await AsyncStorage.removeItem(STORE_KEY).catch(() => undefined);
}

/** Write helper: returns the parsed body, or throws an Error with the server's message. */
export async function fcSend<T>(path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fcFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection.");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? (res.status === 401 ? "Your session ended. Please log in again." : "Could not save right now."));
  return data;
}
