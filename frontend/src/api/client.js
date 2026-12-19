import { ApiError } from "./errors.js";
import { mockClient } from "./mockClient.js";

export { ApiError };

const rawApiUrl =
  typeof import.meta !== "undefined" && import.meta.env
    ? import.meta.env.VITE_API_URL
    : "";

export const API_BASE_URL = String(rawApiUrl ?? "")
  .trim()
  .replace(/\/+$/, "");

export const isApiConfigured = API_BASE_URL.length > 0;

async function parseResponseBody(response) {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

async function request(path, options = {}) {
  if (!isApiConfigured) {
    throw new ApiError(
      "VITE_API_URL is not configured. Switch to Mock Mode or set VITE_API_URL.",
      0,
      { error: "ConfigurationError" }
    );
  }

  const url = `${API_BASE_URL}${path}`;
  const headers = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...options.headers,
  };

  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch (err) {
    throw new ApiError(
      err?.message || "Network error while contacting API.",
      0,
      { error: "NetworkError", message: err?.message || "Failed to fetch" }
    );
  }

  const body = await parseResponseBody(response);

  if (!response.ok) {
    const message =
      (body && typeof body === "object" && (body.message || body.error)) ||
      response.statusText ||
      `Request failed with status ${response.status}`;
    throw new ApiError(String(message), response.status, body);
  }

  return body;
}

function normalizeListResponse(data, preferredKey) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    if (Array.isArray(data[preferredKey])) return data[preferredKey];
    if (Array.isArray(data.items)) return data.items;
    if (Array.isArray(data.data)) return data.data;
  }
  return [];
}

function normalizeItemResponse(data, preferredKey) {
  if (data && typeof data === "object") {
    if (data[preferredKey] && typeof data[preferredKey] === "object") {
      return data[preferredKey];
    }
    if (data.item && typeof data.item === "object") {
      return data.item;
    }
  }
  return data;
}

export const httpClient = {
  async listPickups(statusFilter) {
    const data = await request("/pickups", { method: "GET" });
    const list = normalizeListResponse(data, "pickups");
    if (statusFilter && statusFilter !== "ALL") {
      return list.filter((item) => item.status === statusFilter);
    }
    return list;
  },

  async createPickup(payload) {
    const data = await request("/pickups", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return normalizeItemResponse(data, "pickup");
  },

  async claimPickup(pickupId, payload) {
    const data = await request(
      `/pickups/${encodeURIComponent(pickupId)}/claim`,
      {
        method: "PATCH",
        body: JSON.stringify({
          volunteerName: payload?.volunteerName ?? payload?.claimedBy,
        }),
      }
    );
    return normalizeItemResponse(data, "pickup");
  },

  async deliverPickup(pickupId, payload) {
    return request(`/pickups/${encodeURIComponent(pickupId)}/deliver`, {
      method: "PATCH",
      body: JSON.stringify({
        shelterId: payload?.shelterId,
        volunteerName: payload?.volunteerName ?? payload?.claimedBy,
      }),
    });
  },

  async listShelters() {
    const data = await request("/shelters", { method: "GET" });
    return normalizeListResponse(data, "shelters");
  },

  async createShelter(payload) {
    const data = await request("/shelters", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return normalizeItemResponse(data, "shelter");
  },

  async getDashboard() {
    const [pickups, shelters] = await Promise.all([
      this.listPickups(),
      this.listShelters(),
    ]);
    return { pickups, shelters };
  },
};

/**
 * Returns the active API client based on VITE_API_URL configuration and UI toggle.
 * Defaults to mockClient when VITE_API_URL is unset.
 */
export function getApiClient(useMock = !isApiConfigured) {
  if (!isApiConfigured || useMock) {
    return mockClient;
  }
  return httpClient;
}
