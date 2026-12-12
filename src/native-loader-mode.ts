import { z } from "zod";

// The previous loader emits exactly this object on stderr when it rejects
// the mode before dispatch. Conflicting output can never authorize a retry.
const mode = z.object({ ok: z.literal(false), error: z.literal("Unsupported loader mode") }).strict();
export function unsupportedLoaderMode(code: unknown, signal: unknown, outputBytes: number, stderr: Buffer): boolean {
  if (code !== 1 || signal != null || outputBytes !== 0 || stderr.length > 256) return false;
  try {
    return mode.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(stderr))).success;
  } catch { return false; }
}
