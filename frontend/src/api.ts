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
