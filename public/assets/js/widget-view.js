export function widgetView(f, u, c, _, h) {
  const D = f.families[_] || f.families.medium,
    p = _.startsWith("accessory"),
    j = _ === "accessoryCircular",
    v = _ === "accessoryInline",
    I = u.theme === "dark" || (u.theme !== "light" && h.dark),
    y = u.colors || {},
    F = "accent" in y || "title" in y,
    N = Object.fromEntries(
      Object.entries(f.colors).map(([e, [, n, m]]) => {
        let t = y[e];
        e !== "primary" || !y.accent || (t && t !== "#536dfe") || (t = y.accent);
        e !== "text" || !y.title || (t && t !== "#d7dbeb") || (t = y.title);
        return [e, p ? (e === "background" ? "#41444f" : "#ffffff") : !t || (F && t === n) ? (I ? n : m) : t];
      })
    ),
    S = p ? (j ? 14 : 12) : u.fontSize || 13,
    W = p ? [2, 4] : [12, 13],
    B = p ? 1 : 3,
    R = p ? 0 : 5,
    V = Math.max(1, Math.min(D.rows, Math.floor((D.height - 2 * W[0] + B) / (S + B + 2)))),
    U = u.type || "schedule_today",
    Z = (U === "combined" ? u.blocks || [] : [U]).filter((e) => f.types[e]?.fields).slice(0, D.blocks),
    w = h.now,
    k = (e) => e != null && e !== "",
    C = (e) => ({ text: String(e).replace(/\s+/g, " ").trim() }),
    M = (e) => e.filter(k).join(" · "),
    s = (e, n) => (k(n) ? { role: e, parts: [C(n)] } : null),
    z = (e) => (k(e) && Number.isFinite(Date.parse(e)) ? e : null),
    d = (e, n) => (z(e) ? h.format(new Date(e), n) : null),
    O = h.day(new Date(w)),
    T = new Date(O + "T12:00:00Z");
  T.setUTCDate(T.getUTCDate() + 1);
  const A = (Array.isArray(c.schedule) ? c.schedule : [])
      .filter((e) => z(e?.start) && Date.parse(e.end) > w)
      .map((e) => ({ ...e, day: e.day || h.day(new Date(e.start)) }))
      .sort((e, n) => Date.parse(e.start) - Date.parse(n.start)),
    E = A.find((e) => Date.parse(e.start) <= w),
    G = A.find((e) => Date.parse(e.start) > w),
    q = (e) =>
      ({
        homework: "Домашние задания",
        example: "Домашние задания",
        homework_example: "Домашние задания",
        announcement: "Объявления",
        reminder: "Напоминания",
        schedule_change: "Расписание",
        material: "Библиотека",
        bars_grade: "Оценки БАРС",
        bars_retake: "Пересдачи БАРС",
        bars_grade_change: "Оценки БАРС",
        bars_assessment: "Контрольные мероприятия БАРС",
        bars_absence: "Посещаемость БАРС",
      })[e.type] ?? (String(e.type).startsWith("bars_") ? "БАРС" : "Уведомления"),
    H = (e, n) => {
      const m = Math.max(1, Math.ceil((Date.parse(n) - w) / 6e4)),
        t = m >= 60 ? Math.floor(m / 60) + " ч " + (m % 60) + " мин" : m + " мин";
      return { role: "detail", parts: [C(e), { text: t, timerAt: n, gap: true }] };
    },
    b = Z.map((e) => {
      const n = ((t) =>
        Object.fromEntries(
          Object.entries(f.types[t].fields).map(([a, [, o, l]]) => [
            a,
            u.fields?.[t]?.[a] ?? (l && typeof u.fields?.[l] == "boolean" ? u.fields[l] : o),
          ])
        ))(e);
      return {
        ...(/^(?:schedule_|next_class|current_class)/.test(e)
          ? (function (t, a) {
              const o = t === "schedule_today" || t === "schedule_tomorrow",
                l = t === "schedule_today" ? O : h.day(T);
              let r,
                g = f.types[t].label;
              if (o) {
                if (((r = A.filter((i) => i.day === l)), !r.length)) {
                  const i = A.find((x) => x.day > O);
                  i && ((r = A.filter((x) => x.day === i.day)), (g = "Ближайший учебный день"));
                }
              } else r = [t === "current_class" ? E : G].filter(Boolean);
              return {
                label: g,
                entries: r.map((i) => {
                  const x =
                    a.start && a.end
                      ? d(i.start, "time") + "–" + d(i.end, "time")
                      : a.start
                        ? d(i.start, "time")
                        : a.end
                          ? "До " + d(i.end, "time")
                          : null;
                  return [
                    s("main", i.title || "Занятие"),
                    s("detail", x),
                    a.countdown
                      ? H(
                          t === "current_class" ? "Осталось" : "Начало через",
                          t === "current_class" ? i.end : i.start
                        )
                      : null,
                    s(
                      "detail",
                      M([
                        (a.date && d(i.start, "date")) || null,
                        (a.room && i.room) || null,
                        (a.classType && i.type) || null,
                      ])
                    ),
                    a.teacher ? s("detail", i.teacher) : null,
                  ].filter(Boolean);
                }),
                url: "/schedule" + (r[0]?.day ? "?date=" + encodeURIComponent(r[0].day) : ""),
                empty: t === "current_class" ? "Сейчас нет пары" : "Нет занятий",
              };
            })(e, n)
          : (function (t, a) {
              const o = f.types[t].label;
              if (t === "group_rating") {
                const r = c.rating,
                  g = (i) => (k(i) ? i : "—");
                return {
                  label: o,
                  entries: r
                    ? [
                        [
                          a.place && s("main", "Место в группе · " + g(r.place)),
                          a.average && s("main", "Средний балл · " + g(r.average)),
                          a.absences && s("main", "Пропуски · " + g(r.absences)),
                          s(
                            "detail",
                            M([
                              (a.date && d(r.updatedAt, "date")) || null,
                              (a.time && d(r.updatedAt, "time")) || null,
                            ])
                          ),
                        ].filter(Boolean),
                      ]
                    : [],
                  url: "/rating?view=group",
                  empty: r ? "Нет выбранных сведений" : "Рейтинг пока недоступен",
                };
              }
              if (t === "mail")
                return {
                  label: o,
                  entries:
                    c.mail == null
                      ? []
                      : [
                          [
                            a.unread && s("main", "Непрочитанных · " + c.mail),
                            s(
                              "detail",
                              M([
                                (a.date && d(c.mailUpdatedAt, "date")) || null,
                                (a.time && d(c.mailUpdatedAt, "time")) || null,
                              ])
                            ),
                          ].filter(Boolean),
                        ],
                  url: "/mail",
                  empty: c.mail == null ? "Почта не подключена" : "Нет выбранных сведений",
                };
              const l = Array.isArray(c.notifications) ? c.notifications : [];
              return {
                label: o,
                entries: l.map((r) =>
                  [
                    a.title && s("main", r.title),
                    a.body && s("detail", r.body),
                    s(
                      "detail",
                      M([
                        (a.category && q(r)) || null,
                        (a.date && d(r.createdAt, "date")) || null,
                        (a.time && d(r.createdAt, "time")) || null,
                      ])
                    ),
                  ].filter(Boolean)
                ),
                url: "/notifications",
                empty: l.length ? "Нет выбранных сведений" : "Новых уведомлений нет",
              };
            })(e, n)),
        type: e,
        shown: n,
      };
    }),
    J = b.length ? Math.max(1, Math.floor((V - (b.length - 1) * (p ? 0 : 1)) / b.length)) : 0;
  for (const e of b) {
    let n = e.entries.flat().filter(Boolean);
    if ((n.length || (n = [s("detail", e.empty)]), j)) {
      const t = n.find((o) => o.parts.some((l) => l.timerAt)),
        a = n.find((o) => o.role === "main") || n[0];
      n = t
        ? [{ role: "main", parts: [t.parts.find((o) => o.timerAt)] }]
        : a && a.parts[0].text.includes(" · ")
          ? [{ role: "main", parts: [C(a.parts[0].text.split(" · ").at(-1))] }]
          : [a];
    } else if (v) {
      const t = n.find((l) => l.role === "main") || n[0],
        a = n.find((l) => l.parts.some((r) => r.timerAt)) || n.find((l) => l !== t),
        o = [t, ...(a && a !== t ? [a] : [])].map((l) => l.parts.map((r) => r.text).join(" "));
      n = [s("main", o.join(" · "))];
    } else p || (U !== "combined" && !e.type.startsWith("schedule_")) || (n = [s("heading", e.label), ...n]);
    const m = n.find((t) => t.role === "main");
    !m || p || n.some((t) => t.role === "heading") || (m.role = "heading");
    e.rows = n.slice(0, J);
    delete e.entries;
    delete e.shown;
  }
  return {
    family: _,
    size: D,
    accessory: p,
    circular: j,
    inline: v,
    font: S,
    palette: N,
    pad: W,
    rowGap: B,
    blockGap: R,
    blocks: b,
    url: b[0]?.url ?? "/settings",
    transition: E?.end ?? G?.start ?? null,
  };
}
