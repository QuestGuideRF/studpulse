import { clamp } from "../core/model.js?v=121";
import { distance } from "../engine/geometry.js?v=123";
import { paintLine, requiredGlyphs } from "../engine/handwriting.js?v=118";
import { handwritingId } from "../storage/db.js?v=136";
import { dialog, esc, toast } from "./dom.js?v=118";
import { input } from "./fields.js?v=118";
export function handwriting(I, C, O) {
  let n = { title: C?.title ?? "Мой почерк", glyphs: { ...C?.glyphs } };
  const s = [...new Set([...requiredGlyphs, ...Object.keys(n.glyphs)])];
  let f = Math.max(
    0,
    s.findIndex((t) => !Object.hasOwn(n.glyphs, t)),
  );
  const l = dialog(
      "Мой почерк",
      input("Название", "title", n.title, 'required maxlength="120"') +
        '<div class="glyph-heading"><strong data-symbol></strong><span data-progress aria-live="polite"></span></div><canvas width="320" height="160" class="glyph-pad" aria-label="Поле для образца"></canvas><div class="form-row glyph-steps"><button type="button" class="secondary" data-step="-1">Назад</button><button type="button" class="secondary" data-clear>Очистить</button><button type="button" class="primary" data-step="1">Далее</button></div><button type="button" class="secondary" data-variant>Добавить вариант символа</button><div class="glyph-characters" data-characters aria-label="Символы"></div>' +
        input("Дополнительный символ", "extra", "", 'maxlength="2"') +
        '<button type="button" class="secondary" data-extra>Добавить символ</button><canvas width="320" height="74" class="glyph-preview" aria-label="Предпросмотр почерка"></canvas>',
      async () => (await m(), queueMicrotask(() => O()?.catch((t) => toast(t.message, true))), false),
      "Сохранить и вернуться",
    ),
    i = l.querySelector(".glyph-pad"),
    B = l.querySelector(".glyph-preview"),
    a = i.getContext("2d"),
    M = B.getContext("2d"),
    T = l.querySelector("[data-characters]");
  let r = [],
    c = null,
    d = false,
    $ = false,
    g = false;
  const m = async () => {
      const t = l.querySelector("[name=title]").value.trim();
      if (!t) throw new Error("Укажите название почерка.");
      const e = s[f];
      if (d && r.length) {
        const p = r.flat().map((x) => x[0]),
          u = Math.min(...p),
          h = Math.max(8, Math.max(...p) - u),
          o = Math.min(1 / 84, 2.8 / h),
          v = (x) => Math.round(1e3 * x) / 1e3,
          w = {
            advance: v(clamp(h * o + 0.16, 0.18, 3.1)),
            paths: r.map((x) => x.map(([F, W]) => [v((F - u) * o + 0.05), v((W - 103) * o + 0.94)])),
          },
          S = n.glyphs[e],
          D = g && S ? { ...S, variants: [...(S.variants ?? []), w] } : { ...w, variants: S?.variants };
        n.glyphs = { ...n.glyphs, [e]: D };
      }
      (t === n.title && !d && C) ||
        ((n.title = t),
        await I.store.writeCatalog({ kind: "handwriting", id: handwritingId, data: n }),
        I.app.sync.schedule());
    },
    b = () => {
      const t = s[f],
        e = n.glyphs[t];
      a.fillStyle = "#fff";
      a.fillRect(0, 0, 320, 160);
      a.lineWidth = 1;
      a.strokeStyle = "#cbd9e6";
      for (const o of [20, 62, 103, 130]) {
        a.beginPath();
        a.moveTo(0, o);
        a.lineTo(320, o);
        a.stroke();
      }
      a.fillStyle = "#bdd0e1";
      a.textAlign = "center";
      a.textBaseline = "alphabetic";
      a.font = "84px Caveat, cursive";
      a.fillText(t, 160, 103);
      a.strokeStyle = "#2c3644";
      a.lineWidth = 3;
      a.lineCap = a.lineJoin = "round";
      d ||
        !e ||
        g ||
        paintLine(
          a,
          [{ text: t }],
          160 - 42 * e.advance,
          103,
          { size: 84, glyphs: n.glyphs, color: "#2c3644" },
          0,
        );
      for (const o of r) {
        a.beginPath();
        o.forEach(([v, w]) => a.lineTo(v, w));
        o.length === 1 && a.lineTo(o[0][0] + 0.01, o[0][1]);
        a.stroke();
      }
      l.querySelector("[data-symbol]").textContent = t;
      const p = l.querySelector("[data-variant]");
      p.disabled = !e || g || (e.variants?.length ?? 0) >= 6;
      p.textContent = g
        ? "Напишите вариант"
        : e?.variants?.length
          ? "Добавить вариант (" + (1 + e.variants.length) + ")"
          : "Добавить вариант символа";
      const u = requiredGlyphs.filter((o) => Object.hasOwn(n.glyphs, o)).length;
      l.querySelector("[data-progress]").textContent =
        `${Math.round((100 * u) / requiredGlyphs.length)}% · ${u} из ${requiredGlyphs.length}`;
      M.fillStyle = "#fff";
      M.fillRect(0, 0, 320, 74);
      const h = Object.keys(n.glyphs).slice(-14).join(" ");
      h &&
        paintLine(
          M,
          [{ text: h }],
          10,
          48,
          { size: 23, glyphs: n.glyphs, color: "#2c3644", variation: true },
          0,
        );
    },
    A = () => {
      T.innerHTML = s
        .map(
          (t, e) =>
            `<button type="button" data-glyph="${e}" aria-pressed="${e === f}" aria-label="${esc(t)} — ${Object.hasOwn(n.glyphs, t) ? "готов" : "ожидает образец"}" class="${Object.hasOwn(n.glyphs, t) ? "ready" : ""}">${esc(t)}</button>`,
        )
        .join("");
    },
    j = async (t) => {
      if (!$) {
        $ = true;
        try {
          await m();
          f = clamp(t, 0, s.length - 1);
          r = [];
          d = false;
          g = false;
          b();
          A();
        } catch (e) {
          toast(e.message, true);
        } finally {
          $ = false;
        }
      }
    },
    z = (t) => {
      const e = i.getBoundingClientRect();
      return [
        clamp((320 * (t.clientX - e.left)) / e.width, 0, 320),
        clamp((160 * (t.clientY - e.top)) / e.height, 0, 160),
      ];
    };
  let E = 0;
  const L = () => {
    E ||
      (E = requestAnimationFrame(() => {
        E = 0;
        b();
      }));
  };
  i.onpointerdown = (t) => {
    if (!(c !== null || t.button !== 0 || r.length >= 36)) {
      t.preventDefault();
      c = t.pointerId;
      d = !0;
      r.push([z(t)]);
      try {
        i.setPointerCapture(c);
      } catch {}
      L();
    }
  };
  i.onpointermove = (t) => {
    if (c !== t.pointerId) return;
    const e = r.at(-1),
      p = t.getCoalescedEvents?.() ?? [];
    for (const u of p.length ? p : [t]) {
      const h = z(u);
      e.length < 420 && distance(h, e.at(-1)) >= 1.15 && e.push(h);
    }
    L();
  };
  i.onpointerup = (t) => {
    c === t.pointerId && (i.onpointermove(t), (c = null));
  };
  i.onpointercancel = i.onlostpointercapture = (t) => {
    c === t.pointerId && (c = null);
  };
  l.querySelector("[data-clear]").onclick = () => {
    r = [];
    d = !0;
    b();
  };
  l.querySelector("[data-variant]").onclick = async () => {
    try {
      await m();
      g = !0;
      r = [];
      d = !1;
      b();
    } catch (t) {
      toast(t.message, true);
    }
  };
  l.querySelectorAll("[data-step]").forEach((t) => (t.onclick = () => j(f + Number(t.dataset.step))));
  T.onclick = (t) => {
    const e = t.target.closest("[data-glyph]");
    e && j(Number(e.dataset.glyph));
  };
  l.querySelector("[data-extra]").onclick = () => {
    const t = l.querySelector("[name=extra]"),
      e = t.value.normalize("NFC");
    if ([...e].length !== 1 || /\s/u.test(e)) toast("Введите один символ.", true);
    else {
      if (!s.includes(e)) {
        if (s.length >= 300) return void toast("Поле почерка содержит 300 символов.", true);
        s.push(e);
      }
      t.value = "";
      j(s.indexOf(e));
    }
  };
  l.querySelectorAll("[data-close]").forEach(
    (t) =>
      (t.onclick = () =>
        m()
          .then(O)
          .catch((e) => toast(e.message, true))),
  );
  l.oncancel = (t) => {
    t.preventDefault();
    m()
      .then(O)
      .catch((e) => toast(e.message, !0));
  };
  l.addEventListener(
    "close",
    () => {
      l.oncancel = null;
    },
    { once: true },
  );
  b();
  A();
}
