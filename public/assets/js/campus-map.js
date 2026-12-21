import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";
const Ge = "https://www.mpei.ru/AboutUniverse/Contact/Pages/Sheme.aspx",
  Ke = "https://tiles.openfreemap.org",
  Pe = "/assets/vendor/maplibre-6.18.0",
  P = { center: [37.70755, 55.75536], bearing: -25, pitch: 45 },
  fe = [37.6603, 55.7279, 37.7562, 55.7819];
function ae({ lon: e, lat: t }) {
  const [a, n, s, r] = fe;
  return e >= a && e <= s && t >= n && t <= r;
}
const Te = {
    Корпуса: "bars",
    Кафедры: "grades",
    Общежития: "person",
    Еда: "heart",
    Спорт: "pulse",
    Сервисы: "pin",
  },
  _e = Object.keys(Te),
  je = {
    A: "А",
    B: "В",
    C: "С",
    D: "Д",
    E: "Е",
    F: "Ф",
    G: "Г",
    H: "Н",
    I: "И",
    K: "К",
    L: "Л",
    M: "М",
    N: "Н",
    O: "О",
    P: "Р",
    R: "Р",
    S: "С",
    T: "Т",
    U: "У",
    V: "В",
    X: "Х",
    Z: "З",
  },
  ne = new Map();
let Ze;
const Xe = () =>
  (Ze ??= import(Pe + "/maplibre-gl.mjs").catch((e) => {
    Ze = null;
    throw e;
  }));
function Oe(e) {
  ne.has(e) ||
    ne.set(
      e,
      new Promise((t, a) => {
        const n = document.createElement("link");
        n.rel = "stylesheet";
        n.href = e;
        n.onload = t;
        n.onerror = () => {
          ne.delete(e);
          n.remove();
          a(new Error("Не удалось загрузить стили карты"));
        };
        document.head.append(n);
      })
    );
  return ne.get(e);
}
function ze(e) {
  return e
    .trim()
    .toUpperCase()
    .match(/^([А-ЯЁA-Z]+)\s*[-–—]?\s*[0-9]/u)?.[1]
    ?.replace(/[A-Z]/g, (e) => je[e] || e);
}
function Fe(e) {
  return e
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[–—]/g, "-")
    .replace(/бас[се]*[ейи]н/g, "бассейн")
    .replace(/валейбол/g, "волейбол")
    .trim();
}
function ye(e) {
  return e.label ? esc(e.label) : icon(Te[e.category] || "pin");
}
function Ne(e, t) {
  return `<button type="button" class="campus-result" data-place="${esc(e.id)}" aria-pressed="${t === e}">\n    <span class="campus-result-icon" aria-hidden="true">${ye(e)}</span>\n    <span class="campus-result-text"><strong>${esc(e.name)}</strong><small>${esc(e.detail || e.address.replace(/^Москва, /, ""))}</small></span>\n    ${icon("chevron")}\n  </button>`;
}
export async function renderPage(e) {
  const [{ items: t }] = await Promise.all([e.api("/campus/buildings"), Oe("/assets/css/campus-map.css?v=8")]),
    a = new URLSearchParams(location.search),
    n = (a.get("room") || "").trim().slice(0, 100),
    s = (a.get("building") || "").trim(),
    r = a.get("place"),
    o = ze(n),
    i =
      t.find((e) => e.id === r) ||
      (s && t.find((e) => e.id === s.toLowerCase() || e.codes?.includes(s.toUpperCase()))) ||
      (o && t.find((e) => e.codes?.includes(o))) ||
      (/^(спортивные объекты|стадион)|фкис/iu.test(n) && t.find((e) => "stadium" === e.id)) ||
      null,
    l = (a.get("q") || "").slice(0, 100),
    c = _e.includes(a.get("category")) ? a.get("category") : "";
  return (
    (e.mounted = () =>
      (function (e, t, { room: a, startPlace: n, query: s, category: r }) {
        const o = document.querySelector(".campus-page"),
          i = o.querySelector("[data-campus-canvas]"),
          l = i.parentElement,
          c = o.querySelector("[data-campus-status]"),
          u = o.querySelector("[data-campus-status-text]"),
          d = o.querySelector("[data-campus-fallback]"),
          p = o.querySelector("[data-campus-tools]"),
          m = o.querySelector("[data-map-mode]"),
          g = o.querySelector("[data-campus-selection]"),
          b = o.querySelector("[data-campus-results]"),
          f = o.querySelector("[data-campus-count]"),
          y = o.querySelector("[data-campus-search] input"),
          v = [...o.querySelectorAll("[data-category]")],
          $ = new AbortController(),
          x = { signal: $.signal },
          S = matchMedia("(max-width: 820px)"),
          C = matchMedia("(prefers-reduced-motion: reduce)"),
          L = new Map(t.map((e) => [e.id, e])),
          q = new Map(
            t.map((e) => [
              e,
              Fe([e.name, e.address, e.category, e.detail, e.label, ...(e.keywords || [])].join(" ")),
            ])
          );
        let k,
          A,
          E,
          M,
          T,
          _ = r || (s.trim() ? "" : n?.category || "Корпуса"),
          j = [],
          Z = n,
          O = [],
          z = null,
          F = false,
          N = true,
          U = 0,
          D = [];
        function H() {
          const e = Fe(y.value).split(/\s+/).filter(Boolean),
            a = y.value
              .trim()
              .toUpperCase()
              .replace(/^КОРПУС\s+/u, ""),
            n = ze(a) || (/^[А-ЯЁA-Z]{1,3}$/u.test(a) ? a.replace(/[A-Z]/g, (e) => je[e] || e) : ""),
            s = n && t.some((e) => e.codes?.includes(n));
          v.forEach((e) => e.setAttribute("aria-pressed", String(e.dataset.category === _)));
          j = t.filter(
            (t) => (!_ || t.category === _) && (s ? t.codes?.includes(n) : e.every((e) => q.get(t).includes(e)))
          );
          f.textContent = String(j.length);
          f.setAttribute("aria-label", `Мест найдено: ${j.length}`);
          b.innerHTML = j.map((e) => Ne(e, Z)).join("") || '<p class="campus-no-results">Места не найдены</p>';
          b.scrollTop = 0;
          Q();
        }
        function I() {
          if (((g.hidden = !Z && !O.length), g.hidden)) return void g.replaceChildren();
          const e = `<button type="button" class="campus-tool" data-close-place aria-label="Закрыть карточку">${icon("close")}</button>`;
          var t;
          O.length
            ? (g.innerHTML = `<div class="campus-selection-head"><h2 id="campus-place-title" tabindex="-1">Места в этом здании</h2>${e}</div>\n        <div class="campus-selection-group">${O.map((e) => Ne(e, Z)).join("")}</div>`)
            : (g.innerHTML = `<div class="campus-selection-head">\n      <span class="campus-selection-icon" aria-hidden="true">${ye(Z)}</span>\n      <div><p>${a && Z === n ? `Аудитория ${esc(a)}` : esc(Z.category)}</p>\n      <h2 id="campus-place-title" tabindex="-1">${esc(Z.name)}</h2></div>${e}\n    </div>\n    <p class="campus-place-address">${icon("pin")}${esc(Z.address.replace(/^Москва, /, ""))}</p>\n    ${Z.detail ? `<p class="campus-place-detail">${esc(Z.detail)}</p>` : ""}\n    <div class="campus-selection-actions">\n      <a class="btn primary" href="${((t = Z), `https://yandex.ru/maps/?mode=routes&rtext=~${encodeURIComponent(`${t.lat},${t.lon}`)}&rtt=pd`)}" target="_blank" rel="noreferrer">${icon("arrow")}Маршрут</a>\n      ${Z.source && Z.source !== Ge ? `<a class="campus-source" href="${esc(Z.source)}" target="_blank" rel="noreferrer">${icon("external")}На сайте МЭИ</a>` : ""}\n    </div>`);
        }
        function R() {
          const e = new URLSearchParams();
          a && Z === n ? e.set("room", a) : Z && e.set("place", Z.id);
          _ && ("Корпуса" !== _ || y.value.trim()) && e.set("category", _);
          y.value.trim() && e.set("q", y.value.trim());
          history.replaceState(history.state, "", e.size ? `/map?${e}` : "/map");
        }
        function B(e, t = null, a = false, n = []) {
          t && !g.contains(t) && (z = t);
          Z = e;
          O = n;
          I();
          R();
          for (const e of b.querySelectorAll("[data-place]"))
            e.setAttribute("aria-pressed", String(e.dataset.place === Z?.id));
          if ((e && !D.some(({ places: t }) => t.includes(e)) ? Q() : (K(), J()), e || O.length)) {
            s = e || O[0];
            k &&
              ae(s) &&
              k.easeTo({
                center: [s.lon, s.lat],
                zoom: Math.max(k.getZoom(), S.matches ? 17 : 17.35),
                padding: { top: 0, right: 0, bottom: S.matches ? 122 : 60, left: 0 },
                duration: C.matches ? 0 : 500,
              });
            (b.contains(t) || t === y) &&
              S.matches &&
              (t === y && y.blur(),
              l.scrollIntoView({ block: "nearest", behavior: C.matches ? "instant" : "smooth" }));
            a && g.querySelector("h2").focus({ preventScroll: true });
          } else if (t?.matches("[data-close-place]")) {
            const e = o.querySelector("[data-map-search]");
            (z?.isConnected && z !== y ? z : S.matches ? e : y).focus({ preventScroll: true });
          }
          var s;
        }
        function G() {
          const e = Math.min(
            15.92,
            14.82 + Math.log2(Math.max(i.clientWidth, 220) / 355),
            15.92 + Math.log2(i.clientHeight / 680)
          );
          return {
            ...P,
            zoom: e,
            pitch: N ? P.pitch : 0,
            bearing: N ? P.bearing : 0,
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          };
        }
        function V() {
          if (!k) return;
          const e = j.filter(ae);
          if (!e.length) return;
          const t = e.reduce((e, t) => e.extend([t.lon, t.lat]), new A.LngLatBounds()),
            a = N ? P.bearing : 0,
            n = k.cameraForBounds(t, { padding: 58, bearing: a, maxZoom: 17.1 });
          n &&
            k.easeTo({
              ...n,
              pitch: N ? P.pitch : 0,
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
              duration: C.matches ? 0 : 500,
            });
        }
        function K() {
          for (const { button: e, places: t } of D) {
            const a = t.includes(Z) || t === O;
            e.setAttribute("aria-pressed", String(a));
          }
        }
        function W() {
          U = 0;
          const e = [...D].sort((e, t) => X(t) - X(e)),
            t = [];
          for (const { marker: a, button: n, places: s } of e) {
            const { x: e, y: r } = k.project(a.getLngLat()),
              o = s.length > 1 ? 32 : Math.max(32, 15 + 8 * (s[0].label?.length || 1)),
              l = e >= 0 && e <= i.clientWidth && r >= 0 && r <= i.clientHeight + 10;
            n.tabIndex = l ? 0 : -1;
            const c = [0, 0, o, 32],
              u = [
                [0, 0],
                [0, 10],
                [-11, 3],
                [11, 3],
                [0, -12],
              ].map(([e, t]) => [e, t, 21, 21]),
              d = (X({ button: n }) ? [c] : [c, ...u])
                .map(([t, a, n, s]) => ({
                  dx: t,
                  dy: a,
                  w: n,
                  left: e + t - n / 2,
                  right: e + t + n / 2,
                  bottom: r + a,
                  top: r + a - s,
                }))
                .find(
                  (e) =>
                    !t.some((t) => e.left < t.right && e.right > t.left && e.top < t.bottom && e.bottom > t.top)
                ),
              p = (d?.w ?? 0) < o,
              m = d?.dx || 0,
              h = d?.dy || 0;
            n.classList.toggle("campus-pin-mini", p && !!d);
            n.classList.toggle("campus-pin-dot", !d);
            const g = a.getOffset();
            (g.x === m && g.y === h) || a.setOffset([m, h]);
            d && t.push(d);
          }
        }
        function X({ button: e }) {
          return e === document.activeElement ? 2 : +("true" === e.getAttribute("aria-pressed"));
        }
        function J() {
          !U && F && (U = requestAnimationFrame(W));
        }
        function Q() {
          if (!F) return;
          D.forEach(({ marker: e }) => e.remove());
          const e = new Map(),
            t = Z && !j.includes(Z) ? [Z, ...j] : j;
          for (const a of t) {
            if (!Number.isFinite(a.lon) || !Number.isFinite(a.lat) || !ae(a)) continue;
            const t = `${a.lon},${a.lat}`;
            e.has(t) || e.set(t, []);
            e.get(t).push(a);
          }
          D = [...e.values()].map((e) => {
            const t = e[0],
              a = document.createElement("button");
            a.type = "button";
            a.className = "campus-pin";
            a.setAttribute("aria-label", e.length > 1 ? e.map((e) => e.name).join(", ") : t.name);
            a.title = a.getAttribute("aria-label");
            a.innerHTML = `<span class="campus-pin-content" aria-hidden="true">${e.length > 1 ? e.length : ye(t)}</span>`;
            a.addEventListener("click", (n) => {
              B(1 === e.length ? t : null, a, 0 === n.detail, 1 === e.length ? [] : e);
            });
            a.addEventListener("focus", J);
            a.addEventListener("blur", J);
            const n = new A.Marker({ element: a, anchor: "bottom", subpixelPositioning: true })
              .setLngLat([t.lon, t.lat])
              .addTo(k);
            return { button: a, marker: n, places: e };
          });
          K();
          J();
        }
        function Y() {
          F = false;
          cancelAnimationFrame(U);
          U = 0;
          D.forEach(({ marker: e }) => e.remove());
          D = [];
          k?.remove();
          k = null;
          i.replaceChildren();
        }
        function ee(e, t = true) {
          T?.abort();
          Y();
          p.hidden = true;
          c.hidden = false;
          u.textContent = e;
          d.hidden = false;
          d.querySelector("[data-map-retry]").hidden = !t;
          l.classList.add("campus-frame-fallback");
        }
        function te() {
          return "light" !== document.documentElement.dataset.theme;
        }
        async function ne(e, t) {
          const a = await fetch(`${Ke}/styles/${e ? "fiord" : "positron"}`, {
            signal: t,
            credentials: "omit",
            referrerPolicy: "no-referrer",
          });
          if (!a.ok) throw new Error("Недоступна подложка карты");
          return (function (e, t) {
            for (const t of Object.values(e.sources))
              ("vector" !== t.type && "raster" !== t.type) || (t.bounds = fe);
            const a = e.layers.find((e) => "fill" === e.type && "building" === e["source-layer"]);
            delete e.sprite;
            e.layers = e.layers.filter(
              (e) => "symbol" !== e.type || (e.layout?.["text-field"] && !/shield/.test(e.id))
            );
            const n = t
              ? {
                  background: "#14171e",
                  water: "#152832",
                  landuse_residential: "#1e242c",
                  building: "#2a303a",
                  park: "#314633",
                  park_outline: "#3f513e",
                  landcover_wood: "#293b30",
                  highway_minor: "#303641",
                  highway_major_inner: "#414854",
                  highway_path: "#343b43",
                }
              : { building: "#cfd1d6" };
            for (const t of e.layers) {
              n[t.id] && ((t.paint ||= {})[`${t.type}-color`] = n[t.id]);
              "symbol" === t.type &&
                (delete t.layout["icon-image"],
                "transportation_name" === t["source-layer"] &&
                  ((t.layout["text-field"] = ["coalesce", ["get", "name"], ["get", "ref"], ""]),
                  delete t.layout["text-transform"]));
            }
            t && ((a.paint["fill-opacity"] = 0.85), (a.paint["fill-outline-color"] = "#383e49"));
            const s = e.layers.indexOf(a);
            e.layers.splice(
              s,
              0,
              {
                id: "campus-greenery",
                type: "fill",
                source: a.source,
                "source-layer": "landcover",
                filter: ["in", ["get", "class"], ["literal", ["grass", "wood"]]],
                paint: { "fill-color": t ? "#283a2d" : "#dce7da", "fill-opacity": 0.65 },
              },
              {
                id: "campus-sport-grounds",
                type: "fill",
                source: a.source,
                "source-layer": "landuse",
                filter: ["in", ["get", "class"], ["literal", ["pitch", "recreation_ground", "stadium"]]],
                paint: { "fill-color": t ? "#3a4831" : "#d3e4cb", "fill-opacity": 0.8 },
              }
            );
            const r = e.layers.findIndex((e) => "symbol" === e.type);
            e.layers.splice(-1 === r ? e.layers.length : r, 0, {
              id: "campus-buildings-3d",
              type: "fill-extrusion",
              source: a.source,
              "source-layer": a["source-layer"],
              minzoom: 14,
              filter: ["!=", ["get", "hide_3d"], true],
              paint: {
                "fill-extrusion-color": t ? "#394352" : "#c3ccda",
                "fill-extrusion-height": ["coalesce", ["get", "render_height"], 9],
                "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
              },
            });
            e.light = { anchor: "viewport", color: "#ffffff", intensity: 0.45, position: [1.5, 138, 38] };
            return e;
          })(await a.json(), e);
        }
        function se() {
          m.textContent = N ? "2D" : "3D";
          m.setAttribute("aria-label", `Переключить на ${m.textContent}`);
          m.title = m.getAttribute("aria-label");
          k.getLayer("campus-buildings-3d") &&
            k.setLayoutProperty("campus-buildings-3d", "visibility", N ? "visible" : "none");
        }
        async function re() {
          E?.abort();
          Y();
          const e = new AbortController();
          E = e;
          const t = e.signal,
            a = setTimeout(() => e.abort(), 15e3);
          try {
            l.classList.remove("campus-frame-fallback");
            c.hidden = false;
            d.hidden = true;
            u.textContent = "Загружаем карту…";
            let a = te();
            const [n, s] = await Promise.all([Xe(), ne(a, t), Oe(`${Pe}/maplibre-gl.css`)]);
            if ($.signal.aborted || E !== e) return;
            A = n;
            const r = G();
            Z &&
              ae(Z) &&
              ((r.center = [Z.lon, Z.lat]),
              (r.zoom = S.matches ? 17 : 17.35),
              (r.padding.bottom = S.matches ? 122 : 60));
            k = new A.Map({
              container: i,
              ...r,
              style: s,
              maxBounds: fe,
              renderWorldCopies: false,
              maxPitch: 70,
              minZoom: 13,
              maxZoom: 20,
              maxTileCacheSize: 150,
              canvasContextAttributes: { antialias: !S.matches },
              attributionControl: false,
              locale: {
                "Map.Title": "Интерактивная карта МЭИ",
                "NavigationControl.ZoomIn": "Приблизить",
                "NavigationControl.ZoomOut": "Отдалить",
                "NavigationControl.ResetBearing": "Повернуть на север",
              },
              transformRequest: (e) => ({ url: e, credentials: "omit", referrerPolicy: "no-referrer" }),
            });
            k.addControl(new A.NavigationControl({ visualizePitch: true }), "top-right");
            k.getCanvas().setAttribute("aria-label", "Интерактивная карта МЭИ");
            k.on("move", J);
            k.on("resize", J);
            k.on("webglcontextlost", () =>
              ee("Карта потеряла связь с графикой. Места и маршруты доступны в списке.")
            );
            const o = k.once("load"),
              m = new Promise((e, a) => t.addEventListener("abort", () => a(t.reason), { once: true }));
            if ((await Promise.race([o, m]), $.signal.aborted || E !== e)) return;
            if (!k.queryRenderedFeatures({ layers: ["building", "campus-buildings-3d"] }).length)
              throw new Error("Не загрузились данные OpenFreeMap");
            F = true;
            se();
            p.hidden = false;
            c.hidden = true;
            Q();
            !Z && (y.value.trim() || (_ && "Корпуса" !== _)) && V();
            M?.disconnect();
            const h = async () => {
              const e = te();
              if ((T?.abort(), !k || a === e)) return;
              const t = new AbortController();
              T = t;
              const n = k;
              try {
                const s = await ne(e, t.signal);
                if (k !== n || t.signal.aborted) return;
                N || (s.layers.find((e) => "campus-buildings-3d" === e.id).layout = { visibility: "none" });
                n.setStyle(s);
                a = e;
              } catch {}
            };
            M = new MutationObserver((e) => {
              e[0].oldValue !== document.documentElement.dataset.theme && h();
            });
            M.observe(document.documentElement, {
              attributes: true,
              attributeFilter: ["data-theme"],
              attributeOldValue: true,
            });
            a !== te() && h();
          } catch (t) {
            $.signal.aborted ||
              E !== e ||
              ("GPUInitializationError" === t?.name
                ? ee("Этот браузер не поддерживает 3D-карту. Места и маршруты доступны в списке.", false)
                : ee("Не удалось загрузить карту. Места и маршруты доступны в списке."));
          } finally {
            clearTimeout(a);
          }
        }
        o.addEventListener(
          "click",
          (e) => {
            const t = e.target.closest("[data-category]"),
              a = e.target.closest("[data-place]");
            t
              ? ((_ = t.dataset.category), Z?.category !== _ && ((Z = null), (O = []), I()), H(), R(), V())
              : a
                ? B(L.get(a.dataset.place), a, 0 === e.detail)
                : e.target.closest("[data-close-place]")
                  ? B(null, e.target.closest("[data-close-place]"))
                  : e.target.closest("[data-map-center]")
                    ? k?.easeTo({ ...G(), duration: C.matches ? 0 : 550 })
                    : e.target.closest("[data-map-search]")
                      ? y.focus()
                      : e.target.closest("[data-map-mode]") && F
                        ? ((N = !N),
                          se(),
                          k.easeTo({
                            pitch: N ? P.pitch : 0,
                            bearing: N ? P.bearing : 0,
                            duration: C.matches ? 0 : 450,
                          }))
                        : e.target.closest("[data-map-retry]") && re();
          },
          x
        );
        y.addEventListener(
          "input",
          () => {
            _ = "";
            Z = null;
            O = [];
            I();
            H();
          },
          x
        );
        y.form.addEventListener(
          "submit",
          (e) => {
            e.preventDefault();
            1 === j.length ? B(j[0], y, !0) : (R(), V(), b.querySelector("button")?.focus());
          },
          x
        );
        o.addEventListener(
          "keydown",
          (e) => {
            "Escape" !== e.key ||
              g.hidden ||
              (!g.contains(e.target) && !e.target.closest(".campus-pin")) ||
              (e.preventDefault(), B(null), z?.isConnected && z.focus({ preventScroll: true }));
          },
          x
        );
        e.cleanup = () => {
          $.abort();
          E?.abort();
          T?.abort();
          M?.disconnect();
          Y();
        };
        H();
        I();
        re();
      })(e, t, { room: n, startPlace: i, query: l, category: c })),
    `<section class="campus-page" aria-labelledby="campus-title">\n    <header class="campus-heading">\n      <div class="campus-heading-title">\n        <a href="/schedule" class="campus-tool" aria-label="К расписанию" title="К расписанию">${icon("left")}</a>\n        <div><h1 id="campus-title">Карта МЭИ</h1><p>Кампус · Лефортово</p></div>\n      </div>\n      <div class="campus-heading-actions">\n        <button type="button" class="campus-tool campus-quick-search" data-map-search aria-label="Поиск по кампусу">${icon("search")}</button>\n        </div>\n    </header>\n    <nav class="campus-filters" aria-label="Категории на карте">\n      ${_e.map((e, t) => `<button type="button" data-category="${esc(e)}" class="campus-filter" aria-pressed="false">\n        <span class="campus-filter-dot" data-tone="${t}"></span>${esc(e)}\n      </button>`).join("")}\n    </nav>\n    <div class="campus-layout">\n      <section class="campus-frame" aria-label="Карта кампуса">\n        <div class="campus-canvas" data-campus-canvas></div>\n        <div class="campus-map-status" data-campus-status>\n          <div>\n            <span class="campus-status-icon">${icon("map")}</span>\n            <p data-campus-status-text role="status">Загружаем карту…</p>\n            <div class="campus-fallback-actions" data-campus-fallback hidden>\n              <button type="button" class="btn" data-map-retry>Повторить</button>\n              </div>\n          </div>\n        </div>\n        <div class="campus-tools" data-campus-tools hidden>\n          <button class="campus-tool campus-mode" type="button" data-map-mode aria-label="Переключить на 2D">2D</button>\n          <button class="campus-tool" type="button" data-map-center aria-label="Вернуться в центр кампуса" title="Вернуться в центр кампуса">${icon("pin")}</button>\n        </div>\n        <article class="campus-selection" data-campus-selection aria-labelledby="campus-place-title" hidden></article>\n      </section>\n      <section class="campus-directory" aria-labelledby="campus-directory-title">\n        <div class="campus-directory-head">\n          <h2 id="campus-directory-title">Места кампуса</h2>\n          <span class="campus-count" data-campus-count role="status"></span>\n          <form class="campus-search" role="search" data-campus-search>\n            ${icon("search")}\n            <input type="search" name="q" maxlength="100" aria-label="Найти корпус, аудиторию или другое место" placeholder="Найти корпус или место" value="${esc(l)}">\n          </form>\n          ${n && !i ? `<p class="campus-room-missing">Для аудитории «${esc(n)}» корпус не найден.</p>` : ""}\n        </div>\n        <div class="campus-results" data-campus-results></div>\n      </section>\n    </div>\n  </section>`
  );
}
