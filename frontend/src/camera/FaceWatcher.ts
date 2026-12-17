import type { FaceDetector } from '@mediapipe/tasks-vision';
// Served by this app, not a CDN. The package version is pinned because newer
// releases report usage to Google.
import wasmLoaderPath from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import wasmBinaryPath from '../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';

export const CAMERA_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 960 },
  height: { ideal: 720 },
  facingMode: 'user',
};

const SAMPLE_MS = 500;
const CROP_SIZE = 224;
/** Smaller faces are too blurry to read. */
const MIN_FACE_PX = 70;

/**
 * Cuts small face pictures out of the camera: one per spoken turn, and one at a
 * time for the live display. Everything else the camera sees stays in this browser.
 */
export class FaceWatcher {
  private readonly video: HTMLVideoElement;
  private readonly detector: FaceDetector;
  private readonly canvas = document.createElement('canvas');
  private crops: Array<Promise<Blob | null>> = [];
  private timer: number | undefined;
  private closed = false;

  static async create(stream: MediaStream): Promise<FaceWatcher> {
    const { FaceDetector } = await import('@mediapipe/tasks-vision');
    const detector = await FaceDetector.createFromOptions(
      { wasmLoaderPath, wasmBinaryPath },
      { baseOptions: { modelAssetPath: '/face/face_detector.tflite', delegate: 'CPU' }, runningMode: 'IMAGE' },
    );
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    try {
      await video.play();
    } catch (err) {
      detector.close();
      throw err;
    }
    return new FaceWatcher(video, detector);
  }

  private constructor(video: HTMLVideoElement, detector: FaceDetector) {
    this.video = video;
    this.detector = detector;
    this.canvas.width = CROP_SIZE;
    this.canvas.height = CROP_SIZE;
  }

  /** Call when speech starts. Calling again starts over. */
  begin(): void {
    this.stop();
    this.crops = [];
    this.sample();
    this.timer = window.setInterval(() => this.sample(), SAMPLE_MS);
  }

  /** The crop from the middle of the turn, or null if no clear face was seen. */
  async end(): Promise<Blob | null> {
    this.stop();
    const { crops } = this;
    this.crops = [];
    return crops.length ? crops[Math.floor(crops.length / 2)] : null;
  }

  /** The face as it looks right now, or null if none is clear. */
  async snapshot(): Promise<Blob | null> {
    return this.closed ? null : this.crop();
  }

  close(): void {
    this.closed = true;
    this.stop();
    this.crops = [];
    this.video.srcObject = null;
    this.detector.close();
  }

  private stop(): void {
    window.clearInterval(this.timer);
    this.timer = undefined;
  }

  private sample(): void {
    const crop = this.crop();
    if (crop) {
      this.crops.push(crop);
    }
  }

  private crop(): Promise<Blob | null> | null {
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return null;
    }
    const boxes = this.detector.detect(this.video).detections.flatMap(({ boundingBox }) => boundingBox ?? []);
    const box = boxes.sort((a, b) => b.width - a.width)[0];
    const drawing = this.canvas.getContext('2d');
    if (!box || box.width < MIN_FACE_PX || !drawing) {
      return null;
    }
    // Same margins as scripts/evaluate_emotion.py.
    const side = Math.max(box.width, box.height) * 1.25;
    const left = box.originX + box.width / 2 - side / 2;
    const top = box.originY + box.height * 0.45 - side / 2;
    drawing.fillRect(0, 0, CROP_SIZE, CROP_SIZE);
    drawing.drawImage(this.video, left, top, side, side, 0, 0, CROP_SIZE, CROP_SIZE);
    return new Promise((resolve) => this.canvas.toBlob(resolve, 'image/jpeg', 0.9));
  }
}
