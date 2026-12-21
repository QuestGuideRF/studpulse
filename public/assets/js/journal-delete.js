export function bindJournalDeletion(e, t, a) {
  const o = location.href;
  e.actions.journalDelete = async (n) => {
    const d = t.get(n.dataset.value);
    d?.deletable &&
      (await (async function (e, t) {
        if (
          true !==
          (await e.api("/headman/bars/delete", { method: "POST", body: { date: t.date, lessonId: t.id } }))
            .deleted
        )
          throw new Error("БАРС не подтвердил удаление. Обновите список пар.");
        e.toast("Пара удалена из БАРС");
      })(e, d),
      t.delete(d.id),
      location.href === o && document.querySelector("[data-journal-date]")?.value === a && (await e.refresh()));
  };
}
