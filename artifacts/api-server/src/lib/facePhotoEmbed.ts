import { createRequire } from "node:module";
import path from "node:path";
import sharp from "sharp";
import type { Descriptor } from "./faceMatch";

/**
 * Server-side face embedding for stored CRM profile photos, using the same
 * open-source recognition model the kiosk runs in the browser, so photo
 * templates are directly comparable with live kiosk captures.
 */
type FaceApi = typeof import("@vladmandic/face-api");
const require = createRequire(import.meta.url);
let loading: Promise<FaceApi> | null = null;

function loadEngine(): Promise<FaceApi> {
  loading ??= (async () => {
    const faceapi = require("@vladmandic/face-api/dist/face-api.node-wasm.js") as FaceApi;
    const tf = faceapi.tf as unknown as { setBackend: (name: string) => Promise<boolean>; ready: () => Promise<void> };
    await tf.setBackend("wasm");
    await tf.ready();
    const dir = path.join(path.dirname(require.resolve("@vladmandic/face-api/package.json")), "model");
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromDisk(dir),
      faceapi.nets.faceLandmark68Net.loadFromDisk(dir),
      faceapi.nets.faceRecognitionNet.loadFromDisk(dir),
    ]);
    return faceapi;
  })().catch((error) => { loading = null; throw error; });
  return loading;
}

export type PhotoEmbedResult =
  | { kind: "ok"; descriptor: Descriptor; score: number }
  | { kind: "no_face" | "multiple_faces" | "low_quality" | "download_failed" | "unreadable" };

const MIN_SCORE = 0.6;
const MIN_FACE_PX = 40;

/** Downloads one photo and returns a single-face descriptor. Never stores the image. */
export async function embedPhotoUrl(url: string, timeoutMs = 10_000): Promise<PhotoEmbedResult> {
  let buf: Buffer;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { kind: "download_failed" };
    buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) return { kind: "unreadable" };
  } catch {
    return { kind: "download_failed" };
  }
  let raw: { data: Buffer; info: { width: number; height: number } };
  try {
    raw = await sharp(buf).rotate().resize(800, 800, { fit: "inside", withoutEnlargement: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  } catch {
    return { kind: "unreadable" };
  }
  const faceapi = await loadEngine();
  const tensor = faceapi.tf.tensor3d(new Uint8Array(raw.data), [raw.info.height, raw.info.width, 3]);
  try {
    const results = await faceapi
      .detectAllFaces(tensor as never, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptors();
    if (results.length === 0) return { kind: "no_face" };
    // CRM photos are small desk captures; the member is the largest face. Small
    // background faces are ignored, but a second face of similar size is refused.
    const sorted = [...results].sort((x, y) => y.detection.box.height - x.detection.box.height);
    const best = sorted[0]!;
    if (sorted.slice(1).some((r) => r.detection.score >= MIN_SCORE && r.detection.box.height >= best.detection.box.height * 0.5)) {
      return { kind: "multiple_faces" };
    }
    if (best.detection.score < MIN_SCORE || best.detection.box.height < MIN_FACE_PX) return { kind: "low_quality" };
    return { kind: "ok", descriptor: Array.from(best.descriptor), score: best.detection.score };
  } finally {
    tensor.dispose();
  }
}
