import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { MAX_OPERATION_TIMEOUT_MS, SSE_API_OPERATIONS, SSE_API_VERSION } from "../dist/api-contract.js";
import { SSE_API_DISCOVERY } from "../dist/api-discovery.js";
import { SSE_OPENAPI_DOCUMENT } from "../dist/api-openapi.js";

assert.equal(SSE_OPENAPI_DOCUMENT.openapi, "3.1.0");
assert.equal(SSE_OPENAPI_DOCUMENT.jsonSchemaDialect, "http://json-schema.org/draft-07/schema#");
// Die API kennt keine Anmeldung. Ein Sicherheitsschema in der Beschreibung
// wuerde generierten Klienten ein Feld aufdraengen, das es nicht gibt.
assert.equal(SSE_OPENAPI_DOCUMENT.security, undefined);
assert.equal(SSE_OPENAPI_DOCUMENT.components.securitySchemes, undefined);
assert.equal(SSE_OPENAPI_DOCUMENT.info.description.includes("Origin"), true);
assert.equal(SSE_OPENAPI_DOCUMENT.info.description.includes("ELSTER"), true);
assert.equal(Object.keys(SSE_OPENAPI_DOCUMENT.paths).length, SSE_API_OPERATIONS.length + 4);
const shutdownPath = SSE_OPENAPI_DOCUMENT.paths["/v1/control/shutdown"].post;
assert.equal(shutdownPath.operationId, "shutdown_api");
assert.equal(shutdownPath.parameters[0].name, "x-sse-api-instance-id");
assert.equal(shutdownPath.parameters[0].required, true);
assert.equal(shutdownPath.requestBody.content["application/json"].schema, SSE_API_DISCOVERY.controls.shutdown.argumentSchema);
assert.equal(shutdownPath.responses["202"].content["application/json"].schema.properties.processExited.const, false);
assert.equal(SSE_OPENAPI_DOCUMENT.paths["/healthz"].get.operationId, "healthz");
assert.deepEqual(
  SSE_OPENAPI_DOCUMENT.paths["/healthz"].get.responses["200"].content["application/json"].schema.required,
  ["ok", "apiVersion", "packageName", "packageVersion", "processId", "instanceId", "configurationFingerprint", "inFlight", "prewarm"],
);
assert.equal(
  SSE_OPENAPI_DOCUMENT.paths["/healthz"].get.responses["200"].content["application/json"].schema
    .properties.processId.maximum,
  4294967295,
);
assert.equal(
  SSE_OPENAPI_DOCUMENT.paths["/healthz"].get.responses["200"].content["application/json"].schema
    .properties.configurationFingerprint.pattern,
  "^[0-9a-f]{64}$",
);
assert.equal(SSE_OPENAPI_DOCUMENT.paths[`/${SSE_API_VERSION}/operations`].get.operationId, "list_operations");
assert.equal(SSE_OPENAPI_DOCUMENT.paths[`/${SSE_API_VERSION}/openapi.json`].get.operationId, "get_openapi");

// Ein Codegenerator macht aus jeder operationId einen Funktionsnamen. Zwei
// gleiche Ids erzeugen still eine kaputte oder halbe Klientenbibliothek.
const operationIds = [];
for (const item of Object.values(SSE_OPENAPI_DOCUMENT.paths)) {
  for (const methode of ["get", "post", "put", "delete", "patch"]) {
    const id = item?.[methode]?.operationId;
    if (id !== undefined) operationIds.push(id);
  }
}
assert.equal(
  new Set(operationIds).size,
  operationIds.length,
  "operationIds muessen im ganzen Dokument eindeutig sein, sonst scheitert die Client-Generierung.",
);
assert.equal(operationIds.length, SSE_API_OPERATIONS.length * 2 + 4,
  "Je Operation genau ein POST und ein describe-GET, plus vier Infrastrukturpfade.");

// Expand only the shared input fields. Any sibling of a reference would
// silently disappear in Draft 7 and must fail the exact contract comparison.
function expandInputs(value) {
  if (Array.isArray(value)) return value.map(expandInputs);
  if (!value || typeof value !== "object") return value;
  if (value.$ref?.startsWith("#/components/schemas/Input_")) {
    assert.deepEqual(Object.keys(value), ["$ref"]);
    return resolvePointer(value.$ref);
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expandInputs(item)]));
}
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.OperationEnvelope.type, "object");
for (const operation of SSE_API_OPERATIONS) {
  const path = `/${SSE_API_VERSION}/operations/${operation}`;
  const post = SSE_OPENAPI_DOCUMENT.paths[path]?.post;
  const get = SSE_OPENAPI_DOCUMENT.paths[path]?.get;
  assert(post, `${operation}: OpenAPI-Pfad fehlt.`);
  assert(get, `${operation}: Einzel-Discovery fehlt.`);
  assert.equal(get.operationId, `describe_${operation}`);
  assert(get.responses["200"] && get.responses["403"] && get.responses["404"]);
  assert.equal(post.operationId, operation);
  assert.equal(post.security, undefined, `${operation}: es darf kein Sicherheitsschema geben.`);
  assert.equal(post["x-sse-read-only"], SSE_API_DISCOVERY.operationTraits[operation].readOnlyHint);
  assert.equal(post["x-sse-destructive"], SSE_API_DISCOVERY.operationTraits[operation].destructiveHint);
  assert.equal(
    post.requestBody.content["application/json"].schema.properties.args.$ref,
    `#/components/schemas/Args_${operation}`,
  );
  const component = SSE_OPENAPI_DOCUMENT.components.schemas[`Args_${operation}`];
  assert.equal(component.$schema, undefined);
  assert.deepEqual({ $schema: SSE_OPENAPI_DOCUMENT.jsonSchemaDialect, ...expandInputs(component) },
    SSE_API_DISCOVERY.argumentSchemas[operation], `${operation}: Gemeinsame Komponenten aendern den Argumentvertrag.`);
  const timeout = post.requestBody.content["application/json"].schema.properties.timeoutMs;
  assert.deepEqual(resolvePointer(timeout.$ref), { type: "integer", minimum: 200, maximum: MAX_OPERATION_TIMEOUT_MS });
  assert.equal(
    SSE_OPENAPI_DOCUMENT.components.schemas[`Result_${operation}`].description,
    SSE_API_DISCOVERY.resultSchemas[operation].description,
  );
  const responseSchema = post.responses["200"].content["application/json"].schema;
  assert.equal(responseSchema.allOf[0].$ref, "#/components/schemas/OperationEnvelope");
  assert.equal(responseSchema.allOf[1].properties.operation.const, operation);
  assert.equal(responseSchema.allOf[1].properties.result.$ref, `#/components/schemas/Result_${operation}`);
  assert(post.responses["200"] && post.responses["400"] && post.responses["405"] && post.responses["502"]);
}

for (const field of ["ok", "error", "ms", "treeWalks", "treeWalkMs", "treeWalkDetail", "focusTelemetry"]) {
  assert(!Object.hasOwn(SSE_OPENAPI_DOCUMENT.components.schemas.Result_health.properties, field),
    `Result_health darf den gemeinsamen Transportwert '${field}' nicht erneut inline duplizieren.`);
}
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.Result_health.allOf[0].$ref,
  "#/components/schemas/OperationResultEnvelope");
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.OperationResultEnvelope.properties.ok.$ref,
  "#/components/schemas/ResultOk");
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.OperationResultEnvelope.properties.kind, undefined,
  "Operationsspezifische kind-Vertraege duerfen nicht durch den Umschlag verschaerft werden.");
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.Result_health.properties.kind.$ref,
  "#/components/schemas/ResultKind");
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.Result_receipt_manager_classification_options.properties.kind.$ref,
  "#/components/schemas/OptionalText");
assert.deepEqual(SSE_OPENAPI_DOCUMENT.components.schemas.OperationResultEnvelope.required, ["ok"]);
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.Result_toggle.properties.verified.$ref,
  "#/components/schemas/OptionalFlag");
assert.notEqual(
  SSE_OPENAPI_DOCUMENT.components.schemas.Result_toggle.properties.verified,
  SSE_OPENAPI_DOCUMENT.components.schemas.Result_save.properties.verified,
  "Result-Schemas duerfen auch ihre kompakten Referenzobjekte nicht gemeinsam mutierbar teilen.",
);
assert.deepEqual(SSE_OPENAPI_DOCUMENT.components.schemas.ResultOk,
  SSE_API_DISCOVERY.definitions.OperationResultEnvelope.properties.ok);
assert.notEqual(SSE_OPENAPI_DOCUMENT.components.schemas.ResultOk,
  SSE_API_DISCOVERY.definitions.OperationResultEnvelope.properties.ok,
  "OpenAPI-Komponenten duerfen die Discovery-Objekte nicht per Referenz teilen.");
for (const field of ["treeWalks", "treeWalkMs", "treeWalkDetail"]) {
  assert.deepEqual(SSE_OPENAPI_DOCUMENT.components.schemas.OperationResultEnvelope.properties[field],
    SSE_API_DISCOVERY.definitions.OperationResultEnvelope.properties[field],
    `${field}: Der einmal veroeffentlichte OpenAPI-Vertrag muss alle Zaehlergrenzen behalten.`);
}

const commonResultComponentNames = [
  "ResultOk", "ResultKind", "ResultError", "ResultWorkerMs", "OptionalText", "OptionalFlag",
  "OptionalObject", "OptionalArray", "OptionalNonNegativeNumber", "OptionalSha256",
  "OptionalStringList", "OptionalTransmissionState",
];
assert.equal(new Set(commonResultComponentNames.map((name) =>
  JSON.stringify(SSE_OPENAPI_DOCUMENT.components.schemas[name]))).size, commonResultComponentNames.length,
"Gemeinsame OpenAPI-Resultbausteine muessen paarweise verschieden sein.");

assert.equal(SSE_OPENAPI_DOCUMENT.paths[`/${SSE_API_VERSION}/operations/keys`], undefined);
for (const operation of ["click_point", "vast_mapping_select"]) {
  assert.equal(SSE_OPENAPI_DOCUMENT.paths[`/${SSE_API_VERSION}/operations/${operation}`].post["x-sse-destructive"], true);
}
assert.equal(SSE_OPENAPI_DOCUMENT.paths[`/${SSE_API_VERSION}/operations/set_value`].post["x-sse-destructive"], false);
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.Args_snapshot.properties.maxNodes.maximum, 5_000);
assert.equal(SSE_OPENAPI_DOCUMENT.components.schemas.Args_click.properties.waitMs.maximum, 10_000);
assert(
  SSE_OPENAPI_DOCUMENT.components.schemas.OperationDiscoveryDocument.required.includes("planning"),
  "Einzel-Discovery muss die generische Fallback-Leiter dokumentieren.",
);
assert.equal(
  SSE_OPENAPI_DOCUMENT.components.schemas.OperationDiscoveryDocument.properties.planning.$ref,
  "#/components/schemas/PlanningContract",
);
for (const name of [
  SSE_OPENAPI_DOCUMENT.components.schemas.PlanningContract.properties.fallbackStages.items.properties.operations.items,
  SSE_OPENAPI_DOCUMENT.components.schemas.OperationEnvelope.properties.operation,
  SSE_OPENAPI_DOCUMENT.components.schemas.OperationDiscoveryDocument.properties.operation,
]) {
  assert.deepEqual(resolvePointer(name.$ref), { type: "string", enum: SSE_API_OPERATIONS });
}
assert.deepEqual(
  SSE_OPENAPI_DOCUMENT.components.schemas.PlanningContract.properties.dialogs.properties.allowedButtons.items.enum,
  SSE_API_DISCOVERY.planning.dialogs.allowedButtons,
);

const serialized = JSON.stringify(SSE_OPENAPI_DOCUMENT);
for (const name of commonResultComponentNames) {
  assert(serialized.includes(`\"$ref\":\"#/components/schemas/${name}\"`),
    `Gemeinsame OpenAPI-Komponente '${name}' wird von keinem Result-Schema referenziert.`);
}
// Die operationsspezifischen Result-Schemas einschliesslich Positions- und
// Mehrzeilenanlage sowie der Fallmodell-Leseoperationen brauchen rund 368 KiB. Die Grenze soll versehentlich verdoppelte
// Schemas fangen - das kostet zweistellige KiB - und nicht schon bei einem
// zusaetzlichen Beschreibungssatz zuschlagen.
assert(Buffer.byteLength(serialized, "utf8") < 370 * 1024, "OpenAPI-Dokument ist unnoetig gross.");
assert(!serialized.includes("C:\\development"));
assert(!serialized.includes("allowSend") && !serialized.includes("confirmSend"));

// Ein Codegenerator scheitert an genau einer unaufloesbaren Referenz. Die
// Stichproben oben pruefen einzelne Stellen; hier muss jede einzelne $ref im
// ganzen Dokument auf eine vorhandene Komponente zeigen.
function collectRefs(value, pfad, gefunden) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => collectRefs(entry, `${pfad}[${index}]`, gefunden));
    return gefunden;
  }
  if (!value || typeof value !== "object") return gefunden;
  for (const [key, entry] of Object.entries(value)) {
    if (key === "$ref") {
      assert.equal(typeof entry, "string", `${pfad}: $ref muss eine Zeichenkette sein.`);
      gefunden.push({ ref: entry, pfad });
    } else {
      collectRefs(entry, `${pfad}/${key}`, gefunden);
    }
  }
  return gefunden;
}

function resolvePointer(zeiger) {
  let ziel = SSE_OPENAPI_DOCUMENT;
  for (const segment of zeiger.slice(2).split("/")) {
    const name = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    if (!ziel || typeof ziel !== "object" || !Object.hasOwn(ziel, name)) return undefined;
    ziel = ziel[name];
  }
  return ziel;
}

const refs = collectRefs(SSE_OPENAPI_DOCUMENT, "#", []);
assert(refs.length > SSE_API_OPERATIONS.length, "Das Dokument sollte je Operation mindestens eine Referenz tragen.");
for (const { ref, pfad } of refs) {
  assert(ref.startsWith("#/"), `${pfad}: '${ref}' ist keine dokumentinterne Referenz.`);
  assert.notEqual(resolvePointer(ref), undefined, `${pfad}: '${ref}' zeigt ins Leere.`);
}

process.stdout.write(
  `OpenAPI 3.1: ${SSE_API_OPERATIONS.length} Operationen plus 4 Infrastrukturpfade und gemeinsame Schemas (${Buffer.byteLength(serialized, "utf8")} Bytes)\n`,
);
