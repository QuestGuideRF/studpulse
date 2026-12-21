export function validateQr(t, r) {
  if (
    !r?.hosts?.length ||
    !r?.pathPattern ||
    "string" != typeof t ||
    t.length > 2048 ||
    /[\u0000-\u0020\u007f\\]/.test(t)
  )
    throw new Error("Разрешённая структура QR не предоставлена университетом");
  let e;
  try {
    e = new URL(t);
  } catch {
    throw new Error("Неверный формат QR");
  }
  if (
    "https:" !== e.protocol ||
    e.username ||
    e.password ||
    e.hash ||
    e.port ||
    !r.hosts.includes(e.hostname) ||
    !new RegExp(r.pathPattern).test(e.pathname)
  )
    throw new Error("QR не относится к разрешённой операции БАРС");
  return t;
}
