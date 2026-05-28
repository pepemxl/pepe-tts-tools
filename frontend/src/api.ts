export type AudioFormat = "wav" | "flac" | "webm" | "ogg";
export type PhonemeAlphabet = "ipa" | "kirshenbaum" | "espeak" | "respell";
export type Engine = "piper" | "espeak";

export interface Annotation {
  text: string;
  phonemes: string;
  alphabet: PhonemeAlphabet;
}

export interface SynthesisRequest {
  text: string;
  engine: Engine;
  voice: string;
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
