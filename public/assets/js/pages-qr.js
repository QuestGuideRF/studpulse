import { icon } from "./icons.js?v=115";
import { heading } from "./ui.js?v=116";
import { validateQr } from "./qr-policy.js?v=111";
const A = { hosts: ["bars.mpei.ru"], pathPattern: /^\/bars_web\/QR\/Presence\/Confirm$/i },
  N = () => {
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error("Для камеры нужен HTTPS и доступ к камере в браузере.");
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
  };
export function openQrScanner(t) {
  const c = t.cleanup,
    f = t.onModalClose,
    r = N(),
    o = M(t);
  t.modal("Сканер QR", o.html);
  const m = document.querySelector("#modal");
  m.classList.add("qr-live-dialog");
  const u = m.querySelector("#qr-result");
  t.onModalClose = () => {
    o.stop();
    t.cleanup = c;
    t.onModalClose = f;
    f?.();
  };
  o.start(r).catch((v) => {
    u.isConnected && m.open && (u.textContent = v.message);
  });
}
export function renderPage(t) {
  const c = M(t);
  return heading("Отметка по QR") + c.html;
}
function I(t, c, f) {
  const r = document.createElement("section");
  r.className = "qr-confirmation";
  const o = document.createElement("span");
  o.className = "qr-confirmation-mark";
  o.setAttribute("aria-hidden", "true");
  o.innerHTML = icon("check");
  const m = document.createElement("h3");
  m.textContent = t.alreadyConfirmed ? "Вы уже отметились" : "Участие подтверждено";
  r.append(o, m);
  const u = new Date(t.confirmedAt || NaN),
    v = Number.isFinite(u.getTime())
      ? new Intl.DateTimeFormat("ru-RU", {
          dateStyle: "long",
          timeStyle: "short",
          timeZone: "Europe/Moscow",
        }).format(u)
      : "",
    e = [
      ["Дисциплина", t.subject],
      ["Мероприятие", t.event !== t.subject ? t.event : ""],
      ["Преподаватель", t.teacher],
      ["Дата и время занятия", t.eventDate],
      ["Регистрация", t.registrationDate],
      ["Подтверждение получено", t.registrationDate ? "" : v],
    ].filter(([, n]) => typeof n == "string" && n);
  if (e.length) {
    const n = document.createElement("dl");
    for (const [a, g] of e) {
      const s = document.createElement("dt"),
        y = document.createElement("dd");
      s.textContent = a;
      y.textContent = g;
      n.append(s, y);
    }
    r.append(n);
  }
  c.replaceChildren(r);
  f.textContent = "Отсканировать ещё";
}
function M(t) {
  let c,
    f,
    r = 0;
  const o = () => {
      r++;
      clearTimeout(f);
      c?.getTracks().forEach((e) => e.stop());
      c = null;
    },
    m = t.cleanup;
  function u(e, n) {
    e.querySelector(".qr-preview").dataset.zoom = n;
    for (const a of e.querySelectorAll("[data-qr-zoom]"))
      a.setAttribute("aria-pressed", String(a.dataset.qrZoom === n));
  }
  t.cleanup = () => {
    o();
    m?.();
  };
  t.actions.zoomQrCamera = (e) => u(e.closest(".qr-camera"), e.dataset.qrZoom);
  t.actions.stopQrCamera = () => {
    o();
    const e = document.querySelector("#qr-video");
    e.hidden = !0;
    e.srcObject = null;
    e.closest(".qr-camera").hidden = !0;
    document.querySelector("#qr-start").hidden = !1;
    document.querySelector("#qr-result").textContent = "";
  };
  const v = async (e = null) => {
    o();
    const n = r,
      a = document.querySelector("#qr-video"),
      g = a.closest(".qr-camera"),
      s = a.parentElement,
      y = s.querySelector(".qr-frame"),
      d = document.querySelector("#qr-result"),
      C = document.querySelector("#qr-start");
    C.hidden = true;
    d.textContent = "Открываем камеру…";
    try {
      const w = await (e || N());
      if (n !== r) return void w.getTracks().forEach((p) => p.stop());
      if (
        ((c = w),
        (a.srcObject = c),
        (a.hidden = false),
        u(g, "1"),
        (g.hidden = false),
        (d.textContent = ""),
        await a.play(),
        n !== r)
      )
        return;
      let b;
      try {
        b = new window.BarcodeDetector({ formats: ["qr_code"] });
      } catch {}
      const h = document.createElement("canvas"),
        S = h.getContext("2d", { willReadFrequently: true });
      let E;
      const D = async () => {
          if (!a.videoWidth || !s.clientWidth || !s.clientHeight) return;
          const p = Math.max(s.clientWidth / a.videoWidth, s.clientHeight / a.videoHeight),
            q = y.offsetWidth / (p * Number(s.dataset.zoom)),
            i = Math.max(1, Math.min(720, Math.round(q)));
          if (
            ((h.width === i && h.height === i) || (h.width = h.height = i),
            S.drawImage(a, (a.videoWidth - q) / 2, (a.videoHeight - q) / 2, q, q, 0, 0, i, i),
            b)
          )
            try {
              return (await b.detect(h))[0]?.rawValue;
            } catch {
              b = null;
            }
          if ((E || (await import("../vendor/jsqr-1.4.0/jsQR.js"), (E = window.jsQR)), n !== r)) return;
          const l = S.getImageData(0, 0, h.width, h.height);
          return E(l.data, l.width, l.height)?.data;
        },
        Q = async () => {
          if (n !== r) return;
          const p = a.readyState >= 2 ? await D() : null;
          if (n === r) {
            if (p) {
              const q = validateQr(p, A);
              t.actions.stopQrCamera();
              C.disabled = true;
              d.textContent = "Подтверждаем участие в БАРС…";
              try {
                const i = await t.api("/attendance/qr", { method: "POST", body: { raw: q } });
                if (i.confirmed !== true) throw new Error("БАРС не подтвердил участие.");
                d.isConnected && I(i, d, C);
              } catch (i) {
                if (
                  d.isConnected &&
                  ((d.textContent = ["NETWORK_ERROR", "INVALID_RESPONSE"].includes(i.code)
                    ? "Ответ не получен. Перед повтором проверьте «QR-регистрации» в БАРС."
                    : i.message),
                  i.code === "BARS_LOGIN_REQUIRED")
                ) {
                  const l = document.createElement("button");
                  l.type = "button";
                  l.className = "btn mt-sm";
                  l.dataset.action = "reconnectBars";
                  l.textContent = "Войти в БАРС";
                  d.append(l);
                }
              } finally {
                C.disabled = false;
              }
              return;
            }
            f = setTimeout(() => {
              Q().catch(x);
            }, 300);
          }
        },
        x = (p) => {
          a.isConnected && n === r && (t.actions.stopQrCamera(), (d.textContent = p.message));
        };
      await Q().catch(x);
    } catch (w) {
      if (n !== r) return;
      t.actions.stopQrCamera();
      throw ["NotAllowedError", "NotFoundError", "NotReadableError"].includes(w.name)
        ? new Error("Не удалось открыть камеру. Проверьте разрешение браузера и доступность камеры.")
        : w;
    }
  };
  t.actions.startQrCamera = () => v();
  return {
    html: `
    <section class="card card-pad stack qr-scanner">
      <div class="qr-camera stack" hidden>
        <div class="qr-preview" data-zoom="1">
          <video id="qr-video" playsinline muted hidden></video>
          <div class="qr-frame" aria-hidden="true"></div>
        </div>
        <p class="muted small">Наведите камеру на QR-код преподавателя.</p>
        <div class="row qr-camera-actions">
          <div class="row qr-zoom" role="group" aria-label="Приближение">
            ${[
              ["1", "1×"],
              ["1.5", "1,5×"],
              ["2", "2×"],
            ]
              .map(
                ([e, n]) =>
                  `<button type="button" class="btn" data-action="zoomQrCamera" data-qr-zoom="${e}" aria-pressed="${e === "1"}">${n}</button>`
              )
              .join("")}
          </div>
          <button id="qr-stop" type="button" class="btn" data-action="stopQrCamera">Закрыть камеру</button>
        </div>
      </div>
      <button id="qr-start" type="button" class="btn primary" data-action="startQrCamera">${icon("qr")}Открыть камеру</button>
      <div id="qr-result" aria-live="polite"></div>
    </section>`,
    start: v,
    stop: o,
  };
}
