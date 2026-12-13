import{widgetView}from"./widget-view.js?v=3";const literal=e=>JSON.stringify(String(e)).replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029");export function generateScript({id:e,token:t,tokenVersion:n,baseUrl:a,userId:i,design:r}){if(!(/^[0-9a-f-]{36}$/i.test(e)&&/^sp_[A-Za-z0-9_-]{43}$/.test(t)&&/^sp_[A-Za-z0-9_-]{9}$/.test(n)&&/^https:\/\//i.test(a)&&/^[0-9a-f-]{36}$/i.test(i)))throw new Error("Не удалось подготовить код виджета.");const o=a.replace(/\/+$/,""),s=o+"/api/v1";if(!r?.types||!r?.families||!r?.colors)throw new Error("Не удалось загрузить параметры виджетов.");return`// StudPulse Scriptable Widget
// Получает только декларативные настройки и данные. Удалённый JavaScript не выполняется.
const WIDGET_ID = ${literal(e)};
const ACCOUNT_ID = ${literal(i)};
const API_BASE = ${literal(s)};
const SITE = ${literal(o)};
const EMBEDDED_TOKEN = ${literal(t)};
const TOKEN_VERSION = ${literal(n)};
const TOKEN_KEY = "studpulse-widget-token:" + ACCOUNT_ID;
const VERSION_KEY = TOKEN_KEY + ":version";
const DESIGN = ${JSON.stringify(r)};
const buildView = ${widgetView.toString()};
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

function headers(revision, dataRevision, fetchedAt, checked) {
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
  const result = { Authorization: "Bearer " + token, Accept: "application/json", "X-Widget-Renderer": "2" };
  if (revision) result["X-Widget-Revision"] = String(revision);
  if (dataRevision) result["X-Widget-Data-Revision"] = String(dataRevision);
  if (fetchedAt) result["X-Widget-Data-Fetched-At"] = String(Math.floor(fetchedAt / 1000));
  if (checked) result["X-Widget-Data-Checked"] = JSON.stringify(checked);
  return result;
}

async function getJSON(url, revision, dataRevision, fetchedAt, checked) {
  const request = new Request(url);
  request.headers = headers(revision, dataRevision, fetchedAt, checked);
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
  return { fetchedAt: meta.fetchedAt || null, dataRevision: meta.dataRevision || null, checked: meta.checked || {},
    data: { schedule: value(paths.schedule) || [], rating: value(paths.rating),
      mail: value(paths.mail), mailUpdatedAt: meta.mailUpdatedAt || null, notifications: value(paths.notifications) || [] } };
}

function saveDataCache(info, previous) {
  const changed = previous.dataRevision !== info.dataRevision;
  const data = info.data || {};
  for (const section of ["schedule", "rating", "mail", "notifications"]) {
    if (changed || Object.prototype.hasOwnProperty.call(data, section)) {
      writeAtomic(paths[section], { value: data[section] ?? null });
    }
  }
  const mailUpdatedAt = changed || Object.prototype.hasOwnProperty.call(data, "mailUpdatedAt")
    ? data.mailUpdatedAt || null : previous.data.mailUpdatedAt;
  writeAtomic(paths.meta, { dataRevision: info.dataRevision, checked: info.dataChecked || {},
    fetchedAt: Number(info.dataCheckedAt || 0) * 1000, mailUpdatedAt });
}

async function refresh() {
  let savedConfig = readJSON(paths.config);
  let savedData = readDataCache();
  let refreshAt;
  const previousImage = savedConfig && savedConfig.backgroundVersion;
  try {
    const info = await getJSON(API_BASE + "/widgets/data/" + WIDGET_ID,
      savedConfig && savedConfig.revision, savedData.dataRevision, savedData.fetchedAt, savedData.checked);
    if (info.revoked) return { revoked: true };
    if (info.config) {
      savedConfig = { revision: info.configRevision, config: info.config,
        backgroundVersion: info.backgroundVersion || null, backgroundUrl: info.backgroundUrl || null };
      writeAtomic(paths.config, savedConfig);
    } else if (savedConfig) {
      savedConfig.backgroundUrl = info.backgroundUrl || null;
    }
    if (info.dataFetched && info.data) {
      saveDataCache(info, savedData);
      savedData = readDataCache();
    }
    refreshAt = Number(info.refreshAt) * 1000;
    if (!savedConfig || !savedConfig.config) throw new Error("configuration");
    const actualFamily = config.widgetFamily || savedConfig.config.family || "";
    const accessory = String(actualFamily).indexOf("accessory") === 0;
    const imageVersion = info.backgroundVersion && accessory ? previousImage || null : await getBackground(info, previousImage);
    if (imageVersion !== undefined) savedConfig.backgroundVersion = imageVersion;
    writeAtomic(paths.config, savedConfig);
  } catch (_) {
    // A temporary network failure keeps the last complete snapshot.
  }
  return { config: savedConfig && savedConfig.config, data: savedData && savedData.data, refreshAt,
    backgroundVersion: savedConfig && savedConfig.backgroundVersion };
}

function dateText(date, format) {
  const formatter = new DateFormatter();
  formatter.locale = "ru_RU";
  formatter.timeZone = "Europe/Moscow";
  formatter.dateFormat = format;
  return formatter.string(date);
}

function color(value, alpha) {
  try { return new Color(String(value || "FFFFFF").replace("#", ""), alpha); }
  catch (_) { return Color.white(); }
}

function moscowDay(date) {
  const formatter = new DateFormatter();
  formatter.locale = "en_US_POSIX";
  formatter.timeZone = "Europe/Moscow";
  formatter.dateFormat = "yyyy-MM-dd";
  return formatter.string(date);
}

function croppedBackground(family, config) {
  if (!config.background || family.indexOf("accessory") === 0 || !fm.fileExists(paths.image)) return null;
  try {
    const source = fm.readImage(paths.image);
    const size = DESIGN.families[family] || DESIGN.families.medium;
    const ratio = size.width / size.height;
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

function render(widget, family, settings, data) {
  const view = buildView(DESIGN, settings, data, family, {
    now: Date.now(),
    dark: Device.isUsingDarkAppearance(),
    day: moscowDay,
    format: (date, style) => dateText(date, style === "time" ? "HH:mm" : "d MMM")
  });
  const palette = view.palette;
  widget.url = SITE + view.url;
  widget.setPadding(view.pad[0],view.pad[1],view.pad[0],view.pad[1]);
  widget.spacing = view.blockGap;
  if (!view.accessory) {
    widget.backgroundImage = croppedBackground(view.family, settings) || null;
    if (!widget.backgroundImage) widget.backgroundColor = color(palette.background);
  } else if (view.circular) {
    widget.addAccessoryWidgetBackground = true;
  }
  const styleText = (node, role) => {
    const size = view.font;
    node.font = role === "detail" ? Font.systemFont(Math.max(9,size-1)) : Font.semiboldSystemFont(size);
    node.textColor = color(role === "heading" ? palette.primary : palette.text,role === "detail" ? 0.86 : 1);
    node.lineLimit = 1;
    node.minimumScaleFactor = 0.85;
  };
  if (view.inline) {
    const line = view.blocks[0]?.rows[0];
    if (line) styleText(widget.addText(line.parts.map(part=>part.text).join(' ')),line.role);
    return view.transition;
  }
  for (const block of view.blocks) {
    const content = widget.addStack();
    content.layoutVertically();
    content.spacing = view.rowGap;
    for (const line of block.rows) {
      const row = content.addStack();
      row.layoutHorizontally();
      if (view.circular) row.addSpacer();
      for (const part of line.parts) {
        if (part.gap) row.addSpacer(4);
        const node = part.timerAt ? row.addDate(new Date(part.timerAt)) : row.addText(part.text);
        if (part.timerAt) node.applyTimerStyle();
        styleText(node,line.role);
        if (view.circular && typeof node.centerAlignText === "function") node.centerAlignText();
      }
      if (view.circular) row.addSpacer();
    }
  }
  return view.transition;
}

async function main() {
  const cached = await refresh();
  if (cached.revoked) {
    clearPrivateCache();
    const widget = new ListWidget(); widget.addText("Подключите виджет в настройках"); Script.setWidget(widget); return;
  }
  if (!cached.config || !cached.data) {
    const widget = new ListWidget(); widget.addText("Откройте настройки виджета"); Script.setWidget(widget); return;
  }
  let family = config.widgetFamily || cached.config.family || "medium";
  const widget = new ListWidget();
  const transition = render(widget, family, cached.config, cached.data);
  const now = Date.now(), change = transition ? Date.parse(transition) : NaN;
  const nextDate = new Date(moscowDay(new Date()) + "T12:00:00Z");
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const midnight = new Date(moscowDay(nextDate) + "T00:01:00" + dateText(nextDate, "ZZZZZ"));
  const refreshAt = Number.isFinite(change) && change > now ? Math.min(change, midnight.getTime()) : midnight.getTime();
  widget.refreshAfterDate = new Date(Math.max(now + 60000, Math.min(refreshAt, cached.refreshAt || now + 300000)));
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
finally { Script.complete(); }`}
