// Tracks one active liveness challenge (blink + head turn in a server-chosen
// order) plus passive signals (glare, non-rigid landmark movement), and
// collects the face embeddings sent with the identification request.
import { normaliseShape, shapeChange, type FaceFrame } from "./faceEngine";

export type LivenessStep = "blink" | "turn";
export const BLINK_RATIO = 0.65;
export const TURN_YAW = 0.22;
const FRONTAL_YAW = 0.1;

export class LivenessTracker {
  private earSamples: number[] = [];
  private earMin = Infinity;
  private yawMin = Infinity;
  private yawMax = -Infinity;
  private glare = 0;
  private deformation = 0;
  private reference: { x: number; y: number }[] | null = null;
  private frames = 0;
  private readonly startedAt = Date.now();
  readonly completed: LivenessStep[] = [];
  readonly probes: number[][] = [];

  constructor(readonly steps: LivenessStep[]) {}

  get current(): LivenessStep | null { return this.steps[this.completed.length] ?? null; }
  get done(): boolean {
    // Server requires at least 8 frames over 500 ms; never finish before that.
    return this.completed.length === this.steps.length && this.probes.length >= 2
      && this.frames >= 8 && Date.now() - this.startedAt >= 500;
  }
  /** True when the next frame should include an embedding. */
  get wantsDescriptor(): boolean {
    return this.probes.length === 0 || (this.completed.length === this.steps.length && this.probes.length < 2);
  }

  private get baseline(): number {
    const sorted = [...this.earSamples].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length * 0.75)] ?? 0;
  }

  /** Feeds one single-face frame. Returns the frame's yaw so the caller can prompt. */
  add(frame: NonNullable<FaceFrame["face"]>) {
    this.frames += 1;
    const { yaw } = frame.quality;
    this.earSamples.push(frame.ear);
    if (this.earSamples.length > 40) this.earSamples.shift();
    this.earMin = Math.min(this.earMin, frame.ear);
    this.yawMin = Math.min(this.yawMin, yaw);
    this.yawMax = Math.max(this.yawMax, yaw);
    this.glare = Math.max(this.glare, frame.glare);
    const shape = normaliseShape(frame.shape);
    if (!this.reference) this.reference = shape;
    else this.deformation = Math.max(this.deformation, shapeChange(this.reference, shape));

    const step = this.current;
    if (step === "blink" && this.earSamples.length >= 4 && frame.ear <= this.baseline * BLINK_RATIO) this.completed.push("blink");
    else if (step === "turn" && Math.abs(yaw) >= TURN_YAW) this.completed.push("turn");

    // Embeddings: one frontal at the start, one frontal after the challenge.
    if (frame.descriptor && Math.abs(yaw) <= FRONTAL_YAW && this.wantsDescriptor && frame.ear > this.baseline * 0.8) {
      this.probes.push(frame.descriptor);
    }
  }

  report() {
    return {
      completed: this.completed,
      earBaseline: round(this.baseline), earMin: round(Number.isFinite(this.earMin) ? this.earMin : 0),
      yawMin: round(Number.isFinite(this.yawMin) ? this.yawMin : 0), yawMax: round(Number.isFinite(this.yawMax) ? this.yawMax : 0),
      frames: this.frames, durationMs: Date.now() - this.startedAt,
      glare: round(this.glare), deformation: round(this.deformation),
    };
  }
}
const round = (n: number) => Math.round(n * 10000) / 10000;

export function stepPrompt(step: LivenessStep | null, yaw: number): string {
  if (step === "blink") return "Blink your eyes";
  if (step === "turn") return "Slowly turn your head to one side";
  return Math.abs(yaw) > FRONTAL_YAW ? "Now look straight at the camera" : "Hold still…";
}
