"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";

// Call / Text buttons for a subscriber's phone number on /admin.
// On a phone: Call opens the Phone app, Text opens Messages.
// On a computer: Call opens a popup with a QR code (scan it to call from your
// phone) and a "Call with Google Voice" button; Text opens Google Voice.
// After either, it asks "Mark as called/texted?" and saves the date on the
// subscriber (calledAt / textedAt). Done buttons turn green / yellow with a
// tiny date underneath; click the date to clear it.

type Kind = "call" | "text";

export interface PhoneTracked {
  _id: string;
  name?: string;
  phone?: string;
  calledAt?: string | null;
  textedAt?: string | null;
}

// "+1XXXXXXXXXX" style number, or null when there's no usable number. US
// numbers without a country code get +1. Only the first number is used when
// a field holds several ("305..., 786...").
export const normalizePhone = (phone?: string): string | null => {
  const raw = (phone || "").split(/[,;/]| or /i)[0].trim();
  let digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return null;
  if (!raw.startsWith("+") && digits.length === 10) digits = `1${digits}`;
  return `+${digits}`;
};

const prettyPhone = (e164: string) => {
  const m = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
};

const googleVoiceCallUrl = (e164: string) => `https://voice.google.com/u/0/calls?a=nc,${encodeURIComponent(e164)}`;
const googleVoiceTextUrl = (e164: string) => `https://voice.google.com/u/0/messages?itemId=t.${encodeURIComponent(e164)}`;

// iPads report a Mac user agent, so a touch-screen "Mac" counts as one too.
// Spanish for admins that are in Spanish (pass lang="es").
const STRINGS = {
  en: {
    call: "Call", text: "Text", called: "called", texted: "texted", yes: "Yes", no: "No", saving: "Saving…",
    markCalledQ: "Mark as called?", markTextedQ: "Mark as texted?", markCalled: "Mark as called",
    gvCall: "Call with Google Voice", gvTextTitle: "with Google Voice", lastCalled: "Last called",
    scan: "Scan with your phone's camera to call in your Phone app.", or: "or", close: "Close",
    clear: (what: string, who: string) => `Clear "${what}" for ${who}?`, clearTitle: "Click to clear",
    error: "Couldn't save — try again.", qr: "QR code to call",
  },
  es: {
    call: "Llamar", text: "Mensaje", called: "llamado", texted: "mensaje enviado", yes: "Sí", no: "No", saving: "Guardando…",
    markCalledQ: "¿Marcar como llamado?", markTextedQ: "¿Marcar mensaje enviado?", markCalled: "Marcar como llamado",
    gvCall: "Llamar con Google Voice", gvTextTitle: "con Google Voice", lastCalled: "Última llamada",
    scan: "Escanéalo con la cámara de tu teléfono para llamar desde tu app de Teléfono.", or: "o", close: "Cerrar",
    clear: (what: string, who: string) => `¿Quitar "${what}" de ${who}?`, clearTitle: "Clic para quitar",
    error: "No se pudo guardar — inténtalo de nuevo.", qr: "Código QR para llamar a",
  },
};

const shortDate = (d: string, lang: "en" | "es") =>
  new Date(d).toLocaleDateString(lang === "es" ? "es" : [], { month: "short", day: "numeric" });

const isPhoneDevice = () =>
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

const PhoneIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
    <path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2Z" />
  </svg>
);

const TextIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
    <path d="M12 3C6.48 3 2 6.92 2 11.75c0 2.47 1.18 4.7 3.08 6.29-.13 1.2-.6 2.4-1.45 3.36 1.9-.06 3.57-.77 4.78-1.85 1.12.3 2.32.45 3.59.45 5.52 0 10-3.92 10-8.25S17.52 3 12 3Z" />
  </svg>
);

export default function PhoneActions<T extends PhoneTracked>({
  subscriber,
  password,
  onUpdated,
  lang = "en",
}: {
  subscriber: T;
  password: string;
  onUpdated: (s: T) => void;
  lang?: "en" | "es";
}) {
  const t = STRINGS[lang];
  const { _id, name, phone, calledAt, textedAt } = subscriber;
  const [mobile, setMobile] = useState(false);
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState("");
  const [ask, setAsk] = useState<Kind | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const e164 = normalizePhone(phone);

  useEffect(() => setMobile(isPhoneDevice()), []);

  useEffect(() => {
    setQr("");
    if (!open || !e164) return;
    QRCode.toDataURL(`tel:${e164}`, { width: 220, margin: 1 })
      .then(setQr)
      .catch(() => setQr(""));
  }, [open, e164]);

  const closePopup = () => {
    setOpen(false);
    setAsk("call");
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setAsk("call");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // true = mark it done now, false = clear it.
  const save = async (kind: Kind, done: boolean) => {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/crm/subscribers/${_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-admin-password": password },
        body: JSON.stringify(kind === "call" ? { markCalled: done } : { markTexted: done }),
      });
      if (!res.ok) throw new Error();
      const json = await res.json();
      if (!json.subscriber) throw new Error();
      onUpdated({ ...subscriber, calledAt: json.subscriber.calledAt ?? null, textedAt: json.subscriber.textedAt ?? null });
      setAsk(null);
      setOpen(false);
    } catch {
      setError(t.error);
    } finally {
      setSaving(false);
    }
  };

  const clear = (kind: Kind) => {
    if (window.confirm(t.clear(kind === "call" ? t.called : t.texted, name || phone || ""))) save(kind, false);
  };

  if (!e164) return null;

  const pretty = prettyPhone(e164);
  const who = name ? `${name} (${pretty})` : pretty;
  const callBtn = `btn btn-xs gap-1 ${calledAt ? "btn-success" : "btn-outline"}`;
  const textBtn = `btn btn-xs gap-1 ${textedAt ? "btn-warning" : "btn-outline"}`;
  const note = "mt-0.5 block w-full text-center text-[0.6rem] font-light leading-none opacity-80 hover:underline";

  return (
    <>
      <div className="mt-1 flex items-start gap-1">
        <div className="flex flex-col">
          {mobile ? (
            <a href={`tel:${e164}`} onClick={() => setAsk("call")} className={callBtn} title={`${t.call} ${who}`} aria-label={`${t.call} ${who}`}>
              <PhoneIcon /> {t.call}
            </a>
          ) : (
            <button type="button" onClick={() => setOpen(true)} className={callBtn} title={`${t.call} ${who}`} aria-label={`${t.call} ${who}`}>
              <PhoneIcon /> {t.call}
            </button>
          )}
          {calledAt ? (
            <button type="button" onClick={() => clear("call")} className={`${note} text-success`} title={t.clearTitle}>
              {t.called} {shortDate(calledAt, lang)}
            </button>
          ) : null}
        </div>
        <div className="flex flex-col">
          <a
            href={mobile ? `sms:${e164}` : googleVoiceTextUrl(e164)}
            {...(mobile ? {} : { target: "_blank", rel: "noopener noreferrer" })}
            onClick={() => setAsk("text")}
            className={textBtn}
            title={mobile ? `${t.text} ${who}` : `${t.text} ${who} ${t.gvTextTitle}`}
            aria-label={mobile ? `${t.text} ${who}` : `${t.text} ${who} ${t.gvTextTitle}`}
          >
            <TextIcon /> {t.text}
          </a>
          {textedAt ? (
            <button type="button" onClick={() => clear("text")} className={`${note} text-warning`} title={t.clearTitle}>
              {t.texted} {shortDate(textedAt, lang)}
            </button>
          ) : null}
        </div>
      </div>

      {ask ? (
        <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
          <span className="opacity-70">{ask === "call" ? t.markCalledQ : t.markTextedQ}</span>
          <button type="button" disabled={saving} onClick={() => save(ask, true)} className="btn btn-primary btn-xs">
            {saving ? t.saving : t.yes}
          </button>
          <button type="button" disabled={saving} onClick={() => setAsk(null)} className="btn btn-ghost btn-xs">
            {t.no}
          </button>
        </div>
      ) : null}
      {error && !open ? <div className="mt-1 text-xs text-error">{error}</div> : null}

      {/* Portaled to <body> so the table's styles and overflow don't affect it. */}
      {open && typeof document !== "undefined"
        ? createPortal(
            <div className="modal modal-open" role="dialog" aria-modal="true" aria-label={`${t.call} ${who}`}>
              <div className="modal-box max-w-sm text-center">
                <button type="button" onClick={closePopup} className="btn btn-ghost btn-sm btn-circle absolute right-2 top-2" aria-label={t.close}>
                  ✕
                </button>
                <h3 className="text-lg font-bold">{t.call} {name || pretty}</h3>
                {name ? <p className="text-sm opacity-70">{pretty}</p> : null}
                {calledAt ? <p className="mt-1 text-xs text-success">{t.lastCalled} {shortDate(calledAt, lang)}</p> : null}

                <div className="mx-auto mt-4 flex h-[236px] w-[236px] items-center justify-center rounded-lg bg-white p-2">
                  {qr ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={qr} alt={`${t.qr} ${pretty}`} width={220} height={220} />
                  ) : (
                    <span className="loading loading-spinner text-neutral" />
                  )}
                </div>
                <p className="mt-3 text-sm opacity-70">{t.scan}</p>

                <div className="divider my-3 text-xs opacity-60">{t.or}</div>
                <a href={googleVoiceCallUrl(e164)} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm w-full">
                  <PhoneIcon /> {t.gvCall}
                </a>
                <button type="button" disabled={saving} onClick={() => save("call", true)} className="btn btn-success btn-outline btn-sm mt-2 w-full">
                  {saving ? t.saving : t.markCalled}
                </button>
                {error ? <p className="mt-2 text-xs text-error">{error}</p> : null}
              </div>
              <button type="button" className="modal-backdrop" onClick={closePopup} aria-label={t.close} />
            </div>,
            document.body
          )
        : null}
    </>
  );
}
