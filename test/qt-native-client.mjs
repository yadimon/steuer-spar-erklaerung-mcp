import assert from "node:assert/strict";
import { createServer, createConnection } from "node:net";
import { Duplex, PassThrough, Writable } from "node:stream";
import { EventEmitter } from "node:events";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setImmediate as nextTurn, setTimeout as delay } from "node:timers/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QtNativeAcknowledgmentError, QtNativeClient, QtNativeTransportError } from "../dist/qt-native-client.js";
import { startQtNativeBroker } from "../dist/qt-native-broker.js";
import { createApiExecutor } from "../dist/api-executor.js";
import { createSseApiServer } from "../dist/api-server.js";
import { callApiOperationEnvelope } from "../dist/api-client.js";
import { testNativePageProjections } from "./qt-native-page-projections.mjs";
import { testNativeAcknowledgmentDeadline } from "./qt-native-deadline-fixture.mjs";
import { testNativeFrameBoundaries } from "./qt-native-frame-fixture.mjs";
import { testNativeTransportFailures } from "./qt-native-transport-failure-fixture.mjs";
import { executeQtNativeTableRead } from "../dist/qt-native-tables.js";
import { testNativeEditTraceCoverage } from "./qt-native-edit-trace-contract.mjs";

await testNativePageProjections();
await testNativeFrameBoundaries();
await testNativeTransportFailures();
testNativeEditTraceCoverage();

const frame = value => {
  const body = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
};
const nativeError = kind => error => error instanceof QtNativeTransportError && error.kind === kind;

async function withPeer(handler, action, handshake = {}) {
  const binding = {
    pipe: `\\\\.\\pipe\\sse-qt-read-${process.pid}-${randomBytes(8).toString("hex")}`,
    nonce: randomBytes(32).toString("hex"), pid: process.pid, hwnd: 42, creationTime: "134000000000000000",
  };
  const connections = new Set();
  const requests = [];
  const server = createServer(socket => {
    connections.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => connections.delete(socket));
    let input = Buffer.alloc(0);
    socket.on("data", data => {
      input = Buffer.concat([input, data]);
      while (input.length >= 4 && input.length >= 4 + input.readUInt32LE(0)) {
        const length = input.readUInt32LE(0);
        const request = JSON.parse(input.subarray(4, length + 4));
        input = input.subarray(length + 4);
        requests.push(request);
        assert.equal(request.nonce, binding.nonce);
        if (request.op === "ping") {
          socket.write(frame({ ok: true, id: request.id, pid: binding.pid, hwnd: binding.hwnd,
            creationTime: binding.creationTime, bridgeProtocol: 1, guiThread: true, ...handshake }));
        } else {
          Promise.resolve(handler(socket, request)).catch(error => socket.destroy(error));
        }
      }
    });
  });
  server.listen(binding.pipe);
  await once(server, "listening");
  try { await action(binding, requests); }
  finally {
    for (const socket of connections) socket.destroy();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

// A bridge has to advertise each case reader explicitly. Older note support is independent.
const readers = ["caseContentVersions", "caseExplanations", "caseFileStatus", "caseFileVersion", "caseFilterDetails",
  "caseNavigationSettings", "casePageActivation", "casePageNotes", "casePageStatus", "casePageTopics"];
const offered = Object.fromEntries(readers.map(name => [name + "Protocol", 1]));
for (const [capabilities, expected] of [
  [{ caseModelProtocol: 1, caseNoteProtocol: 1 }, []],
  [{ ...offered, caseModelProtocol: 2, caseInsightProtocol: 1 }, []],
  [{ ...offered, caseModelProtocol: 1 }, ["caseExplanations", "caseFilterDetails", "casePageActivation", "casePageNotes",
    "casePageStatus", "casePageTopics"]],
  [{ ...offered, caseModelProtocol: 1, caseInsightProtocol: 1, casePageNotesProtocol: 2 }, readers.filter(name => name !== "casePageNotes")],
  [{ ...offered, caseModelProtocol: 1, caseInsightProtocol: 1 }, readers],
]) {
  await withPeer(() => assert.fail("Negotiating readers must not access the case."), async (binding, requests) => {
    const client = await QtNativeClient.connect(binding);
    assert.deepEqual(readers.filter(name => client.extensionsAvailable[name]), expected);
    assert.deepEqual(requests.map(request => request.op), ["ping"]);
    client.close();
  }, { capabilities });
}

await withPeer(async (socket, request) => {
  const reply = frame({ ok: true, id: request.id, value: "Büro – проверка", rowCount: 500 });
  for (let offset = 0; offset < reply.length; offset += 5) {
    socket.write(reply.subarray(offset, offset + 5));
    await nextTurn();
  }
}, async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  const reply = await client.request("objects");
  assert.equal(reply.result.value, "Büro – проверка");
  assert.equal(reply.result.rowCount, 500);
  assert(reply.durationMs >= 0);
  const stopped = new AbortController(); stopped.abort();
  await assert.rejects(client.request("table_set_cell", {}, 1000, stopped.signal), error => nativeError("aborted")(error) && !error.outcomeUnknown);
  await assert.rejects(client.request("objects", { nonce: "override" }), nativeError("native-request"));
  await assert.rejects(client.request("objects", { text: "a".repeat(1024 * 1024) }), nativeError("native-request-size"));
  assert.equal(requests.length, 2, "Rejected requests must not reach the pipe.");
  client.close();
});

await withPeer(() => {}, async binding => {
  await assert.rejects(QtNativeClient.connect(binding), nativeError("native-peer"));
}, { creationTime: "134000000000000001" });

const failedPing = reply => ({
  ok: false, pid: undefined, hwnd: undefined, creationTime: undefined, bridgeProtocol: undefined, guiThread: undefined,
  error: "synthetic-private-native-error", ...reply,
});
const pingFailures = [
  { code: "GUI_QUEUE_TIMEOUT", outcomeUnknown: false, expectedKind: "GUI_QUEUE_TIMEOUT", expectedUnknown: false },
  { code: "GUI_OPERATION_TIMEOUT", outcomeUnknown: true, expectedKind: "GUI_OPERATION_TIMEOUT", expectedUnknown: true },
  { code: "GUI_QUEUE_TIMEOUT", outcomeUnknown: "false", expectedKind: "GUI_QUEUE_TIMEOUT", expectedUnknown: true },
  { code: "GUI_OPERATION_TIMEOUT", expectedKind: "GUI_OPERATION_TIMEOUT", expectedUnknown: true },
  { code: "synthetic-private-native-code", outcomeUnknown: false, expectedKind: "native-handshake", expectedUnknown: false },
];
for (const reply of pingFailures) {
  await withPeer(() => assert.fail("A rejected handshake must not dispatch application work."), async (binding, requests) => {
    await assert.rejects(QtNativeClient.connect(binding), error => {
      assert(nativeError(reply.expectedKind)(error));
      assert.equal(error.outcomeUnknown, reply.expectedUnknown);
      assert.equal(error.message.includes("synthetic-private"), false);
      return true;
    });
    assert.deepEqual(requests.map(request => request.op), ["ping"], "Readiness failure must not retry or dispatch work.");
  }, failedPing(reply));
}
for (const handshake of [
  { pid: process.pid + 1 }, { hwnd: 43 }, { creationTime: "134000000000000001" },
  { bridgeProtocol: 2 }, { guiThread: false }, { pid: undefined },
]) {
  await withPeer(() => assert.fail("An unbound peer must not dispatch application work."), async (binding, requests) => {
    await assert.rejects(QtNativeClient.connect(binding), nativeError("native-peer"));
    assert.deepEqual(requests.map(request => request.op), ["ping"]);
  }, handshake);
}

function byteStream(socket) {
  const stream = new Duplex({
    read() { socket.resume(); },
    write(chunk, encoding, callback) { socket.write(chunk, encoding, callback); },
    destroy(error, callback) { socket.destroy(); callback(error); },
  });
  socket.on("data", chunk => { if (!stream.push(chunk)) socket.pause(); });
  socket.on("end", () => stream.push(null));
  socket.on("error", error => stream.destroy(error));
  return stream;
}

for (const reply of pingFailures.slice(0, 2)) {
  await withPeer(() => assert.fail("A rejected stream handshake must not dispatch work."), async (binding, requests) => {
    const socket = createConnection(binding.pipe); await once(socket, "connect");
    const stream = byteStream(socket);
    await assert.rejects(QtNativeClient.connectStream(binding, stream), error =>
      nativeError(reply.expectedKind)(error) && error.outcomeUnknown === reply.expectedUnknown);
    assert.equal(stream.destroyed, true);
    assert.equal(socket.destroyed, true);
    assert.deepEqual(requests.map(request => request.op), ["ping"]);
  }, failedPing(reply));
}

await withPeer((socket, request) => {
  assert.equal(request.op, "objects");
  socket.write(frame({ ok: true, id: request.id, value: "fresh binary stream" }));
}, async binding => {
  const socket = createConnection(binding.pipe); await once(socket, "connect");
  const stream = byteStream(socket);
  const client = await QtNativeClient.connectStream(binding, stream);
  assert.equal((await client.request("objects")).result.value, "fresh binary stream");
  client.close(); assert.equal(stream.destroyed, true); assert.equal(socket.destroyed, true);
});

await withPeer(socket => socket.end(), async (binding, requests) => {
  const socket = createConnection(binding.pipe); await once(socket, "connect");
  const stream = byteStream(socket), client = await QtNativeClient.connectStream(binding, stream);
  await assert.rejects(client.request("table_set_cell", { value: "123,45" }),
    error => nativeError("native-connection")(error) && error.outcomeUnknown);
  await assert.rejects(client.request("table_set_cell"), nativeError("native-connection"));
  assert.equal(requests.filter(request => request.op === "table_set_cell").length, 1);
  assert.equal(stream.destroyed, true);
});

await withPeer(() => {}, async binding => {
  const socket = createConnection(binding.pipe); await once(socket, "connect");
  const stream = byteStream(socket);
  await assert.rejects(QtNativeClient.connectStream(binding, stream), nativeError("native-peer"));
  assert.equal(stream.destroyed, true);
}, { hwnd: 43 });

await withPeer(() => {}, async binding => {
  const stream = new Duplex({ objectMode: true, read() {}, write(_chunk, _encoding, callback) { callback(); } });
  await assert.rejects(QtNativeClient.connectStream(binding, stream), nativeError("native-stream"));
  assert.equal(stream.destroyed, true);
});

await withPeer((socket, request) => socket.write(frame({ ok: true, id: request.id + 100 })), async binding => {
  const client = await QtNativeClient.connect(binding);
  await assert.rejects(client.request("objects"), nativeError("native-protocol"));
  await assert.rejects(client.request("objects"), nativeError("native-protocol"));
});

await withPeer(socket => {
  const header = Buffer.alloc(4); header.writeUInt32LE(16 * 1024 * 1024 + 1); socket.write(header);
}, async binding => {
  const client = await QtNativeClient.connect(binding);
  await assert.rejects(client.request("objects"), nativeError("native-protocol"));
});

await withPeer((socket, request) => {
  const body = Buffer.concat([Buffer.from(`{"ok":true,"id":${request.id},"value":"`), Buffer.from([0xff]), Buffer.from('"}')]);
  const header = Buffer.alloc(4); header.writeUInt32LE(body.length); socket.write(Buffer.concat([header, body]));
}, async binding => {
  const client = await QtNativeClient.connect(binding);
  await assert.rejects(client.request("objects"), nativeError("native-protocol"));
});

await withPeer(() => {}, async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  await assert.rejects(client.request("table_set_cell", { value: "123,45" }, 25), error => nativeError("native-timeout")(error) && error.outcomeUnknown);
  await assert.rejects(client.request("table_set_cell"), nativeError("native-timeout"));
  assert.equal(requests.filter(request => request.op === "table_set_cell").length, 1, "A timed-out write must not be replayed.");
});

await withPeer(() => {}, async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  const signal = new AbortController();
  const response = client.request("table_set_cell", { value: "123,45" }, 1000, signal.signal);
  signal.abort();
  await assert.rejects(response, error => nativeError("aborted")(error) && error.outcomeUnknown);
  assert(requests.length <= 2);
});

const fixture = mkdtempSync(join(tmpdir(), "sse-qt-values-"));
try {
  const config = {
    host: "127.0.0.1", port: 1, configPath: join(fixture, "config.json"),
    caseDir: join(fixture, "cases"), workspaceDir: join(fixture, "workspace"), resultDir: join(fixture, "results"),
  };
  for (const reply of pingFailures.slice(0, 2)) {
    await withPeer(() => assert.fail("A rejected handshake must not dispatch native reads."), async (binding, requests) => {
      let startups = 0, workerCalls = 0;
      const execute = createApiExecutor(config, async () => { workerCalls++; assert.fail("No UIA fallback after a failed native ping."); }, {
        qtNativeClientFor: async () => { startups++; return QtNativeClient.connect(binding); },
      });
      const result = await execute("get_value", { aid: "Connection.Text", hwnd: binding.hwnd }, 1000);
      assert.equal(result.ok, false); assert.equal(result.backend, "qt");
      assert.equal(result.kind, reply.expectedKind); assert.equal(result.outcomeUnknown, reply.expectedUnknown);
      assert.equal(result.error.includes("synthetic-private"), false);
      assert.equal(startups, 1); assert.equal(workerCalls, 0);
      assert.deepEqual(requests.map(request => request.op), ["ping"]);
    }, failedPing(reply));
  }
  const node = (id, name, value, extra = {}) => ({
    id, parentId: 100, class: "QLineEdit", kind: "lineEdit", name, value, visible: true, enabled: true, readOnly: false, ...extra,
  });
  let objects = [
    node(1, "/.Connection.Caption", "Anschluss", { kind: "label", class: "QLabel" }),
    node(2, "/.Connection.Text", "Büro – проверка"),
    node(3, "/.Password.Text", "", { parentId: 101, sensitive: true }),
    node(4, "/.Other.Text", "Secondary", { parentId: 102 }),
    node(5, "/.Hidden.Text", "Hidden", { parentId: 103, visible: false }),
  ];
  let windowState = { controllerBound: true, windowEnabled: true, modalBlocked: false };
  await withPeer((socket, request) => {
    assert.equal(request.op, "objects");
    assert.equal(request.projection, "values");
    assert.equal(request.visibleOnly, true);
    socket.write(frame({ ok: true, id: request.id, complete: true, objects, projection: "values", visibleOnly: true, ...windowState }));
  }, async (binding, requests) => {
    const client = await QtNativeClient.connect(binding);
    let workerCalls = 0;
    const worker = async () => { workerCalls += 1; assert.fail("A bound native read must not fall back to UIA."); };
    const execute = createApiExecutor(config, worker, { qtNativeClient: client });
    const server = createSseApiServer({ execute });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const read = async args => (await callApiOperationEnvelope("get_value", args, 5000, { baseUrl })).result;
    try {
      const byFullId = await read({ aid: "Window/Dialog/.Connection.Text", hwnd: binding.hwnd });
      assert.equal(byFullId.ok, true);
      assert.equal(byFullId.value, "Büro – проверка");
      assert.equal(byFullId.backend, "qt");
      assert.equal(byFullId.readOnly, false);
      const bySuffix = await read({ aid: "Connection.Text", type: "Edit" });
      assert.equal(bySuffix.value, byFullId.value);
      const byRuntimeId = await read({ rid: byFullId.node.rid });
      assert.equal(byRuntimeId.value, byFullId.value);
      const explicitObject = await read({ selectorNamespace: "qt-object", aid: "/.Connection.Text", rid: byFullId.node.rid });
      assert.equal(explicitObject.value, byFullId.value);
      assert.equal(explicitObject.node.aid, "/.Connection.Text", "QObject objectName is retained without inventing a UIA parent path.");
      assert.equal((await read({ selectorNamespace: "qt-object", aid: "Connection.Text" })).kind, "not-found");
      assert.equal((await read({ selectorNamespace: "qt-object", aid: "WrongParent/.Connection.Text" })).kind, "not-found");
      const beforeExplicitUia = requests.length;
      let explicitUiaCalls = 0;
      const explicitUia = createApiExecutor(config, async (operation, args) => {
        explicitUiaCalls++;
        assert.equal(operation, "get_value"); assert.equal(args.selectorNamespace, "uia");
        return { ok: true, value: "UIA value", readOnly: false };
      }, { qtNativeClient: client });
      assert.equal((await explicitUia("get_value", { selectorNamespace: "uia", aid: "Connection.Text" })).value, "UIA value");
      assert.equal(explicitUiaCalls, 1);
      assert.equal(requests.length, beforeExplicitUia, "Explicit UIA routing must not dispatch any native request.");
      const byLabel = await read({ name: "schluss", contains: true });
      assert.equal(byLabel.value, byFullId.value);
      assert.equal(byLabel.aufgeloestUeber, "beschriftung");
      objects[1].value = "Changed after the first read";
      assert.equal((await read({ aid: "Connection.Text" })).value, objects[1].value, "A subsequent read must not return a cached value.");
      assert.equal((await read({ aid: ".Text" })).kind, "ambiguous");
      assert.equal((await read({ aid: "Connection.Text", type: "ComboBox" })).kind, "not-found");
      assert.equal((await read({ aid: "Connection.Text", rid: byFullId.node.rid + "0" })).kind, "not-found");
      assert.equal((await read({ aid: "Hidden.Text" })).kind, "not-found");
      assert.equal((await read({ aid: "Password.Text" })).kind, "no-readable-value");
      assert.equal((await read({ aid: "Connection.Caption" })).kind, "no-readable-value");
      const requestsBeforeRejection = requests.length;
      assert.equal((await read({ aid: "Connection.Text", hwnd: binding.hwnd + 1 })).kind, "stale-window");
      await assert.rejects(read({}), error => error.kind === "bad-args");
      assert.equal((await execute("get_value", { aid: "Connection.Text", unexpected: true }, 5000)).kind, "bad-args");
      for (const args of [
        { selectorNamespace: "uia", rid: byFullId.node.rid },
        { selectorNamespace: "qt-object", rid: "42.123.4.-2147483647" },
        { selectorNamespace: "qt-object", name: "Anschluss" },
      ]) assert.equal((await execute("get_value", args, 5000)).kind, "bad-args");
      const experimental = createApiExecutor({ ...config, profileId: "2024" }, worker, { qtNativeClient: client });
      assert.equal((await experimental("get_value", { aid: "Connection.Text" }, 5000)).kind, "profile-unverified");
      assert.equal(requests.length, requestsBeforeRejection, "Rejected selectors and profile gates must not call the native bridge.");
      objects.push(node(6, "/.Connection.Second", "Second sibling"));
      assert.equal((await read({ name: "Anschluss" })).kind, "ambiguous");
      objects = objects.filter(item => item.id !== 2);
      assert.equal((await read({ rid: byFullId.node.rid })).kind, "not-found", "A destroyed native object must not resolve from a prior tree.");
      windowState.modalBlocked = true;
      assert.equal((await read({ aid: "Other.Text" })).kind, "window-obstructed");
      windowState.modalBlocked = false;
      windowState.windowEnabled = false;
      assert.equal((await read({ aid: "Other.Text" })).kind, "window-obstructed");
      windowState.windowEnabled = true;
      windowState.controllerBound = false;
      assert.equal((await read({ aid: "Other.Text" })).kind, "native-contract");
      assert.equal(workerCalls, 0);
    } finally {
      client.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
  const snapshotNode = {
    i: 0, p: -1, d: 0, type: "Edit", name: "Synthetic value", aid: "window.field", rid: "42.123.4.-2147483647",
    x: 10, y: 20, w: 80, h: 25, on: true, val: "Fresh", ro: false, checked: null, selected: null, scroll: null,
  };
  let snapshotNodes = [snapshotNode], snapshotStats = { n: 1, err: 0, cyc: 0, cycleRid: "", cycleName: "",
    truncated: false, depthLimited: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 };
  await withPeer((socket, request) => {
    assert.equal(request.op, "accessibility_snapshot");
    socket.write(frame({ ok: true, id: request.id, controllerBound: true, scope: "qt-accessibility-content",
      hwnd: 42, windowRect: { x: 0, y: 0, w: 1000, h: 500 }, exactMatches: {},
      windowEnabled: true, modalBlocked: false, nodes: snapshotNodes, stats: snapshotStats }));
  }, async binding => {
    const client = await QtNativeClient.connect(binding);
    const execute = createApiExecutor(config, async () => { assert.fail("Native snapshot invoked the worker."); }, { qtNativeClient: client });
    try {
      const read = (operation, args = {}) => execute(operation, args, 5000);
      const full = await read("snapshot"); assert.equal(full.ok, true, JSON.stringify(full));
      assert.deepEqual(full.nodes, [snapshotNode]); assert.equal(full.canaryMs, null);
      assert.equal((await read("get_value", { rid: snapshotNode.rid })).value, "Fresh");
      snapshotNodes = [{ ...snapshotNode, val: "Changed" }];
      assert.equal((await read("get_value", { rid: snapshotNode.rid })).value, "Changed");
      snapshotNodes = [{ ...snapshotNode, p: 0 }];
      assert.equal((await read("snapshot")).kind, "native-contract");
      snapshotNodes = [snapshotNode, { ...snapshotNode, i: 1 }]; snapshotStats = { ...snapshotStats, n: 2 };
      assert.equal((await read("snapshot")).kind, "native-contract", "Duplicate runtime IDs must fail closed.");
      snapshotNodes = [snapshotNode]; snapshotStats = { ...snapshotStats, n: 1, truncated: true };
      assert.equal((await read("get_value", { rid: snapshotNode.rid })).kind, "native-incomplete");
      assert.equal((await read("snapshot", { toolWindow: "__proto__" })).kind, "bad-args");
    } finally { client.close(); }
  });
  const cell = (display, checkState = null) => ({ display, edit: display, checkState, flags: checkState === null ? 35 : 63 });
  const record = (label, amount, check) => [cell(""), cell(label), cell(amount), cell(null, check)];
  const completeTable = {
    ok: true, controllerBound: true, windowEnabled: true, modalBlocked: false,
    rows: 5, readRows: 5, columns: 4, headers: ["Nr.", "Text", "Betrag", "Flag"],
    values: [record("Duplicate", "1,00", 2), record("Duplicate", "1,00", 2), record("Hidden", "3,00", 0),
      record("Third", "2,00", 1), record("", "0,00", 0)],
    rowFingerprints: Array.from({ length: 5 }, (_, index) => String(index).repeat(64)),
    hiddenColumns: [0], hiddenRows: [2], complete: true, canFetchMore: false, tableCount: 1,
    table: { id: 9, name: "/.Synthetic.Table", class: "DialogUITable", visible: true },
    summary: "4,00", binding: { sumLabel: "Summe", sumOccurrence: 1, coordinateSpace: "qt-root" },
    summaries: [{ label: "Summe", vorkommen: 1, wert: "4,00" }],
  };
  let tableReply = structuredClone(completeTable);
  tableReply.values[0][0].flags = 33;
  tableReply.values[0][2].flags = 34;
  tableReply.values[1][1].flags = 1;
  tableReply.values[1][2].flags = 32;
  await withPeer((socket, request) => {
    assert.equal(request.op, "table_snapshot");
    assert.equal(request.noKeys, undefined, "Native table reads must not dispatch physical-input options.");
    assert.equal(request.withCursorFocusBinding, undefined,
      "Ordinary public model reads must not request cursor binding or accessibility geometry.");
    socket.write(frame({ ...tableReply, id: request.id }));
  }, async (binding, requests) => {
    const client = await QtNativeClient.connect(binding);
    const workerReads = [];
    const execute = createApiExecutor(config, async (operation, args) => {
      assert.equal(operation, "table_read"); assert.equal(args.noKeys, false, "Native failure must not fall back to UIA.");
      workerReads.push(args);
      assert.equal(args.__tableCursorPlan.phase, "prebind");
          return { ok: false, kind: "synthetic-cursor-prebind-stop", error: "Synthetic prebind stopped before any input." };
    }, { qtNativeClient: client });
    const server = createSseApiServer({ execute });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const read = async args => (await callApiOperationEnvelope("table_read", args, 5000, { baseUrl })).result;
    try {
      assert.equal((await executeQtNativeTableRead(client, { hwnd: binding.hwnd,
        withCursorFocusBinding: true })).ok, true,
      "An unrecognized caller option must not promote a public passive read into a private cursor read.");
      const result = await read({ noKeys: true, sumLabel: "Summe", sumOccurrence: 1 });
      assert.equal(result.ok, true); assert.equal(result.vollstaendig, true); assert.equal(result.physicalInputUsed, false);
      assert.equal(result.anzahl, 3); assert.equal(result.summe, "4,00");
      assert.deepEqual(result.kopf, ["Text", "Betrag", "Flag"]);
      assert.deepEqual(result.zeilen, [["Duplicate", "1,00", ""], ["Duplicate", "1,00", ""], ["Third", "2,00", ""]]);
      assert.deepEqual(result.rowDetails.map(row => row.modelRowIndex), [0, 1, 3]);
      assert.deepEqual(result.nativeTable.visibleColumns, [1, 2, 3]);
      assert.deepEqual(result.rowDetails.map(row => row.modelCellFlags), [[35, 34, 63], [1, 32, 63], [35, 35, 63]],
        "Flags must follow the filtered rows and visible native model columns exactly.");
      assert.equal(result.rowDetails[0].rowFingerprint, tableReply.rowFingerprints[0]);
      tableReply.hiddenColumns = [];
      const withNumber = await read({ noKeys: true });
      assert.deepEqual(withNumber.nativeTable.visibleColumns, [0, 1, 2, 3]);
      assert.deepEqual(withNumber.rowDetails[0].modelCellFlags, [33, 35, 34, 63]);
      assert.equal(withNumber.zeilen[0][0], "", "Expose model flags without inventing a displayed row number.");
      assert.equal(withNumber.physicalInputUsed, false);
      tableReply.hiddenColumns = [0];
      assert.deepEqual(result.rowDetails[0].typedValues, ["Duplicate", "1,00", true]);
      assert.deepEqual(result.rowDetails[2].checkboxStates, [null, null, "Indeterminate"]);
      assert.equal(result.rowDetails[2].typedValues[2], null);
      assert(result.rowDetails.every(row => row.semanticsComplete));
      const beforeCursorRead = requests.length;
      const cursorRead = await read({ noKeys: false, hwnd: binding.hwnd, maxRows: 80, sumLabel: "Summe", sumOccurrence: 2 });
      assert.equal(cursorRead.kind, "synthetic-cursor-prebind-stop");
      assert.equal(requests.length, beforeCursorRead, "Explicit cursor route must not dispatch a native table_snapshot.");
      assert.equal(workerReads.length, 1);
      assert.equal(workerReads[0].hwnd, binding.hwnd); assert.equal(workerReads[0].maxRows, 80);
      assert.equal(workerReads[0].sumLabel, "Summe"); assert.equal(workerReads[0].sumOccurrence, 2);
      const beforeRejected = requests.length;
      assert.equal((await read({ hwnd: binding.hwnd + 1 })).kind, "stale-window");
      assert.equal(requests.length, beforeRejected);
      tableReply.readRows = 3; tableReply.values = tableReply.values.slice(0, 3);
      tableReply.rowFingerprints = tableReply.rowFingerprints.slice(0, 3); tableReply.complete = false;
      const partial = await read({ maxRows: 2 });
      assert.equal(partial.anzahl, 2); assert.equal(partial.vollstaendig, false);
      assert.equal(partial.limitReached, true); assert.equal(partial.stopKind, "max-rows");
      assert.deepEqual(partial.rowDetails.map(row => row.modelCellFlags), [[35, 34, 63], [1, 32, 63]]);
      tableReply.complete = true;
      assert.equal((await read({ maxRows: 2 })).kind, "native-contract", "Partial model data must not claim completeness.");
      tableReply = structuredClone(completeTable); tableReply.hiddenColumns = [4];
      assert.equal((await read({})).kind, "native-contract");
      for (const invalidFlags of [-1, 1.5, "33"]) {
        tableReply = structuredClone(completeTable); tableReply.values[0][0].flags = invalidFlags;
        assert.equal((await read({})).kind, "native-contract", "Unknown or malformed native flags must fail closed.");
      }
      tableReply = structuredClone(completeTable); tableReply.values[0][3].checkState = 7;
      const uncertain = await read({});
      assert.equal(uncertain.rowDetails[0].semanticsComplete, false);
      assert.equal(uncertain.rowDetails[0].cellTypes[2], "unknown");
      tableReply = structuredClone(completeTable); tableReply.modalBlocked = true;
      assert.equal((await read({})).kind, "window-obstructed");
      tableReply = { ok: false, code: "busy", error: "Controller occupied", mutationAttempted: false };
      assert.equal((await read({})).kind, "busy");
    } finally {
      client.close(); await new Promise(resolve => server.close(resolve));
    }
  });
} finally {
  rmSync(fixture, { recursive: true, force: true });
}

await withPeer(async (socket, request) => {
  socket.write(frame(request.op === "mutation_ack"
    ? { ok: true, id: request.id, acknowledged: true, receipt: request.receipt }
    : { ok: false, id: request.id, code: "WRITE_READBACK_MISMATCH", after: "observed", mutationAttempted: true, mutationReceipt: "7" }));
}, async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  try {
    const response = await client.requestAcknowledged("table_set_cell", { value: "requested" });
    assert.equal(response.result.ok, false, "Receipt acceptance must not change the application result.");
    assert.equal(response.result.after, "observed"); assert.equal(response.receiptAcknowledged, true);
    assert(response.durationMs >= response.mutationAckMs);
    assert.deepEqual(requests.slice(1).map(request => request.op), ["table_set_cell", "mutation_ack"]);
    assert.equal(requests.at(-1).receipt, "7");
  } finally { client.close(); }
});

for (const reply of [
  { mutationAttempted: true }, { mutationAttempted: true, mutationReceipt: "0" },
  { mutationAttempted: true, mutationReceipt: 1 }, { mutationAttempted: true, mutationReceipt: "18446744073709551616" },
  { mutationAttempted: false, mutationReceipt: "2" }, { mutationReceipt: "2" },
  { mutationAttempted: true, mutationReceipt: "2", outcomeUnknown: true },
  { mutationAttempted: true, mutationReceipt: "2", outcomeUnknown: "false" },
  { mutationAttempted: false, outcomeUnknown: true },
]) {
  await withPeer((socket, request) => socket.write(frame({ ok: true, id: request.id, ...reply })), async (binding, requests) => {
    const client = await QtNativeClient.connect(binding);
    await assert.rejects(client.requestAcknowledged("table_set_cell"), error =>
      error instanceof QtNativeAcknowledgmentError && error.outcomeUnknown && error.kind === "native-mutation-receipt");
    await assert.rejects(client.request("table_set_cell"), nativeError("native-mutation-receipt"));
    assert.equal(requests.length, 2, "Malformed receipts must not be acknowledged or trigger a new mutation.");
  });
}

await withPeer((socket, request) => socket.write(frame({ ok: false, id: request.id, mutationAttempted: request.op === "table_set_cell",
  ...(request.op === "table_set_cell" ? { outcomeUnknown: true, code: "GUI_OPERATION_TIMEOUT" } : { code: "busy" }) })), async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  try {
    const unknown = await client.requestAcknowledged("table_set_cell");
    assert.equal(unknown.result.outcomeUnknown, true); assert.equal(unknown.receiptAcknowledged, false);
    const denied = await client.requestAcknowledged("objects");
    assert.equal(denied.result.mutationAttempted, false); assert.equal(denied.receiptAcknowledged, false);
    assert.equal(requests.filter(request => request.op === "mutation_ack").length, 0);
  } finally { client.close(); }
});

let ackEntered, finishAck;
const acknowledgmentStarted = new Promise(resolve => { ackEntered = resolve; });
const acknowledgmentAllowed = new Promise(resolve => { finishAck = resolve; });
await withPeer(async (socket, request) => {
  if (request.op === "mutation_ack") {
    ackEntered(); await acknowledgmentAllowed;
    socket.write(frame({ ok: true, id: request.id, acknowledged: true, receipt: request.receipt }));
  } else socket.write(frame({ ok: true, id: request.id, mutationAttempted: true, mutationReceipt: "8" }));
}, async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  try {
    const mutation = client.requestAcknowledged("table_set_cell"); await acknowledgmentStarted;
    await assert.rejects(client.request("objects"), nativeError("native-transaction-busy"));
    await assert.rejects(client.requestAcknowledged("table_set_cell"), nativeError("native-transaction-busy"));
    finishAck(); assert.equal((await mutation).receiptAcknowledged, true);
    assert.equal(requests.length, 3);
  } finally { finishAck(); client.close(); }
});

await testNativeAcknowledgmentDeadline();

await withPeer((socket, request) => socket.write(frame(request.op === "mutation_ack"
  ? { ok: true, id: request.id, acknowledged: true, receipt: "different" }
  : { ok: true, id: request.id, mutationAttempted: true, mutationReceipt: "10", after: "changed" })), async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  await assert.rejects(client.requestAcknowledged("table_set_cell"), error =>
    error instanceof QtNativeAcknowledgmentError && error.mutationResult.after === "changed" && error.outcomeUnknown);
  assert.equal(requests.filter(request => request.op === "table_set_cell").length, 1);
});

const cancelAcknowledgment = new AbortController();
await withPeer((socket, request) => {
  if (request.op === "mutation_ack") cancelAcknowledgment.abort();
  else socket.write(frame({ ok: true, id: request.id, mutationAttempted: true, mutationReceipt: "11", after: "committed-before-cancellation" }));
}, async (binding, requests) => {
  const client = await QtNativeClient.connect(binding);
  await assert.rejects(client.requestAcknowledged("table_set_cell", {}, 5000, cancelAcknowledgment.signal), error =>
    error instanceof QtNativeAcknowledgmentError && error.kind === "aborted" && error.outcomeUnknown
      && error.mutationResult.after === "committed-before-cancellation");
  await assert.rejects(client.requestAcknowledged("table_set_cell"), nativeError("aborted"));
  assert.deepEqual(requests.slice(1).map(request => request.op), ["table_set_cell", "mutation_ack"]);
});

async function withMockBroker(replyAtPing, action, bootstrapFailure) {
  const childProcess = createRequire(import.meta.url)("node:child_process");
  const originalSpawn = childProcess.spawn;
  const state = { spawns: 0, kills: 0, requests: [], exited: false };
  const ownerCreationTime = "134000000000000002";
  childProcess.spawn = (_file, args, options) => {
    state.spawns++;
    assert.deepEqual(args, ["--broker"]);
    assert.equal(options.windowsHide, true);
    const child = new EventEmitter();
    child.pid = 4242;
    child.stdout = new PassThrough(); child.stderr = new PassThrough();
    state.readinessListeners = () => child.stdout.listenerCount("readable");
    let input = Buffer.alloc(0), bootstrap, pings = 0, exitQueued = false;
    child.stdin = new Writable({ write(chunk, _encoding, callback) {
      input = Buffer.concat([input, chunk]);
      while (input.length >= 4 && input.length >= input.readUInt32LE(0) + 4) {
        const length = input.readUInt32LE(0), request = JSON.parse(input.subarray(4, 4 + length));
        input = input.subarray(4 + length); state.requests.push(request);
        if (request.mode === "attach") {
          bootstrap = request;
          if (bootstrapFailure === "throw") throw new Error("SYNTH42");
          if (bootstrapFailure === "callback") { callback(new Error("SYNTH42")); return; }
          const terminate = {
            "stdout-end": () => child.stdout.end(), "stdout-close": () => child.stdout.destroy(),
            "stdin-end": () => child.stdin.end(), "stdin-close": () => child.stdin.destroy(),
          }[bootstrapFailure];
          if (terminate) { callback(); queueMicrotask(terminate); return; }
          queueMicrotask(() => {
            child.stdout.write(JSON.stringify({
              ok: true, pipePeerVerified: true, binaryIdentityVerified: true, bindingDiscovered: true, bridgeImageVerified: true,
              controllerPid: process.pid, brokerPid: child.pid, ownerPid: child.pid, pid: request.pid, hwnd: request.hwnd,
              ownerCreationTime, creationTime: "134000000000000000", image: request.expectedImage,
              profile: request.expectedProfile, bridgeBuildIdentity: "a".repeat(64),
            }) + "\n");
            if (state.failAfterReadiness) {
              child.stdout.emit("readable");
              state.emitStderrError(); state.emitStderrError();
            }
            if (state.afterReadiness) { child.stdout.emit("readable"); state.afterReadiness(); }
          });
        } else {
          assert.equal(request.op, "ping", "A rejected startup may only attempt its two required readiness pings.");
          assert.equal(request.nonce, bootstrap.nonce);
          const ping = ++pings;
          queueMicrotask(() => {
            if (state.failBeforePing === ping) { state.emitStderrError(); return; }
            child.stdout.write(frame({
              ok: true, id: request.id, pid: bootstrap.pid, hwnd: bootstrap.hwnd, creationTime: "134000000000000000",
              bridgeProtocol: 1, guiThread: true, ownerPid: child.pid, ownerCreationTime, ...replyAtPing(ping),
            }));
            if (state.failAfterPing === ping) state.emitStderrError();
            state.afterPing?.(ping);
          });
        }
      }
      callback();
    } });
    state.emitProcessError = () => child.emit("error", Error("Synthetic broker error without process exit"));
    state.emitStderrError = () => child.stderr.emit("error", Error("SYNTH42"));
    state.emitProcessExit = () => { exitQueued = true; state.exited = true; child.emit("exit", 0, null); };
    state.endInput = () => child.stdin.end();
    state.destroyOutput = () => child.stdout.destroy();
    state.pauseOutput = () => child.stdout.pause();
    state.observeTerminal = (channel, event) => child[channel].once(event, () => { state.terminalObserved = true; });
    state.readinessTerminalObservers = () => [child.stdin.listenerCount("finish"), child.stdin.listenerCount("close"),
      child.stdout.listenerCount("end"), child.stdout.listenerCount("close")];
    child.kill = () => {
      state.kills++;
      if (!exitQueued) { exitQueued = true; queueMicrotask(() => { state.exited = true; child.emit("exit", 0, null); }); }
      return true;
    };
    return child;
  };
  syncBuiltinESMExports();
  try {
    const session = () => startQtNativeBroker({
      package: { loaderPath: "synthetic-loader", bridgePath: process.execPath,
        manifest: { buildIdentity: "a".repeat(64), profile: { taxYear: 2025, engineFileMajor: 31 } } },
      target: { pid: process.pid, hwnd: 42, creationTime: "134000000000000000" },
      expectedImage: process.execPath, timeoutMs: 1000, signal: state.signal,
    });
    await action(session, state);
  } finally {
    childProcess.spawn = originalSpawn; syncBuiltinESMExports();
    assert.equal(childProcess.spawn, originalSpawn);
  }
}

let brokerRejections = 0;
for (const rejectedPing of [1, 2]) {
  for (const reply of pingFailures.slice(0, 2)) {
    await withMockBroker(ping => ping === rejectedPing ? failedPing(reply) : {}, async (start, state) => {
      await assert.rejects(start(), error => {
        assert(nativeError(reply.expectedKind)(error)); assert.equal(error.outcomeUnknown, reply.expectedUnknown);
        assert.equal(error.message.includes("synthetic-private"), false);
        return true;
      });
      assert.equal(state.spawns, 1, "A negative ping must not bootstrap another broker.");
      assert.deepEqual(state.requests.map(request => request.op ?? request.mode), ["attach", ...Array(rejectedPing).fill("ping")]);
      assert.equal(state.exited, true); assert(state.kills >= 1, "Rejected broker must be disposed without dispatching work.");
      brokerRejections++;
    });
  }
}
await withMockBroker(ping => ping === 2 ? { ownerPid: 4243 } : {}, async (start, state) => {
  await assert.rejects(start(), error => nativeError("native-peer")(error) && error.outcomeUnknown === false);
  assert.equal(state.spawns, 1); assert.equal(state.exited, true);
});
await withMockBroker(ping => ping === 2 ? { ownerCreationTime: "134000000000000003" } : {}, async (start, state) => {
  await assert.rejects(start(), error => nativeError("native-peer")(error) && error.outcomeUnknown === false);
  assert.equal(state.spawns, 1); assert.equal(state.exited, true);
});
await withMockBroker(ping => ping === 2 ? { ok: false, code: "GUI_OPERATION_TIMEOUT", outcomeUnknown: true } : {}, async (start, state) => {
  await assert.rejects(start(), error => nativeError("GUI_OPERATION_TIMEOUT")(error) && error.outcomeUnknown);
  assert.equal(state.spawns, 1); assert.equal(state.exited, true);
  assert.equal(state.requests.length, 3, "Matching owner fields cannot validate a negative ping.");
  brokerRejections++;
});
await withMockBroker(() => ({}), async (start, state) => {
  const session = await start();
  assert.equal(session.brokerPid, 4242); assert.equal(state.spawns, 1);
  assert.equal(state.requests.length, 3); assert.equal(state.kills, 0);
  assert.equal(session.processExited, false);
  await session.close(); assert.equal(state.exited, true);
  assert.equal(session.processExited, true);
});
await withMockBroker(() => ({}), async (start, state) => {
  const session = await start();
  state.emitProcessError(); await session.exited;
  assert.equal(state.exited, false, "The synthetic process remains alive after its error event.");
  assert.equal(state.kills, 0);
  assert.equal(session.processExited, false, "An error-fulfilled cleanup Promise must never count as an exit proof.");
  assert.equal(state.spawns, 1); assert.equal(state.requests.length, 3);
  await session.close();
  assert.equal(session.processExited, true, "The later actual exit must still publish authoritative exit evidence.");
});

for (const bootstrapFailure of ["throw", "callback"]) {
  const unhandled = [], rejected = reason => unhandled.push(reason);
  process.on("unhandledRejection", rejected);
  try {
    await withMockBroker(() => assert.fail("Failed bootstrap must not dispatch a readiness ping."), async (start, state) => {
      await assert.rejects(start(), error => {
        assert(nativeError("native-startup")(error)); assert.equal(error.outcomeUnknown, true);
        assert.equal(error.message.includes("SYNTH42"), false);
        return true;
      });
      assert.equal(state.spawns, 1); assert.equal(state.exited, true);
      assert.equal(state.readinessListeners(), 0, "Bootstrap failure must release the readiness observer.");
      assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach"]);
      await nextTurn();
      assert.equal(unhandled.length, 0, "A failed send must not abandon a rejected readiness Promise.");
    }, bootstrapFailure);
  } finally { process.off("unhandledRejection", rejected); }
}

for (const channel of ["stdout", "stderr"]) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./qt-native-bootstrap-stream-fixture.mjs", import.meta.url)), channel], {
    encoding: "utf8", windowsHide: true, timeout: 5000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, channel, spawns: 1, verifiedExit: true });
}

for (const [channel, action, event] of [["stdout", "end", "end"], ["stdout", "close", "close"],
  ["stdin", "end", "finish"], ["stdin", "close", "close"]]) {
  await withMockBroker(() => assert.fail("A terminated bootstrap must not dispatch readiness pings."), async (start, state) => {
    const cancel = new AbortController(); state.signal = cancel.signal;
    let settled = false, failure;
    const startup = start().then(async session => { settled = true; await session.close(); }, error => { failure = error; settled = true; });
    state.observeTerminal(channel, event);
    await nextTurn();
    const settledAfterTerminal = settled, exitedAfterTerminal = state.exited;
    cancel.abort(); await startup;
    assert.equal(state.terminalObserved, true, "The test must deliver the real terminal stream event.");
    assert.equal(settledAfterTerminal, true, `Bootstrap ${channel} ${event} must settle before waiting for its deadline.`);
    assert.equal(exitedAfterTerminal, true, "A terminal startup must dispose its owned broker and observe its actual exit.");
    assert(nativeError("native-startup")(failure)); assert.equal(failure.outcomeUnknown, true);
    assert.equal(state.readinessListeners(), 0); assert.equal(state.spawns, 1);
    assert.deepEqual(state.readinessTerminalObservers(), [0, 0, 0, 0], "Readiness must release its terminal stream observers.");
    assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach"]);
  }, `${channel}-${action}`);
}

await withMockBroker(() => ({}), async (start, state) => {
  state.afterReadiness = () => state.pauseOutput();
  const session = await start();
  assert.equal(session.processExited, false, "A paused readable stream is not a terminal transport.");
  assert.equal(state.spawns, 1); assert.equal(state.requests.length, 3);
  await session.close(); assert.equal(state.exited, true);
});

await withMockBroker(() => ({}), async (start, state) => {
  const session = await start();
  try {
    assert.doesNotThrow(() => state.emitStderrError(), "A late diagnostic-channel error must not escape the API owner.");
    await session.exited;
    assert.equal(session.processExited, true); assert.equal(state.spawns, 1);
    await assert.rejects(session.client.request("objects"), error =>
      error instanceof QtNativeTransportError && !error.outcomeUnknown && !error.message.includes("SYNTH42"));
    assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach", "ping", "ping"]);
  } finally { await session.close(); }
});

for (const failAfterPing of [2, 1]) {
  await withMockBroker(() => ({}), async (start, state) => {
    state.failAfterPing = failAfterPing;
    await assert.rejects(start(), error => nativeError("native-startup")(error) && error.outcomeUnknown);
    assert.equal(state.exited, true); assert.equal(state.spawns, 1);
    assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach", ...Array(failAfterPing).fill("ping")],
      "A known startup I/O failure must not publish a dead client or submit another ping.");
  });
}

for (const stopAfterPing of [2, 1]) {
  for (const stop of ["exit", "input-end", "output-destroy", "abort"]) {
    await withMockBroker(() => ({}), async (start, state) => {
      const cancel = new AbortController(); state.signal = cancel.signal;
      const terminate = { exit: () => state.emitProcessExit(), "input-end": () => state.endInput(),
        "output-destroy": () => state.destroyOutput(), abort: () => cancel.abort() }[stop];
      state.afterPing = ping => { if (ping === stopAfterPing) terminate(); };
      await assert.rejects(start(), error => nativeError(stop === "abort" ? "aborted" : "native-startup")(error)
        && error.outcomeUnknown, `Observed ${stop} after readiness ping ${stopAfterPing} must reject startup.`);
      assert.equal(state.exited, true); assert.equal(state.spawns, 1);
      assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach", ...Array(stopAfterPing).fill("ping")],
        "An ended or cancelled startup must not return a dead client or submit another ping.");
    });
  }
}

await withMockBroker(() => assert.fail("No ping is allowed after an observed broker exit."), async (start, state) => {
  state.afterReadiness = () => state.emitProcessExit();
  await assert.rejects(start(), error => nativeError("native-startup")(error) && error.outcomeUnknown);
  assert.equal(state.exited, true); assert.equal(state.spawns, 1);
  assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach"]);
});

await withMockBroker(() => assert.fail("No ping is allowed after a readiness-channel failure."), async (start, state) => {
  state.failAfterReadiness = true;
  await assert.rejects(start(), error => nativeError("native-startup")(error) && error.outcomeUnknown);
  assert.equal(state.exited, true); assert.equal(state.spawns, 1);
  assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach"]);
});

await withMockBroker(() => ({}), async (start, state) => {
  const session = await start();
  try {
    state.failBeforePing = 3;
    await assert.rejects(session.client.request("ping"), error =>
      error instanceof QtNativeTransportError && error.outcomeUnknown && !error.message.includes("SYNTH42"));
    await session.exited;
    assert.equal(session.processExited, true); assert.equal(state.spawns, 1);
    assert.deepEqual(state.requests.map(request => request.mode ?? request.op), ["attach", "ping", "ping", "ping"]);
  } finally { await session.close(); }
});

console.log(`OK: native readiness failures preserved (${pingFailures.length + 2} client, 2 API, ${brokerRejections} broker cases), exact peer/owner checks and no replay.`);
console.log("OK: bound native reads and receipt transactions preserve results, share deadlines, reject interleaving and never replay mutations.");
