export async function notebookJobs(e, t, o = 2, s = null) {
  let a = 0;
  const n = { completed: 0, total: e.length, processed: 0, failed: 0, waiting: 0, errors: [] },
    r = () => {
      s?.({
        completed: n.completed,
        total: n.total,
        processed: n.processed,
        failed: n.failed,
        waiting: n.waiting,
        issues: n.errors.filter((e) => e.notebook).map((e) => ({ name: e.notebook, message: e.message })),
      });
    };
  r();
  await Promise.all(
    Array.from({ length: Math.min(o, e.length) }, async () => {
      for (;;) {
        const o = a++;
        if (o >= e.length) return;
        try {
          const s = await t(e[o]);
          if (null === s) {
            n.total--;
            r();
            continue;
          }
          false === s ? n.waiting++ : n.completed++;
        } catch (t) {
          n.errors.push(
            e[o]?.title
              ? Object.assign(new Error(t?.message ?? String(t), { cause: t }), {
                  notebook: e[o].title,
                  notebookId: e[o].notebookId,
                  status: t?.status,
                  code: t?.code,
                  details: t?.details,
                })
              : t
          );
          n.failed++;
        }
        n.processed++;
        r();
      }
    })
  );
  return n;
}
