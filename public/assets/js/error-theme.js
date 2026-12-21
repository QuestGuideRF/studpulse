(() => {
  let e;
  try {
    e = JSON.parse(localStorage.getItem("sp-appearance"));
  } catch {}
  const t = document.documentElement,
    a = e?.theme;
  t.dataset.theme =
    "dark" === a || "light" === a
      ? a
      : "system" !== a || matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  const c = e?.accent;
  t.toggleAttribute("data-neon", true === e?.neon);
  ["indigo", "teal", "blue", "violet", "rose", "amber", "emerald", "sky"].includes(c) && (t.dataset.accent = c);
})();
