import { useEffect, useMemo, useRef, useState } from "react";
import {
  Annotation,
  AudioFormat,
  Engine,
  PhonemeAlphabet,
  Voice,
  VoicesResponse,
  deleteVoiceRef,
  getVoices,
  phonemize,
  synthesize,
  uploadVoiceRef,
} from "./api";

const FORMATS: AudioFormat[] = ["wav", "flac", "ogg", "webm"];
const ENGINES: Engine[] = ["piper", "espeak", "coqui"];
const ESPEAK_ALPHABETS: PhonemeAlphabet[] = ["ipa", "kirshenbaum", "espeak"];
const COQUI_LANGUAGES = [
  "es", "en", "fr", "de", "it", "pt", "pl", "tr",
  "ru", "nl", "cs", "ar", "zh-cn", "hu", "ko", "ja", "hi",
];

const DEFAULT_VOICE: Record<Engine, string> = {
  piper: "es_MX-ald-medium",
  espeak: "es-mx",
  coqui: "",
};

const ENGINE_LABEL: Record<Engine, string> = {
  piper: "piper (neural)",
  espeak: "espeak-ng (phoneme markup)",
  coqui: "coqui XTTS (voice cloning)",
};

export default function App() {
  const [engine, setEngine] = useState<Engine>("piper");
  const [text, setText] = useState(
    "Hola, esto es una prueba de síntesis de voz en español mexicano.",
  );
  const [voice, setVoice] = useState(DEFAULT_VOICE.piper);
  const [language, setLanguage] = useState("es");
  const [voices, setVoices] = useState<VoicesResponse>({
    piper: [],
    espeak: [],
    coqui: [],
  });
  const [format, setFormat] = useState<AudioFormat>("wav");
  const [rate, setRate] = useState(175);
  const [pitch, setPitch] = useState(50);
  const [volume, setVolume] = useState(100);
  const [ssml, setSsml] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Upload form state
  const [refName, setRefName] = useState("");
  const [refFile, setRefFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshVoices = () => {
    getVoices()
      .then(setVoices)
      .catch((e) => setError(String(e)));
  };

  useEffect(refreshVoices, []);

  const engineVoices: Voice[] = useMemo(() => {
    if (engine === "piper") return voices.piper;
    if (engine === "espeak") return voices.espeak;
    return voices.coqui;
  }, [engine, voices]);

  useEffect(() => {
    if (engineVoices.length === 0) {
      if (engine !== "coqui") return;
      setVoice("");
      return;
    }
    if (!engineVoices.some((v) => v.code === voice)) {
      const fallback =
        engineVoices.find((v) => v.code === DEFAULT_VOICE[engine])?.code ??
        engineVoices[0].code;
      setVoice(fallback);
    }
  }, [engine, engineVoices, voice]);

  const updateAnnotation = (i: number, patch: Partial<Annotation>) => {
    setAnnotations((prev) =>
      prev.map((a, idx) => (idx === i ? { ...a, ...patch } : a)),
    );
  };

  const addAnnotation = () => {
    const defaultAlphabet: PhonemeAlphabet = engine === "espeak" ? "ipa" : "respell";
    setAnnotations((prev) => [
      ...prev,
      { text: "", phonemes: "", alphabet: defaultAlphabet },
    ]);
  };

  const removeAnnotation = (i: number) =>
    setAnnotations((prev) => prev.filter((_, idx) => idx !== i));

  const autoPhonemize = async (i: number) => {
    const ann = annotations[i];
    if (!ann.text) return;
    const phonemizeVoice =
      engine === "espeak" ? voice : voice.startsWith("es") ? "es-mx" : "en";
    const alphabet: PhonemeAlphabet = ann.alphabet === "respell" ? "ipa" : ann.alphabet;
    try {
      const ph = await phonemize(ann.text, phonemizeVoice, alphabet);
      updateAnnotation(i, { phonemes: ph });
    } catch (e) {
      setError(String(e));
    }
  };

  const onUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refFile || !refName) return;
    setUploading(true);
    setError(null);
    try {
      const v = await uploadVoiceRef(refName, refFile);
      setRefName("");
      setRefFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      refreshVoices();
      setVoice(v.code);
    } catch (err) {
      setError(String(err));
    } finally {
      setUploading(false);
    }
  };

  const onDeleteRef = async (name: string) => {
    if (!confirm(`Delete reference clip "${name}"?`)) return;
    try {
      await deleteVoiceRef(name);
      refreshVoices();
    } catch (e) {
      setError(String(e));
    }
  };

  const canSynthesize =
    engine !== "coqui" || (voice !== "" && voices.coqui.length > 0);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSynthesize) {
      setError("Upload a reference voice clip first.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const blob = await synthesize({
        text,
        engine,
        voice,
        language,
        format,
        rate,
        pitch,
        volume,
        ssml,
        annotations: annotations.filter((a) => a.text && a.phonemes),
      });
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl(URL.createObjectURL(blob));
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const alphabetOptions: PhonemeAlphabet[] =
    engine === "espeak" ? ESPEAK_ALPHABETS : ["respell"];

  return (
    <div className="container">
      <header>
        <h1>pepe-tts-tools</h1>
        <p className="subtitle">
          Text-to-speech with phoneme control and voice cloning
        </p>
      </header>

      <form onSubmit={onSubmit}>
        <section className="card">
          <label>
            <span>Text</span>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              required
            />
          </label>

          {engine === "espeak" && (
            <label className="inline">
              <input
                type="checkbox"
                checked={ssml}
                onChange={(e) => setSsml(e.target.checked)}
              />
              <span>Interpret as SSML (espeak only)</span>
            </label>
          )}
        </section>

        <section className="card">
          <h2>Engine, voice &amp; output</h2>
          <div className="grid">
            <label>
              <span>Engine</span>
              <select
                value={engine}
                onChange={(e) => setEngine(e.target.value as Engine)}
              >
                {ENGINES.map((e) => (
                  <option key={e} value={e}>
                    {ENGINE_LABEL[e]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{engine === "coqui" ? "Reference voice" : "Voice"}</span>
              <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                {engineVoices.length === 0 && (
                  <option value="">
                    {engine === "coqui" ? "— no reference clips —" : voice}
                  </option>
                )}
                {engineVoices.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.name && v.name !== v.code ? `${v.name} (${v.code})` : v.code}
                  </option>
                ))}
              </select>
            </label>
            {engine === "coqui" && (
              <label>
                <span>Language</span>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  {COQUI_LANGUAGES.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              <span>Format</span>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as AudioFormat)}
              >
                {FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>
                Rate {engine === "espeak" ? "(wpm)" : "(speed)"} — {rate}
              </span>
              <input
                type="range"
                min={80}
                max={450}
                value={rate}
                onChange={(e) => setRate(Number(e.target.value))}
              />
            </label>
            {engine === "espeak" && (
              <>
                <label>
                  <span>Pitch — {pitch}</span>
                  <input
                    type="range"
                    min={0}
                    max={99}
                    value={pitch}
                    onChange={(e) => setPitch(Number(e.target.value))}
                  />
                </label>
                <label>
                  <span>Volume — {volume}</span>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                  />
                </label>
              </>
            )}
          </div>
        </section>

        {engine === "coqui" && (
          <section className="card">
            <div className="card-head">
              <h2>Reference clips</h2>
            </div>
            <p className="hint">
              Upload a clean 6–30 second recording of the target voice (any
              common audio format). It's normalized to mono 22 kHz WAV and
              available for cloning.
            </p>
            <div className="upload-row">
              <input
                type="text"
                placeholder="name (e.g. my-voice)"
                value={refName}
                onChange={(e) => setRefName(e.target.value)}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                onChange={(e) => setRefFile(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                onClick={onUpload}
                disabled={uploading || !refFile || !refName}
              >
                {uploading ? "Uploading…" : "Upload"}
              </button>
            </div>
            {voices.coqui.length > 0 && (
              <ul className="ref-list">
                {voices.coqui.map((v) => (
                  <li key={v.code}>
                    <span>{v.code}</span>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => onDeleteRef(v.code)}
                    >
                      delete
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="card">
          <div className="card-head">
            <h2>Pronunciation overrides</h2>
            <button type="button" onClick={addAnnotation}>
              + Add
            </button>
          </div>
          <p className="hint">
            {engine === "espeak"
              ? "espeak-ng: supply IPA / Kirshenbaum / internal phonemes — they'll be wrapped in [[…]] markup."
              : "Supply a respelling — the text is substituted before synthesis (e.g. tweet → tuit)."}
          </p>
          {annotations.length === 0 && <p className="muted">No overrides.</p>}
          {annotations.map((ann, i) => (
            <div className="annotation" key={i}>
              <input
                placeholder={engine === "espeak" ? "text (e.g. tomato)" : "word (e.g. tweet)"}
                value={ann.text}
                onChange={(e) => updateAnnotation(i, { text: e.target.value })}
              />
              <input
                placeholder={
                  engine === "espeak"
                    ? "phonemes (e.g. təˈmɑːtoʊ)"
                    : "respelling (e.g. tuit)"
                }
                value={ann.phonemes}
                onChange={(e) => updateAnnotation(i, { phonemes: e.target.value })}
              />
              <select
                value={ann.alphabet}
                onChange={(e) =>
                  updateAnnotation(i, { alphabet: e.target.value as PhonemeAlphabet })
                }
              >
                {alphabetOptions.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              {engine === "espeak" && (
                <button type="button" onClick={() => autoPhonemize(i)}>
                  auto
                </button>
              )}
              <button
                type="button"
                className="danger"
                onClick={() => removeAnnotation(i)}
              >
                ×
              </button>
            </div>
          ))}
        </section>

        <div className="actions">
          <button
            type="submit"
            disabled={loading || !canSynthesize}
            className="primary"
          >
            {loading ? "Synthesizing…" : "Synthesize"}
          </button>
        </div>
      </form>

      {error && <div className="error">{error}</div>}

      {audioUrl && (
        <section className="card">
          <h2>Result</h2>
          <audio controls src={audioUrl} />
          <a href={audioUrl} download={`speech.${format}`}>
            Download .{format}
          </a>
        </section>
      )}
    </div>
  );
}
