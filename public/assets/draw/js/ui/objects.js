import { api } from "../../../js/api.js?v=130";
import { CATEGORIES, localDay, moscowDay } from "../core/model.js?v=121";
import { about, multiply } from "../engine/geometry.js?v=123";
import { HANDWRITING_FONTS } from "../engine/handwriting.js?v=118";
import { checkWritingGlyphs, placeWriting } from "../engine/writing.js?v=142";
import { readWritingDocument } from "../export/files.js?v=143";
import { dialog, esc, pickFile, toast } from "./dom.js?v=118";
import { check, color, field, input, num, row, select, textarea } from "./fields.js?v=118";
import { handwriting } from "./handwriting.js?v=136";
function N(t, e, a = []) {
  if (!t || !a.length) return [{ text: e }];
  const o = [];
  let n = 0;
  for (const e of a)
    for (const a of e) {
      const e = t.indexOf(a.text, n);
      e < 0 ||
        (e > n && o.push({ offset: n, text: t.slice(n, e) }),
        o.push({ ...a, offset: e }),
        (n = e + a.text.length));
    }
  n < t.length && o.push({ offset: n, text: t.slice(n) });
  let s = 0,
    r = 0;
  for (; s < t.length && s < e.length && t[s] === e[s]; ) s++;
  for (; r < t.length - s && r < e.length - s && t.at(-r - 1) === e.at(-r - 1); ) r++;
  const i = (t, e) =>
      o.flatMap(({ offset: a, text: o, bold: n, underline: s }) => {
        const r = Math.max(0, t - a),
          i = Math.min(o.length, e - a);
        return i > r ? [{ text: o.slice(r, i), bold: n, underline: s }] : [];
      }),
    l = e.slice(s, e.length - r),
    c = o.find((t) => t.offset + t.text.length > s) ?? o.at(-1);
  return [
    ...i(0, s),
    ...(l ? [{ text: l, bold: c?.bold, underline: c?.underline }] : []),
    ...i(t.length - r, t.length),
  ];
}
export class ObjectTools {
  constructor(t) {
    this.e = t;
  }
  place(t, e, a) {
    a
      ? this.e.replace({ ...a, ...t }, e)
      : this.e.placeNext((a) => this.e.add({ ...t, x: a[0], y: a[1] }, e));
  }
  flag(t) {
    const e = this.e,
      a = dialog(
        t ? "Настройки флажка" : "Новый флажок",
        select(
          "Категория",
          "category",
          Object.fromEntries(Object.entries(CATEGORIES).map(([t, e]) => [t, e.label])),
          t?.category ?? "lecture",
        ) +
          input(
            "Название раздела",
            "title",
            t?.title ?? "",
            'maxlength="120" placeholder="Название категории по умолчанию"',
          ) +
          input("Дата", "date", t?.date.slice(0, 10) ?? localDay(), 'type="date" required'),
        (a) => {
          const o = {
            type: "flag",
            category: a.get("category"),
            title: String(a.get("title")).trim(),
            date: new Date(a.get("date") + "T12:00:00Z").toISOString(),
            w: 215,
            h: 34,
          };
          t ? e.replace({ ...t, ...o }, "Изменение флажка") : this.place(o, "Новый раздел");
        },
        t ? "Сохранить" : "Выбрать место",
        t ? '<button type="button" class="danger" id="delete-flag">Удалить</button>' : "",
      ),
      o = a.querySelector("#delete-flag");
    o &&
      (o.onclick = () => {
        e.change(
          e.engine.objects.filter((e) => e.id !== t.id),
          "Удаление флажка",
        );
        a.close();
      });
  }
  image(t) {
    if (!t) return void pickFile("image/*,.heic,.heif,.tif,.tiff", (t) => this.insertImages(t), true);
    const [e, a, o, n] = t.crop ?? [0, 0, 1, 1];
    dialog(
      "Изображение",
      row(
        num("Ширина", "w", Math.round(t.w), 20, 4e3),
        num("Высота", "h", Math.round(t.h), 20, 4e3),
        num("Поворот, °", "angle", 0, -360, 360),
      ) +
        row(
          num("Слева, %", "left", Math.round(100 * e), 0, 90),
          num("Сверху, %", "top", Math.round(100 * a), 0, 90),
          num("Ширина фрагмента, %", "wide", Math.round(100 * o), 5, 100),
          num("Высота фрагмента, %", "tall", Math.round(100 * n), 5, 100),
        ),
      (e) => {
        const a = ["left", "top", "wide", "tall"].map((t) => +e.get(t) / 100);
        if (a[0] + a[2] > 1.00001 || a[1] + a[3] > 1.00001)
          throw new Error("Обрезка выходит за границы изображения.");
        const o = +e.get("w"),
          n = +e.get("h"),
          s = multiply(t.matrix ?? [1, 0, 0, 1, 0, 0], about(t.x + o / 2, t.y + n / 2, 1, +e.get("angle")));
        this.e.replace({ ...t, w: o, h: n, crop: a, matrix: s }, "Настройки изображения");
      },
    );
  }
  async insertImages(t, e) {
    const a = Array.from(t);
    a.length &&
      (await this.placeDocument(
        a.map((t) => ({ type: "image", file: t })),
        { color: this.e.settings.pen.color },
        { point: e },
      ));
  }
  async placeDocument(t, e, a) {
    const o = this.e;
    if (o.loading || o.closing || o.replaying) throw new Error("Дождитесь окончания текущей операции.");
    let n;
    o.loading = true;
    try {
      const { groups: s, newPages: r, ids: i, errors: l } = await placeWriting(o, t, e, a);
      if (((n = [...s.values()].find((t) => t.added.length)?.page.id), !n))
        throw new Error(l[0] ?? "В документе нет содержимого для вставки.");
      const c = r.map((t) => ({ store: "pages", id: t.id, before: null, after: t }));
      r.length && c.push({ store: "book", id: "pageIds", before: o.book.pageIds, after: i });
      a.existing && c.push({ store: "objects", id: a.existing.id, before: a.existing, after: null });
      // Сначала дочитываем невидимые страницы. После этого до transaction
      // не уступаем управление, чтобы взять последние штрихи на всех страницах.
      const loaded = new Map();
      const currentObjects = (id) =>
        id === o.page.id ? o.engine.objects : (o.drafts.get(id) ?? o.stack?.entries.get(id)?.objects);
      for (const { page, added } of s.values()) {
        if ((added.length || page.id === a.existing?.pageId) && !r.includes(page) && !currentObjects(page.id))
          loaded.set(page.id, await o.store.by("objects", "pageId", page.id));
      }
      for (const { page: t, objects: e, added: n } of s.values())
        if (n.length || t.id === a.existing?.pageId) {
          const live = currentObjects(t.id) ?? loaded.get(t.id) ?? e;
          const objects = new Map(live.map((object) => [object.id, object]));
          if (a.existing) objects.delete(a.existing.id);
          for (const object of n) objects.set(object.id, object);
          o.drafts.set(
            t.id,
            [...objects.values()].sort((left, right) => left.order - right.order),
          );
          for (const t of n) c.push({ store: "objects", id: t.id, before: null, after: t });
        }
      for (const t of r) o.paperDrafts.set(t.id, t);
      if (
        (o.transaction(a.existing ? "Правка рукописного блока" : "Вставка рукописного документа", c, n),
        o.stack)
      )
        for (const { page: t, added: e } of s.values())
          if (e.length || t.id === a.existing?.pageId) {
            const e = await o.stack.get(t.id);
            e.objects = o.drafts.get(t.id) ?? (await o.store.by("objects", "pageId", t.id));
            e.stage && (await o.stack.load(e, true));
          }
      for (const t of [...new Set(l)]) toast(t, true);
    } finally {
      o.loading = false;
    }
    await o.show(n);
  }
  async lectureDate() {
    const t = this.e,
      e = t.page.studpulse ?? t.book.studpulse,
      a = e?.date,
      o = moscowDay(/^\d{4}-\d{2}-\d{2}$/.test(a ?? "") ? a : void 0)
        .split("-")
        .reverse()
        .join(".");
    let n = Number(e?.lectureNumber);
    (!Number.isSafeInteger(n) || n < 1) && (n = void 0);
    const s = e?.lessonRef;
    if (!n && s && t.app.online && navigator.onLine)
      try {
        n = Number(
          (await api("/schedule/lecture-number?" + new URLSearchParams({ lesson: s }), { timeout: 3500 }))
            .number,
        );
      } catch {}
    const r = async (e) => {
      if (!Number.isSafeInteger(e) || e < 1) throw new Error("Введите целый положительный номер лекции.");
      const a = o + "\nЛекция № " + e;
      await this.placeDocument(
        [{ type: "paragraph", runs: [{ text: a }] }],
        { color: t.settings.pen.color },
        {},
      );
    };
    Number.isSafeInteger(n) && n > 0
      ? await r(n)
      : dialog(
          "Дата и номер лекции",
          input("Номер лекции", "lecture", "", 'type="number" min="1" step="1" required autofocus'),
          (t) => r(Number(t.get("lecture"))),
          "Вставить",
        );
  }
  async writingStyle(t) {
    return 1 === t?.layout && "custom" === t.font
      ? { ...(await this.e.media.glyphProfile(t.fontAttachment)), fontAttachment: t.fontAttachment }
      : t?.glyphs
        ? { title: "Почерк этой записи", glyphs: t.glyphs }
        : { font: HANDWRITING_FONTS.includes(t?.font) ? t.font : "Caveat" };
  }
  async text(t, e = {}) {
    const a = this.e,
      o = await a.store.get("settings", "glyph-profile"),
      n = await this.writingStyle(t);
    let s = e.imported ?? null;
    const r = Object.fromEntries(HANDWRITING_FONTS.map((t) => [t, t]));
    o && (r.glyphs = o.title ?? "Мой почерк");
    n.glyphs && (r.saved = n.title + " · из тетради");
    const i = dialog(
        "Рукописный текст",
        textarea("Текст", "text", e.text ?? t?.text ?? "", 'rows="6"') +
          field(
            "Документ Word или TXT",
            '<input name="document" type="file" accept=".docx,.txt"><small data-document-status></small>',
          ) +
          row(
            select("Почерк", "font", r, e.font ?? (n.glyphs ? "saved" : n.font)),
            color("Цвет", "color", e.color ?? t?.color ?? a.settings.pen.color),
          ) +
          check("Варианты букв своего почерка", "variation", e.variation ?? t?.variation ?? false) +
          select(
            "Размещение",
            "placement",
            { fit: "Автоматически", point: "Выбрать место" },
            e.placement ?? "fit",
          ),
        async (e) => {
          const r = String(e.get("text")).replace(/\r\n?/g, "\n"),
            i = N(t?.text, r, t?.lines),
            l = [...(r.trim() ? [{ type: "paragraph", runs: i }] : []), ...(s?.blocks ?? [])];
          if (!l.length) throw new Error("Введите текст или выберите документ.");
          const c = e.get("font"),
            d = {
              ...("glyphs" === c ? o : "saved" === c ? n : { font: c }),
              color: e.get("color"),
              variation: e.has("variation"),
            };
          "point" === e.get("placement")
            ? (checkWritingGlyphs(l, d.glyphs),
              a.placeNext((e) => this.placeDocument(l, d, { point: e, existing: t })))
            : await this.placeDocument(l, d, { point: t ? [t.x, t.y] : void 0, existing: t });
        },
        t ? "Сохранить" : "Вставить",
        '<button type="button" class="secondary" data-handwriting>' +
          (o ? "Настроить свой почерк" : "Создать свой почерк") +
          "</button>",
      ),
      l = i.querySelector("[data-document-status]"),
      c = i.querySelector("[name=document]"),
      d = () => {
        l.textContent = s ? [s.name, ...s.warnings].join(" · ") : "";
      };
    d();
    c.onchange = async () => {
      const t = c.files[0],
        e = i.querySelector("[type=submit]");
      if (!t) {
        s = null;
        return void d();
      }
      e.disabled = !0;
      l.textContent = "Читаем документ…";
      try {
        s = { ...(await readWritingDocument(t)), name: t.name };
        d();
      } catch (t) {
        s = null;
        l.textContent = t.message;
      } finally {
        e.disabled = false;
      }
    };
    i.querySelector("[data-handwriting]").onclick = () => {
      const e = new FormData(i.querySelector("form")),
        n = {
          imported: s,
          text: e.get("text"),
          font: e.get("font"),
          color: e.get("color"),
          variation: e.has("variation"),
          placement: e.get("placement"),
        };
      handwriting(a, o, () => this.text(t, n));
    };
    const g = () => {
      i.querySelector("[name=variation]").disabled = !["glyphs", "saved"].includes(
        i.querySelector("[name=font]").value,
      );
    };
    i.querySelector("[name=font]").onchange = g;
    g();
  }
  async table(t) {
    const e = await this.writingStyle(t);
    let a = structuredClone(
      t?.cells ?? [
        ["", "", ""],
        ["", "", ""],
        ["", "", ""],
      ],
    );
    const o = dialog(
        t ? "Таблица" : "Новая таблица",
        '<div class="table-controls"><button type="button" class="secondary" data-grow="row">+ Строка</button><button type="button" class="secondary" data-shrink="row">− Строка</button><button type="button" class="secondary" data-grow="col">+ Столбец</button><button type="button" class="secondary" data-shrink="col">− Столбец</button></div><div id="table-editor" class="table-editor"></div>' +
          check("Повторять первую строку на новых страницах", "header", true),
        (o) => {
          s();
          const n = [
              {
                type: "table",
                rows: a.map((e, a) => e.map((e, o) => N(t?.cells[a]?.[o], e, t?.rows?.[a]?.lines[o]))),
                repeatHeader: o.has("header"),
              },
            ],
            r = { ...e, color: t?.color ?? this.e.settings.pen.color, variation: t?.variation ?? false };
          if (t) return this.placeDocument(n, r, { point: [t.x, t.y], existing: t });
          this.e.placeNext((t) => this.placeDocument(n, r, { point: t }));
        },
        t ? "Применить" : "Выбрать место",
      ),
      n = o.querySelector("#table-editor"),
      s = () =>
        n.querySelectorAll("[data-cell]").forEach((t) => {
          const [e, o] = t.dataset.cell.split(",").map(Number);
          a[e][o] = t.value;
        }),
      r = () => {
        n.style.setProperty("--columns", a[0].length);
        n.innerHTML = a
          .flatMap((t, e) =>
            t.map(
              (t, a) =>
                `<textarea rows="2" aria-label="Ячейка ${e + 1}, ${a + 1}" data-cell="${e},${a}">${esc(t)}</textarea>`,
            ),
          )
          .join("");
      };
    o.querySelectorAll("[data-grow],[data-shrink]").forEach(
      (t) =>
        (t.onclick = () => {
          s();
          "row" === t.dataset.grow && a.push(Array(a[0].length).fill(""));
          "row" === t.dataset.shrink && a.length > 1 && a.pop();
          "col" === t.dataset.grow && a.forEach((t) => t.push(""));
          "col" === t.dataset.shrink && a[0].length > 1 && a.forEach((t) => t.pop());
          r();
        }),
    );
    r();
  }
  edit(t) {
    "flag" === t.type
      ? this.flag(t)
      : "image" === t.type
        ? this.image(t)
        : "table" === t.type
          ? this.table(t).catch((t) => toast(t.message, true))
          : "text" === t.type && this.text(t).catch((t) => toast(t.message, true));
  }
}
