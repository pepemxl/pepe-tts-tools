import { useEffect, useState } from "react";
import {
  Annotation,
  AudioFormat,
  PhonemeAlphabet,
  Voice,
  getVoices,
  phonemize,
  synthesize,
} from "./api";

const FORMATS: AudioFormat[] = ["wav", "flac", "ogg", "webm"];
const ALPHABETS: PhonemeAlphabet[] = ["ipa", "kirshenbaum", "espeak"];

export default function App() {
  const [text, setText] = useState(
    "Hello world. The word tomato can be tricky.",
  );
  const [voice, setVoice] = useState("en");
  const [voices, setVoices] = useState<Voice[]>([]);
  const [format, setFormat] = useState<AudioFormat>("wav");
  const [rate, setRate] = useState(175);
  const [pitch, setPitch] = useState(50);
  const [volume, setVolume] = useState(100);
  const [ssml, setSsml] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([
    { text: "tomato", phonemes: "təˈmɑːtoʊ", alphabet: "ipa" },
  ]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getVoices()
      .then(setVoices)
      .catch((e) => setError(String(e)));
  }, []);

  const updateAnnotation = (i: number, patch: Partial<Annotation>) => {
    setAnnotations((prev) =>
      prev.map((a, idx) => (idx === i ? { ...a, ...patch } : a)),
    );
  };

  const addAnnotation = () =>
    setAnnotations((prev) => [
      ...prev,
      { text: "", phonemes: "", alphabet: "ipa" },
    ]);

  const removeAnnotation = (i: number) =>
    setAnnotations((prev) => prev.filter((_, idx) => idx !== i));

  const autoPhonemize = async (i: number) => {
    const ann = annotations[i];
    if (!ann.text) return;
    try {
      const ph = await phonemize(ann.text, voice, ann.alphabet);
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

          <label className="inline">
            <input
              type="checkbox"
              checked={ssml}
              onChange={(e) => setSsml(e.target.checked)}
            />
            <span>Interpret as SSML</span>
          </label>
        </section>

        <section className="card">
          <h2>Voice &amp; output</h2>
          <div className="grid">
            <label>
              <span>Voice</span>
              <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                {voices.length === 0 && <option value="en">en</option>}
                {voices.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.code} ({v.language})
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
              <span>Rate (wpm) — {rate}</span>
              <input
                type="range"
                min={80}
                max={450}
                value={rate}
                onChange={(e) => setRate(Number(e.target.value))}
              />
            </label>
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
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Phoneme annotations</h2>
            <button type="button" onClick={addAnnotation}>
              + Add
            </button>
          </div>
          <p className="hint">
            Replace specific words with explicit pronunciations. Annotations
            are matched as substrings (longest first).
          </p>
          {annotations.length === 0 && (
            <p className="muted">No annotations.</p>
          )}
          {annotations.map((ann, i) => (
            <div className="annotation" key={i}>
              <input
                placeholder="text (e.g. tomato)"
                value={ann.text}
                onChange={(e) => updateAnnotation(i, { text: e.target.value })}
              />
              <input
                placeholder="phonemes (e.g. təˈmɑːtoʊ)"
                value={ann.phonemes}
                onChange={(e) =>
                  updateAnnotation(i, { phonemes: e.target.value })
                }
              />
              <select
                value={ann.alphabet}
                onChange={(e) =>
                  updateAnnotation(i, {
                    alphabet: e.target.value as PhonemeAlphabet,
                  })
                }
              >
                {ALPHABETS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => autoPhonemize(i)}>
                auto
              </button>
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
