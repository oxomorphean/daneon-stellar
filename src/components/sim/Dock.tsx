import { useRef } from "react";
import { useLanguage } from "@/lib/language";
import { useSpeech } from "../stage/useSpeech";
import { ControlIcon } from "../strategy/ControlIcon";

/** The bar at the foot of both rooms: say a change, or step back from one. */
export function Dock({problem,text,setText,say,back,placeholder}:{
  problem:string;text:string;setText:(text:string)=>void;say:()=>void;back?:()=>void;placeholder:string;
}) {
  const {t,locale}=useLanguage();
  const input=useRef<HTMLTextAreaElement>(null);
  const speech=useSpeech(locale,setText);
  return <footer className="stage-dock">
    <div className="stage-message">{problem ? <p role="alert">{problem}</p> : speech.denied ? <p role="status">{t("Không dùng được micro. Bạn có thể gõ câu này.","The microphone is unavailable. You can type instead.")}</p> : <p/>}</div>
    <div className="stage-row">
      <button type="button" className="stage-round" disabled={!back} onClick={back} aria-label={t("Quay lại","Back")} title={t("Quay lại","Back")}><ControlIcon name="back" size={20}/></button>
      <form className="say" data-listening={speech.listening} onSubmit={event=>{event.preventDefault();if (text.trim()) say(); else input.current?.focus();}}>
        <label className="visually-hidden" htmlFor="say">{t("Câu của bạn","Your sentence")}</label>
        <textarea id="say" ref={input} rows={1} value={text} maxLength={400} enterKeyHint="send"
          placeholder={speech.listening ? t("Mình đang nghe…","Listening…") : placeholder} onChange={event=>setText(event.target.value)}
          onKeyDown={event=>{if (event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault();event.currentTarget.form?.requestSubmit(); }}}/>
        {speech.supported && <button type="button" className="say-mic" aria-pressed={speech.listening} onClick={speech.toggle}
          aria-label={speech.listening ? t("Dừng nghe","Stop listening") : t("Nói bằng giọng","Speak")}><ControlIcon name="mic" size={20}/></button>}
        <button className="say-go" aria-label={t("Gửi","Send")}><ControlIcon name="up" size={20}/></button>
      </form>
    </div>
  </footer>;
}
