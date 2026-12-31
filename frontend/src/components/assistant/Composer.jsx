// The question field: what the question is about, the text (the field grows with it), voice, send or stop, and one quiet
// line that says where the question goes. Enter sends, Shift+Enter starts a new line.
import { useId } from "react";
import { DICTATION_PRIVACY_NOTE, mergeTranscript } from "../../api/speech.js";
import { rateLimitText } from "../../api/assistant.js";
import { Btn, IconBtn } from "../../ui/kit.jsx";
import { named, textDir } from "./panelModel.js";
import { Fold, useGrow } from "./parts.jsx";
import { isSheet } from "./useAssistantFrame.js";
import { useVoice, VoiceButtons, VoiceState } from "./VoiceControls.jsx";

const SENT_NOTE = "שים לב: השאלה ונתוני המעבדה ששימשו לתשובה (כמו שמות ציוד, כתובות ניהול, תוויות ושמות בעלים) נשלחים לעיבוד ב־Anthropic. סיסמאות, פרטי התחברות, כתובות דוא״ל וזהות המשתמש אינם נשלחים.";

export default function Composer({ chat, chip, inputRef, speakText }) {
  const { status, input, size, wait, pending, blocked } = chat;
  const fieldId = useId(), hintId = useId(), sizeId = useId();
  const voice = useVoice({ onTranscript: text => chat.setInput(now => mergeTranscript(now, text)), speakText, disabled: !!pending || blocked });
  useGrow(inputRef, input);
  const model = status?.mode === "llm", note = typeof status?.egress_note === "string" && status.egress_note.trim() ? status.egress_note : SENT_NOTE;
  const spoken = voice.canDictate && <p id={voice.noteId}>{DICTATION_PRIVACY_NOTE}</p>;
  // Without a language model: said in full before the first question, then one line that opens (every answer says it too).
  const talked = chat.messages.length > 0, demo = chat.demo && <>{status.demo_reason && <span dir="auto">{status.demo_reason} </span>}התשובות נבנות מכללים קבועים מעל נתוני המעבדה האמיתיים.</>;
  const shared = chat.shared && <p>מצב סיסמה משותפת: היסטוריית השיחות משותפת לכל מי שמשתמש באתר.</p>;

  return <form className="as-ask" onSubmit={e => { e.preventDefault(); chat.send(input); if (!isSheet()) inputRef.current?.focus(); }}>
    <div className="as-box">
      {chip && <p className="as-about"><span>בהקשר: {named(chip.word, chip.name) !== chip.name && `${chip.word} `}<b><bdi dir="auto">{chip.name}</bdi></b></span><IconBtn kind="quiet" size="xs" icon="close" iconSize={14} label="הסר את ההקשר מהשאלות" title="שאל בלי הקשר" onClick={() => { chat.dropContext(); inputRef.current?.focus(); }}/></p>}
      <label htmlFor={fieldId} className="k-sr">שאלה לעוזר המעבדה</label>
      <textarea id={fieldId} ref={inputRef} dir={textDir(input)} rows={1} value={input} onChange={e => chat.setInput(e.target.value)} disabled={blocked} enterKeyHint="send" placeholder={blocked ? undefined : "למשל: למה השרת הזה לא זמין?"}
        aria-invalid={size.over || undefined} aria-describedby={`${hintId} ${sizeId}`}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); chat.send(input); } }}/>
      <VoiceState voice={voice}/>
      <div className="as-tools">
        <VoiceButtons voice={voice}/>
        <p id={hintId} className={size.shown || blocked ? "k-sr" : "as-hint"}>Enter לשליחה, Shift+Enter לשורה חדשה</p>
        <p id={sizeId} className={size.shown ? "as-size" : "k-sr"} data-over={size.over ? "" : undefined}><bdi>{size.n}/{chat.maxChars}</bdi>{size.over && <span> ההודעה ארוכה מהמותר</span>}</p>
        {pending ? <Btn size="sm" onClick={() => { chat.stop(); requestAnimationFrame(() => inputRef.current?.focus()); }}>עצור</Btn>
          : <Btn type="submit" kind="go" size="sm" disabled={!chat.canSend} title={wait ? rateLimitText(wait) : undefined}>{wait ? `שלח (${wait})` : "שלח"}</Btn>}
      </div>
    </div>
    {model && !blocked && <Fold title="השאלה ונתוני המעבדה נשלחים ל־Anthropic"><p role="note" dir="auto">{note}</p><p>מודל: <bdi dir="auto">{status.model || "לא צוין"}</bdi></p>{spoken}</Fold>}
    {demo && talked && !blocked && <div role="note"><Fold title="מצב הדגמה, ללא מודל שפה"><p>{demo}</p>{spoken}</Fold></div>}
    {!blocked && <div className="as-under">{demo && !talked && <p role="note"><b>מצב הדגמה, ללא מודל שפה.</b> {demo}</p>}{(status || chat.statusError) && !model && !(demo && talked) && spoken}{shared}</div>}
  </form>;
}
