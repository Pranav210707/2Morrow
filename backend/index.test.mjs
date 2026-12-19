import assert from "node:assert/strict";
import { register } from "node:module";
import { before, describe, test } from "node:test";

// Register an in-memory ESM resolver hook so @aws-sdk/* built-ins (provided by the
// AWS Lambda Node.js 22 runtime) resolve cleanly during local tests with zero npm deps.
const awsSdkMockLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@aws-sdk/client-dynamodb" || specifier === "@aws-sdk/lib-dynamodb") {
    return { shortCircuit: true, url: "mock:" + specifier };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === "mock:@aws-sdk/client-dynamodb") {
    return {
      shortCircuit: true,
      format: "module",
      source: "export class DynamoDBClient {}",
    };
  }
  if (url === "mock:@aws-sdk/lib-dynamodb") {
    return {
      shortCircuit: true,
      format: "module",
      source: \`
        class BaseCommand {
          constructor(input) {
            this.input = input;
          }
        }
        export class ScanCommand extends BaseCommand {}
        export class GetCommand extends BaseCommand {}
        export class PutCommand extends BaseCommand {}
        export class UpdateCommand extends BaseCommand {}
        export class TransactWriteCommand extends BaseCommand {}
        export const DynamoDBDocumentClient = {
          from: (client) => ({ client, send: async () => ({}) }),
        };
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(awsSdkMockLoader).toString("base64")}`, import.meta.url);

let createHandler;
let ScanCommand;
let GetCommand;
let PutCommand;
let UpdateCommand;
let TransactWriteCommand;

before(async () => {
  ({
    ScanCommand,
    GetCommand,
    PutCommand,
    UpdateCommand,
    TransactWriteCommand,
  } = await import("@aws-sdk/lib-dynamodb"));
  ({ createHandler } = await import("./index.mjs"));
});

function assertCorsHeaders(headers) {
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers["Access-Control-Allow-Origin"], "*");
  assert.match(headers["Access-Control-Allow-Methods"], /GET/);
  assert.match(headers["Access-Control-Allow-Methods"], /POST/);
  assert.match(headers["Access-Control-Allow-Methods"], /PATCH/);
  assert.match(headers["Access-Control-Allow-Methods"], /OPTIONS/);
  assert.match(headers["Access-Control-Allow-Headers"], /Content-Type/);
}

/**
 * In-memory DynamoDBDocumentClient simulator supporting conditional updates,
 * transactions, and pagination for deterministic unit testing.
 */
function createInMemoryDocClient({ pickups = [], shelters = [] } = {}) {
  const pickupStore = new Map(pickups.map((p) => [p.pickupId, { ...p }]));
  const shelterStore = new Map(shelters.map((s) => [s.shelterId, { ...s }]));
  const sentCommands = [];

  const docClient = {
    sentCommands,
    pickupStore,
    shelterStore,
    async send(command) {
      sentCommands.push(command);

      if (command instanceof ScanCommand) {
        const isPickups = command.input.TableName === "WinterPickups";
        const all = Array.from((isPickups ? pickupStore : shelterStore).values());
        if (all.length > 1 && !command.input.ExclusiveStartKey) {
          return { Items: [all[0]], LastEvaluatedKey: { page: 1 } };
        }
        if (command.input.ExclusiveStartKey?.page === 1) {
          return { Items: all.slice(1) };
        }
        return { Items: all };
      }

      if (command instanceof GetCommand) {
        const { TableName, Key } = command.input;
        const item =
          TableName === "WinterPickups"
            ? pickupStore.get(Key.pickupId)
            : shelterStore.get(Key.shelterId);
        return item ? { Item: { ...item } } : {};
      }

      if (command instanceof PutCommand) {
        const { TableName, Item } = command.input;
        if (TableName === "WinterPickups") {
          pickupStore.set(Item.pickupId, { ...Item });
        } else {
          shelterStore.set(Item.shelterId, { ...Item });
        }
        return {};
      }

      if (command instanceof UpdateCommand) {
        const { Key, ConditionExpression, ExpressionAttributeValues } = command.input;
        const current = pickupStore.get(Key.pickupId);
        if (
          ConditionExpression === "#s = :open" &&
          (!current || current.status !== ExpressionAttributeValues[":open"])
        ) {
          const err = new Error("Conditional check failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        const updated = {
          ...current,
          status: ExpressionAttributeValues[":claimed"],
          claimedBy: ExpressionAttributeValues[":volunteerName"],
          claimedAt: ExpressionAttributeValues[":now"],
        };
        pickupStore.set(Key.pickupId, updated);
        return { Attributes: { ...updated } };
      }

      if (command instanceof TransactWriteCommand) {
        const [pickupTx, shelterTx] = command.input.TransactItems;
        const pickup = pickupStore.get(pickupTx.Update.Key.pickupId);
        const shelter = shelterStore.get(shelterTx.Update.Key.shelterId);

        const pickupOk =
          Boolean(pickup) &&
          pickup.status === pickupTx.Update.ExpressionAttributeValues[":claimed"] &&
          pickup.claimedBy === pickupTx.Update.ExpressionAttributeValues[":v"];
        const zero = shelterTx.Update.ExpressionAttributeValues[":zero"] ?? 0;
        const shelterOk =
          Boolean(shelter) &&
          shelter.neededBlankets === shelterTx.Update.ExpressionAttributeValues[":curB"] &&
          shelter.neededJackets === shelterTx.Update.ExpressionAttributeValues[":curJ"] &&
          (shelter.neededBlankets > zero || shelter.neededJackets > zero);

        if (!pickupOk || !shelterOk) {
          const err = new Error("Transaction cancelled");
          err.name = "TransactionCanceledException";
          err.CancellationReasons = [
            { Code: pickupOk ? "None" : "ConditionalCheckFailed" },
            { Code: shelterOk ? "None" : "ConditionalCheckFailed" },
          ];
          throw err;
        }

        pickupStore.set(pickup.pickupId, {
          ...pickup,
          status: pickupTx.Update.ExpressionAttributeValues[":delivered"],
          deliveredTo: pickupTx.Update.ExpressionAttributeValues[":shelterId"],
          deliveredAt: pickupTx.Update.ExpressionAttributeValues[":now"],
        });

        shelterStore.set(shelter.shelterId, {
          ...shelter,
          neededBlankets: shelterTx.Update.ExpressionAttributeValues[":newB"],
          neededJackets: shelterTx.Update.ExpressionAttributeValues[":newJ"],
          updatedAt: shelterTx.Update.ExpressionAttributeValues[":now"],
        });

        return {};
      }

      throw new Error(`Unexpected command: ${command?.constructor?.name}`);
    },
  };

  return docClient;
}

describe("Blanket & Winter Drive Tracker Backend", () => {
  test("handles OPTIONS preflight with 204 and CORS headers", async () => {
    const handler = createHandler(createInMemoryDocClient());
    const res = await handler({
      routeKey: "OPTIONS /pickups",
      requestContext: { http: { method: "OPTIONS" } },
    });

    assert.equal(res.statusCode, 204);
    assert.equal(res.body, "");
    assertCorsHeaders(res.headers);
  });

  test("GET /pickups returns paginated items sorted newest-first with CORS headers", async () => {
    const docClient = createInMemoryDocClient({
      pickups: [
        { pickupId: "p1", location: "Library", blankets: 5, jackets: 2, status: "OPEN", createdAt: "2026-12-01T10:00:00.000Z" },
        { pickupId: "p2", location: "Town Hall", blankets: 8, jackets: 4, status: "OPEN", createdAt: "2026-12-02T10:00:00.000Z" },
      ],
    });
    const handler = createHandler(docClient);

    const res = await handler({ routeKey: "GET /pickups" });
    assert.equal(res.statusCode, 200);
    assertCorsHeaders(res.headers);

    const body = JSON.parse(res.body);
    assert.equal(body.pickups.length, 2);
    assert.deepEqual(
      body.pickups.map((p) => p.pickupId),
      ["p2", "p1"],
    );
  });

  test("POST /pickups creates OPEN pickup and validates inputs (400)", async () => {
    const docClient = createInMemoryDocClient();
    const handler = createHandler(docClient);

    const okRes = await handler({
      routeKey: "POST /pickups",
      body: JSON.stringify({
        location: "  Northgate Community Center  ",
        blankets: 12,
        jackets: 5,
        notes: "Boxes at side door",
      }),
    });
    assert.equal(okRes.statusCode, 201);
    assertCorsHeaders(okRes.headers);
    const created = JSON.parse(okRes.body).pickup;
    assert.ok(created.pickupId);
    assert.equal(created.location, "Northgate Community Center");
    assert.equal(created.status, "OPEN");
    assert.equal(created.blankets, 12);
    assert.equal(created.jackets, 5);

    // Base64-encoded JSON body support
    const b64Payload = Buffer.from(
      JSON.stringify({ location: "West YMCA", blankets: 3, jackets: 0 }),
      "utf8",
    ).toString("base64");
    const b64Res = await handler({
      routeKey: "POST /pickups",
      isBase64Encoded: true,
      body: b64Payload,
    });
    assert.equal(b64Res.statusCode, 201);

    // Validation failures -> 400 with CORS headers
    const invalidPayloads = [
      { location: "", blankets: 5, jackets: 0 },
      { location: "A".repeat(121), blankets: 5, jackets: 0 },
      { location: "Hub", blankets: 0, jackets: 0 },
      { location: "Hub", blankets: -1, jackets: 2 },
      { location: "Hub", blankets: 1.5, jackets: 2 },
      { location: "Hub", blankets: 2, jackets: 0, notes: "N".repeat(501) },
    ];

    for (const payload of invalidPayloads) {
      const badRes = await handler({
        routeKey: "POST /pickups",
        body: JSON.stringify(payload),
      });
      assert.equal(badRes.statusCode, 400);
      assertCorsHeaders(badRes.headers);
    }

    const malformedRes = await handler({
      routeKey: "POST /pickups",
      body: "{bad-json",
    });
    assert.equal(malformedRes.statusCode, 400);
    assertCorsHeaders(malformedRes.headers);
  });

  test("PATCH /pickups/{id}/claim uses ConditionExpression '#s = :open' and returns 409/404 properly", async () => {
    const docClient = createInMemoryDocClient({
      pickups: [
        { pickupId: "p1", location: "Library", blankets: 6, jackets: 2, status: "OPEN", createdAt: "2026-12-01T10:00:00.000Z" },
      ],
    });
    const handler = createHandler(docClient);

    // First claim succeeds
    const first = await handler({
      routeKey: "PATCH /pickups/{id}/claim",
      pathParameters: { id: "p1" },
      body: JSON.stringify({ volunteerName: "Alex" }),
    });
    assert.equal(first.statusCode, 200);
    assertCorsHeaders(first.headers);
    const claimed = JSON.parse(first.body).pickup;
    assert.equal(claimed.status, "CLAIMED");
    assert.equal(claimed.claimedBy, "Alex");

    const updateCmd = docClient.sentCommands.find((c) => c instanceof UpdateCommand);
    assert.equal(updateCmd.input.ConditionExpression, "#s = :open");
    assert.equal(updateCmd.input.ExpressionAttributeNames["#s"], "status");

    // Second claim triggers ConditionalCheckFailedException -> 409 with claimedBy
    const second = await handler({
      routeKey: "PATCH /pickups/{id}/claim",
      pathParameters: { id: "p1" },
      body: JSON.stringify({ volunteerName: "Jordan" }),
    });
    assert.equal(second.statusCode, 409);
    assertCorsHeaders(second.headers);
    const conflictBody = JSON.parse(second.body);
    assert.equal(conflictBody.error, "Conflict");
    assert.equal(conflictBody.currentStatus, "CLAIMED");
    assert.equal(conflictBody.claimedBy, "Alex");

    // Missing pickup -> 404
    const missing = await handler({
      routeKey: "PATCH /pickups/{id}/claim",
      pathParameters: { id: "does-not-exist" },
      body: JSON.stringify({ volunteerName: "Jordan" }),
    });
    assert.equal(missing.statusCode, 404);
    assertCorsHeaders(missing.headers);

    // Volunteer name > 120 chars -> 400
    const tooLong = await handler({
      routeKey: "PATCH /pickups/{id}/claim",
      pathParameters: { id: "p1" },
      body: JSON.stringify({ volunteerName: "V".repeat(121) }),
    });
    assert.equal(tooLong.statusCode, 400);
  });

  test("PATCH /pickups/{id}/deliver enforces #s = :claimed and clamps shelter needs at 0", async () => {
    const docClient = createInMemoryDocClient({
      pickups: [
        { pickupId: "p-open", location: "Station", blankets: 4, jackets: 1, status: "OPEN" },
        { pickupId: "p-claimed", location: "Church", blankets: 10, jackets: 8, status: "CLAIMED", claimedBy: "Alex" },
      ],
      shelters: [
        { shelterId: "s1", shelterName: "Warm Haven", address: "100 Main", neededBlankets: 6, neededJackets: 12, urgency: "HIGH" },
      ],
    });
    const handler = createHandler(docClient);

    // Guard: missing volunteerName -> 400
    const missingVolunteer = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p-claimed" },
      body: JSON.stringify({ shelterId: "s1" }),
    });
    assert.equal(missingVolunteer.statusCode, 400);
    assertCorsHeaders(missingVolunteer.headers);

    // Guard: OPEN pickup cannot be delivered -> 409
    const openAttempt = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p-open" },
      body: JSON.stringify({ shelterId: "s1", volunteerName: "Alex" }),
    });
    assert.equal(openAttempt.statusCode, 409);
    assertCorsHeaders(openAttempt.headers);

    // Deliver CLAIMED pickup -> blankets clamp to 0 (6 - 10 -> 0), jackets -> 4
    const deliverRes = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p-claimed" },
      body: JSON.stringify({ shelterId: "s1", volunteerName: "Alex" }),
    });
    assert.equal(deliverRes.statusCode, 200);
    assertCorsHeaders(deliverRes.headers);

    const deliveredBody = JSON.parse(deliverRes.body);
    assert.equal(deliveredBody.pickup.status, "DELIVERED");
    assert.equal(deliveredBody.pickup.deliveredTo, "s1");
    assert.equal(deliveredBody.shelter.neededBlankets, 0);
    assert.equal(deliveredBody.shelter.neededJackets, 4);

    const txCmd = docClient.sentCommands.find((c) => c instanceof TransactWriteCommand);
    assert.equal(
      txCmd.input.TransactItems[0].Update.ConditionExpression,
      "#s = :claimed AND claimedBy = :v",
    );
    assert.equal(
      txCmd.input.TransactItems[1].Update.ConditionExpression,
      "attribute_exists(shelterId) AND neededBlankets = :curB AND neededJackets = :curJ AND (neededBlankets > :zero OR neededJackets > :zero)",
    );

    // Re-delivering already DELIVERED pickup -> 409
    const doubleDeliver = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p-claimed" },
      body: JSON.stringify({ shelterId: "s1", volunteerName: "Alex" }),
    });
    assert.equal(doubleDeliver.statusCode, 409);

    // Missing shelter -> 404
    docClient.pickupStore.set("p-claimed-2", {
      pickupId: "p-claimed-2",
      location: "Gym",
      blankets: 2,
      jackets: 2,
      status: "CLAIMED",
      claimedBy: "Sam",
    });
    const missingShelter = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p-claimed-2" },
      body: JSON.stringify({ shelterId: "missing-shelter", volunteerName: "Sam" }),
    });
    assert.equal(missingShelter.statusCode, 404);
  });

  test("PATCH /pickups/{id}/deliver returns 409 when another volunteer tries to deliver", async () => {
    const docClient = createInMemoryDocClient({
      pickups: [
        { pickupId: "p1", location: "Library", blankets: 5, jackets: 2, status: "CLAIMED", claimedBy: "Alex" },
      ],
      shelters: [
        { shelterId: "s1", shelterName: "Warm Haven", address: "100 Main", neededBlankets: 10, neededJackets: 4, urgency: "HIGH" },
      ],
    });
    const handler = createHandler(docClient);

    const res = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p1" },
      body: JSON.stringify({ shelterId: "s1", volunteerName: "Jordan" }),
    });
    assert.equal(res.statusCode, 409);
    assertCorsHeaders(res.headers);
    const body = JSON.parse(res.body);
    assert.equal(body.error, "Conflict");
    assert.equal(body.message, "Only Alex can deliver this pickup.");
    assert.equal(body.claimedBy, "Alex");
    assert.equal(docClient.pickupStore.get("p1").status, "CLAIMED");
    assert.equal(docClient.shelterStore.get("s1").neededBlankets, 10);
  });

  test("PATCH /pickups/{id}/deliver returns 409 when delivering to an already-fulfilled shelter", async () => {
    const docClient = createInMemoryDocClient({
      pickups: [
        { pickupId: "p1", location: "Station", blankets: 5, jackets: 2, status: "CLAIMED", claimedBy: "Alex" },
      ],
      shelters: [
        { shelterId: "s-full", shelterName: "Pinecrest Hall", address: "105 Pine", neededBlankets: 0, neededJackets: 0, urgency: "LOW" },
        { shelterId: "s-almost", shelterName: "Cedar Shelter", address: "200 Cedar", neededBlankets: 2, neededJackets: 0, urgency: "MEDIUM" },
      ],
    });
    const handler = createHandler(docClient);

    // Direct attempt on already-fulfilled shelter
    const directRes = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p1" },
      body: JSON.stringify({ shelterId: "s-full", volunteerName: "Alex" }),
    });
    assert.equal(directRes.statusCode, 409);
    assertCorsHeaders(directRes.headers);
    const directBody = JSON.parse(directRes.body);
    assert.equal(directBody.error, "Conflict");
    assert.equal(
      directBody.message,
      "Pinecrest Hall is already fulfilled. Please choose another shelter.",
    );
    assert.equal(docClient.pickupStore.get("p1").status, "CLAIMED");

    // Concurrent fulfillment mid-transaction -> retry detects 0/0 and returns 409
    const originalSend = docClient.send.bind(docClient);
    let raced = false;
    docClient.send = async (command) => {
      if (command instanceof TransactWriteCommand && !raced) {
        raced = true;
        const current = docClient.shelterStore.get("s-almost");
        docClient.shelterStore.set("s-almost", { ...current, neededBlankets: 0, neededJackets: 0 });
      }
      return originalSend(command);
    };

    const raceRes = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p1" },
      body: JSON.stringify({ shelterId: "s-almost", volunteerName: "Alex" }),
    });
    assert.equal(raceRes.statusCode, 409);
    assert.equal(
      JSON.parse(raceRes.body).message,
      "Cedar Shelter is already fulfilled. Please choose another shelter.",
    );
  });

  test("PATCH /pickups/{id}/deliver retries on concurrent shelter modification", async () => {
    const docClient = createInMemoryDocClient({
      pickups: [
        { pickupId: "p1", location: "Civic Center", blankets: 5, jackets: 3, status: "CLAIMED", claimedBy: "Mia" },
      ],
      shelters: [
        { shelterId: "s1", shelterName: "Harbor Shelter", address: "42 Oak", neededBlankets: 20, neededJackets: 10, urgency: "HIGH" },
      ],
    });

    // Mutate shelter stock right before the first TransactWriteCommand executes to simulate a concurrent update.
    const originalSend = docClient.send.bind(docClient);
    let simulatedRace = false;
    docClient.send = async (command) => {
      if (command instanceof TransactWriteCommand && !simulatedRace) {
        simulatedRace = true;
        const current = docClient.shelterStore.get("s1");
        docClient.shelterStore.set("s1", { ...current, neededBlankets: 12 });
      }
      return originalSend(command);
    };

    const handler = createHandler(docClient);
    const res = await handler({
      routeKey: "PATCH /pickups/{id}/deliver",
      pathParameters: { id: "p1" },
      body: JSON.stringify({ shelterId: "s1", volunteerName: "Mia" }),
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.shelter.neededBlankets, 7); // 12 - 5
    assert.equal(body.shelter.neededJackets, 7); // 10 - 3
  });

  test("GET /shelters sorts HIGH -> MEDIUM -> LOW then createdAt and POST /shelters validates", async () => {
    const docClient = createInMemoryDocClient({
      shelters: [
        { shelterId: "s-low", shelterName: "South", address: "1 A", neededBlankets: 5, neededJackets: 5, urgency: "LOW", createdAt: "2026-12-01T09:00:00Z" },
        { shelterId: "s-high-2", shelterName: "East", address: "2 B", neededBlankets: 10, neededJackets: 5, urgency: "HIGH", createdAt: "2026-12-01T11:00:00Z" },
        { shelterId: "s-med", shelterName: "Mid", address: "3 C", neededBlankets: 8, neededJackets: 2, urgency: "MEDIUM", createdAt: "2026-12-01T08:00:00Z" },
        { shelterId: "s-high-1", shelterName: "North", address: "4 D", neededBlankets: 15, neededJackets: 7, urgency: "HIGH", createdAt: "2026-12-01T10:00:00Z" },
      ],
    });
    const handler = createHandler(docClient);

    const getRes = await handler({ routeKey: "GET /shelters" });
    assert.equal(getRes.statusCode, 200);
    assertCorsHeaders(getRes.headers);
    const { shelters } = JSON.parse(getRes.body);
    assert.deepEqual(
      shelters.map((s) => s.shelterId),
      ["s-high-1", "s-high-2", "s-med", "s-low"],
    );

    const createRes = await handler({
      routeKey: "POST /shelters",
      body: JSON.stringify({
        shelterName: "Pine Street Inn",
        address: "444 Harrison Ave",
        neededBlankets: 30,
        neededJackets: 15,
        urgency: "high",
      }),
    });
    assert.equal(createRes.statusCode, 201);
    assertCorsHeaders(createRes.headers);
    assert.equal(JSON.parse(createRes.body).shelter.urgency, "HIGH");

    const invalidShelter = await handler({
      routeKey: "POST /shelters",
      body: JSON.stringify({
        shelterName: "Bad Shelter",
        address: "123 St",
        neededBlankets: 5,
        neededJackets: 5,
        urgency: "CRITICAL",
      }),
    });
    assert.equal(invalidShelter.statusCode, 400);
    assertCorsHeaders(invalidShelter.headers);
  });

  test("returns 500 with CORS headers on unexpected DynamoDB failure", async () => {
    const failingDocClient = {
      async send() {
        throw new Error("DynamoDB network timeout");
      },
    };
    const handler = createHandler(failingDocClient);
    const res = await handler({ routeKey: "GET /pickups" });
    assert.equal(res.statusCode, 500);
    assertCorsHeaders(res.headers);
    assert.equal(JSON.parse(res.body).error, "Internal Server Error");
  });
});
