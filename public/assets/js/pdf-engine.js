const base = new URL("../vendor/pdfjs-6.5.438/", import.meta.url);
let loading;

export function loadPdfEngine() {
    return loading ??= import(new URL("pdf.js", base)).then(engine => {
        engine.GlobalWorkerOptions.workerSrc = new URL("pdf.worker.js", base).href;
        return engine;
    }).catch(error => {
        loading = null;
        throw error;
    });
}

export function pdfOptions(options) {
    return {
        ...options,
        cMapUrl: new URL("cmaps/", base).href,
        cMapPacked: true,
        standardFontDataUrl: new URL("standard_fonts/", base).href,
        wasmUrl: new URL("wasm/", base).href,
        useWasm: false,
        isEvalSupported: false,
        disableAutoFetch: true,
        disableStream: true,
    };
}

/** Рисуем каждую страницу в PDF.js, используя один небольшой холст по очереди. */
export async function validatePdfPages(pdf, pages) {
    if (pdf.numPages !== pages.length) {
        throw new Error("Число страниц PDF не совпадает с тетрадью.");
    }
    const canvas = document.createElement("canvas");
    try {
        for (const [index, expected] of pages.entries()) {
            const page = await pdf.getPage(index + 1);
            try {
                const fullSize = page.getViewport({scale: 1});
                if (Math.abs(fullSize.width - expected.width) > 0.1 || Math.abs(fullSize.height - expected.height) > 0.1) {
                    throw new Error("Размер страницы " + (index + 1) + " PDF не совпадает с тетрадью.");
                }
                const viewport = page.getViewport({scale: Math.min(1, 48 / Math.max(fullSize.width, fullSize.height))});
                canvas.width = Math.max(1, Math.ceil(viewport.width));
                canvas.height = Math.max(1, Math.ceil(viewport.height));
                const rendering = page.render({canvas, canvasContext: canvas.getContext("2d"), viewport});
                await pdf.waitFor(rendering.promise);
            } finally {
                page.cleanup();
            }
            await pdf.cleanup();
        }
    } finally {
        canvas.width = canvas.height = 1;
    }
}
