import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type Heard = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };

type Recognizer = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  abort(): void;
  stop(): void;
  onresult: ((event: Heard) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
};

type Maker = new () => Recognizer;

function maker() {
  const host = window as unknown as { SpeechRecognition?: Maker; webkitSpeechRecognition?: Maker };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition;
}

const never = () => () => {};

/** The browser turns speech into text. DaNeon never receives or stores audio. */
export function useSpeech(locale: "vi" | "en", hear: (text: string) => void) {
  const supported = useSyncExternalStore(
    never,
    () => !!maker(),
    () => false,
  );
  const active = useRef<Recognizer | null>(null);
  const [listening, setListening] = useState(false);
  const [denied, setDenied] = useState(false);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  function toggle() {
    if (active.current) {
      active.current.stop();
      return;
    }
    const Speech = maker();
    if (!Speech) return;
    const session = new Speech();
    active.current = session;
    session.lang = locale === "vi" ? "vi-VN" : "en-US";
    session.interimResults = true;
    session.continuous = false;
    session.onresult = (event) =>
      hear(
        Array.from(event.results, (r) => r[0].transcript)
          .join(" ")
          .trim(),
      );
    session.onerror = (event) =>
      setDenied(event.error !== "no-speech" && event.error !== "aborted");
    session.onend = () => {
      if (active.current === session) {
        active.current = null;
        setListening(false);
      }
    };
    setDenied(false);
    setListening(true);
    try {
      session.start();
    } catch {
      active.current = null;
      setListening(false);
      setDenied(true);
    }
  }
  return { supported, listening, denied, toggle };
}
