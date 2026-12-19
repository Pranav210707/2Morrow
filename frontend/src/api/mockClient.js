import { ApiError } from "./errors.js";

export const MOCK_STORAGE_KEY = "bwdt_mock_db_v1";
export const MAX_SHORT_TEXT_LENGTH = 120;
export const MAX_NOTES_LENGTH = 500;
export const MAX_ITEM_COUNT = 10000;
export const URGENCY_LEVELS = ["HIGH", "MEDIUM", "LOW"];

let inMemoryFallbackRaw = null;

function getStorage() {
  try {
    if (typeof globalThis !== "undefined" && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return null;
}

function buildSeedDb() {
  const now = Date.now();
  const minsAgo = (m) => new Date(now - m * 60_000).toISOString();

  return {
    shelters: [
      {
        shelterId: "shelter-1",
        shelterName: "Frostline Warming Center",
        address: "412 Cedar St, Downtown",
        urgency: "HIGH",
        neededBlankets: 24,
        neededJackets: 10,
        createdAt: minsAgo(360),
        updatedAt: minsAgo(90),
      },
      {
        shelterId: "shelter-2",
        shelterName: "Harborview Night Haven",
        address: "1890 Dockside Ave, Pier 4",
        urgency: "HIGH",
        neededBlankets: 15,
        neededJackets: 6,
        createdAt: minsAgo(300),
        updatedAt: minsAgo(75),
      },
      {
        shelterId: "shelter-3",
        shelterName: "St. Jude Winter Annex",
        address: "730 Birchwood Blvd",
        urgency: "MEDIUM",
        neededBlankets: 18,
        neededJackets: 8,
        createdAt: minsAgo(260),
        updatedAt: minsAgo(60),
      },
      {
        shelterId: "shelter-4",
        shelterName: "Northgate Youth Outreach",
        address: "225 Alder Ln, Suite B",
        urgency: "MEDIUM",
        neededBlankets: 10,
        neededJackets: 12,
        createdAt: minsAgo(210),
        updatedAt: minsAgo(50),
      },
      {
        shelterId: "shelter-5",
        shelterName: "Riverbend Community Safe House",
        address: "940 Willow Creek Rd",
        urgency: "LOW",
        neededBlankets: 8,
        neededJackets: 4,
        createdAt: minsAgo(180),
        updatedAt: minsAgo(45),
      },
      {
        shelterId: "shelter-6",
        shelterName: "Pinecrest Day Warming Hall",
        address: "105 Pinecrest Plaza",
        urgency: "LOW",
        neededBlankets: 0,
        neededJackets: 0,
        createdAt: minsAgo(420),
        updatedAt: minsAgo(40),
      },
    ],
    pickups: [
      {
        pickupId: "pickup-1",
        location: "1420 Maple Ridge Rd (Elementary PTA Office)",
        blankets: 15,
        jackets: 6,
        notes:
          "Donor: Maple Ridge PTA. 15 heavy fleece & wool blankets plus 6 winter parkas by front reception desk.",
        status: "OPEN",
        createdAt: minsAgo(95),
      },
      {
        pickupId: "pickup-2",
        location: "318 Summit Ave, Apt 2B",
        blankets: 8,
        jackets: 4,
        notes:
          "Donor: Elena Rostova. Brand-new thermal blankets and 4 insulated jackets on covered porch.",
        status: "OPEN",
        createdAt: minsAgo(80),
      },
      {
        pickupId: "pickup-3",
        location: "905 Commerce Way, Loading Dock B",
        blankets: 20,
        jackets: 10,
        notes:
          "Donor: Cascade Outdoor Co-op. Insulated camp blankets and winter shells from clearance drive.",
        status: "OPEN",
        createdAt: minsAgo(55),
      },
      {
        pickupId: "pickup-4",
        location: "612 Birch Terrace",
        blankets: 6,
        jackets: 2,
        notes:
          "Donor: Marcus & Priya Chen. Freshly laundered down comforters and 2 wool coats after 10 AM.",
        status: "OPEN",
        createdAt: minsAgo(35),
      },
      {
        pickupId: "pickup-5",
        location: "1104 Oak St (St. Mark's Fellowship Hall)",
        blankets: 12,
        jackets: 5,
        notes:
          "12 quilted winter blankets packed in 3 large totes inside side vestibule.",
        status: "CLAIMED",
        claimedBy: "Jordan Taylor",
        claimedAt: minsAgo(25),
        createdAt: minsAgo(140),
      },
      {
        pickupId: "pickup-6",
        location: "550 Market St, Suite 100 (Westside Rotary)",
        blankets: 14,
        jackets: 8,
        notes: "14 heavyweight wool-blend blankets, tagged and bundled.",
        status: "DELIVERED",
        claimedBy: "Samira Patel",
        claimedAt: minsAgo(110),
        deliveredTo: "shelter-6",
        deliveredAt: minsAgo(40),
        createdAt: minsAgo(200),
      },
    ],
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readDb() {
  const storage = getStorage();
  try {
    const raw = storage ? storage.getItem(MOCK_STORAGE_KEY) : inMemoryFallbackRaw;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        Array.isArray(parsed.pickups) &&
        Array.isArray(parsed.shelters) &&
        parsed.pickups.every((p) => typeof p.pickupId === "string") &&
        parsed.shelters.every((s) => typeof s.shelterId === "string")
      ) {
        return parsed;
      }
    }
  } catch {
    // Re-seed if storage payload was corrupted or from an older schema
  }

  const seeded = buildSeedDb();
  writeDb(seeded);
  return seeded;
}

function writeDb(db) {
  const serialized = JSON.stringify(db);
  const storage = getStorage();
  if (storage) {
    storage.setItem(MOCK_STORAGE_KEY, serialized);
  } else {
    inMemoryFallbackRaw = serialized;
  }
}

function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function validateRequiredString(value, fieldName, maxLength = MAX_SHORT_TEXT_LENGTH) {
  if (typeof value !== "string") {
    const message = `${fieldName} is required and must be a string.`;
    throw new ApiError(message, 400, { error: "Bad Request", message });
  }
  const trimmed = value.trim();
  if (!trimmed) {
    const message = `${fieldName} cannot be empty.`;
    throw new ApiError(message, 400, { error: "Bad Request", message });
  }
  if (trimmed.length > maxLength) {
    const message = `${fieldName} must be at most ${maxLength} characters.`;
    throw new ApiError(message, 400, { error: "Bad Request", message });
  }
  return trimmed;
}

function validateOptionalString(value, fieldName, maxLength = MAX_NOTES_LENGTH) {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    const message = `${fieldName} must be a string.`;
    throw new ApiError(message, 400, { error: "Bad Request", message });
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    const message = `${fieldName} must be at most ${maxLength} characters.`;
    throw new ApiError(message, 400, { error: "Bad Request", message });
  }
  return trimmed;
}

function validateNonNegativeInt(value, fieldName, { required = true } = {}) {
  if (value === undefined || value === null || value === "") {
    if (!required) return 0;
    const message = `${fieldName} is required and must be a non-negative integer.`;
    throw new ApiError(message, 400, { error: "Bad Request", message });
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(num) || num < 0 || num > MAX_ITEM_COUNT) {
    const message = `${fieldName} must be a non-negative integer (0-${MAX_ITEM_COUNT}).`;
    throw new ApiError(message, 400, { error: "Bad Request", message });
  }
  return num;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const mockClient = {
  async listPickups(statusFilter) {
    await delay(40);
    const db = readDb();
    const pickups = clone(db.pickups).sort((a, b) =>
      (b.createdAt ?? "").localeCompare(a.createdAt ?? "")
    );
    if (statusFilter && statusFilter !== "ALL") {
      return pickups.filter((p) => p.status === statusFilter);
    }
    return pickups;
  },

  async createPickup(payload) {
    await delay(40);
    const location = validateRequiredString(
      payload?.location,
      "location",
      MAX_SHORT_TEXT_LENGTH
    );
    const blankets = validateNonNegativeInt(payload?.blankets, "blankets", {
      required: false,
    });
    const jackets = validateNonNegativeInt(payload?.jackets, "jackets", {
      required: false,
    });
    if (blankets + jackets < 1) {
      const message = "At least 1 blanket or jacket is required.";
      throw new ApiError(message, 400, { error: "Bad Request", message });
    }
    const notes = validateOptionalString(
      payload?.notes,
      "notes",
      MAX_NOTES_LENGTH
    );

    const pickup = {
      pickupId: generateId(),
      location,
      blankets,
      jackets,
      notes,
      status: "OPEN",
      createdAt: new Date().toISOString(),
    };

    const db = readDb();
    db.pickups.unshift(pickup);
    writeDb(db);
    return clone(pickup);
  },

  async claimPickup(pickupId, payload) {
    await delay(40);
    const cleanId = validateRequiredString(
      pickupId,
      "pickupId",
      MAX_SHORT_TEXT_LENGTH
    );
    const volunteerName = validateRequiredString(
      payload?.volunteerName ?? payload?.claimedBy,
      "volunteerName",
      MAX_SHORT_TEXT_LENGTH
    );

    // Read synchronously right before check-and-write so concurrent tabs share real state
    const db = readDb();
    const index = db.pickups.findIndex((p) => p.pickupId === cleanId);
    if (index === -1) {
      throw new ApiError("Pickup not found.", 404, {
        error: "Not Found",
        message: "Pickup not found.",
      });
    }

    const existing = db.pickups[index];
    // Mirrors DynamoDB ConditionExpression: #s = :open
    if (existing.status !== "OPEN") {
      throw new ApiError(
        "Too late! This pickup was already claimed by another volunteer.",
        409,
        {
          error: "Conflict",
          message:
            "Too late! This pickup was already claimed by another volunteer.",
          currentStatus: existing.status,
          claimedBy: existing.claimedBy ?? null,
        }
      );
    }

    const now = new Date().toISOString();
    const updated = {
      ...existing,
      status: "CLAIMED",
      claimedBy: volunteerName,
      claimedAt: now,
    };

    db.pickups[index] = updated;
    writeDb(db);
    return clone(updated);
  },

  async deliverPickup(pickupId, payload) {
    await delay(40);
    const cleanId = validateRequiredString(
      pickupId,
      "pickupId",
      MAX_SHORT_TEXT_LENGTH
    );
    const shelterId = validateRequiredString(
      payload?.shelterId,
      "shelterId",
      MAX_SHORT_TEXT_LENGTH
    );
    const volunteerName = validateRequiredString(
      payload?.volunteerName ?? payload?.claimedBy,
      "volunteerName",
      MAX_SHORT_TEXT_LENGTH
    );

    const db = readDb();
    const pickupIndex = db.pickups.findIndex((p) => p.pickupId === cleanId);
    if (pickupIndex === -1) {
      throw new ApiError("Pickup not found.", 404, {
        error: "Not Found",
        message: "Pickup not found.",
      });
    }

    const shelterIndex = db.shelters.findIndex(
      (s) => s.shelterId === shelterId
    );
    if (shelterIndex === -1) {
      throw new ApiError("Shelter not found.", 404, {
        error: "Not Found",
        message: "Shelter not found.",
      });
    }

    const existingPickup = db.pickups[pickupIndex];
    // Mirrors DynamoDB ConditionExpression: #s = :claimed AND claimedBy = :v
    if (existingPickup.status !== "CLAIMED") {
      const message =
        existingPickup.status === "DELIVERED"
          ? "This pickup has already been delivered."
          : "Only claimed pickups can be marked as delivered.";
      throw new ApiError(message, 409, {
        error: "Conflict",
        message,
        currentStatus: existingPickup.status,
        claimedBy: existingPickup.claimedBy ?? null,
      });
    }

    if (existingPickup.claimedBy !== volunteerName) {
      const message = `Only ${
        existingPickup.claimedBy || "the claiming volunteer"
      } can deliver this pickup.`;
      throw new ApiError(message, 409, {
        error: "Conflict",
        message,
        currentStatus: existingPickup.status,
        claimedBy: existingPickup.claimedBy ?? null,
      });
    }

    const existingShelter = db.shelters[shelterIndex];
    const curBlankets = existingShelter.neededBlankets ?? 0;
    const curJackets = existingShelter.neededJackets ?? 0;
    if (curBlankets <= 0 && curJackets <= 0) {
      const message = `${
        existingShelter.shelterName || "This shelter"
      } is already fulfilled. Please choose another shelter.`;
      throw new ApiError(message, 409, {
        error: "Conflict",
        message,
        shelterId: existingShelter.shelterId,
      });
    }

    const now = new Date().toISOString();

    const updatedPickup = {
      ...existingPickup,
      status: "DELIVERED",
      deliveredTo: shelterId,
      deliveredAt: now,
    };

    const updatedShelter = {
      ...existingShelter,
      neededBlankets: Math.max(
        0,
        (existingShelter.neededBlankets ?? 0) - (existingPickup.blankets ?? 0)
      ),
      neededJackets: Math.max(
        0,
        (existingShelter.neededJackets ?? 0) - (existingPickup.jackets ?? 0)
      ),
      updatedAt: now,
    };

    db.pickups[pickupIndex] = updatedPickup;
    db.shelters[shelterIndex] = updatedShelter;
    writeDb(db);

    return {
      pickup: clone(updatedPickup),
      shelter: clone(updatedShelter),
    };
  },

  async listShelters() {
    await delay(40);
    const db = readDb();
    return clone(db.shelters);
  },

  async createShelter(payload) {
    await delay(40);
    const shelterName = validateRequiredString(
      payload?.shelterName,
      "shelterName",
      MAX_SHORT_TEXT_LENGTH
    );
    const address = validateRequiredString(
      payload?.address,
      "address",
      MAX_SHORT_TEXT_LENGTH
    );
    const neededBlankets = validateNonNegativeInt(
      payload?.neededBlankets,
      "neededBlankets"
    );
    const neededJackets = validateNonNegativeInt(
      payload?.neededJackets,
      "neededJackets"
    );
    const rawUrgency =
      typeof payload?.urgency === "string"
        ? payload.urgency.trim().toUpperCase()
        : "";
    if (!URGENCY_LEVELS.includes(rawUrgency)) {
      const message = "urgency must be one of HIGH, MEDIUM, or LOW.";
      throw new ApiError(message, 400, { error: "Bad Request", message });
    }

    const now = new Date().toISOString();
    const shelter = {
      shelterId: generateId(),
      shelterName,
      address,
      neededBlankets,
      neededJackets,
      urgency: rawUrgency,
      createdAt: now,
      updatedAt: now,
    };

    const db = readDb();
    db.shelters.unshift(shelter);
    writeDb(db);
    return clone(shelter);
  },

  async getDashboard() {
    const [pickups, shelters] = await Promise.all([
      this.listPickups(),
      this.listShelters(),
    ]);
    return { pickups, shelters };
  },

  resetSeedData() {
    const seeded = buildSeedDb();
    writeDb(seeded);
    return clone(seeded);
  },
};
