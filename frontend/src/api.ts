export type AudioFormat = "wav" | "flac" | "webm" | "ogg";
export type PhonemeAlphabet = "ipa" | "kirshenbaum" | "espeak" | "respell";
export type Engine = "piper" | "espeak" | "coqui";

export interface Annotation {
  text: string;
  phonemes: string;
  alphabet: PhonemeAlphabet;
}

export interface SynthesisRequest {
  text: string;
  engine: Engine;
  voice: string;
  language: string;
  format: AudioFormat;
  rate: number;
  pitch: number;
  volume: number;
  ssml: boolean;
  seseo: boolean;
  annotations: Annotation[];
}

export interface Voice {
  code: string;
  language: string;
  name: string;
}

export interface VoicesResponse {
  piper: Voice[];
  espeak: Voice[];
  coqui: Voice[];
}

export async function getVoices(): Promise<VoicesResponse> {
  const res = await fetch("/api/voices");
  if (!res.ok) throw new Error(`voices: ${res.status}`);
  return res.json();
}

export async function synthesize(req: SynthesisRequest): Promise<Blob> {
  const res = await fetch("/api/synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`synthesize: ${res.status} ${detail}`);
  }
  return res.blob();
}

export async function phonemize(
  text: string,
  voice: string,
  alphabet: PhonemeAlphabet,
): Promise<string> {
  const res = await fetch("/api/phonemize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice, alphabet }),
  });
  if (!res.ok) throw new Error(`phonemize: ${res.status}`);
  const data = await res.json();
  return data.phonemes;
}

export async function uploadVoiceRef(name: string, file: File): Promise<Voice> {
  const fd = new FormData();
  fd.append("name", name);
  fd.append("file", file);
  const res = await fetch("/api/voice-refs", { method: "POST", body: fd });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`upload: ${res.status} ${detail}`);
  }
  return res.json();
}

export async function deleteVoiceRef(name: string): Promise<void> {
  const res = await fetch(`/api/voice-refs/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`delete: ${res.status}`);
}

export interface LocalVoiceSaved {
  filename: string;
  path: string;
  bytes: number;
}

export async function saveLocalVoice(
  name: string,
  file: File,
): Promise<LocalVoiceSaved> {
  const fd = new FormData();
  fd.append("name", name);
  fd.append("file", file);
  const res = await fetch("/api/local-voices", { method: "POST", body: fd });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`save-local: ${res.status} ${detail}`);
  }
  return res.json();
}

export async function listLocalVoices(): Promise<string[]> {
  const res = await fetch("/api/local-voices");
  if (!res.ok) throw new Error(`list-local: ${res.status}`);
  return res.json();
}

export async function importLocalVoice(
  filename: string,
  name?: string,
): Promise<Voice> {
  const res = await fetch("/api/voice-refs/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, name: name ?? null }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`import: ${res.status} ${detail}`);
  }
  return res.json();
}

export interface BatchItemResult {
  id: string;
  path: string;
  ok: boolean;
  error: string | null;
}

export interface BatchResult {
  asset: string;
  output_dir: string;
  total: number;
  ok: number;
  failed: number;
  items: BatchItemResult[];
}

export async function listAssets(): Promise<string[]> {
  const res = await fetch("/api/batch/assets");
  if (!res.ok) throw new Error(`list assets: ${res.status}`);
  return res.json();
}

export async function processBatch(
  path: string | null,
  overrides?: Partial<SynthesisRequest> | null,
): Promise<BatchResult[]> {
  const body: Record<string, unknown> = {};
  if (path) body.path = path;
  if (overrides) body.overrides = overrides;
  const res = await fetch("/api/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`batch: ${res.status} ${detail}`);
  }
  return res.json();
}
