import { z } from "zod";
import type { ProductProfile } from "./product-profiles.js";
import type { QtNativePackage } from "./qt-native-package.js";

export type NativeProductOperation = "product_info" | "instances" | "health" | "window_restore" | "windows" | "dialog_list";
export interface NativeProductOptions {
  operation: NativeProductOperation;
  args: Readonly<Record<string, unknown>>;
  package: QtNativePackage;
  profile: ProductProfile;
  executable: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

const pid = z.number().int().positive().max(0xffffffff);
const hwnd = z.number().int().positive().safe();
export const nativeProductPath = z.string().max(32768).regex(/^[A-Za-z]:\\[^"\r\n\0]+$/u);
const path = nativeProductPath;
const version = z.string().max(4096);
const image = z.discriminatedUnion("exists", [
  z.object({ path, exists: z.literal(false) }).strict(),
  z.object({ path, exists: z.literal(true), fileMajor: z.number().int().min(0).max(65535),
    fileVersion: version, productName: version, companyName: version }).strict(),
]);
export const nativeProductStatus = z.object({
  ok: z.literal(true), operation: z.enum(["product_info", "instances", "health", "windows", "dialog_list"]), productProtocol: z.literal(1),
  windowCoordinates: z.literal("system-aware").optional(),
  loaderBuildIdentity: z.string(), loaderMs: z.number().finite().nonnegative(),
  marker: z.object({ schemaVersion: z.union([z.literal(0), z.literal(1)]), owner: z.literal("sse"),
    name: z.string().regex(/^[a-z0-9_-]{1,64}$/iu), pid: pid.nullable() }).strict().nullable(),
  executable: image, lastInputInfoAvailable: z.boolean(),
  processes: z.array(z.object({
    pid, name: z.string().regex(/^SSE$/iu), image, eligible: z.boolean(), commandRead: z.boolean(),
    commandCase: path.nullable(), cpuTicks: z.string().regex(/^\d{1,20}$/u),
  }).strict()).max(128),
  windows: z.array(z.object({
    hwnd, pid, cls: z.string().min(1).max(255), title: z.string().max(510),
    x: z.number().int(), y: z.number().int(), w: z.number().int().nonnegative(), h: z.number().int().nonnegative(),
    hung: z.boolean(), minimiert: z.boolean(),
  }).strict()).max(256),
  foregroundHwnd: z.union([hwnd, z.literal(0)]), title: z.string().max(510),
  canary: z.object({ hwnd, ok: z.boolean(), ms: z.number().int().nonnegative() }).strict().nullable(),
}).strict();
export type ProductInventory = z.infer<typeof nativeProductStatus>;
