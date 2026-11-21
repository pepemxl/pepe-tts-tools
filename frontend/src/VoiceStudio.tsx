import { useEffect, useRef, useState } from "react";
import {
  AudioFormat,
  Modulation,
  NEUTRAL_MODULATION,
  StudioInfo,
  VoiceProfile,
  addTake,
  createProfile,
  deleteProfile,
  deleteTake,
  getStudioInfo,
  listProfiles,
  previewTake,
  synthesizeProfile,
  takeAudioUrl,
  translateText,
  updateProfile,
} from "./api";

const MAX_TAKE_SECONDS = 60;
const FORMATS: AudioFormat[] = ["wav", "flac", "ogg", "webm"];

const LANGUAGE_NAMES: Record<string, string> = {
  es: "Español", en: "English", fr: "Français", de: "Deutsch", it: "Italiano",
  pt: "Português", pl: "Polski", tr: "Türkçe", ru: "Русский", nl: "Nederlands",
  cs: "Čeština", ar: "العربية", "zh-cn": "中文", hu: "Magyar", ko: "한국어",
  ja: "日本語", hi: "हिन्दी",
};
const langName = (code: string) => LANGUAGE_NAMES[code] ?? code;

const PRESET_LABELS: Record<string, string> = {
  natural: "Natural",
  grave: "Más grave",
  agudo: "Más agudo",
  narrador: "Narrador",
  radio: "Locutor de radio",
  energico: "Enérgico",
};

/** Unsaved edits to a profile's voice settings. */
interface Draft {
  modulation: Modulation;
  language: string;
  seseo: boolean;
  temperature: number;
}

const draftOf = (p: VoiceProfile): Draft => ({
  modulation: { ...NEUTRAL_MODULATION, ...p.modulation },
  language: p.language,
  seseo: p.seseo,
  temperature: p.temperature,
});

const fmtSec = (s: number) =>
  s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")} min` : `${s.toFixed(1)} s`;

export default function VoiceStudio() {
  const [info, setInfo] = useState<StudioInfo | null>(null);
  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [selectedId, setSelectedId] = useState<string>(
    () => localStorage.getItem("studio.profile") ?? "",
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const profile = profiles.find((p) => p.id === selectedId) ?? null;

  useEffect(() => {
    Promise.all([getStudioInfo(), listProfiles()])
      .then(([i, ps]) => {
        setInfo(i);
        setProfiles(ps);
        if (!ps.some((p) => p.id === selectedId) && ps.length) setSelectedId(ps[0].id);
      })
      .catch((e) => setError(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    localStorage.setItem("studio.profile", selectedId);
    setDraft(profile ? draftOf(profile) : null);
    // Reset the draft only when switching profiles, not on every save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, profile === null]);

  const replaceProfile = (p: VoiceProfile) =>
    setProfiles((ps) => ps.map((x) => (x.id === p.id ? p : x)));

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  };

  if (!info) {
    return (
      <section className="card">
        {error ? <div className="error">{error}</div> : <p className="muted">Cargando estudio…</p>}
      </section>
    );
  }

  return (
    <div className="studio">
      <ProfileBar
        info={info}
        profiles={profiles}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onCreate={(name, language) =>
          run(async () => {
            const p = await createProfile(name, language);
            setProfiles((ps) => [...ps, p]);
            setSelectedId(p.id);
          })
        }
        onDelete={(id) =>
          run(async () => {
            await deleteProfile(id);
            const rest = profiles.filter((p) => p.id !== id);
            setProfiles(rest);
            setSelectedId(rest[0]?.id ?? "");
          })
        }
      />

      {error && <div className="error">{error}</div>}

      {profile && draft && (
        <>
          <Recorder key={`rec-${profile.id}`} profile={profile} info={info} onProfile={replaceProfile} run={run} />
          <TakesList profile={profile} info={info} onProfile={replaceProfile} run={run} />
          <ModulationPanel
            key={`mod-${profile.id}`}
            profile={profile}
            info={info}
            draft={draft}
            setDraft={setDraft}
            onProfile={replaceProfile}
            run={run}
          />
          <Generator key={`gen-${profile.id}`} profile={profile} info={info} draft={draft} />
        </>
      )}
    </div>
  );
}

type Run = (fn: () => Promise<void>) => Promise<void>;

// ------------------------------------------------------------------ profiles

function ProfileBar(props: {
  info: StudioInfo;
  profiles: VoiceProfile[];
  selectedId: string;
  onSelect: (id: string) => void;
  onCreate: (name: string, language: string) => void;
  onDelete: (id: string) => void;
}) {
  const { info, profiles, selectedId } = props;
  const [creating, setCreating] = useState(profiles.length === 0);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("es");
  const selected = profiles.find((p) => p.id === selectedId);

  useEffect(() => {
    if (profiles.length === 0) setCreating(true);
  }, [profiles.length]);

  return (
    <section className="card">
      <h2>Perfil de voz</h2>
      <p className="hint">
        Un perfil es tu voz: varias tomas grabadas, el tono y los ajustes con los que se
        genera. Puedes crear varios (p. ej. “Pepe natural”, “Pepe narrador”).
      </p>
      {profiles.length > 0 && (
        <div className="studio-row">
          <select value={selectedId} onChange={(e) => props.onSelect(e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.takes.length} tomas · {fmtSec(p.total_seconds)}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => setCreating((c) => !c)}>
            {creating ? "Cancelar" : "+ Nuevo perfil"}
          </button>
          {selected && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (confirm(`¿Eliminar el perfil “${selected.name}” y todas sus tomas?`))
                  props.onDelete(selected.id);
              }}
            >
              Eliminar
            </button>
          )}
        </div>
      )}
      {creating && (
        <form
          className="studio-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            props.onCreate(name.trim(), language);
            setName("");
            setCreating(false);
          }}
        >
          <input
            placeholder="Nombre del perfil (p. ej. Mi voz)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {info.languages.map((l) => (
              <option key={l} value={l}>
                {langName(l)}
              </option>
            ))}
          </select>
          <button type="submit" className="primary" disabled={!name.trim()}>
            Crear
          </button>
        </form>
      )}
    </section>
  );
}

// ----------------------------------------------------------------- recorder

function pickMimeType(): string | undefined {
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  }
  return undefined;
}

function Recorder(props: {
  profile: VoiceProfile;
  info: StudioInfo;
  onProfile: (p: VoiceProfile) => void;
  run: Run;
}) {
  const { profile, info, onProfile, run } = props;
  const promptLangs = Object.keys(info.prompts);
  const [lang, setLang] = useState(
    promptLangs.includes(profile.language) ? profile.language : promptLangs[0],
  );
  const prompts = info.prompts[lang] ?? [];
  const [idx, setIdx] = useState(0);
  const [freeText, setFreeText] = useState(false);
  const [customText, setCustomText] = useState("");

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [browserDsp, setBrowserDsp] = useState(false);

  type State = "idle" | "recording" | "review";
  const [state, setState] = useState<State>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [clipped, setClipped] = useState(false);
  const [take, setTake] = useState<{ blob: Blob; url: string; ext: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const levelRef = useRef(0);

  const currentPrompt = freeText ? customText : prompts[idx % Math.max(prompts.length, 1)] ?? "";

  const refreshDevices = async () => {
    try {
      const all = await navigator.mediaDevices?.enumerateDevices();
      setDevices((all ?? []).filter((d) => d.kind === "audioinput"));
    } catch {
      /* ignore */
    }
  };

  const stopMonitoring = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) clearInterval(timerRef.current);
    rafRef.current = timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    setLevel(0);
  };

  useEffect(() => {
    refreshDevices();
    return () => {
      recRef.current?.state === "recording" && recRef.current.stop();
      stopMonitoring();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => {
    if (take) URL.revokeObjectURL(take.url);
  }, [take]);

  const start = () =>
    run(async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Este navegador no permite grabar (usa https o localhost).");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          channelCount: 1,
          echoCancellation: browserDsp,
          noiseSuppression: browserDsp,
          autoGainControl: browserDsp,
        },
      });
      streamRef.current = stream;
      refreshDevices(); // labels become visible after permission is granted

      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      levelRef.current = 0;
      setClipped(false);
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
        if (peak > 0.98) setClipped(true);
        levelRef.current = Math.max(peak, levelRef.current * 0.92);
        setLevel(levelRef.current);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      const mimeType = pickMimeType();
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        const type = rec.mimeType || "audio/webm";
        const blob = new Blob(chunks, { type });
        const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        setTake({ blob, url: URL.createObjectURL(blob), ext });
        setState("review");
        stopMonitoring();
      };
      recRef.current = rec;
      rec.start(250);
      const t0 = performance.now();
      setElapsed(0);
      setState("recording");
      timerRef.current = window.setInterval(() => {
        const s = (performance.now() - t0) / 1000;
        setElapsed(s);
        if (s >= MAX_TAKE_SECONDS && rec.state === "recording") rec.stop();
      }, 200);
    });

  const stop = () => {
    if (recRef.current?.state === "recording") recRef.current.stop();
  };

  const discard = () => {
    setTake(null);
    setState("idle");
  };

  const save = (blob: Blob, filename: string) =>
    run(async () => {
      setSaving(true);
      try {
        onProfile(await addTake(profile.id, blob, filename, currentPrompt, lang));
        setTake(null);
        setState("idle");
        if (!freeText) setIdx((i) => (i + 1) % Math.max(prompts.length, 1));
      } finally {
        setSaving(false);
      }
    });

  const levelPct = Math.min(100, Math.round(level * 100));
  const levelClass = level > 0.9 ? "hot" : level > 0.15 ? "good" : "low";
  const recordedSet = new Set(profile.takes.map((t) => t.prompt));

  return (
    <section className="card">
      <h2>1 · Grabar tu voz</h2>
      <p className="hint">
        Lee cada frase con tu voz natural, a unos 20 cm del micrófono y en un lugar sin eco.
        Varias tomas cortas (5–15 s) con distintas entonaciones dan un mejor clon que una
        sola toma larga.
      </p>

      <div className="studio-row">
        <select value={lang} onChange={(e) => { setLang(e.target.value); setIdx(0); }} disabled={freeText}>
          {promptLangs.map((l) => (
            <option key={l} value={l}>
              Frases en {langName(l)}
            </option>
          ))}
        </select>
        <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} disabled={state === "recording"}>
          <option value="">Micrófono predeterminado</option>
          {devices.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || `Micrófono ${i + 1}`}
            </option>
          ))}
        </select>
      </div>

      <div className="prompt-box">
        {freeText ? (
          <textarea
            rows={3}
            placeholder="Escribe lo que vas a leer (opcional, sirve de referencia)"
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
          />
        ) : (
          <>
            <div className="prompt-meta">
              Frase {(idx % prompts.length) + 1} de {prompts.length}
              {recordedSet.has(currentPrompt) && <span className="ok"> · ya grabada ✓</span>}
            </div>
            <div className="prompt-text">{currentPrompt}</div>
            <div className="prompt-nav">
              <button type="button" onClick={() => setIdx((i) => (i - 1 + prompts.length) % prompts.length)}>
                ← Anterior
              </button>
              <button type="button" onClick={() => setIdx((i) => (i + 1) % prompts.length)}>
                Siguiente →
              </button>
            </div>
          </>
        )}
        <label className="inline small">
          <input type="checkbox" checked={freeText} onChange={(e) => setFreeText(e.target.checked)} />
          <span>Texto libre (leer o hablar lo que quieras)</span>
        </label>
      </div>

      <div className="meter" title="Nivel de entrada">
        <div className={`meter-fill ${levelClass}`} style={{ width: `${levelPct}%` }} />
      </div>
      {state === "recording" && clipped && (
        <p className="warn small">⚠ El audio está saturando: aléjate del micrófono o baja la ganancia.</p>
      )}

      <div className="record-controls">
        {state !== "recording" ? (
          <button type="button" className="rec-start" onClick={start} disabled={saving}>
            ● Grabar
          </button>
        ) : (
          <button type="button" className="rec-stop" onClick={stop}>
            ■ Detener
          </button>
        )}
        <span className="rec-indicator">
          {elapsed.toFixed(1)} s / {MAX_TAKE_SECONDS} s
        </span>
        {state === "review" && take && (
          <>
            <audio controls src={take.url} />
            <button type="button" className="primary" disabled={saving}
              onClick={() => save(take.blob, `take.${take.ext}`)}>
              {saving ? "Guardando…" : "Guardar toma"}
            </button>
            <button type="button" onClick={discard} disabled={saving}>
              Repetir
            </button>
          </>
        )}
      </div>

      <details className="upload-file-toggle">
        <summary>Opciones avanzadas</summary>
        <label className="inline small">
          <input type="checkbox" checked={browserDsp} onChange={(e) => setBrowserDsp(e.target.checked)} />
          <span>
            Usar supresión de ruido / control de ganancia del navegador (solo si tu entorno es
            ruidoso; puede hacer que la voz suene artificial)
          </span>
        </label>
        <label className="small upload-file-row">
          <span>O sube un audio que ya tengas (WAV, MP3, OGG, M4A…)</span>
          <input
            type="file"
            accept="audio/*"
            disabled={saving}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) save(f, f.name);
              e.target.value = "";
            }}
          />
        </label>
      </details>
    </section>
  );
}

// -------------------------------------------------------------------- takes

function TakesList(props: {
  profile: VoiceProfile;
  info: StudioInfo;
  onProfile: (p: VoiceProfile) => void;
  run: Run;
}) {
  const { profile, info, onProfile, run } = props;
  const [lo, hi] = info.recommended_total_seconds;
  const total = profile.total_seconds;
  const pct = Math.min(100, (total / hi) * 100);
  const status =
    total === 0
      ? "Aún no hay tomas. Graba al menos unas cuantas frases."
      : total < lo
        ? `Graba más: se recomiendan al menos ${lo} s en total.`
        : total <= hi
          ? "¡Buena cantidad de audio para clonar tu voz!"
          : "Suficiente audio. Más tomas no mejoran mucho el resultado; quita las de peor calidad.";

  return (
    <section className="card">
      <h2>
        Tomas ({profile.takes.length}) · {fmtSec(total)}
      </h2>
      <div className="meter thin">
        <div className={`meter-fill ${total >= lo ? "good" : "low"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="hint">{status}</p>
      <ul className="take-list">
        {profile.takes.map((t) => (
          <li key={t.id}>
            <div className="take-head">
              <span className="small muted">
                {t.language ? langName(t.language) : "—"} · {t.duration_sec.toFixed(1)} s
              </span>
              <button
                type="button"
                className="danger small-btn"
                onClick={() =>
                  confirm("¿Eliminar esta toma?") &&
                  run(async () => onProfile(await deleteTake(profile.id, t.id)))
                }
              >
                Eliminar
              </button>
            </div>
            {t.prompt && <div className="take-prompt">“{t.prompt}”</div>}
            <audio controls preload="none" src={takeAudioUrl(profile.id, t.id)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// --------------------------------------------------------------- modulation

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  neutral?: number;
}) {
  return (
    <label className="slider">
      <span className="slider-head">
        <span>{props.label}</span>
        <span className="slider-value">
          {props.format(props.value)}
          {props.neutral !== undefined && props.value !== props.neutral && (
            <button type="button" className="link" onClick={() => props.onChange(props.neutral!)}>
              ↺
            </button>
          )}
        </span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

const signed = (v: number, unit: string, digits = 1) =>
  `${v > 0 ? "+" : ""}${v.toFixed(digits)} ${unit}`;

function ModulationPanel(props: {
  profile: VoiceProfile;
  info: StudioInfo;
  draft: Draft;
  setDraft: (d: Draft) => void;
  onProfile: (p: VoiceProfile) => void;
  run: Run;
}) {
  const { profile, info, draft, setDraft, onProfile, run } = props;
  const mod = draft.modulation;
  const setMod = (patch: Partial<Modulation>) =>
    setDraft({ ...draft, modulation: { ...mod, ...patch } });

  const [takeId, setTakeId] = useState(profile.takes[0]?.id ?? "");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!profile.takes.some((t) => t.id === takeId)) setTakeId(profile.takes[0]?.id ?? "");
  }, [profile.takes, takeId]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(profile));

  const preview = () =>
    run(async () => {
      setPreviewing(true);
      try {
        const blob = await previewTake(profile.id, takeId, mod);
        setPreviewUrl(URL.createObjectURL(blob));
      } finally {
        setPreviewing(false);
      }
    });

  const save = () =>
    run(async () => {
      setSaving(true);
      try {
        onProfile(await updateProfile(profile.id, draft));
      } finally {
        setSaving(false);
      }
    });

  return (
    <section className="card">
      <div className="card-head">
        <h2>2 · Tono y carácter de la voz</h2>
        {dirty && <span className="small warn">Cambios sin guardar</span>}
      </div>

      <div className="preset-row">
        {Object.entries(info.presets).map(([id, p]) => (
          <button key={id} type="button" className="chip"
            onClick={() => setMod({ ...p, stage: mod.stage, preserve_formants: mod.preserve_formants })}>
            {PRESET_LABELS[id] ?? id}
          </button>
        ))}
      </div>

      <div className="slider-grid">
        <Slider label="Tono" value={mod.pitch_semitones} min={-12} max={12} step={0.5} neutral={0}
          format={(v) => signed(v, "semitonos")} onChange={(v) => setMod({ pitch_semitones: v })} />
        <Slider label="Velocidad" value={mod.tempo} min={0.5} max={2} step={0.01} neutral={1}
          format={(v) => `${v.toFixed(2)}×`} onChange={(v) => setMod({ tempo: v })} />
        <Slider label="Graves" value={mod.bass_db} min={-12} max={12} step={0.5} neutral={0}
          format={(v) => signed(v, "dB")} onChange={(v) => setMod({ bass_db: v })} />
        <Slider label="Agudos / brillo" value={mod.treble_db} min={-12} max={12} step={0.5} neutral={0}
          format={(v) => signed(v, "dB")} onChange={(v) => setMod({ treble_db: v })} />
        <Slider label="Volumen" value={mod.gain_db} min={-12} max={12} step={0.5} neutral={0}
          format={(v) => signed(v, "dB")} onChange={(v) => setMod({ gain_db: v })} />
        <Slider label="Expresividad (XTTS)" value={draft.temperature} min={0.1} max={1} step={0.05} neutral={0.75}
          format={(v) => (v < 0.5 ? `${v.toFixed(2)} · estable` : v > 0.85 ? `${v.toFixed(2)} · muy expresiva` : v.toFixed(2))}
          onChange={(v) => setDraft({ ...draft, temperature: v })} />
      </div>

      <label className="inline" title={info.rubberband ? "" : "ffmpeg sin librubberband: el tono siempre cambia el timbre"}>
        <input type="checkbox" checked={mod.preserve_formants} disabled={!info.rubberband}
          onChange={(e) => setMod({ preserve_formants: e.target.checked })} />
        <span>
          Conservar el timbre al cambiar el tono (suena a ti, más grave o más agudo; desactívalo
          para un efecto de “otra persona”)
        </span>
      </label>

      <div className="stage-choice">
        <span className="small muted">¿Dónde aplicar el cambio de tono?</span>
        <label className="inline">
          <input type="radio" name="stage" checked={mod.stage === "post"} onChange={() => setMod({ stage: "post" })} />
          <span>Al audio generado (rápido, ideal para cambios pequeños)</span>
        </label>
        <label className="inline">
          <input type="radio" name="stage" checked={mod.stage === "reference"} onChange={() => setMod({ stage: "reference" })} />
          <span>A las tomas de referencia (XTTS genera directamente la voz modulada; más natural en cambios grandes)</span>
        </label>
      </div>

      <div className="grid studio-settings">
        <label>
          <span>Idioma por defecto</span>
          <select value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })}>
            {info.languages.map((l) => (
              <option key={l} value={l}>{langName(l)}</option>
            ))}
          </select>
        </label>
        <label className="inline">
          <input type="checkbox" checked={draft.seseo} onChange={(e) => setDraft({ ...draft, seseo: e.target.checked })} />
          <span>Español latinoamericano (seseo: ce/ci/z → s)</span>
        </label>
      </div>

      <div className="preview-box">
        <div className="studio-row">
          <select value={takeId} onChange={(e) => setTakeId(e.target.value)} disabled={!profile.takes.length}>
            {profile.takes.length === 0 && <option value="">— graba una toma primero —</option>}
            {profile.takes.map((t, i) => (
              <option key={t.id} value={t.id}>
                Toma {i + 1}: {(t.prompt ?? "").slice(0, 50) || `${t.duration_sec.toFixed(1)} s`}
              </option>
            ))}
          </select>
          <button type="button" onClick={preview} disabled={!takeId || previewing}>
            {previewing ? "Procesando…" : "▶ Escuchar mi toma con estos ajustes"}
          </button>
        </div>
        {takeId && (
          <div className="ab-grid">
            <div>
              <span className="small muted">Original</span>
              <audio controls preload="none" src={takeAudioUrl(profile.id, takeId)} />
            </div>
            <div>
              <span className="small muted">Modulada</span>
              {previewUrl ? <audio controls autoPlay src={previewUrl} /> : <p className="small muted">—</p>}
            </div>
          </div>
        )}
        <p className="hint small">
          La vista previa aplica tono, velocidad y ecualización a tu grabación al instante (sin
          clonar). La expresividad solo se nota al generar.
        </p>
      </div>

      <div className="studio-row">
        <button type="button" className="primary" onClick={save} disabled={!dirty || saving}>
          {saving ? "Guardando…" : "Guardar ajustes en el perfil"}
        </button>
        <button type="button" disabled={!dirty} onClick={() => setDraft(draftOf(profile))}>
          Descartar cambios
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- generator

interface Row {
  key: number;
  lang: string;
  text: string;
  status: "idle" | "loading" | "done" | "error";
  url?: string;
  error?: string;
  seconds?: number;
}

function Generator(props: { profile: VoiceProfile; info: StudioInfo; draft: Draft }) {
  const { profile, info, draft } = props;
  const nextKey = useRef(1);
  const [rows, setRows] = useState<Row[]>(() => [
    { key: 0, lang: draft.language, text: info.sample_texts[draft.language] ?? "", status: "idle" },
  ]);
  const [format, setFormat] = useState<AudioFormat>("wav");
  const [addLang, setAddLang] = useState("");
  const [busy, setBusy] = useState(false);

  // Automatic translation: one source text → every row's language.
  const canTranslate = info.translation.available;
  const [srcText, setSrcText] = useState("");
  const [srcLang, setSrcLang] = useState(""); // "" = auto-detect
  const [style, setStyle] = useState("");
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [detected, setDetected] = useState<string | null>(null);

  const unused = info.languages.filter((l) => !rows.some((r) => r.lang === l));
  useEffect(() => {
    if (!unused.includes(addLang)) setAddLang(unused[0] ?? "");
  }, [unused, addLang]);

  const patch = (key: number, p: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const generate = async (row: Row) => {
    if (row.url) URL.revokeObjectURL(row.url);
    patch(row.key, { status: "loading", url: undefined, error: undefined });
    const t0 = performance.now();
    try {
      const blob = await synthesizeProfile(profile.id, {
        text: row.text,
        language: row.lang,
        format,
        seseo: draft.seseo,
        temperature: draft.temperature,
        modulation: draft.modulation,
      });
      patch(row.key, {
        status: "done",
        url: URL.createObjectURL(blob),
        seconds: (performance.now() - t0) / 1000,
      });
    } catch (e) {
      patch(row.key, { status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  };

  const generateRows = async (list: Row[]) => {
    // Sequential on purpose: XTTS runs on CPU and serializes inference anyway.
    for (const r of list) if (r.text.trim()) await generate(r);
  };

  const generateAll = async () => {
    setBusy(true);
    await generateRows(rows);
    setBusy(false);
  };

  /** Fill every row with a translation of the source text. Returns the new rows. */
  const translateAll = async (): Promise<Row[] | null> => {
    setTranslateError(null);
    const source = srcLang || null;
    const targets = rows.map((r) => r.lang).filter((l) => l !== source);
    setTranslating(true);
    try {
      const res = targets.length
        ? await translateText({ text: srcText, target_languages: targets, source_language: source, style: style || null })
        : { source_language: source ?? "", translations: {} as Record<string, string> };
      setDetected(source ? null : res.source_language);
      const next = rows.map((r) => {
        const text = r.lang === source ? srcText.trim() : res.translations[r.lang] ?? r.text;
        if (r.url) URL.revokeObjectURL(r.url);
        return { ...r, text, status: "idle" as const, url: undefined, error: undefined };
      });
      setRows(next);
      return next;
    } catch (e) {
      setTranslateError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setTranslating(false);
    }
  };

  const translateAndGenerate = async () => {
    setBusy(true);
    const next = await translateAll();
    if (next) await generateRows(next);
    setBusy(false);
  };

  const noTakes = profile.takes.length === 0;

  return (
    <section className="card">
      <h2>3 · Generar con tu voz en varios idiomas</h2>
      <p className="hint">
        Escribe un texto en cualquier idioma y tradúcelo automáticamente a todos los idiomas de
        abajo, o edita cada fila a mano. Se usan los ajustes de arriba, aunque no estén guardados.
      </p>
      {noTakes && <p className="warn small">Graba al menos una toma para poder generar.</p>}

      <div className="translate-box">
        <textarea
          rows={3}
          placeholder="Texto original (en el idioma que quieras)…"
          value={srcText}
          onChange={(e) => setSrcText(e.target.value)}
          disabled={!canTranslate}
        />
        <div className="studio-row">
          <select value={srcLang} onChange={(e) => setSrcLang(e.target.value)} disabled={!canTranslate}>
            <option value="">Idioma original: detectar</option>
            {info.languages.map((l) => (
              <option key={l} value={l}>Idioma original: {langName(l)}</option>
            ))}
          </select>
          <input
            placeholder="Tono (opcional): p. ej. informal, para niños, comercial"
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            disabled={!canTranslate}
          />
        </div>
        <div className="studio-row">
          <button type="button" disabled={!canTranslate || translating || busy || !srcText.trim()}
            onClick={() => translateAll()}>
            {translating ? "Traduciendo…" : `🌐 Traducir a ${rows.length} idioma${rows.length === 1 ? "" : "s"}`}
          </button>
          <button type="button" className="primary"
            disabled={!canTranslate || translating || busy || noTakes || !srcText.trim()}
            onClick={translateAndGenerate}>
            Traducir y generar todo
          </button>
          {detected && <span className="small muted">Detectado: {langName(detected)}</span>}
        </div>
        {!canTranslate && (
          <p className="small warn">
            Traducción automática desactivada: define <code>ANTHROPIC_API_KEY</code> para el
            backend (en tu shell o en un <code>.env</code> junto a <code>docker-compose.yml</code>)
            y reinicia con <code>make up</code>.
          </p>
        )}
        {translateError && <div className="error">{translateError}</div>}
      </div>

      {rows.map((r) => (
        <div key={r.key} className="gen-row">
          <div className="gen-head">
            <span className="chip static">{langName(r.lang)}</span>
            <div className="gen-actions">
              <button type="button" className="primary" disabled={noTakes || r.status === "loading" || !r.text.trim()}
                onClick={() => generate(r)}>
                {r.status === "loading" ? "Generando…" : "Generar"}
              </button>
              {rows.length > 1 && (
                <button type="button" className="danger" disabled={r.status === "loading"}
                  onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  ✕
                </button>
              )}
            </div>
          </div>
          <textarea rows={3} value={r.text} onChange={(e) => patch(r.key, { text: e.target.value })} />
          {r.status === "loading" && (
            <p className="small muted">XTTS en CPU tarda varios segundos por frase…</p>
          )}
          {r.status === "error" && <div className="error">{r.error}</div>}
          {r.status === "done" && r.url && (
            <div className="gen-result">
              <audio controls src={r.url} />
              <a href={r.url} download={`${profile.id}_${r.lang}.${format}`}>Descargar</a>
              <span className="small muted">{r.seconds?.toFixed(1)} s</span>
            </div>
          )}
        </div>
      ))}

      <div className="studio-row">
        <select value={addLang} onChange={(e) => setAddLang(e.target.value)} disabled={!unused.length}>
          {unused.map((l) => (
            <option key={l} value={l}>{langName(l)}</option>
          ))}
        </select>
        <button type="button" disabled={!addLang}
          onClick={() =>
            setRows((rs) => [
              ...rs,
              { key: nextKey.current++, lang: addLang, text: info.sample_texts[addLang] ?? "", status: "idle" },
            ])
          }>
          + Agregar idioma
        </button>
        <select value={format} onChange={(e) => setFormat(e.target.value as AudioFormat)}>
          {FORMATS.map((f) => (
            <option key={f} value={f}>{f}</option>
          ))}
        </select>
        <button type="button" className="primary" disabled={noTakes || busy} onClick={generateAll}>
          {busy ? "Generando…" : `Generar todo (${rows.length})`}
        </button>
      </div>
    </section>
  );
}
