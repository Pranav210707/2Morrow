import crypto from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

const DEFAULT_PICKUPS_TABLE = "WinterPickups";
const DEFAULT_SHELTERS_TABLE = "ShelterNeeds";
const MAX_TEXT_LENGTH = 120;
const MAX_NOTES_LENGTH = 500;
const MAX_DELIVER_RETRIES = 5;

const URGENCY_RANK = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
};

export const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
};

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: { ...CORS_HEADERS },
    body: statusCode === 204 ? "" : JSON.stringify(payload),
  };
}

function badRequest(message) {
  return jsonResponse(400, { error: "Bad Request", message });
}

function notFound(message) {
  return jsonResponse(404, { error: "Not Found", message });
}

function conflict(message, extra = {}) {
  return jsonResponse(409, { error: "Conflict", message, ...extra });
}

function validateRequiredString(value, fieldName, maxLength = MAX_TEXT_LENGTH) {
  if (typeof value !== "string") {
    return { error: `${fieldName} is required and must be a string.` };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { error: `${fieldName} cannot be empty.` };
  }
  if (trimmed.length > maxLength) {
    return { error: `${fieldName} must be at most ${maxLength} characters.` };
  }
  return { value: trimmed };
}

function validateOptionalString(value, fieldName, maxLength = MAX_NOTES_LENGTH) {
  if (value === undefined || value === null) {
    return { value: "" };
  }
  if (typeof value !== "string") {
    return { error: `${fieldName} must be a string.` };
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    return { error: `${fieldName} must be at most ${maxLength} characters.` };
  }
  return { value: trimmed };
}

function validateNonNegativeInt(value, fieldName, { required = true } = {}) {
  if (value === undefined) {
    if (!required) {
      return { value: 0 };
    }
    return { error: `${fieldName} is required and must be a non-negative integer.` };
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return { error: `${fieldName} must be a non-negative integer.` };
  }
  return { value };
}

function parseJsonBody(event) {
  if (event?.body === undefined || event?.body === null || event?.body === "") {
    return { value: {} };
  }

  let raw = event.body;
  if (event.isBase64Encoded) {
    raw = Buffer.from(raw, "base64").toString("utf8");
  }

  if (typeof raw === "object" && !Array.isArray(raw)) {
    return { value: raw };
  }

  if (typeof raw !== "string") {
    return { error: "Invalid request body." };
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: "Request body must be a JSON object." };
    }
    return { value: parsed };
  } catch {
    return { error: "Malformed JSON in request body." };
  }
}

function extractPickupId(event) {
  const fromParams = event?.pathParameters?.id;
  if (typeof fromParams === "string" && fromParams.trim()) {
    return decodeURIComponent(fromParams.trim());
  }
  const rawPath = event?.rawPath || event?.path || "";
  const match = rawPath.match(/^\/pickups\/([^/]+)\/(?:claim|deliver)$/);
  return match ? decodeURIComponent(match[1]) : "";
}

function isAwsError(err, code) {
  return (
    err?.name === code ||
    err?.Code === code ||
    (typeof err?.__type === "string" && err.__type.includes(code))
  );
}

async function scanAll(docClient, tableName) {
  const items = [];
  let exclusiveStartKey;

  do {
    const result = await docClient.send(
      new ScanCommand({
        TableName: tableName,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      }),
    );
    if (Array.isArray(result?.Items)) {
      items.push(...result.Items);
    }
    exclusiveStartKey = result?.LastEvaluatedKey;
  } while (exclusiveStartKey);

  return items;
}

/**
 * Creates an API Gateway HTTP API v2 Lambda handler bound to the provided DynamoDBDocumentClient.
 * @param {import("@aws-sdk/lib-dynamodb").DynamoDBDocumentClient} docClient
 */
export function createHandler(docClient) {
  const pickupsTable = process.env.PICKUPS_TABLE || DEFAULT_PICKUPS_TABLE;
  const sheltersTable = process.env.SHELTERS_TABLE || DEFAULT_SHELTERS_TABLE;

  async function handleGetPickups() {
    const items = await scanAll(docClient, pickupsTable);
    items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    return jsonResponse(200, { pickups: items });
  }

  async function handleCreatePickup(body) {
    const location = validateRequiredString(body.location, "location", MAX_TEXT_LENGTH);
    if (location.error) return badRequest(location.error);

    const blankets = validateNonNegativeInt(body.blankets, "blankets", { required: false });
    if (blankets.error) return badRequest(blankets.error);

    const jackets = validateNonNegativeInt(body.jackets, "jackets", { required: false });
    if (jackets.error) return badRequest(jackets.error);

    if (blankets.value + jackets.value < 1) {
      return badRequest("At least 1 blanket or jacket is required.");
    }

    const notes = validateOptionalString(body.notes, "notes", MAX_NOTES_LENGTH);
    if (notes.error) return badRequest(notes.error);

    const now = new Date().toISOString();
    const pickup = {
      pickupId: crypto.randomUUID(),
      location: location.value,
      blankets: blankets.value,
      jackets: jackets.value,
      notes: notes.value,
      status: "OPEN",
      createdAt: now,
    };

    await docClient.send(
      new PutCommand({
        TableName: pickupsTable,
        Item: pickup,
      }),
    );

    return jsonResponse(201, { pickup });
  }

  async function handleClaimPickup(pickupId, body) {
    const idCheck = validateRequiredString(pickupId, "pickupId", MAX_TEXT_LENGTH);
    if (idCheck.error) return badRequest(idCheck.error);

    const volunteerName = validateRequiredString(body.volunteerName, "volunteerName", MAX_TEXT_LENGTH);
    if (volunteerName.error) return badRequest(volunteerName.error);

    const now = new Date().toISOString();

    try {
      const result = await docClient.send(
        new UpdateCommand({
          TableName: pickupsTable,
          Key: { pickupId: idCheck.value },
          ConditionExpression: "#s = :open",
          UpdateExpression: "SET #s = :claimed, claimedBy = :volunteerName, claimedAt = :now",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":open": "OPEN",
            ":claimed": "CLAIMED",
            ":volunteerName": volunteerName.value,
            ":now": now,
          },
          ReturnValues: "ALL_NEW",
        }),
      );

      return jsonResponse(200, { pickup: result.Attributes });
    } catch (err) {
      if (!isAwsError(err, "ConditionalCheckFailedException")) {
        throw err;
      }

      const existing = await docClient.send(
        new GetCommand({
          TableName: pickupsTable,
          Key: { pickupId: idCheck.value },
        }),
      );

      if (!existing?.Item) {
        return notFound("Pickup not found.");
      }

      return conflict("Too late! This pickup was already claimed by another volunteer.", {
        currentStatus: existing.Item.status,
        claimedBy: existing.Item.claimedBy ?? null,
      });
    }
  }

  async function handleDeliverPickup(pickupId, body) {
    const idCheck = validateRequiredString(pickupId, "pickupId", MAX_TEXT_LENGTH);
    if (idCheck.error) return badRequest(idCheck.error);

    const shelterId = validateRequiredString(body.shelterId, "shelterId", MAX_TEXT_LENGTH);
    if (shelterId.error) return badRequest(shelterId.error);

    const volunteerName = validateRequiredString(
      body.volunteerName,
      "volunteerName",
      MAX_TEXT_LENGTH,
    );
    if (volunteerName.error) return badRequest(volunteerName.error);

    for (let attempt = 0; attempt < MAX_DELIVER_RETRIES; attempt += 1) {
      const [pickupRes, shelterRes] = await Promise.all([
        docClient.send(new GetCommand({ TableName: pickupsTable, Key: { pickupId: idCheck.value } })),
        docClient.send(new GetCommand({ TableName: sheltersTable, Key: { shelterId: shelterId.value } })),
      ]);

      const pickup = pickupRes?.Item;
      if (!pickup) {
        return notFound("Pickup not found.");
      }

      const shelter = shelterRes?.Item;
      if (!shelter) {
        return notFound("Shelter not found.");
      }

      if (pickup.status !== "CLAIMED") {
        const message =
          pickup.status === "DELIVERED"
            ? "This pickup has already been delivered."
            : "Only claimed pickups can be marked as delivered.";
        return conflict(message, {
          currentStatus: pickup.status,
          claimedBy: pickup.claimedBy ?? null,
        });
      }

      if (pickup.claimedBy !== volunteerName.value) {
        return conflict(`Only ${pickup.claimedBy || "the claiming volunteer"} can deliver this pickup.`, {
          currentStatus: pickup.status,
          claimedBy: pickup.claimedBy ?? null,
        });
      }

      const curBlankets = shelter.neededBlankets ?? 0;
      const curJackets = shelter.neededJackets ?? 0;
      if (curBlankets <= 0 && curJackets <= 0) {
        return conflict(
          `${shelter.shelterName || "This shelter"} is already fulfilled. Please choose another shelter.`,
          { shelterId: shelter.shelterId },
        );
      }

      const newBlankets = Math.max(0, curBlankets - (pickup.blankets ?? 0));
      const newJackets = Math.max(0, curJackets - (pickup.jackets ?? 0));
      const now = new Date().toISOString();

      try {
        await docClient.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: pickupsTable,
                  Key: { pickupId: idCheck.value },
                  ConditionExpression: "#s = :claimed AND claimedBy = :v",
                  UpdateExpression:
                    "SET #s = :delivered, deliveredTo = :shelterId, deliveredAt = :now",
                  ExpressionAttributeNames: { "#s": "status" },
                  ExpressionAttributeValues: {
                    ":claimed": "CLAIMED",
                    ":v": volunteerName.value,
                    ":delivered": "DELIVERED",
                    ":shelterId": shelterId.value,
                    ":now": now,
                  },
                },
              },
              {
                Update: {
                  TableName: sheltersTable,
                  Key: { shelterId: shelterId.value },
                  ConditionExpression:
                    "attribute_exists(shelterId) AND neededBlankets = :curB AND neededJackets = :curJ AND (neededBlankets > :zero OR neededJackets > :zero)",
                  UpdateExpression:
                    "SET neededBlankets = :newB, neededJackets = :newJ, updatedAt = :now",
                  ExpressionAttributeValues: {
                    ":curB": curBlankets,
                    ":curJ": curJackets,
                    ":zero": 0,
                    ":newB": newBlankets,
                    ":newJ": newJackets,
                    ":now": now,
                  },
                },
              },
            ],
          }),
        );

        return jsonResponse(200, {
          pickup: {
            ...pickup,
            status: "DELIVERED",
            deliveredTo: shelterId.value,
            deliveredAt: now,
          },
          shelter: {
            ...shelter,
            neededBlankets: newBlankets,
            neededJackets: newJackets,
            updatedAt: now,
          },
        });
      } catch (err) {
        if (!isAwsError(err, "TransactionCanceledException")) {
          throw err;
        }

        // Cancellation reason 0 is the pickup condition (#s = :claimed AND claimedBy = :v).
        const pickupReason = err?.CancellationReasons?.[0]?.Code;
        if (pickupReason === "ConditionalCheckFailed") {
          const latestPickup = await docClient.send(
            new GetCommand({ TableName: pickupsTable, Key: { pickupId: idCheck.value } }),
          );
          if (!latestPickup?.Item) {
            return notFound("Pickup not found.");
          }
          if (
            latestPickup.Item.status === "CLAIMED" &&
            latestPickup.Item.claimedBy !== volunteerName.value
          ) {
            return conflict(
              `Only ${latestPickup.Item.claimedBy || "the claiming volunteer"} can deliver this pickup.`,
              {
                currentStatus: latestPickup.Item.status,
                claimedBy: latestPickup.Item.claimedBy ?? null,
              },
            );
          }
          return conflict("Pickup status changed before delivery could complete.", {
            currentStatus: latestPickup.Item.status,
            claimedBy: latestPickup.Item.claimedBy ?? null,
          });
        }
      }
    }

    return conflict("Shelter needs changed concurrently. Please retry delivery.");
  }

  async function handleGetShelters() {
    const items = await scanAll(docClient, sheltersTable);
    items.sort((a, b) => {
      const rankDiff = (URGENCY_RANK[a.urgency] ?? 99) - (URGENCY_RANK[b.urgency] ?? 99);
      if (rankDiff !== 0) return rankDiff;
      return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
    });
    return jsonResponse(200, { shelters: items });
  }

  async function handleCreateShelter(body) {
    const shelterName = validateRequiredString(body.shelterName, "shelterName", MAX_TEXT_LENGTH);
    if (shelterName.error) return badRequest(shelterName.error);

    const address = validateRequiredString(body.address, "address", MAX_TEXT_LENGTH);
    if (address.error) return badRequest(address.error);

    const neededBlankets = validateNonNegativeInt(body.neededBlankets, "neededBlankets");
    if (neededBlankets.error) return badRequest(neededBlankets.error);

    const neededJackets = validateNonNegativeInt(body.neededJackets, "neededJackets");
    if (neededJackets.error) return badRequest(neededJackets.error);

    const rawUrgency = typeof body.urgency === "string" ? body.urgency.trim().toUpperCase() : "";
    if (!Object.hasOwn(URGENCY_RANK, rawUrgency)) {
      return badRequest("urgency must be one of HIGH, MEDIUM, or LOW.");
    }

    const now = new Date().toISOString();
    const shelter = {
      shelterId: crypto.randomUUID(),
      shelterName: shelterName.value,
      address: address.value,
      neededBlankets: neededBlankets.value,
      neededJackets: neededJackets.value,
      urgency: rawUrgency,
      createdAt: now,
      updatedAt: now,
    };

    await docClient.send(
      new PutCommand({
        TableName: sheltersTable,
        Item: shelter,
      }),
    );

    return jsonResponse(201, { shelter });
  }

  return async function handler(event) {
    const method = event?.requestContext?.http?.method;
    const routeKey = event?.routeKey;

    if (method === "OPTIONS" || (typeof routeKey === "string" && routeKey.startsWith("OPTIONS "))) {
      return jsonResponse(204, "");
    }

    try {
      switch (routeKey) {
        case "GET /pickups":
          return await handleGetPickups();

        case "POST /pickups": {
          const parsed = parseJsonBody(event);
          if (parsed.error) return badRequest(parsed.error);
          return await handleCreatePickup(parsed.value);
        }

        case "PATCH /pickups/{id}/claim": {
          const parsed = parseJsonBody(event);
          if (parsed.error) return badRequest(parsed.error);
          return await handleClaimPickup(extractPickupId(event), parsed.value);
        }

        case "PATCH /pickups/{id}/deliver": {
          const parsed = parseJsonBody(event);
          if (parsed.error) return badRequest(parsed.error);
          return await handleDeliverPickup(extractPickupId(event), parsed.value);
        }

        case "GET /shelters":
          return await handleGetShelters();

        case "POST /shelters": {
          const parsed = parseJsonBody(event);
          if (parsed.error) return badRequest(parsed.error);
          return await handleCreateShelter(parsed.value);
        }

        default:
          return notFound(`Unsupported route: ${routeKey || "unknown"}`);
      }
    } catch (err) {
      console.error("Unhandled Lambda error:", err);
      return jsonResponse(500, {
        error: "Internal Server Error",
        message: "An unexpected error occurred.",
      });
    }
  };
}

const defaultDocClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const handler = createHandler(defaultDocClient);
