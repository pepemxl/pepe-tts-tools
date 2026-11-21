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

// ------------------------------------------------------------ Voice Studio

export interface Modulation {
  pitch_semitones: number;
  preserve_formants: boolean;
  tempo: number;
  gain_db: number;
  bass_db: number;
  treble_db: number;
  stage: "post" | "reference";
}

export const NEUTRAL_MODULATION: Modulation = {
  pitch_semitones: 0,
  preserve_formants: true,
  tempo: 1,
  gain_db: 0,
  bass_db: 0,
  treble_db: 0,
  stage: "post",
};

export interface Take {
  id: string;
  duration_sec: number;
  prompt: string | null;
  language: string | null;
  created_at: string;
}

export interface VoiceProfile {
  id: string;
  name: string;
  description: string;
  language: string;
  seseo: boolean;
  temperature: number;
  modulation: Modulation;
  takes: Take[];
  total_seconds: number;
  created_at: string;
  updated_at: string;
}

export interface StudioInfo {
  languages: string[];
  prompts: Record<string, string[]>;
  sample_texts: Record<string, string>;
  presets: Record<string, Modulation>;
  rubberband: boolean;
  recommended_total_seconds: [number, number];
  min_take_seconds: number;
  translation: { available: boolean; provider: string; model: string };
}

export interface TranslateResult {
  source_language: string;
  translations: Record<string, string>;
}

export async function translateText(body: {
  text: string;
  target_languages: string[];
  source_language?: string | null;
  style?: string | null;
}): Promise<TranslateResult> {
  const res = await fetch("/api/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return json(res, "translate");
}

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    let detail = await res.text();
    try {
      detail = JSON.parse(detail).detail ?? detail;
    } catch {
      /* plain text */
    }
    throw new Error(`${what}: ${res.status} ${detail}`);
  }
  return res.json();
}

async function blob(res: Response, what: string): Promise<Blob> {
  if (!res.ok) await json(res, what);
  return res.blob();
}

const pid = (id: string) => `/api/profiles/${encodeURIComponent(id)}`;

export async function getStudioInfo(): Promise<StudioInfo> {
  return json(await fetch("/api/studio/info"), "studio info");
}

export async function listProfiles(): Promise<VoiceProfile[]> {
  return json(await fetch("/api/profiles"), "profiles");
}

export async function createProfile(
  name: string,
  language: string,
  description = "",
): Promise<VoiceProfile> {
  const res = await fetch("/api/profiles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, language, description }),
  });
  return json(res, "create profile");
}

export async function updateProfile(
  id: string,
  patch: Partial<
    Pick<VoiceProfile, "name" | "description" | "language" | "seseo" | "temperature" | "modulation">
  >,
): Promise<VoiceProfile> {
  const res = await fetch(pid(id), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return json(res, "update profile");
}

export async function deleteProfile(id: string): Promise<void> {
  await json(await fetch(pid(id), { method: "DELETE" }), "delete profile");
}

export async function addTake(
  id: string,
  audio: Blob,
  filename: string,
  prompt: string,
  language: string,
): Promise<VoiceProfile> {
  const fd = new FormData();
  fd.append("file", audio, filename);
  fd.append("prompt", prompt);
  fd.append("language", language);
  return json(await fetch(`${pid(id)}/takes`, { method: "POST", body: fd }), "add take");
}

export async function deleteTake(id: string, takeId: string): Promise<VoiceProfile> {
  return json(
    await fetch(`${pid(id)}/takes/${takeId}`, { method: "DELETE" }),
    "delete take",
  );
}

export function takeAudioUrl(id: string, takeId: string): string {
  return `${pid(id)}/takes/${takeId}/audio`;
}

export async function previewTake(
  id: string,
  takeId: string,
  mod: Modulation,
): Promise<Blob> {
  const res = await fetch(`${pid(id)}/takes/${takeId}/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(mod),
  });
  return blob(res, "preview");
}

export async function synthesizeProfile(
  id: string,
  body: {
    text: string;
    language: string;
    format: AudioFormat;
    rate?: number;
    seseo?: boolean;
    temperature?: number;
    modulation?: Modulation | null;
  },
): Promise<Blob> {
  const res = await fetch(`${pid(id)}/synthesize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return blob(res, "synthesize");
}
