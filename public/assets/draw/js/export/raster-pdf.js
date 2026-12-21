const x = new TextEncoder();
export async function rasterPDF(e, t, n) {
  const o = [],
    r = [0],
    a = [];
  let s = 0;
  const i = (...e) => {
      for (const t of e) {
        const e = "string" == typeof t ? x.encode(t) : t;
        o.push(e);
        s += e.size ?? e.byteLength;
      }
    },
    c = (e, ...t) => {
      r[e] = s;
      i(e + " 0 obj\n", ...t, "\nendobj\n");
    };
  i("%PDF-1.4\n", Uint8Array.of(37, 226, 227, 207, 211, 10));
  c(
    1,
    `<< /Type /Catalog /Pages 2 0 R${n ? ` /SPDrawStamp (${n.stamp}) /SPDrawArchive (${n.sha256})` : ""} >>`
  );
  for (let n = 0; n < e.length; n++) {
    const o = e[n],
      r = 3 + 3 * n,
      s = r + 1,
      i = r + 2,
      { blob: p, width: g, height: h } = await t(o);
    if ("image/jpeg" !== p.type) throw new Error("Браузер не может сохранить растровую страницу PDF.");
    const d = o.page.width.toFixed(3),
      l = (o.bottom - o.top).toFixed(3),
      m = "q " + d + " 0 0 " + l + " 0 0 cm /Im Do Q\n";
    a.push(r + " 0 R");
    c(
      r,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${d} ${l}] /Contents ${s} 0 R /Resources << /XObject << /Im ${i} 0 R >> >> >>`
    );
    c(s, "<< /Length " + m.length + " >>\nstream\n", m, "endstream");
    c(
      i,
      `<< /Type /XObject /Subtype /Image /Width ${g} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.size} >>\nstream\n`,
      p,
      "\nendstream"
    );
  }
  c(2, `<< /Type /Pages /Count ${a.length} /Kids [${a.join(" ")}] >>`);
  const p = s;
  if (p >= 1e10) throw new Error("PDF превышает вместимость таблицы ссылок. Экспортируйте тетрадь по частям.");
  const g = r.slice(1).map((e) => String(e).padStart(10, "0") + " 00000 n \n");
  i(
    "xref\n0 " + r.length + "\n0000000000 65535 f \n",
    g.join(""),
    "trailer\n<< /Size " + r.length + " /Root 1 0 R >>\nstartxref\n" + p + "\n%%EOF\n"
  );
  return new Blob(o, { type: "application/pdf" });
}
