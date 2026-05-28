import { useEffect, useMemo, useState } from "react";
import {
  Annotation,
  AudioFormat,
  Engine,
  PhonemeAlphabet,
  Voice,
  VoicesResponse,
  getVoices,
  phonemize,
  synthesize,
} from "./api";

const FORMATS: AudioFormat[] = ["wav", "flac", "ogg", "webm"];
const ENGINES: Engine[] = ["piper", "espeak"];
const ESPEAK_ALPHABETS: PhonemeAlphabet[] = ["ipa", "kirshenbaum", "espeak"];

const DEFAULT_VOICE: Record<Engine, string> = {
  piper: "es_MX-ald-medium",
  espeak: "es-mx",
};

export default function App() {
  const [engine, setEngine] = useState<Engine>("piper");
  const [text, setText] = useState(
    "Hola, esto es una prueba de síntesis de voz en español mexicano.",
  );
  const [voice, setVoice] = useState(DEFAULT_VOICE.piper);
  const [voices, setVoices] = useState<VoicesResponse>({ piper: [], espeak: [] });
  const [format, setFormat] = useState<AudioFormat>("wav");
  const [rate, setRate] = useState(175);
  const [pitch, setPitch] = useState(50);
  const [volume, setVolume] = useState(100);
  const [ssml, setSsml] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getVoices()
      .then(setVoices)
      .catch((e) => setError(String(e)));
  }, []);

  const engineVoices: Voice[] = useMemo(
    () => (engine === "piper" ? voices.piper : voices.espeak),
    [engine, voices],
  );

  // Reset voice when engine changes and current voice isn't in new list.
  useEffect(() => {
    if (engineVoices.length === 0) return;
    if (!engineVoices.some((v) => v.code === voice)) {
      const fallback =
        engineVoices.find((v) => v.code === DEFAULT_VOICE[engine])?.code ??
        engineVoices[0].code;
      setVoice(fallback);
    }
  }, [engine, engineVoices, voice]);

  const updateAnnotation = (i: number, patch: Partial<Annotation>) => {
    setAnnotations((prev) => prev.map((a, idx) => (idx === i ? { ...a, ...patch } : a)));
  };

  const addAnnotation = () => {
    const defaultAlphabet: PhonemeAlphabet = engine === "piper" ? "respell" : "ipa";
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
    // Auto-fill always uses espeak. For Piper engine, use Spanish if voice is es_MX.
    const phonemizeVoice = engine === "espeak" ? voice : voice.startsWith("es_") ? "es-mx" : "en";
    const alphabet: PhonemeAlphabet = ann.alphabet === "respell" ? "ipa" : ann.alphabet;
    try {
      const ph = await phonemize(ann.text, phonemizeVoice, alphabet);
      updateAnnotation(i, { phonemes: ph });
    } catch (e) {
      setError(String(e));
    }
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const blob = await synthesize({
        text,
        engine,
        voice,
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
    engine === "piper" ? ["respell"] : ESPEAK_ALPHABETS;

  return (
    <div className="container">
      <header>
        <h1>pepe-tts-tools</h1>
        <p className="subtitle">
          Text-to-speech with phoneme-level pronunciation control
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
              <select value={engine} onChange={(e) => setEngine(e.target.value as Engine)}>
                {ENGINES.map((e) => (
                  <option key={e} value={e}>
                    {e === "piper" ? "piper (neural)" : "espeak-ng (phoneme markup)"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Voice</span>
              <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                {engineVoices.length === 0 && <option value={voice}>{voice}</option>}
                {engineVoices.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.name && v.name !== v.code ? `${v.name} (${v.code})` : v.code}
                  </option>
                ))}
              </select>
            </label>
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
                Rate {engine === "piper" ? "(tempo)" : "(wpm)"} — {rate}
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

        <section className="card">
          <div className="card-head">
            <h2>Pronunciation overrides</h2>
            <button type="button" onClick={addAnnotation}>
              + Add
            </button>
          </div>
          <p className="hint">
            {engine === "piper"
              ? "Piper has no phoneme markup — supply a Spanish-phonetic respelling and it'll be substituted before synthesis (e.g. tweet → tuit)."
              : "espeak-ng: supply IPA / Kirshenbaum / internal phonemes — they'll be wrapped in [[…]] markup."}
          </p>
          {annotations.length === 0 && <p className="muted">No overrides.</p>}
          {annotations.map((ann, i) => (
            <div className="annotation" key={i}>
              <input
                placeholder={engine === "piper" ? "word (e.g. tweet)" : "text (e.g. tomato)"}
                value={ann.text}
                onChange={(e) => updateAnnotation(i, { text: e.target.value })}
              />
              <input
                placeholder={
                  engine === "piper" ? "respelling (e.g. tuit)" : "phonemes (e.g. təˈmɑːtoʊ)"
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
          <button type="submit" disabled={loading} className="primary">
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
