import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MAX_WORKSPACE_TEXT_BYTES } from "./api-contract.js";
import { z } from "zod";
import { PDF_OCR_PAGE } from "./result-schema-types.js";
import { resolveWindowsPowerShell } from "./windows-runtime.js";

const readers = {
  rtf: fileURLToPath(new URL("../powershell/workspace-read-rtf.ps1", import.meta.url)),
  "pdf-ocr": fileURLToPath(new URL("../powershell/workspace-read-pdf-page.ps1", import.meta.url)),
};

const pdfPage = z.object({
  text: z.string(),
  ocr: PDF_OCR_PAGE,
});

export async function extractWorkspaceDocument(
  buffer: Buffer, format: keyof typeof readers, pageNumber: number, timeoutMs: number, signal?: AbortSignal,
): Promise<{text: string; ocr?: z.infer<typeof pdfPage>["ocr"]}> {
  const aborted = () => Object.assign(new Error("Dokumentlesung abgebrochen."), { kind: "aborted" });
  const timedOut = () => Object.assign(new Error("Zeitbudget fuer die Dokumentlesung ist aufgebraucht."), { kind: "timeout" });

  if (signal?.aborted) throw aborted();
  if (timeoutMs < 1) throw timedOut();
  if (format === "rtf" && !/^\{\\rtf1(?=[\\\s{}])/u.test(buffer.subarray(0, 8).toString("latin1"))) {
    throw new Error("Die Datei hat keinen RTF-1-Kopf.");
  }
  if (format === "pdf-ocr" && buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new Error("Die Datei hat keinen PDF-Kopf.");
  }

  const output = await new Promise<string>((resolve, reject) => {
    let inputFailed = false;
    const child = execFile(resolveWindowsPowerShell(), [
      "-NoLogo", "-NoProfile", "-NonInteractive", format === "rtf" ? "-STA" : "-MTA", "-File", readers[format],
      ...(format === "pdf-ocr" ? ["-PageNumber", String(pageNumber)] : []),
    ], {
      windowsHide: true, encoding: "buffer", maxBuffer: MAX_WORKSPACE_TEXT_BYTES, timeout: timeoutMs, signal,
    }, (error, stdout) => {
      if (signal?.aborted) return reject(aborted());
      if (error?.killed && error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return reject(timedOut());
      if (format === "pdf-ocr" && error?.code === 2) return reject(new Error("Die angeforderte PDF-Seite ist nicht vorhanden."));
      if (format === "pdf-ocr" && error?.code === 3) return reject(new Error("Windows-OCR ist fuer die installierten Sprachen nicht verfuegbar."));
      if (error) return reject(new Error("Dokument ist geschuetzt, unlesbar oder ueberschreitet das Ausgabelimit."));
      if (inputFailed) return reject(new Error("Dokumenteingabe konnte nicht uebertragen werden."));
      resolve(stdout.toString("utf8"));
    });
    child.stdin!.on("error", () => { inputFailed = true; });
    child.stdin!.end(buffer);
  });
  if (format === "rtf") return { text: output };
  let page: z.infer<typeof pdfPage>;
  try {
    page = pdfPage.parse(JSON.parse(output));
  } catch {
    throw new Error("Windows-OCR hat kein lesbares Seitenergebnis geliefert.");
  }
  if (page.ocr.pageNumber !== pageNumber || page.ocr.pageNumber > page.ocr.pageCount) {
    throw new Error("OCR-Ergebnis gehoert nicht zur angeforderten PDF-Seite.");
  }
  return page;
}
