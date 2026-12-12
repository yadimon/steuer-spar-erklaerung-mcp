import assert from "node:assert/strict";

/** Exercise the real popup owner relationship inside the hidden synthetic Qt process. */
export async function exerciseCompletion(client, first) {
  const command = name => first.command(name);
  const state = async () => JSON.parse(await command("completion-state"));
  const write = async (expectedValue, value) => {
    const snapshot = (await client.request("accessibility_snapshot", {
      maxNodes: 5000, aidSuffixes: [".syntheticCompletion"], withValues: true,
    }, 5000)).result;
    assert.equal(snapshot.ok, true, JSON.stringify(snapshot));
    assert.equal(snapshot.publicFieldProtocol, 1);
    assert.equal(snapshot.stats.truncated, false);
    assert.equal(snapshot.nodes.length, 1);
    const [target] = snapshot.nodes;
    assert.equal(target.type, "Edit");
    assert.equal(target.val, expectedValue);
    const context = (await client.request("window_context", { fieldContext: true }, 5000)).result;
    assert.equal(context.boundMain, true, JSON.stringify(context));
    return client.requestAcknowledged("accessibility_action", {
      action: "replace-edit-text", expectedValue, value, requirePlainLineEdit: true,
      expectedRootHwnd: first.info.hwnd, expectedPid: first.info.pid, expectedWindowTitle: context.title,
      expectedCasePath: "synthetic.GewErfass2026", expectedPage: "Synthetic heading", expectedInputTick: null,
      aid: target.aid, rid: target.rid, expectedName: target.name,
    }, 5000);
  };
  assert.equal(await command("completion-open"), "completion-open");
  try {
    const completed = await write("", "Fixture");
    assert.equal(completed.result.ok, true, JSON.stringify(completed.result));
    assert.equal(completed.receiptAcknowledged, true);
    assert.equal(completed.result.completionHidden, true);
    assert.deepEqual(await state(), { commits: 1, activations: 0, shows: 1, popup: false, unrelated: false, value: "Fixture" });
    const blocked = await write("Fixture", "Unrelated");
    assert.equal(blocked.result.ok, false, JSON.stringify(blocked.result));
    assert.equal(blocked.result.code, "interference");
    assert.equal(blocked.result.mutationAttempted, true);
    assert.equal(blocked.receiptAcknowledged, true);
    assert.deepEqual(await state(), { commits: 1, activations: 0, shows: 1, popup: true, unrelated: true, value: "Unrelated" });
  } finally {
    assert.equal(await command("completion-close"), "completion-close");
  }
}
