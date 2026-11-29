export async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("insecure");
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
}

export function stopStream(s: MediaStream | null) {
  s?.getTracks().forEach((t) => t.stop());
}

export type Crop = {
  // the part of the video frame that is visible on screen (object-fit: cover, centered)
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  // the analysis grid it is resampled to
  gw: number;
  gh: number;
};

/** `cells` = grid cells along the longer screen side */
export function coverCrop(vw: number, vh: number, W: number, H: number, cells = 240): Crop {
  const scale = Math.max(W / vw, H / vh);
  const sw = W / scale, sh = H / scale;
  const cell = Math.max(W, H) / cells;
  return {
    sx: (vw - sw) / 2,
    sy: (vh - sh) / 2,
    sw,
    sh,
    gw: Math.max(8, Math.round(W / cell)),
    gh: Math.max(8, Math.round(H / cell)),
  };
}

export async function keepAwake(): Promise<void> {
  try {
    await (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<unknown> } }).wakeLock?.request("screen");
  } catch {
    // not supported / denied: the screen may dim, nothing else breaks
  }
}
