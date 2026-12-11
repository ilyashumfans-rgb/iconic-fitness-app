// In-browser face detection, landmarks and 128-number embeddings using the
// open-source @vladmandic/face-api models. Images never leave the device:
// only embeddings and simple measurements are sent to the server.
import detectorManifest from "@vladmandic/face-api/model/tiny_face_detector_model-weights_manifest.json";
import detectorBin from "@vladmandic/face-api/model/tiny_face_detector_model.bin?url";
import landmarkManifest from "@vladmandic/face-api/model/face_landmark_68_model-weights_manifest.json";
import landmarkBin from "@vladmandic/face-api/model/face_landmark_68_model.bin?url";
import recognitionManifest from "@vladmandic/face-api/model/face_recognition_model-weights_manifest.json";
import recognitionBin from "@vladmandic/face-api/model/face_recognition_model.bin?url";

type FaceApi = typeof import("@vladmandic/face-api");
type Point = { x: number; y: number };
type Manifest = { weights: unknown[] }[];

let loading: Promise<FaceApi> | null = null;

/** Loads the library and the three models once (about 7 MB, cached by the browser). */
export function loadFaceModels(): Promise<FaceApi> {
  loading ??= (async () => {
    const faceapi = await import("@vladmandic/face-api");
    await (faceapi.tf as unknown as { ready?: () => Promise<void> }).ready?.();
    const load = async (net: { loadFromWeightMap: (m: never) => void }, manifest: Manifest, url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error("Face model could not be downloaded.");
      const map = faceapi.tf.io.decodeWeights(await res.arrayBuffer(), manifest[0]!.weights as never);
      net.loadFromWeightMap(map as never);
    };
    await Promise.all([
      load(faceapi.nets.tinyFaceDetector as never, detectorManifest as Manifest, detectorBin),
      load(faceapi.nets.faceLandmark68Net as never, landmarkManifest as Manifest, landmarkBin),
      load(faceapi.nets.faceRecognitionNet as never, recognitionManifest as Manifest, recognitionBin),
    ]);
    return faceapi;
  })().catch((error) => { loading = null; throw error; });
  return loading;
}

export type FaceQuality = { brightness: number; sharpness: number; faceRatio: number; centerOffset: number; yaw: number };
export type FaceFrame = {
  faces: number;
  /** Only set when exactly one face is in view. */
  face: null | {
    box: { x: number; y: number; width: number; height: number };
    quality: FaceQuality;
    ear: number;
    glare: number;
    shape: Point[];
    descriptor: number[] | null;
  };
  width: number;
  height: number;
};

// Same limits the server re-checks.
export const QUALITY = { minBrightness: 70, maxBrightness: 215, minSharpness: 40, minFaceRatio: 0.22, maxFaceRatio: 0.75, maxCenterOffset: 0.18, turnedYaw: 0.12, maxTurnedCenterOffset: 0.35 };

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function eyeAspect(p: Point[]) {
  return (dist(p[1]!, p[5]!) + dist(p[2]!, p[4]!)) / (2 * dist(p[0]!, p[3]!) || 1);
}

/** Normalised landmarks: centred, unit scale, eye line horizontal. Used to measure non-rigid movement. */
export function normaliseShape(points: Point[]): Point[] {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const le = points.slice(36, 42), re = points.slice(42, 48);
  const l = { x: le.reduce((s, p) => s + p.x, 0) / 6, y: le.reduce((s, p) => s + p.y, 0) / 6 };
  const r = { x: re.reduce((s, p) => s + p.x, 0) / 6, y: re.reduce((s, p) => s + p.y, 0) / 6 };
  const angle = Math.atan2(r.y - l.y, r.x - l.x);
  const cos = Math.cos(-angle), sin = Math.sin(-angle);
  const scale = Math.sqrt(points.reduce((s, p) => s + (p.x - cx) ** 2 + (p.y - cy) ** 2, 0) / points.length) || 1;
  return points.map((p) => {
    const x = (p.x - cx) / scale, y = (p.y - cy) / scale;
    return { x: x * cos - y * sin, y: x * sin + y * cos };
  });
}
export function shapeChange(a: Point[], b: Point[]) {
  return a.reduce((s, p, i) => s + dist(p, b[i]!), 0) / a.length;
}

let scratch: HTMLCanvasElement | null = null;
/** Brightness, sharpness (Laplacian variance) and glare on a small grey crop of the face. */
function measureCrop(source: HTMLVideoElement | HTMLCanvasElement, box: FaceFrame["face"] extends infer F ? F extends { box: infer B } ? B : never : never) {
  const size = 96;
  scratch ??= document.createElement("canvas");
  scratch.width = size;
  scratch.height = size;
  const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const grey = new Float32Array(size * size);
  let sum = 0, clipped = 0;
  for (let i = 0; i < grey.length; i += 1) {
    const g = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
    grey[i] = g;
    sum += g;
    if (g >= 250) clipped += 1;
  }
  let lapSum = 0, lapSq = 0, n = 0;
  for (let y = 1; y < size - 1; y += 1) {
    for (let x = 1; x < size - 1; x += 1) {
      const i = y * size + x;
      const lap = grey[i - 1]! + grey[i + 1]! + grey[i - size]! + grey[i + size]! - 4 * grey[i]!;
      lapSum += lap;
      lapSq += lap * lap;
      n += 1;
    }
  }
  const mean = lapSum / n;
  return { brightness: sum / grey.length, sharpness: lapSq / n - mean * mean, glare: clipped / grey.length };
}

/** Analyses one frame. Descriptors are computed only when asked (they cost the most). */
export async function analyseFrame(faceapi: FaceApi, source: HTMLVideoElement | HTMLCanvasElement, withDescriptor: boolean): Promise<FaceFrame> {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) return { faces: 0, face: null, width, height };
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
  const base = faceapi.detectAllFaces(source, options).withFaceLandmarks();
  const results = withDescriptor ? await base.withFaceDescriptors() : await base;
  if (results.length !== 1) return { faces: results.length, face: null, width, height };
  const r = results[0]!;
  const box = r.detection.box;
  const pts = r.landmarks.positions.map((p) => ({ x: p.x, y: p.y }));
  const leftEye = pts.slice(36, 42), rightEye = pts.slice(42, 48);
  const eyeMid = { x: (pts[39]!.x + pts[42]!.x) / 2, y: (pts[39]!.y + pts[42]!.y) / 2 };
  const interEye = dist(pts[36]!, pts[45]!) || 1;
  // Nose tip offset from the eye midpoint: ~0 facing the camera, grows as the head turns.
  const yaw = (pts[30]!.x - eyeMid.x) / interEye;
  const crop = measureCrop(source, { x: Math.max(0, box.x), y: Math.max(0, box.y), width: Math.min(box.width, width - Math.max(0, box.x)), height: Math.min(box.height, height - Math.max(0, box.y)) });
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const descriptor = withDescriptor && "descriptor" in r ? Array.from((r as { descriptor: Float32Array }).descriptor) : null;
  return {
    faces: 1, width, height,
    face: {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      quality: {
        brightness: round(crop.brightness), sharpness: round(crop.sharpness), faceRatio: round(box.height / height),
        centerOffset: round(Math.max(Math.abs(cx - width / 2) / width, Math.abs(cy - height / 2) / height)), yaw: round(yaw),
      },
      ear: (eyeAspect(leftEye) + eyeAspect(rightEye)) / 2,
      glare: crop.glare,
      shape: pts,
      descriptor,
    },
  };
}
const round = (n: number) => Math.round(n * 1000) / 1000;

/** Person-friendly feedback for the first quality problem, or null when the frame is usable. */
export function qualityFeedback(q: FaceQuality): string | null {
  if (q.faceRatio < QUALITY.minFaceRatio) return "Step a little closer";
  if (q.faceRatio > QUALITY.maxFaceRatio) return "Step back a little";
  // Same rule as the server: turned heads get a wider centring allowance.
  const maxOffset = Math.abs(q.yaw) > QUALITY.turnedYaw ? QUALITY.maxTurnedCenterOffset : QUALITY.maxCenterOffset;
  if (q.centerOffset > maxOffset) return "Move into the oval";
  if (q.brightness < QUALITY.minBrightness) return "More light needed — face the light";
  if (q.brightness > QUALITY.maxBrightness) return "Too bright — avoid direct light";
  if (q.sharpness < QUALITY.minSharpness) return "Hold still";
  return null;
}
