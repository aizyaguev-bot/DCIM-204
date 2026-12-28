// Speaking a question and hearing an answer, through the browser's Web Speech API.
// - Dictation starts only by a press on the microphone. Its final words are handed to onTranscript (they stand in the
//   question field to be read and changed); nothing is ever sent by itself, and what is not final is only shown.
// - No microphone button without the API or outside a secure context (over plain HTTP browsers refuse it). That what is
//   said goes to the browser maker's cloud service is said on the button, while it listens and under the question field.
// - Reading aloud needs a voice and a text; another text stops the old one.
// - Both stop when the panel closes, the tab is hidden, and at the end of the session. disabled: no dictation (a question
//   is on its way).
// useVoice() holds the state; VoiceButtons go into the field's row, VoiceState above it.
import { useEffect, useId, useRef, useState } from "react";
import { DICTATION_LANG, DICTATION_PRIVACY_NOTE, dictationErrorText, NO_HEBREW_VOICE, pickHebrewVoice, readAloudErrorText, readRecognitionEvent, recognitionConstructor, speechSupport, splitForSpeech } from "../../api/speech.js";
import { Btn } from "../../ui/kit.jsx";
import { Sign } from "./parts.jsx";

const win = typeof window === "undefined" ? undefined : window;
function detach(rec) { rec.onresult = null; rec.onerror = null; rec.onend = null; }

export function useVoice({ onTranscript, speakText, disabled = false }) {
  const [support] = useState(() => speechSupport(win));
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  const recording = useRef(null), speakRun = useRef(0), runs = useRef(0), voices = useRef([]), mounted = useRef(true);
  const take = useRef(onTranscript);
  take.current = onTranscript;
  const noteId = useId(), errorId = useId();
  const text = typeof speakText === "string" ? speakText.trim() : "";

  // ── dictation ──
  function abortDictation() {
    const rec = recording.current;
    if (!rec) return;
    recording.current = null;
    detach(rec);
    try { rec.abort(); } catch { /* already stopped */ }
    if (mounted.current) { setListening(false); setInterim(""); }
  }
  // stop() lets the last words arrive as a final result before "end".
  function stopDictation() { try { recording.current?.stop(); } catch { abortDictation(); } }
  function startDictation() {
    if (disabled || recording.current || !support.dictation) return;
    stopSpeaking();
    const Recognition = recognitionConstructor(win);
    let rec;
    try { rec = new Recognition(); } catch { setError(dictationErrorText("start-failed")); return; }
    Object.assign(rec, { lang: DICTATION_LANG, continuous: true, interimResults: true, maxAlternatives: 1 });
    rec.onresult = event => {
      if (recording.current !== rec || !mounted.current) return;
      const { final, interim: coming } = readRecognitionEvent(event);
      if (final) take.current(final);
      setInterim(coming);
    };
    rec.onerror = event => {
      if (recording.current !== rec || !mounted.current) return;
      const message = dictationErrorText(event?.error);
      if (message) setError(message);
    };
    rec.onend = () => {
      if (recording.current !== rec) return;
      recording.current = null;
      if (mounted.current) { setListening(false); setInterim(""); }
    };
    recording.current = rec;
    setError(""); setInterim("");
    try { rec.start(); setListening(true); } catch (err) {
      recording.current = null;
      detach(rec);
      setListening(false);
      setError(dictationErrorText(err?.name === "NotAllowedError" ? "not-allowed" : "start-failed"));
    }
  }

  // ── reading aloud ──
  function stopSpeaking() {
    if (!speakRun.current) return;
    speakRun.current = 0;
    try { win?.speechSynthesis?.cancel(); } catch { /* nothing to stop */ }
    if (mounted.current) setSpeaking(false);
  }
  function startSpeaking() {
    const synth = win?.speechSynthesis;
    if (!synth || !text) return;
    abortDictation();                                             // the microphone would write down what is read
    let list = [];
    try { list = synth.getVoices?.() || []; } catch { list = []; }
    if (!list.length) list = voices.current;
    const voice = pickHebrewVoice(list);
    // Voices, and none of them Hebrew: a foreign one would read it, so that is said instead.
    if (list.length && !voice) { setError(NO_HEBREW_VOICE); return; }
    const chunks = splitForSpeech(text);
    if (!chunks.length) return;
    try { synth.cancel(); } catch { /* nothing queued */ }
    const run = ++runs.current;
    speakRun.current = run;
    setError(""); setSpeaking(true);
    try {
      chunks.forEach((chunk, i) => {
        const part = new win.SpeechSynthesisUtterance(chunk);
        part.lang = voice?.lang ? String(voice.lang).replace("_", "-") : DICTATION_LANG;
        if (voice) part.voice = voice;
        if (i === chunks.length - 1) part.onend = () => { if (speakRun.current === run) { speakRun.current = 0; if (mounted.current) setSpeaking(false); } };
        part.onerror = event => {
          if (speakRun.current !== run) return;
          const message = readAloudErrorText(event?.error);
          if (message && mounted.current) setError(message);
          stopSpeaking();
        };
        synth.speak(part);
      });
    } catch { stopSpeaking(); setSpeaking(false); setError(readAloudErrorText("failed")); }
  }

  const stopAll = useRef(null);
  stopAll.current = () => { abortDictation(); stopSpeaking(); };
  // Chrome and Edge load their voices later: the last list is kept.
  useEffect(() => {
    const synth = support.readAloud ? win?.speechSynthesis : null;
    if (!synth) return undefined;
    const load = () => { try { voices.current = synth.getVoices?.() || []; } catch { voices.current = []; } };
    load();
    synth.addEventListener?.("voiceschanged", load);
    return () => synth.removeEventListener?.("voiceschanged", load);
  }, []);                                        // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (disabled) abortDictation(); }, [disabled]);       // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { stopSpeaking(); }, [text]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onHidden = () => { if (document.hidden) stopAll.current(); }, onEnd = () => stopAll.current();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onEnd);
    window.addEventListener("dcim-session-expired", onEnd);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onEnd);
      window.removeEventListener("dcim-session-expired", onEnd);
    };
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; stopAll.current(); }; }, []);

  return { canDictate: support.dictation, canRead: support.readAloud && !!text, listening, speaking, interim, error, disabled, noteId, errorId,
    toggleDictation: () => (listening ? stopDictation() : startDictation()), toggleReading: () => (speaking ? stopSpeaking() : startSpeaking()) };
}

export function VoiceButtons({ voice: v }) {
  const describedBy = [v.canDictate && v.noteId, v.error && v.errorId].filter(Boolean).join(" ") || undefined;
  return <>
    {v.canDictate && <Btn kind="quiet" size="sm" square aria-pressed={v.listening} aria-label={v.listening ? "עצור הכתבה" : "הכתבה קולית"} title={v.listening ? "עצור הכתבה" : `הכתבה קולית בעברית. ${DICTATION_PRIVACY_NOTE}`} aria-describedby={describedBy}
      data-live={v.listening ? "" : undefined} disabled={v.disabled && !v.listening} onClick={v.toggleDictation}><Sign name={v.listening ? "stop" : "mic"}/></Btn>}
    {v.canRead && <Btn kind="quiet" size="sm" square aria-pressed={v.speaking} aria-label={v.speaking ? "עצור הקראה" : "הקרא את התשובה"} title={v.speaking ? "עצור הקראה" : "הקרא את התשובה בקול"}
      onClick={v.toggleReading}><Sign name={v.speaking ? "stop" : "speaker"}/></Btn>}
  </>;
}

export function VoiceState({ voice: v }) {
  return <>
    <p role="status" className="as-voice">{v.listening ? "מקליט. דבר בעברית ולחץ שוב כדי לעצור." : v.speaking ? "מקריא את התשובה" : ""}</p>
    {v.listening && <p className="as-voice" data-quiet={v.interim ? "words" : ""}>{v.interim ? <bdi dir="auto">{v.interim}</bdi> : DICTATION_PRIVACY_NOTE}</p>}
    {v.error && <p id={v.errorId} role="alert" className="as-voice">{v.error}</p>}
  </>;
}
