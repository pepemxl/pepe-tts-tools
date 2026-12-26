import { useEffect, useMemo, useRef, useState } from "react";
import {
  Annotation,
  AudioFormat,
  BatchResult,
  Engine,
  PhonemeAlphabet,
  Voice,
  VoicesResponse,
  deleteVoiceRef,
  getVoices,
  importLocalVoice,
  listAssets,
  listLocalVoices,
  phonemize,
  processBatch,
  saveLocalVoice,
  synthesize,
  uploadVoiceRef,
} from "./api";
import VoiceStudio from "./VoiceStudio";

const FORMATS: AudioFormat[] = ["wav", "flac", "ogg", "webm"];
const ENGINES: Engine[] = ["piper", "espeak", "coqui"];
const ESPEAK_ALPHABETS: PhonemeAlphabet[] = ["ipa", "kirshenbaum", "espeak"];
const COQUI_LANGUAGES = [
  "es", "en", "fr", "de", "it", "pt", "pl", "tr",
  "ru", "nl", "cs", "ar", "zh-cn", "hu", "ko", "ja", "hi",
];

const RECORDING_PRESETS: { id: string; label: string; text: string }[] = [
  {
    id: "es-natural",
    label: "Spanish — natural (~15s)",
    text:
      "Hola, hoy estoy grabando una muestra de mi voz. Voy a leer este texto con calma y de manera natural, para que el sistema pueda aprender cómo suena mi voz.",
  },
  {
    id: "es-pangram",
    label: "Spanish — phonetic (~10s)",
    text:
      "El veloz murciélago hindú comía feliz cardillo y kiwi. La cigüeña tocaba el saxofón detrás del palenque de paja.",
  },
  {
    id: "en-natural",
    label: "English — natural (~15s)",
    text:
      "Hello, I am recording a sample of my voice today. I will read this text calmly and naturally, so the system can learn how my voice sounds.",
  },
  {
    id: "en-pangram",
    label: "English — phonetic (~10s)",
    text:
      "The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs. How vexingly quick daft zebras jump.",
  },
];

const MAX_RECORDING_SECONDS = 60;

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

type Tab = "studio" | "synth";

export default function App() {
  const [tab, setTab] = useState<Tab>(
    () => (localStorage.getItem("app.tab") as Tab | null) ?? "studio",
  );
  useEffect(() => localStorage.setItem("app.tab", tab), [tab]);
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
  const [seseo, setSeseo] = useState(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Upload form state
  const [refName, setRefName] = useState("");
  const [refFile, setRefFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [savingLocal, setSavingLocal] = useState(false);
  const [lastSavedLocal, setLastSavedLocal] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Recording state
  type RecState = "idle" | "recording" | "ready";
  const [recState, setRecState] = useState<RecState>("idle");
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [presetId, setPresetId] = useState(RECORDING_PRESETS[0].id);
  const [referenceText, setReferenceText] = useState(RECORDING_PRESETS[0].text);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  const refreshAudioInputs = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(devices.filter((d) => d.kind === "audioinput"));
    } catch (e) {
      console.warn("enumerateDevices failed:", e);
    }
  };

  useEffect(() => {
    refreshAudioInputs();
    const handler = () => refreshAudioInputs();
    navigator.mediaDevices?.addEventListener("devicechange", handler);
    return () => {
      navigator.mediaDevices?.removeEventListener("devicechange", handler);
    };
  }, []);

  const cleanupRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  };

  useEffect(() => {
    return () => {
      cleanupRecording();
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPickPreset = (id: string) => {
    setPresetId(id);
    const preset = RECORDING_PRESETS.find((p) => p.id === id);
    if (preset) setReferenceText(preset.text);
  };

  const startRecording = async () => {
    setError(null);
    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl);
      setRecordedUrl(null);
    }
    try {
      const audioConstraints: MediaTrackConstraints = selectedDeviceId
        ? { deviceId: { exact: selectedDeviceId } }
        : {};
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });
      streamRef.current = stream;
      // Labels are only populated once permission is granted. Re-enumerate
      // so the dropdown shows real device names on subsequent recordings.
      refreshAudioInputs();
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        const url = URL.createObjectURL(blob);
        setRecordedUrl(url);
        const ext = type.includes("ogg") ? "ogg" : "webm";
        const file = new File([blob], `recording.${ext}`, { type });
        setRefFile(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
        cleanupRecording();
        setRecState("ready");
      };
      recorder.start();
      recorderRef.current = recorder;
      setElapsedSec(0);
      setRecState("recording");
      timerRef.current = window.setInterval(() => {
        setElapsedSec((s) => {
          const next = s + 1;
          if (next >= MAX_RECORDING_SECONDS) {
            recorder.stop();
          }
          return next;
        });
      }, 1000);
    } catch (e) {
      setError(`Microphone error: ${String(e)}`);
      cleanupRecording();
      setRecState("idle");
    }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
  };

  const discardRecording = () => {
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedUrl(null);
    setRefFile(null);
    setRecState("idle");
    setElapsedSec(0);
  };

  const formatTime = (s: number) =>
    `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  const recLengthClass =
    elapsedSec < 6 ? "rec-short" : elapsedSec > 30 ? "rec-long" : "rec-good";

  // Batch processing state
  const [assets, setAssets] = useState<string[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<string>("");
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchResults, setBatchResults] = useState<BatchResult[] | null>(null);
  const [overrideWithUI, setOverrideWithUI] = useState(false);

  // Local voice library (LOCAL_DATA/voices/) state
  const [localVoices, setLocalVoices] = useState<string[]>([]);
  const [selectedLocal, setSelectedLocal] = useState<string>("");
  const [importing, setImporting] = useState(false);

  const refreshLocalVoices = () => {
    listLocalVoices()
      .then(setLocalVoices)
      .catch((e) => setError(String(e)));
  };

  useEffect(refreshLocalVoices, []);

  const refreshAssets = () => {
    listAssets()
      .then(setAssets)
      .catch((e) => setError(String(e)));
  };

  useEffect(refreshAssets, []);

  const runBatch = async () => {
    setBatchRunning(true);
    setError(null);
    setBatchResults(null);
    try {
      const overrides = overrideWithUI
        ? {
            engine,
            voice,
            language,
            format,
            rate,
            pitch,
            volume,
            ssml,
            seseo,
          }
        : null;
      const results = await processBatch(selectedAsset || null, overrides);
      setBatchResults(results);
    } catch (e) {
      setError(String(e));
    } finally {
      setBatchRunning(false);
    }
  };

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
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
      setRecordedUrl(null);
      setRecState("idle");
      setElapsedSec(0);
      refreshVoices();
      setVoice(v.code);
    } catch (err) {
      setError(String(err));
    } finally {
      setUploading(false);
    }
  };

  const onImportLocal = async () => {
    if (!selectedLocal) return;
    setImporting(true);
    setError(null);
    try {
      const v = await importLocalVoice(selectedLocal);
      refreshVoices();
      setVoice(v.code);
      setSelectedLocal("");
    } catch (err) {
      setError(String(err));
    } finally {
      setImporting(false);
    }
  };

  const onSaveLocal = async () => {
    if (!refFile || !refName) return;
    setSavingLocal(true);
    setError(null);
    try {
      const saved = await saveLocalVoice(refName, refFile);
      setLastSavedLocal(saved.filename);
      refreshLocalVoices();
    } catch (err) {
      setError(String(err));
    } finally {
      setSavingLocal(false);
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
        seseo,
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
        <nav className="tabs">
          <button type="button" className={tab === "studio" ? "active" : ""} onClick={() => setTab("studio")}>
            🎙 Voice Studio
          </button>
          <button type="button" className={tab === "synth" ? "active" : ""} onClick={() => setTab("synth")}>
            Synthesizer &amp; batch
          </button>
        </nav>
      </header>

      {tab === "studio" && <VoiceStudio />}

      {tab === "synth" && (<>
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
          {engine === "coqui" && language === "es" && (
            <label className="inline" title="Rewrite ce/ci/z → se/si/s before synthesis so XTTS produces Mexican / Latin American pronunciation instead of Castilian theta.">
              <input
                type="checkbox"
                checked={seseo}
                onChange={(e) => setSeseo(e.target.checked)}
              />
              <span>Force seseo (Mexican / Latin American Spanish)</span>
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
              Provide a clean 6–30 second sample of the target voice. Record
              from your microphone or upload an audio file — either way it's
              normalized to mono 22 kHz WAV and made available for cloning.
            </p>

            <div className="record-area">
              <label>
                <span>
                  Microphone
                  {audioInputs.some((d) => !d.label) && (
                    <em className="muted small">
                      {" "}
                      — names appear after first recording (browser privacy)
                    </em>
                  )}
                </span>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  disabled={recState === "recording"}
                >
                  <option value="">System default</option>
                  {audioInputs.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>Read this text aloud</span>
                <select
                  value={presetId}
                  onChange={(e) => onPickPreset(e.target.value)}
                  disabled={recState === "recording"}
                >
                  {RECORDING_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <textarea
                value={referenceText}
                onChange={(e) => setReferenceText(e.target.value)}
                rows={3}
                disabled={recState === "recording"}
              />

              <div className="record-controls">
                {recState === "idle" && (
                  <button
                    type="button"
                    className="rec-start"
                    onClick={startRecording}
                  >
                    ● Record
                  </button>
                )}
                {recState === "recording" && (
                  <>
                    <span className={`rec-indicator ${recLengthClass}`}>
                      ● REC {formatTime(elapsedSec)}
                      {elapsedSec < 6 && " · keep going…"}
                      {elapsedSec > 30 && elapsedSec < MAX_RECORDING_SECONDS &&
                        " · long enough, you can stop"}
                    </span>
                    <button
                      type="button"
                      className="rec-stop"
                      onClick={stopRecording}
                    >
                      ■ Stop
                    </button>
                  </>
                )}
                {recState === "ready" && recordedUrl && (
                  <>
                    <audio controls src={recordedUrl} />
                    <button type="button" onClick={discardRecording}>
                      discard
                    </button>
                  </>
                )}
              </div>
            </div>

            <details className="upload-file-toggle">
              <summary>Or upload an audio file instead</summary>
              <div className="upload-file-row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={(e) => {
                    setRefFile(e.target.files?.[0] ?? null);
                    if (recordedUrl) {
                      URL.revokeObjectURL(recordedUrl);
                      setRecordedUrl(null);
                    }
                    setRecState("idle");
                  }}
                />
              </div>
            </details>

            <details className="upload-file-toggle">
              <summary>
                Or import a previously archived recording (LOCAL_DATA/voices/)
              </summary>
              <div className="local-voices-row">
                <select
                  value={selectedLocal}
                  onChange={(e) => setSelectedLocal(e.target.value)}
                  disabled={importing}
                >
                  <option value="">— choose a file —</option>
                  {localVoices.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={onImportLocal}
                  disabled={importing || !selectedLocal}
                >
                  {importing ? "Importing…" : "Import as reference"}
                </button>
                <button
                  type="button"
                  onClick={refreshLocalVoices}
                  disabled={importing}
                >
                  refresh
                </button>
              </div>
              {localVoices.length === 0 && (
                <p className="muted small">
                  No archived voices yet. Record one and click <em>Save to disk</em> to add some.
                </p>
              )}
            </details>

            <div className="upload-row save-row">
              <input
                type="text"
                placeholder="name (e.g. my-voice)"
                value={refName}
                onChange={(e) => setRefName(e.target.value)}
              />
              <span className="muted small">
                {refFile
                  ? `source: ${refFile.name} (${(refFile.size / 1024).toFixed(0)} KB)`
                  : "record or pick a file above"}
              </span>
              <button
                type="button"
                onClick={onSaveLocal}
                disabled={savingLocal || !refFile || !refName}
                title="Archive the raw recording to LOCAL_DATA/voices/<name>_YYMMDD_HHMMSS.<ext>"
              >
                {savingLocal ? "Saving…" : "Save to disk"}
              </button>
              <button
                type="button"
                className="primary"
                onClick={onUpload}
                disabled={uploading || !refFile || !refName}
                title="Normalize and register as an XTTS reference voice"
              >
                {uploading ? "Uploading…" : "Use for cloning"}
              </button>
            </div>
            {lastSavedLocal && (
              <p className="muted small">
                Archived to <code>LOCAL_DATA/voices/{lastSavedLocal}</code>
              </p>
            )}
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

      <section className="card">
        <div className="card-head">
          <h2>Batch processing</h2>
          <button
            type="button"
            onClick={refreshAssets}
            disabled={batchRunning}
          >
            refresh
          </button>
        </div>
        <p className="hint">
          Process asset files in <code>LOCAL_DATA/assets/</code>. Audio and a
          manifest are written to{" "}
          <code>LOCAL_DATA/output/assets/&lt;asset_stem&gt;/</code>. Each
          asset's <code>defaults</code> block sets engine/voice/format; per-item
          fields override them.
        </p>
        <label className="inline" title="Replace each asset's defaults block with the current synthesis form values (engine/voice/language/format/rate/...). Per-item overrides in the asset still win.">
          <input
            type="checkbox"
            checked={overrideWithUI}
            onChange={(e) => setOverrideWithUI(e.target.checked)}
            disabled={batchRunning}
          />
          <span>
            Override asset defaults with the current voice/engine above
            {overrideWithUI && (
              <em className="muted small">
                {" "}— using {engine} / {voice || "(no voice)"}
                {engine === "coqui" ? ` / ${language}` : ""} / {format}
              </em>
            )}
          </span>
        </label>
        <div className="batch-row">
          <select
            value={selectedAsset}
            onChange={(e) => setSelectedAsset(e.target.value)}
            disabled={batchRunning}
          >
            <option value="">— all assets —</option>
            {assets.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="primary"
            onClick={runBatch}
            disabled={batchRunning || (assets.length === 0 && !selectedAsset)}
          >
            {batchRunning ? "Processing…" : "Process"}
          </button>
        </div>
        {assets.length === 0 && (
          <p className="muted">
            No asset files found. Drop a .json / .csv / .tsv file into{" "}
            <code>LOCAL_DATA/assets/</code> and hit refresh.
          </p>
        )}
        {batchResults && (
          <div className="batch-results">
            {batchResults.map((r) => (
              <div key={r.asset} className="batch-result">
                <div className="batch-result-head">
                  <strong>{r.asset.split("/").pop()}</strong>
                  <span className={r.failed === 0 ? "ok" : "fail"}>
                    {r.ok}/{r.total} ok
                    {r.failed > 0 ? ` · ${r.failed} failed` : ""}
                  </span>
                </div>
                <div className="muted small">→ {r.output_dir}</div>
                {r.items.some((i) => !i.ok) && (
                  <ul className="failures">
                    {r.items
                      .filter((i) => !i.ok)
                      .map((i, idx) => (
                        <li key={idx}>
                          <code>{i.id}</code>: {i.error}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      </>)}
    </div>
  );
}
