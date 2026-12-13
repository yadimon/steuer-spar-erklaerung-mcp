import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader } from "./qt-native-extra-common.js";
import { nativeWildcard } from "./qt-native-find.js";
import { psEquals, transmissionName } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

const label = z.string().max(4096);
const navigation = z.object({
  name: label, depth: z.number().int().min(1).max(24), on: z.boolean(), expanded: z.boolean(), selected: z.boolean(),
}).strict();
const commands = z.object({
  type: z.enum(["Button", "MenuItem"]), name: z.string().min(1).max(128).regex(/^[\p{L} -]+$/u),
  on: z.boolean(), checked: z.boolean(), checkable: z.boolean(),
}).strict();

function check(valid: unknown): asserts valid {
  if (!valid) throw new QtNativeTransportError("Der gebundene Qt-Katalog ist unvollständig.", "native-contract");
}

// Only labels and state, never handles for later activation. Keep the parent
// chain for repeated headings even when the parent itself did not match.
export const executeQtNativeCatalog = pageReader(async (read, args) => {
  const { scope, name, type, contains } = args;
  const current = scope === "current", tree = current || scope === "navigation";
  const offset = args.offset ?? 0;
  if ((!tree && scope !== "commands") || args.aid !== undefined || (!type && !name)
    || (type && (tree ? type !== "TreeItem" : type !== "Button" && type !== "MenuItem"))
    || typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 4096 || (contains && !name)) {
    throw new QtNativeTransportError("Qt-Kataloge erwarten einen passenden Typ oder Namen ohne AutomationId.", "bad-args");
  }
  const match = typeof name !== "string" || !name ? () => true
    : contains ? nativeWildcard("*" + name + "*") : (text: string) => psEquals(text, name);
  const { client, signal } = read;
  const { pid, hwnd, desktop } = client.binding;
  const context = await verifyQtCaseBinding(client, args, read.budget(), signal, read.profile);
  const binding = { expectedRootHwnd: hwnd, expectedPid: pid };
  const { result, durationMs } = await client.request(tree ? "navigation_catalog" : "command_catalog",
    tree ? { ...binding, title: context.title, ...(current && { currentOnly: true }) }
      : { ...binding, expectedWindowTitle: context.title, expectedInputTick: desktop ? null : context.inputTick },
    read.budget(), signal);
  read.nativeDurationMs += context.nativeDurationMs + durationMs;
  read.budget();
  if (result.ok !== true) throw new QtNativeTransportError("Der Qt-Katalog konnte nicht gelesen werden.",
    String(result.code ?? "native-incomplete"), result.outcomeUnknown === true);
  check(result.controllerBound === true && result.mutationAttempted === false && result.outcomeUnknown !== true
    && result.catalogProtocol === 1 && result.complete === true && result.pid === pid && result.hwnd === hwnd
    && result.scope === scope && Array.isArray(result.items) && result.items.length === result.count);
  const hits: Record<string, unknown>[] = [];
  let count = 0, bytes = 0, full = false;
  const add = (hit: Record<string, unknown>) => {
    if (count++ < offset || full) return;
    bytes += Buffer.byteLength(JSON.stringify(hit));
    full = hits.length === 100 || bytes > 128 * 1024;
    if (!full) hits.push(hit);
  };
  if (tree) {
    const path: string[] = [];
    let selected = false;
    const rows = z.array(navigation).max(current ? 24 : 4096).parse(result.items);
    for (const { depth, ...row } of rows) {
      check(depth <= path.length + 1 && !(row.selected && selected));
      selected ||= row.selected;
      if (current) {
        check(depth === path.length + 1 && row.name && row.selected === (depth === rows.length));
        if (row.selected) check(typeof result.visible === "boolean");
      }
      path.length = depth - 1;
      path.push(row.name);
      if ((!current || row.selected) && row.name && match(row.name)) add({ ...row, type: "TreeItem",
        path: [...path], gesperrt: path.some(transmissionName), ...(current && { visible: result.visible }) });
    }
  } else {
    for (const item of z.array(commands).max(64).parse(result.items)) {
      check(!transmissionName(item.name) && (item.checkable || !item.checked));
      if ((!type || type === item.type) && match(item.name)) add(item);
    }
  }
  read.budget();
  check(!full || hits.length > 0);
  return { ok: true, count: hits.length, hits, incomplete: full, total: count, nextOffset: full ? offset + hits.length : null,
    stats: { scope, total: count, visited: result.count } };
});
