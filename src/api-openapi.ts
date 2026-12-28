import {
  MAX_OPERATION_TIMEOUT_MS,
  SSE_API_OPERATIONS,
  SSE_API_VERSION,
  type SseApiOperation,
} from "./api-contract.js";
import { SSE_API_DISCOVERY } from "./api-discovery.js";
import { SSE_API_PACKAGE_NAME, SSE_PACKAGE_VERSION } from "./version.js";
import { SSE_API_SHUTDOWN_PATH } from "./api-control-contract.js";

const schemaName = (operation: SseApiOperation): string => `Args_${operation}`;
const resultSchemaName = (operation: SseApiOperation): string => `Result_${operation}`;
const JSON_SCHEMA_DIALECT = "http://json-schema.org/draft-07/schema#";

/** Components inherit the document dialect; retain every validation keyword. */
function inheritSchemaDialect(schema: (typeof SSE_API_DISCOVERY.argumentSchemas)[SseApiOperation]) {
  const { $schema, ...contract } = schema as typeof schema & { $schema?: string };
  if ($schema !== JSON_SCHEMA_DIALECT) throw new Error("OpenAPI-Komponente verwendet einen anderen Schema-Dialekt.");
  return contract;
}

// Each operation keeps its own argument object and required keys. Share a field
// only when its entire contract (including the description) occurs repeatedly.
type ArgumentObject = {
  properties?: Record<string, unknown>;
  anyOf?: ArgumentObject[];
  oneOf?: ArgumentObject[];
  allOf?: ArgumentObject[];
};
function createArgumentComponents() {
  const schemas = Object.fromEntries(SSE_API_OPERATIONS.map(operation =>
    [schemaName(operation), structuredClone(inheritSchemaDialect(SSE_API_DISCOVERY.argumentSchemas[operation]))]));
  type Use = { properties: Record<string, unknown>; key: string };
  const uses = new Map<string, Use[]>();
  function collect(contract: unknown) {
    if (!contract || typeof contract !== "object") return;
    const schema = contract as ArgumentObject;
    const properties = schema.properties ?? {};
    for (const key of Object.keys(properties)) {
      const signature = JSON.stringify(properties[key]);
      const matches = uses.get(signature) ?? [];
      matches.push({ properties, key });
      uses.set(signature, matches);
    }
    for (const variants of [schema.anyOf, schema.oneOf, schema.allOf]) variants?.forEach(collect);
  }
  Object.values(schemas).forEach(collect);
  const fields: Record<string, unknown> = {};
  for (const [signature, matches] of uses) {
    if (matches.length < 2) continue;
    const first = matches[0]!;
    const base = "Input_" + first.key.replace(/[^A-Za-z0-9._-]/gu, "_");
    let name = base;
    for (let suffix = 2; Object.hasOwn(fields, name); suffix++) name = base + "_" + suffix;
    const ref = "#/components/schemas/" + name;
    const bytes = Buffer.byteLength(signature);
    const saving = matches.length * (bytes - Buffer.byteLength(JSON.stringify({ $ref: ref })));
    if (saving <= bytes + name.length + 5) continue;
    fields[name] = first.properties[first.key];
    for (const { properties, key } of matches) properties[key] = { $ref: ref };
  }
  return Object.freeze({ ...schemas, ...fields });
}
const argumentComponents = createArgumentComponents();
const operationName = () => ({ $ref: "#/components/schemas/OperationName" });

function resultProperty(operation: SseApiOperation, property: string): object {
  const schema = SSE_API_DISCOVERY.resultSchemas[operation] as { properties?: Record<string, object>; };
  const envelope = SSE_API_DISCOVERY.definitions.OperationResultEnvelope as { properties?: Record<string, object> };
  const value = schema.properties?.[property] ?? envelope.properties?.[property];
  if (!value) throw new Error(`Result_${operation}.${property} fehlt fuer die OpenAPI-Komprimierung.`);
  return structuredClone(value);
}

/** Wiederkehrende Blattvertraege nur einmal publizieren statt hunderte Male inline. */
const resultValueComponents = Object.freeze({
  ResultOk: resultProperty("health", "ok"),
  ResultKind: resultProperty("health", "kind"),
  ResultError: resultProperty("health", "error"),
  ResultWorkerMs: resultProperty("health", "ms"),
  OptionalText: resultProperty("page", "ueberschrift"),
  OptionalFlag: resultProperty("health", "running"),
  OptionalObject: resultProperty("capabilities", "transport"),
  OptionalArray: resultProperty("health", "windows"),
  OptionalNonNegativeNumber: resultProperty("list_cases", "count"),
  OptionalSha256: resultProperty("case_hash", "sha256"),
  OptionalStringList: resultProperty("backup_cases", "retainedTargets"),
  OptionalTransmissionState: resultProperty("case_hash", "transmitted"),
});
const resultValueReferences = new Map(Object.entries(resultValueComponents)
  .map(([name, schema]) => [JSON.stringify(schema), { $ref: `#/components/schemas/${name}` }]));
const commonResultEnvelope = SSE_API_DISCOVERY.definitions.OperationResultEnvelope as {
  properties: Record<string, object>;
};
const RESULT_TRANSPORT_PROPERTIES = new Set(Object.keys(commonResultEnvelope.properties));
const resultEnvelopeComponent = Object.freeze({
  ...structuredClone(SSE_API_DISCOVERY.definitions.OperationResultEnvelope),
  type: "object",
  properties: Object.fromEntries(Object.entries(commonResultEnvelope.properties).map(([field, value]) => [
    field, structuredClone(resultValueReferences.get(JSON.stringify(value)) ?? value),
  ])),
  required: ["ok"],
  additionalProperties: true,
  description: "Gemeinsamer Transportumschlag jedes Operationsergebnisses",
});

function compactResultSchema(schema: unknown): unknown {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return schema;
  const typed = structuredClone(schema) as {
    properties?: Record<string, unknown>;
    description?: string;
  } & Record<string, unknown>;
  if (!typed.properties) return schema;
  const operationProperties = Object.entries(typed.properties)
    .filter(([property]) => !RESULT_TRANSPORT_PROPERTIES.has(property));
  return {
    allOf: [{ $ref: "#/components/schemas/OperationResultEnvelope" }],
    properties: Object.fromEntries(operationProperties.map(([property, value]) => [
      property,
      structuredClone(resultValueReferences.get(JSON.stringify(value)) ?? value),
    ])),
    description: typed.description,
  };
}

const resultComponents = Object.freeze(Object.fromEntries(
  SSE_API_OPERATIONS.map((operation) => [
    resultSchemaName(operation),
    compactResultSchema(SSE_API_DISCOVERY.resultSchemas[operation]),
  ]),
));

const operationPaths = Object.freeze(Object.fromEntries(
  SSE_API_OPERATIONS.map((operation) => {
    const traits = SSE_API_DISCOVERY.operationTraits[operation];
    return [
      `/${SSE_API_VERSION}/operations/${operation}`,
      {
        get: {
          operationId: `describe_${operation}`,
          tags: ["discovery"],
          responses: {
            "200": { $ref: "#/components/responses/OperationDiscovery" },
            "403": { $ref: "#/components/responses/ApiError" },
            "404": { $ref: "#/components/responses/ApiError" },
          },
        },
        post: {
          operationId: operation,
          tags: [traits.readOnlyHint ? "read-only" : "stateful"],
          "x-sse-read-only": traits.readOnlyHint,
          "x-sse-destructive": traits.destructiveHint,
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    args: { $ref: `#/components/schemas/${schemaName(operation)}` },
                    timeoutMs: { $ref: "#/components/schemas/TimeoutMs" },
                  },
                  additionalProperties: false,
                },
              },
            },
          },
          responses: {
            "200": {
              description: "Operationsergebnis",
              content: {
                "application/json": {
                  schema: {
                    allOf: [
                      { $ref: "#/components/schemas/OperationEnvelope" },
                      {
                        // OperationEnvelope already requires an object.
                        properties: {
                          operation: { const: operation },
                          result: { $ref: `#/components/schemas/${resultSchemaName(operation)}` },
                        },
                      },
                    ],
                  },
                },
              },
            },
            "400": { $ref: "#/components/responses/ApiError" },
            "403": { $ref: "#/components/responses/ApiError" },
            "404": { $ref: "#/components/responses/ApiError" },
            "405": { $ref: "#/components/responses/ApiError" },
            "413": { $ref: "#/components/responses/ApiError" },
            "415": { $ref: "#/components/responses/ApiError" },
            "502": { $ref: "#/components/responses/ApiError" },
          },
        },
      },
    ];
  }),
));

/** Standardisierte, rein aus den produktiven Laufzeitvertraegen erzeugte API-Beschreibung. */
export const SSE_OPENAPI_DOCUMENT = Object.freeze({
  openapi: "3.1.0",
  jsonSchemaDialect: JSON_SCHEMA_DIALECT,
  info: {
    title: "Unoffizielle lokale SteuerSparErklaerung API",
    version: SSE_API_VERSION,
    description:
      "Loopback-only Windows-UI-Automation. ELSTER, Versand und Steueruebermittlung sind dauerhaft gesperrt. " +
      "Es gibt keine Anmeldung: Jeder lokale Prozess darf die API aufrufen, ein Browser nicht. Anfragen mit " +
      "'Origin' oder 'Sec-Fetch-Site' sowie einer 'Host'-Kopfzeile ausserhalb von Loopback werden mit 403 abgelehnt.",
  },
  servers: [{ url: "/", description: "Aktueller lokaler API-Server" }],
  tags: [
    { name: "discovery", description: "Schemas und Sicherheitsmerkmale der lokalen API" },
    { name: "read-only", description: "Lokale Abfragen" },
    { name: "stateful", description: "Operationen mit möglicher Zustandsänderung" },
  ],
  paths: Object.freeze({
    [SSE_API_SHUTDOWN_PATH]: {
      post: {
        operationId: "shutdown_api",
        summary: "Auftragsfreie gebundene API beenden; SSE und Steuerfaelle bleiben offen",
        tags: ["lifecycle"],
        parameters: [{
          name: "x-sse-api-instance-id", in: "header", required: true,
          schema: { type: "string", format: "uuid" },
          description: "Exakte instanceId aus /healthz; muss auch im Anfragekoerper stehen.",
        }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: SSE_API_DISCOVERY.controls.shutdown.argumentSchema } },
        },
        responses: {
          "202": {
            description: "Stopp angenommen. Dies beweist noch kein Prozessende; verlorene Antworten nicht wiederholen.",
            content: { "application/json": { schema: {
              type: "object", additionalProperties: false,
              required: ["apiVersion", "requestId", "accepted", "instanceId", "processId", "processExited"],
              properties: {
                apiVersion: { const: SSE_API_VERSION }, requestId: { type: "string", format: "uuid" },
                accepted: { const: true }, instanceId: { type: "string", format: "uuid" },
                processId: { type: "integer", minimum: 1, maximum: 4294967295 }, processExited: { const: false },
              },
            } } },
          },
          "400": { $ref: "#/components/responses/ApiError" },
          "403": { $ref: "#/components/responses/ApiError" },
          "409": { $ref: "#/components/responses/ApiError" },
          "413": { $ref: "#/components/responses/ApiError" },
          "415": { $ref: "#/components/responses/ApiError" },
          "503": { $ref: "#/components/responses/ApiError" },
        },
      },
    },
    "/healthz": {
      get: {
        operationId: "healthz",
        summary: "Lokale API-Erreichbarkeit und Version",
        tags: ["diagnostics"],
        responses: {
          "200": {
            description: "API-Prozess ist erreichbar",
            content: {
              "application/json": {
                schema: {
                  type: "object",
          required: ["ok", "apiVersion", "packageName", "packageVersion", "processId", "instanceId", "configurationFingerprint", "inFlight", "prewarm"],
                  properties: {
                    ok: { const: true },
                    apiVersion: { const: SSE_API_VERSION },
                    packageName: { const: SSE_API_PACKAGE_NAME },
                    packageVersion: { const: SSE_PACKAGE_VERSION },
                    processId: { type: "integer", minimum: 1, maximum: 4294967295 },
                    instanceId: { type: "string", format: "uuid" },
            configurationFingerprint: { type: "string", pattern: "^[0-9a-f]{64}$" },
                    prewarm: {
                      description: "Bereitschaft des vorgewaermten Arbeiters. Fehlt er, ist der " +
                        "naechste Aufruf nur langsamer, nie falsch.",
                      oneOf: [
                        { type: "null" },
                        {
                          type: "object",
                          required: ["ready", "failure", "poolTarget"],
                          properties: {
                            ready: { type: "boolean" },
                            failure: { oneOf: [{ type: "null" }, { type: "string" }] },
                            poolTarget: { type: "integer", minimum: 1, maximum: 4 },
                          },
                          additionalProperties: false,
                        },
                      ],
                    },
                    inFlight: {
                      description: "Laufende Operation oder null. Diese Route startet keinen " +
                        "Arbeitsprozess und antwortet deshalb auch waehrend einer langen Operation.",
                      oneOf: [
                        { type: "null" },
                        {
                          type: "object",
                          required: ["operation", "requestId", "startedAt", "elapsedMs"],
                          properties: {
                            operation: { type: "string" },
                            requestId: { type: "string" },
                            startedAt: { type: "integer" },
                            elapsedMs: { type: "integer" },
                          },
                          additionalProperties: false,
                        },
                      ],
                    },
                  },
                  additionalProperties: false,
                },
              },
            },
          },
        },
      },
    },
    [`/${SSE_API_VERSION}/operations`]: {
      get: {
        operationId: "list_operations",
        summary: "Vollstaendiger API-Katalog mit Schemas und Sicherheitsmerkmalen",
        tags: ["discovery"],
        responses: {
          "200": {
            description: "Gesamter authentifizierter API-Katalog",
            content: { "application/json": { schema: { type: "object" } } },
          },
          "403": { $ref: "#/components/responses/ApiError" },
        },
      },
    },
    [`/${SSE_API_VERSION}/openapi.json`]: {
      get: {
        operationId: "get_openapi",
        summary: "Diese generierte OpenAPI-3.1-Beschreibung",
        tags: ["discovery"],
        responses: {
          "200": {
            description: "OpenAPI-3.1-Dokument",
            content: { "application/json": { schema: { type: "object" } } },
          },
          "403": { $ref: "#/components/responses/ApiError" },
        },
      },
    },
    ...operationPaths,
  }),
  components: {
    schemas: {
      ...argumentComponents,
      ...resultValueComponents,
      OperationResultEnvelope: resultEnvelopeComponent,
      ...resultComponents,
      OperationName: { type: "string", enum: SSE_API_OPERATIONS },
      TimeoutMs: { type: "integer", minimum: 200, maximum: MAX_OPERATION_TIMEOUT_MS },
      OperationEnvelope: {
        type: "object",
        required: ["apiVersion", "requestId", "operation", "durationMs", "result"],
        properties: {
          apiVersion: { const: SSE_API_VERSION },
          requestId: { type: "string", format: "uuid" },
          operation: operationName(),
          durationMs: { type: "integer", minimum: 0 },
          result: {
            type: "object",
            required: ["ok"],
            properties: { ok: { type: "boolean" } },
            additionalProperties: true,
          },
        },
        additionalProperties: false,
      },
      ApiErrorEnvelope: {
        type: "object",
        required: ["apiVersion", "requestId", "error"],
        properties: {
          apiVersion: { const: SSE_API_VERSION },
          requestId: { type: "string", format: "uuid" },
          error: {
            type: "object",
            required: ["code", "message"],
            properties: { code: { type: "string" }, message: { type: "string" } },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
      OperationDiscoveryDocument: {
        type: "object",
        required: [
          "schemaVersion", "apiVersion", "operation", "argumentSchema", "resultSchemaVersion",
          "resultSchema", "operationTraits", "planning", "limits", "safety",
        ],
        properties: {
          schemaVersion: { const: 1 },
          apiVersion: { const: SSE_API_VERSION },
          operation: operationName(),
          argumentSchema: { type: "object" },
          resultSchemaVersion: { const: SSE_API_DISCOVERY.resultSchemaVersion },
          resultSchema: { type: "object" },
          operationTraits: { type: "object" },
          planning: { $ref: "#/components/schemas/PlanningContract" },
          limits: { type: "object" },
          safety: { type: "object" },
        },
        additionalProperties: false,
      },
      PlanningContract: {
        type: "object",
        required: ["fallbackStages", "selectors", "click", "dialogs"],
        properties: {
          fallbackStages: {
            type: "array",
            minItems: 4,
            items: {
              type: "object",
              required: ["intent", "operations", "rule"],
              properties: {
                intent: { type: "string", minLength: 1 },
                operations: {
                  type: "array",
                  minItems: 1,
                  items: operationName(),
                },
                rule: { type: "string", minLength: 1 },
              },
              additionalProperties: false,
            },
          },
          selectors: {
            type: "object",
            required: ["preferred", "containsRequiresUniqueMatch", "expectedPageRecommended"],
            properties: {
              preferred: { type: "array", items: { type: "string", enum: ["aid", "rid", "name"] } },
              containsRequiresUniqueMatch: { type: "boolean" },
              expectedPageRecommended: { type: "boolean" },
            },
            additionalProperties: false,
          },
          click: {
            type: "object",
            required: ["patterns", "genericToggleBlocked", "blockedLegacyPatterns", "safePatterns", "observedMethods"],
            properties: {
              patterns: { type: "array", items: { type: "string", enum: SSE_API_DISCOVERY.planning.click.patterns } },
              genericToggleBlocked: { const: true },
              blockedLegacyPatterns: {
                type: "array",
                items: { type: "string", enum: SSE_API_DISCOVERY.planning.click.blockedLegacyPatterns },
              },
              safePatterns: { type: "array", items: { type: "string", enum: SSE_API_DISCOVERY.planning.click.safePatterns } },
              observedMethods: {
                type: "array",
                items: { type: "string", enum: SSE_API_DISCOVERY.planning.click.observedMethods },
              },
            },
            additionalProperties: false,
          },
          dialogs: {
            type: "object",
            required: ["allowedButtons", "unsupportedButtonsAreReportedButBlocked", "requiresWindowAndFingerprint", "warningAlsoRequiresBodyFingerprint"],
            properties: {
              allowedButtons: {
                type: "array",
                items: { type: "string", enum: SSE_API_DISCOVERY.planning.dialogs.allowedButtons },
              },
              unsupportedButtonsAreReportedButBlocked: { const: true },
              requiresWindowAndFingerprint: { const: true },
              warningAlsoRequiresBodyFingerprint: { const: true },
            },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
    },
    responses: {
      OperationDiscovery: {
        description: "Kleine Einzel-Discovery fuer genau diese Operation",
        content: { "application/json": { schema: { $ref: "#/components/schemas/OperationDiscoveryDocument" } } },
      },
      ApiError: {
        description: "Strukturierter API-Fehler ohne Argument- oder Ergebnisprotokollierung",
        content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
      },
    },
  },
});
