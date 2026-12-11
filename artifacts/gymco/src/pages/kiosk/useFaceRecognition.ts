import { useEffect, useRef, useState } from "react";
import { analyseFrame, loadFaceModels, qualityFeedback } from "@/lib/faceEngine";
import { LivenessTracker, stepPrompt } from "@/lib/faceLiveness";
import { kioskApi, type ScanResult, type StoredDevice } from "@/lib/kioskClient";

export type FaceUiState =
  | { kind: "off" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "searching" }
  | { kind: "adjust"; message: string }
  | { kind: "multiple" }
  | { kind: "challenge"; message: string; progress: number }
  | { kind: "checking" };

const CHALLENGE_TIMEOUT_MS = 12_000;
const TICK_MS = 150;

/**
 * Continuously watches the kiosk camera (the same video the QR scanner uses)
 * for a single face, runs the liveness challenge and asks the server to
 * identify. Never sends images. Pauses while a QR scan or result is showing.
 */
export function useFaceRecognition(opts: {
  device: StoredDevice;
  enabled: boolean;
  paused: boolean;
  onResult: (r: ScanResult) => void;
  onError: (error: unknown) => void;
}): FaceUiState {
  const [state, setState] = useState<FaceUiState>({ kind: "off" });
  const pausedRef = useRef(opts.paused);
  pausedRef.current = opts.paused;
  const cbRef = useRef(opts);
  cbRef.current = opts;

  useEffect(() => {
    if (!opts.enabled) { setState({ kind: "off" }); return; }
    let stopped = false;
    let timer = 0;
    let tracker: LivenessTracker | null = null;
    let challenge: { token: string; startedAt: number } | null = null;
    let stable = 0;
    let multi = 0;
    let lastFaceAt = 0;
    let cooldownUntil = 0;
    let multiReported = false;
    const set = (s: FaceUiState) => { if (!stopped) setState(s); };
    const reset = () => { tracker = null; challenge = null; stable = 0; };

    const run = async () => {
      setState({ kind: "loading" });
      let faceapi;
      try {
        faceapi = await loadFaceModels();
      } catch {
        set({ kind: "error", message: "Face recognition unavailable — please scan your QR." });
        return;
      }
      const tick = async () => {
        if (stopped) return;
        try {
          const video = document.querySelector<HTMLVideoElement>("#kiosk-camera video");
          if (pausedRef.current || Date.now() < cooldownUntil || !video || video.readyState < 2) {
            if (pausedRef.current) reset();
            return;
          }
          const frame = await analyseFrame(faceapi, video, tracker?.wantsDescriptor ?? false);
          if (stopped || pausedRef.current) return;
          if (frame.faces > 1) {
            multi += 1;
            reset();
            if (multi >= 3) {
              set({ kind: "multiple" });
              if (!multiReported) { multiReported = true; kioskApi.faceEvent(cbRef.current.device, "face_multiple").catch(() => undefined); }
            }
            return;
          }
          multi = 0;
          if (!frame.face) {
            if (Date.now() - lastFaceAt > 1500) { multiReported = false; reset(); set({ kind: "searching" }); }
            return;
          }
          lastFaceAt = Date.now();
          const face = frame.face;

          if (!tracker || !challenge) {
            const feedback = qualityFeedback(face.quality);
            if (feedback) { stable = 0; set({ kind: "adjust", message: feedback }); return; }
            if (Math.abs(face.quality.yaw) > 0.12) { stable = 0; set({ kind: "adjust", message: "Look straight at the camera" }); return; }
            stable += 1;
            if (stable < 3) { set({ kind: "adjust", message: "Hold still…" }); return; }
            const c = await kioskApi.faceChallenge(cbRef.current.device);
            if (stopped) return;
            tracker = new LivenessTracker(c.steps);
            challenge = { token: c.token, startedAt: Date.now() };
            set({ kind: "challenge", message: stepPrompt(tracker.current, 0), progress: 0 });
            return;
          }

          tracker.add(face);
          if (tracker.done) {
            set({ kind: "checking" });
            const body = { challenge: challenge.token, probes: tracker.probes, liveness: tracker.report() };
            reset();
            try {
              const r = await kioskApi.faceIdentify(cbRef.current.device, body);
              cbRef.current.onResult(r);
            } finally {
              cooldownUntil = Date.now() + 6000;
            }
            return;
          }
          if (Date.now() - challenge.startedAt > CHALLENGE_TIMEOUT_MS) {
            reset();
            cooldownUntil = Date.now() + 2500;
            kioskApi.faceEvent(cbRef.current.device, "face_liveness_failed").catch(() => undefined);
            set({ kind: "adjust", message: "Let's try that again — or scan your QR" });
            return;
          }
          const progress = tracker.completed.length / (tracker.steps.length + 1);
          set({ kind: "challenge", message: stepPrompt(tracker.current, face.quality.yaw), progress });
        } catch (error) {
          reset();
          cooldownUntil = Date.now() + 4000;
          cbRef.current.onError(error);
        } finally {
          if (!stopped) timer = window.setTimeout(() => void tick(), TICK_MS);
        }
      };
      void tick();
    };
    void run();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [opts.enabled]);

  return state;
}
