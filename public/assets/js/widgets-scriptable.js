const literal=value=>JSON.stringify(String(value)).replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029");

export function generateScript({id,token,tokenVersion,baseUrl,userId}) {
  if(!/^[0-9a-f-]{36}$/i.test(id)||!/^sp_[A-Za-z0-9_-]{43}$/.test(token)||
    !/^sp_[A-Za-z0-9_-]{9}$/.test(tokenVersion)||!/^https:\/\//i.test(baseUrl)||
    !/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("Не удалось подготовить код виджета.");
  const site=baseUrl.replace(/\/+$/,"");
  const apiBase=site+"/api/v1";
  return `// StudPulse Scriptable Widget
// Получает только декларативные настройки и данные. Удалённый JavaScript не выполняется.
const WIDGET_ID = ${literal(id)};
const ACCOUNT_ID = ${literal(userId)};
const API_BASE = ${literal(apiBase)};
const SITE = ${literal(site)};
const EMBEDDED_TOKEN = ${literal(token)};
const TOKEN_VERSION = ${literal(tokenVersion)};
const TOKEN_KEY = "studpulse-widget-token:" + ACCOUNT_ID;
const VERSION_KEY = TOKEN_KEY + ":version";
const DAY = 24 * 60 * 60 * 1000;
const fm = FileManager.local();
const root = fm.joinPath(fm.documentsDirectory(), "StudPulseWidgets");
const folder = fm.joinPath(root, WIDGET_ID);
if (!fm.fileExists(root)) fm.createDirectory(root, true);
if (!fm.fileExists(folder)) fm.createDirectory(folder, true);
const paths = {
  config: fm.joinPath(folder, "config.json"),
  meta: fm.joinPath(folder, "data-meta.json"),
  schedule: fm.joinPath(folder, "schedule.json"),
  rating: fm.joinPath(folder, "rating.json"),
  mail: fm.joinPath(folder, "mail.json"),
  notifications: fm.joinPath(folder, "notifications.json"),
  image: fm.joinPath(folder, "background.img")
};

function readJSON(path) {
  try {
    const backup = path + ".bak";
    if (!fm.fileExists(path) && fm.fileExists(backup)) fm.move(backup, path);
    if (!fm.fileExists(path)) return null;
    const value = JSON.parse(fm.readString(path));
    return value && typeof value === "object" ? value : null;
  } catch (_) {
    try {
      const backup = path + ".bak";
      if (fm.fileExists(backup)) {
        if (fm.fileExists(path)) fm.remove(path);
        fm.move(backup, path);
        const value = JSON.parse(fm.readString(path));
        if (value && typeof value === "object") return value;
      }
    } catch (_) {}
    try { if (fm.fileExists(path)) fm.remove(path); } catch (_) {}
    return null;
  }
}

function writeAtomic(path, value) {
  const temp = path + ".tmp";
  const backup = path + ".bak";
  try {
    if (!fm.fileExists(path) && fm.fileExists(backup)) fm.move(backup, path);
    if (fm.fileExists(temp)) fm.remove(temp);
    if (fm.fileExists(backup)) fm.remove(backup);
    fm.writeString(temp, JSON.stringify(value));
    if (fm.fileExists(path)) fm.move(path, backup);
    try {
      fm.move(temp, path);
      if (fm.fileExists(backup)) fm.remove(backup);
    } catch (error) {
      if (fm.fileExists(path)) fm.remove(path);
      if (fm.fileExists(backup)) fm.move(backup, path);
      throw error;
    }
  } catch (_) {
    try { if (fm.fileExists(temp)) fm.remove(temp); } catch (_) {}
  }
}

function clearPrivateCache() {
  for (const path of [paths.config, paths.meta, paths.schedule, paths.rating, paths.mail, paths.notifications, paths.image]) {
    for (const candidate of [path, path + ".tmp", path + ".bak"]) {
      try { if (fm.fileExists(candidate)) fm.remove(candidate); } catch (_) {}
    }
  }
}

function headers(revision, dataRevision, fetchedAt) {
  let token = EMBEDDED_TOKEN;
  try {
    if (Keychain.contains(TOKEN_KEY) && Keychain.contains(VERSION_KEY) &&
        Keychain.get(VERSION_KEY) === TOKEN_VERSION) {
      token = Keychain.get(TOKEN_KEY);
    } else {
      Keychain.set(TOKEN_KEY, EMBEDDED_TOKEN);
      Keychain.set(VERSION_KEY, TOKEN_VERSION);
    }
  } catch (_) {}
  const result = { Authorization: "Bearer " + token, Accept: "application/json" };
  if (revision) result["X-Widget-Revision"] = String(revision);
  if (dataRevision) result["X-Widget-Data-Revision"] = String(dataRevision);
  if (fetchedAt) result["X-Widget-Data-Fetched-At"] = String(Math.floor(fetchedAt / 1000));
  return result;
}

async function getJSON(url, revision, dataRevision, fetchedAt) {
  const request = new Request(url);
  request.headers = headers(revision, dataRevision, fetchedAt);
  request.timeoutInterval = 12;
  const status = () => Number(request.response && request.response.statusCode || request.statusCode || 0);
  let result;
  try { result = await request.loadJSON(); }
  catch (error) {
    if ([401, 403, 410].includes(status())) {
      clearPrivateCache();
      return { revoked: true };
    }
    throw error;
  }
  const code = status();
  if (code === 401 || code === 403 || code === 410) {
    clearPrivateCache();
    return { revoked: true };
  }
  if (code < 200 || code >= 300 || !result || result.error || !result.data)
    throw new Error("network");
  return result.data;
}

async function getBackground(info, previousVersion) {
  const version = info.backgroundVersion || null;
  if (!version) {
    for (const candidate of [paths.image, paths.image + ".tmp", paths.image + ".bak"]) {
      try { if (fm.fileExists(candidate)) fm.remove(candidate); } catch (_) {}
    }
    return null;
  }
  if (version === previousVersion && fm.fileExists(paths.image)) {
    try { if (fm.readImage(paths.image)) return version; } catch (_) {}
    try { fm.remove(paths.image); } catch (_) {}
  }
  if (version === previousVersion && fm.fileExists(paths.image + ".bak")) {
    try {
      if (fm.readImage(paths.image + ".bak")) {
        if (fm.fileExists(paths.image)) fm.remove(paths.image);
        fm.move(paths.image + ".bak", paths.image);
        return version;
      }
    } catch (_) {}
  }
  if (!info.backgroundUrl) return previousVersion;
  try {
    const request = new Request(SITE + info.backgroundUrl);
    request.headers = headers(null, null, null);
    request.timeoutInterval = 12;
    const bytes = await request.load();
    if (Number(request.response && request.response.statusCode || request.statusCode || 0) !== 200) return previousVersion;
    const temp = paths.image + ".tmp", backup = paths.image + ".bak";
    if (!fm.fileExists(paths.image) && fm.fileExists(backup)) fm.move(backup, paths.image);
    if (fm.fileExists(temp)) fm.remove(temp);
    if (fm.fileExists(backup)) fm.remove(backup);
    fm.write(temp, bytes);
    if (fm.fileExists(paths.image)) fm.move(paths.image, backup);
    try {
      fm.move(temp, paths.image);
      if (fm.fileExists(backup)) fm.remove(backup);
    } catch (error) {
      if (fm.fileExists(backup)) fm.move(backup, paths.image);
      throw error;
    }
    return version;
  } catch (_) { return previousVersion; }
}

function readDataCache() {
  const meta = readJSON(paths.meta) || {};
  const value = path => { const item = readJSON(path); return item ? item.value : null; };
  return { fetchedAt: meta.fetchedAt || null, dataRevision: meta.dataRevision || null,
    data: { schedule: value(paths.schedule) || [], rating: value(paths.rating),
      mail: value(paths.mail), notifications: value(paths.notifications) || [] } };
}

function saveDataCache(data, revision, fetchedAt) {
  writeAtomic(paths.schedule, { value: Array.isArray(data.schedule) ? data.schedule : [] });
  writeAtomic(paths.rating, { value: data.rating ?? null });
  writeAtomic(paths.mail, { value: data.mail ?? null });
  writeAtomic(paths.notifications, { value: Array.isArray(data.notifications) ? data.notifications : [] });
  writeAtomic(paths.meta, { dataRevision: revision, fetchedAt: fetchedAt });
}

async function refresh() {
  let savedConfig = readJSON(paths.config);
  let savedData = readDataCache();
  const previousImage = savedConfig && savedConfig.backgroundVersion;
  try {
    const info = await getJSON(API_BASE + "/widgets/data/" + WIDGET_ID,
      savedConfig && savedConfig.revision, savedData.dataRevision, savedData.fetchedAt);
    if (info.revoked) return { revoked: true };
    if (info.config) {
      savedConfig = { revision: info.configRevision, config: info.config,
        backgroundVersion: info.backgroundVersion || null, backgroundUrl: info.backgroundUrl || null };
      writeAtomic(paths.config, savedConfig);
    } else if (savedConfig) {
      savedConfig.backgroundUrl = info.backgroundUrl || null;
    }
    if (info.dataFetched && info.data) {
      saveDataCache(info.data, info.dataRevision, Number(info.dataCheckedAt || 0) * 1000 || Date.now());
      savedData = readDataCache();
    } else if (info.dataCheckedAt) {
      writeAtomic(paths.meta, { dataRevision: info.dataRevision, fetchedAt: Number(info.dataCheckedAt) * 1000 });
    }
    if (!savedConfig || !savedConfig.config) throw new Error("configuration");
    const actualFamily = config.widgetFamily || savedConfig.config.family || "";
    const accessory = String(actualFamily).indexOf("accessory") === 0;
    const imageVersion = info.backgroundVersion && accessory ? previousImage || null : await getBackground(info, previousImage);
    if (imageVersion !== undefined) savedConfig.backgroundVersion = imageVersion;
    writeAtomic(paths.config, savedConfig);
  } catch (_) {
    // A temporary network failure keeps the last complete snapshot.
  }
  return { config: savedConfig && savedConfig.config, data: savedData && savedData.data,
    backgroundVersion: savedConfig && savedConfig.backgroundVersion };
}

function dateText(date, format) {
  const formatter = new DateFormatter();
  formatter.locale = "ru_RU";
  formatter.timeZone = "Europe/Moscow";
  formatter.dateFormat = format;
  return formatter.string(date);
}

function colorsFor(config) {
  const dark = config.theme === "dark" || (config.theme === "system" && Device.isUsingDarkAppearance());
  const values = config.colors || {};
  const base = { primary: "#536dfe", accent: "#7c8cff", title: "#f7f8ff",
    text: "#d7dbeb", muted: "#a6adc3", background: "#171a25" };
  const light = { accent: "#536dfe", title: "#171a25", text: "#34394b",
    muted: "#687084", background: "#f3f5fb" };
  const result = {};
  for (const key of Object.keys(base))
    result[key] = !dark && values[key] === base[key] && light[key] ? light[key] : (values[key] || base[key]);
  return { dark: dark, colors: result, size: config.fontSize || 13 };
}

function color(value, alpha) {
  try { return new Color(String(value || "FFFFFF").replace("#", ""), alpha); }
  catch (_) { return Color.white(); }
}

function shortText(value, max) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, Math.max(1, max - 1)) + "…" : text;
}

function moscowDay(date) {
  const formatter = new DateFormatter();
  formatter.locale = "en_US_POSIX";
  formatter.timeZone = "Europe/Moscow";
  formatter.dateFormat = "yyyy-MM-dd";
  return formatter.string(date);
}

function liveState(schedule) {
  const now = Date.now();
  const list = (Array.isArray(schedule) ? schedule : []).filter(item =>
    item && item.title && Date.parse(item.end) > now && Number.isFinite(Date.parse(item.start)))
    .map(item => Object.assign({}, item, { day: item.day || moscowDay(new Date(item.start)) }))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { list: list,
    current: list.find(item => Date.parse(item.start) <= now && Date.parse(item.end) > now) || null,
    next: list.find(item => Date.parse(item.start) > now) || null };
}

function croppedBackground(family, config) {
  if (!config.background || family.indexOf("accessory") === 0 || !fm.fileExists(paths.image)) return null;
  try {
    const source = fm.readImage(paths.image);
  const ratio = family === "medium" ? 2.12 : family === "extraLarge" ? 2.08 :
    family === "extraLargePortrait" ? 0.75 : family === "large" ? (Device.isPad() ? 1 : 0.96) : 1;
    const width = 900, height = Math.round(width / ratio);
    const context = new DrawContext();
    context.size = new Size(width, height);
    context.opaque = true;
    const scale = Math.max(width / source.size.width, height / source.size.height);
    const w = source.size.width * scale, h = source.size.height * scale;
    const focusX = Number.isFinite(Number(config.background.focusX)) ? Number(config.background.focusX) : 0.5;
    const focusY = Number.isFinite(Number(config.background.focusY)) ? Number(config.background.focusY) : 0.5;
    const x = (width - w) * focusX;
    const y = (height - h) * focusY;
    context.drawImageInRect(source, new Rect(x, y, w, h));
    const overlay = Number(config.background.overlay) || 0;
    context.setFillColor(color(config.background.overlayMode === "light" ? "#FFFFFF" : "#000000", overlay));
    context.fillRect(new Rect(0, 0, width, height));
    return context.getImage();
  } catch (_) { return null; }
}

function logo(primary) {
  const context = new DrawContext();
  context.size = new Size(32, 32);
  context.opaque = false;
  context.setFillColor(color(primary));
  context.fillEllipse(new Rect(0, 0, 32, 32));
  context.setTextColor(Color.white());
  context.setFont(Font.boldSystemFont(21));
  context.drawTextInRect("S", new Rect(0, 4, 32, 28));
  return context.getImage();
}

function render(widget, family, config, data) {
  const style = colorsFor(config), c = style.colors;
  const accessory = family.indexOf("accessory") === 0;
  const small = family === "small" || family === "accessoryCircular" || family === "accessoryInline";
  const medium = family === "medium" || family === "accessoryRectangular";
  const wide = family === "extraLarge";
  const state = liveState(data.schedule);
  const today = moscowDay(new Date());
  let todayList = state.list.filter(item => item.day === today && Date.parse(item.end) > Date.now());
  let todayLabel = "Сегодня";
  if (!todayList.length) {
    const nearest = state.list.find(item => item.day > today);
    if (nearest) {
      todayList = state.list.filter(item => item.day === nearest.day);
      todayLabel = "Ближайший учебный день";
    }
  }
  let tomorrowDate = new Date(today + "T12:00:00Z");
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  let nextDay = moscowDay(tomorrowDate);
  let tomorrowList = state.list.filter(item => item.day === nextDay);
  let tomorrowLabel = "Завтра";
  if (!tomorrowList.length) {
    const days = [...new Set(state.list.filter(item => item.day > today).map(item => item.day))].sort();
    if (days.length) { nextDay = days[0]; tomorrowList = state.list.filter(item => item.day === nextDay); tomorrowLabel = "Ближайший учебный день"; }
  }
  const blocks = config.type === "combined" ? (config.blocks || []) : [config.type];
  const selected = blocks.slice(0, accessory ? 1 : small ? 1 : medium ? 2 : wide ? 4 : 3);
  const selectedKind = selected[0] || config.type;
  const current = state.current, upcoming = state.next;
  const selectedLesson = () => selectedKind === "current_class" ? (current || upcoming) :
    selectedKind === "schedule_tomorrow" ? (tomorrowList[0] || upcoming) :
    selectedKind === "schedule_today" ? (todayList[0] || upcoming) :
    selectedKind === "next_class" ? (upcoming || current) : (current || upcoming);
  const selectedDate = lesson => (selectedKind === "current_class" && current ||
    selectedKind === "schedule_today" && current && lesson.start === current.start ||
    selectedKind === "next_class" && !upcoming && current) ? lesson.end : lesson.start;
  const widgetURL = kind => {
    if (kind === "group_rating") return SITE + "/rating";
    if (kind === "mail") return SITE + "/mail";
    if (kind === "notifications") return SITE + "/notifications";
    const lesson = kind === "schedule_today" ? (todayList[0] || upcoming) :
      kind === "schedule_tomorrow" ? (tomorrowList[0] || upcoming) :
      kind === "current_class" ? (current || upcoming) : (upcoming || current);
    return SITE + "/schedule" + (lesson && lesson.day ? "?date=" + encodeURIComponent(lesson.day) : "");
  };
  const accessorySummary = () => {
    if (selectedKind === "group_rating") {
      const rating = data.rating;
      return rating && rating.place ? "Рейтинг · №" + rating.place : "Рейтинг группы";
    }
    if (selectedKind === "mail") return data.mail === null || data.mail === undefined ? "Почта · —" : "Непрочитанных · " + data.mail;
    if (selectedKind === "notifications") {
      const notice = data.notifications && data.notifications[0];
      return notice ? shortText(notice.title, 34) : "Новых событий нет";
    }
    const lesson = selectedLesson();
    return lesson ? shortText(lesson.title + " · " + dateText(new Date(selectedDate(lesson)), "HH:mm"), 38) : "Нет занятий";
  };
  widget.url = widgetURL(selectedKind);
  widget.spacing = accessory ? 2 : 5;
  widget.setPadding(accessory ? 2 : 12, accessory ? 3 : 13, accessory ? 2 : 12, accessory ? 3 : 13);
  if (accessory) widget.addAccessoryWidgetBackground = true;
  else widget.backgroundImage = croppedBackground(family, config) || null;
  if (!accessory && !widget.backgroundImage) widget.backgroundColor = color(c.background);

  if (family === "accessoryInline") {
    const item = widget.addText(accessorySummary());
    item.font = Font.systemFont(12); item.textColor = Color.white(); item.lineLimit = 1; item.minimumScaleFactor = 0.7;
    return current ? current.end : upcoming ? upcoming.start : null;
  }
  if (family === "accessoryCircular") {
    const lesson = selectedKind === "group_rating" || selectedKind === "mail" || selectedKind === "notifications" ? null : selectedLesson();
    if (lesson) {
      const timer = widget.addDate(new Date(selectedDate(lesson)));
      timer.applyTimerStyle(); timer.font = Font.semiboldSystemFont(14); timer.textColor = Color.white();
    } else {
      const value = selectedKind === "group_rating" && data.rating?.place ? "№" + data.rating.place :
        selectedKind === "mail" && data.mail !== null && data.mail !== undefined ? String(data.mail) :
        selectedKind === "notifications" && data.notifications?.length ? "!" : "—";
      const text = widget.addText(value);
      text.font = Font.semiboldSystemFont(13); text.textColor = Color.white(); text.lineLimit = 2; text.minimumScaleFactor = 0.65;
    }
    return current ? current.end : upcoming ? upcoming.start : null;
  }
  if (family === "accessoryRectangular") {
    const lesson = selectedKind === "group_rating" || selectedKind === "mail" || selectedKind === "notifications" ? null : selectedLesson();
    const labelText = selectedKind === "group_rating" ? (data.rating?.place ? "Место в группе · " + data.rating.place : "Рейтинг группы") :
      selectedKind === "mail" ? (data.mail === null || data.mail === undefined ? "Почта не подключена" : "Непрочитанных писем · " + data.mail) :
      selectedKind === "notifications" ? (data.notifications?.[0]?.title || "Новых событий нет") :
      (lesson ? lesson.title : "Нет ближайшей пары");
    const title = widget.addText(shortText(labelText, 36));
    title.font = Font.semiboldSystemFont(13); title.textColor = Color.white(); title.lineLimit = 1;
    if (selectedKind === "group_rating" && config.fields.average && data.rating?.average !== null && data.rating?.average !== undefined) {
      const average = widget.addText("Средний балл · " + data.rating.average);
      average.font = Font.systemFont(11); average.textColor = Color.white(); average.lineLimit = 1;
    }
    if (lesson) {
      const row = widget.addStack(); row.layoutHorizontally();
      const label = row.addText(dateText(new Date(selectedDate(lesson)), "HH:mm") + " · ");
      label.font = Font.systemFont(11); label.textColor = Color.white();
      const timer = row.addDate(new Date(selectedDate(lesson)));
      timer.applyTimerStyle(); timer.font = Font.systemFont(11); timer.textColor = Color.white();
      const info = [config.fields.date ? dateText(new Date(lesson.start), "d MMM") : null,
        config.fields.room ? lesson.room : null, config.fields.classType ? lesson.type : null,
        config.fields.teacher ? lesson.teacher : null].filter(Boolean);
      if (info.length) { const details = widget.addText(shortText(info.join(" · "), 42)); details.font = Font.systemFont(10); details.textColor = Color.white(); details.lineLimit = 1; }
    }
    return current ? current.end : upcoming ? upcoming.start : null;
  }

  if (config.showBrand) {
    const brand = widget.addStack(); brand.layoutHorizontally(); brand.centerAlignContent();
    if (config.showLogo) { const mark = brand.addImage(logo(c.primary)); mark.imageSize = new Size(21, 21); }
    const label = brand.addText("StudPulse"); label.font = Font.semiboldSystemFont(Math.max(10, style.size - 2)); label.textColor = color(c.accent);
    widget.addSpacer(3);
  }

  function lessonLine(parent, lesson, bold) {
    const row = parent.addStack(); row.layoutHorizontally(); row.centerAlignContent();
    if (config.fields.time) {
      const time = row.addText(dateText(new Date(lesson.start), "HH:mm"));
      time.font = Font.systemFont(Math.max(9, style.size - 2)); time.textColor = color(c.muted); time.lineLimit = 1;
      row.addSpacer(5);
    }
    const title = row.addText(shortText(lesson.title, family === "small" ? 21 : family === "medium" ? 31 : 44));
    title.font = bold ? Font.semiboldSystemFont(style.size) : Font.systemFont(style.size);
    title.textColor = color(lesson.color || c.title); title.lineLimit = 1; title.minimumScaleFactor = 0.68;
    if (config.fields.room && lesson.room) {
      row.addSpacer(4); const room = row.addText(shortText(lesson.room, 12));
      room.font = Font.systemFont(Math.max(9, style.size - 2)); room.textColor = color(c.muted); room.lineLimit = 1;
    }
  }

  function block(kind, parent) {
    const section = parent.addStack(); section.layoutVertically(); section.spacing = 2;
    const url = widgetURL(kind);
    if (family === "medium" || family === "large" || family === "extraLarge" || family === "extraLargePortrait") section.url = url;
    let titleText = { schedule_today: todayLabel, schedule_tomorrow: tomorrowLabel, next_class: "Ближайшая пара",
      current_class: "Текущая пара", group_rating: "Рейтинг группы", mail: "Почта МЭИ", notifications: "Уведомления" }[kind] || "StudPulse";
    if (config.fields.date && (kind === "schedule_today" || kind === "schedule_tomorrow")) {
      const dayList = kind === "schedule_today" ? todayList : tomorrowList;
      if (dayList.length) titleText += " · " + dateText(new Date(dayList[0].start), "d MMM");
    }
    if (!small) {
      const heading = section.addText(titleText);
      heading.font = Font.semiboldSystemFont(Math.max(10, style.size - 1)); heading.textColor = color(c.accent); heading.lineLimit = 1;
    }
    if (kind === "schedule_today" || kind === "schedule_tomorrow") {
      const list = kind === "schedule_today" ? todayList : tomorrowList;
      const limit = small ? 2 : medium ? (selected.length > 1 ? 1 : 3) : selected.length > 1 ? 3 : wide ? 7 : 6;
      const visible = list.filter(item => Date.parse(item.end) > Date.now()).slice(0, limit);
      if (family === "small" && config.fields.date && list.length) {
        const date = section.addText(dateText(new Date(list[0].start), "d MMM"));
        date.font = Font.systemFont(9); date.textColor = color(c.muted); date.lineLimit = 1;
      }
      if (!visible.length) { const text = section.addText("Нет занятий"); text.font = Font.systemFont(style.size); text.textColor = color(c.muted); text.lineLimit = 1; }
      visible.forEach(item => {
        lessonLine(section, item, current && current.start === item.start);
        const info = [config.fields.date ? dateText(new Date(item.start), "d MMM") : null,
          config.fields.classType ? item.type : null, config.fields.teacher ? item.teacher : null].filter(Boolean);
        if (info.length) { const details = section.addText(shortText(info.join(" · "), 44)); details.font = Font.systemFont(9); details.textColor = color(c.muted); details.lineLimit = 1; }
      });
      if (kind === "schedule_tomorrow" && tomorrowLabel !== "Завтра" && config.fields.date && !small) {
        const date = section.addText(nextDay); date.font = Font.systemFont(10); date.textColor = color(c.muted); date.lineLimit = 1;
      }
      return;
    }
    if (kind === "next_class" || kind === "current_class") {
      const lesson = kind === "current_class" ? (current || upcoming) : upcoming;
      if (!lesson) { const text = section.addText("Нет ближайшей пары"); text.font = Font.systemFont(style.size); text.textColor = color(c.muted); return; }
      const active = kind === "current_class" && Boolean(current);
      const subject = section.addText(shortText(lesson.title, family === "small" ? 26 : 46));
      subject.font = active ? Font.semiboldSystemFont(style.size + 1) : Font.systemFont(style.size);
      subject.textColor = color(c.title); subject.lineLimit = 2; subject.minimumScaleFactor = 0.72;
      if (config.fields.time) {
        const row = section.addStack(); row.layoutHorizontally();
        const label = row.addText(dateText(new Date(active ? lesson.end : lesson.start), "HH:mm") + " · ");
        label.font = Font.systemFont(Math.max(9, style.size - 2)); label.textColor = color(c.muted);
        const timer = row.addDate(new Date(active ? lesson.end : lesson.start));
        timer.applyTimerStyle(); timer.font = Font.systemFont(Math.max(9, style.size - 2)); timer.textColor = color(c.muted);
      }
      const info = [config.fields.date ? dateText(new Date(lesson.start), "d MMM") : null,
        config.fields.room ? lesson.room : null, config.fields.classType ? lesson.type : null,
        config.fields.teacher ? lesson.teacher : null].filter(Boolean);
      if (info.length) { const text = section.addText(shortText(info.join(" · "), 56)); text.font = Font.systemFont(small ? 9 : 10); text.textColor = color(c.muted); text.lineLimit = 1; }
      return;
    }
    if (kind === "group_rating") {
      const rating = data.rating;
      if (!rating) { const text = section.addText("Рейтинг пока недоступен"); text.font = Font.systemFont(style.size); text.textColor = color(c.muted); return; }
      const place = section.addText(rating.place ? "Место в группе · " + rating.place : "Место не рассчитано");
      place.font = Font.semiboldSystemFont(style.size); place.textColor = color(c.title); place.lineLimit = 1;
      if (config.fields.average && rating.average !== null && rating.average !== undefined) { const avg = section.addText("Средний балл · " + rating.average); avg.font = Font.systemFont(style.size - 1); avg.textColor = color(c.text); avg.lineLimit = 1; }
      if (config.fields.absences && rating.absences !== null && rating.absences !== undefined && !small) { const abs = section.addText("Пропуски · " + rating.absences); abs.font = Font.systemFont(10); abs.textColor = color(c.muted); abs.lineLimit = 1; }
      return;
    }
    if (kind === "mail") {
      const text = section.addText(data.mail === null || data.mail === undefined ? "Почта не подключена" : "Непрочитанных · " + data.mail);
      text.font = Font.semiboldSystemFont(style.size); text.textColor = color(c.title); text.lineLimit = 1; text.minimumScaleFactor = 0.72;
      return;
    }
    if (kind === "notifications") {
      const limit = small ? 1 : medium ? (selected.length > 1 ? 1 : 2) : selected.length > 1 ? 2 : wide ? 4 : 3;
      const items = Array.isArray(data.notifications) ? data.notifications.slice(0, limit) : [];
      if (!items.length) { const text = section.addText("Новых событий нет"); text.font = Font.systemFont(style.size); text.textColor = color(c.muted); return; }
      items.forEach(item => {
        const heading = section.addText(shortText(item.title, 42)); heading.font = Font.semiboldSystemFont(style.size); heading.textColor = color(c.title); heading.lineLimit = 1;
        if (!small && config.fields.notificationBody && item.body) { const body = section.addText(shortText(item.body, 64)); body.font = Font.systemFont(10); body.textColor = color(c.muted); body.lineLimit = 2; }
      });
    }
  }

  const content = widget.addStack(); content.layoutVertically(); content.spacing = family === "small" ? 3 : 6;
  (selected.length ? selected : ["schedule_today"]).forEach((kind, index) => {
    if (index) content.addSpacer(2);
    block(kind, content);
  });
  return current ? current.end : upcoming ? upcoming.start : null;
}

async function main() {
  const cached = await refresh();
  if (cached.revoked) {
    clearPrivateCache();
    const widget = new ListWidget(); widget.addText("Подключите виджет в StudPulse"); Script.setWidget(widget); return;
  }
  if (!cached.config || !cached.data) {
    const widget = new ListWidget(); widget.addText("Откройте StudPulse, чтобы настроить виджет"); Script.setWidget(widget); return;
  }
  let family = config.widgetFamily || cached.config.family || "medium";
  const widget = new ListWidget();
  const transition = render(widget, family, cached.config, cached.data);
  const now = Date.now(), change = transition ? Date.parse(transition) : NaN;
  const nextDate = new Date(moscowDay(new Date()) + "T12:00:00Z");
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const midnight = new Date(moscowDay(nextDate) + "T00:01:00" + dateText(nextDate, "ZZZZZ"));
  const refreshAt = Number.isFinite(change) && change > now ? Math.min(change, midnight.getTime()) : midnight.getTime();
  widget.refreshAfterDate = new Date(Math.max(now + 60000, refreshAt));
  Script.setWidget(widget);
  if (config.runsInApp && !config.widgetFamily) {
    const preview = cached.config.family || "medium";
    if (preview === "small") await widget.presentSmall();
    else if (preview === "large") await widget.presentLarge();
    else if (preview === "extraLarge" && typeof widget.presentExtraLarge === "function") await widget.presentExtraLarge();
    else if (preview === "extraLargePortrait" && typeof widget.presentExtraLargePortrait === "function") await widget.presentExtraLargePortrait();
    else if (preview === "accessoryInline") await widget.presentAccessoryInline();
    else if (preview === "accessoryCircular") await widget.presentAccessoryCircular();
    else if (preview === "accessoryRectangular") await widget.presentAccessoryRectangular();
    else await widget.presentMedium();
  }
}

try { await main(); }
catch (_) { const widget = new ListWidget(); widget.addText("Данные временно недоступны"); Script.setWidget(widget); }
finally { Script.complete(); }`;
}
