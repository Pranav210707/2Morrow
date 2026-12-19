import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  HandHeart,
  Layers,
  Loader2,
  MapPin,
  Package,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Snowflake,
  Truck,
  User,
  X,
} from "lucide-react";
import {
  API_BASE_URL,
  ApiError,
  getApiClient,
  isApiConfigured,
} from "./api/client.js";
import { MAX_SHORT_TEXT_LENGTH, mockClient } from "./api/mockClient.js";
import { LogDonationModal } from "./components/LogDonationModal.jsx";
import { AddShelterModal } from "./components/AddShelterModal.jsx";

const VOLUNTEER_STORAGE_KEY = "bwdt_volunteer_name";

const PICKUP_TABS = [
  { id: "ALL", label: "All" },
  { id: "OPEN", label: "Open" },
  { id: "CLAIMED", label: "Claimed" },
  { id: "DELIVERED", label: "Delivered" },
];

const URGENCY_RANK = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
};

const URGENCY_STYLES = {
  HIGH: {
    badge: "bg-rose-100 text-rose-800 border-rose-200",
    border: "border-rose-200/80",
    countText: "text-rose-700",
    dot: "bg-rose-500",
  },
  MEDIUM: {
    badge: "bg-amber-100 text-amber-800 border-amber-200",
    border: "border-amber-200/80",
    countText: "text-amber-700",
    dot: "bg-amber-500",
  },
  LOW: {
    badge: "bg-sky-100 text-sky-800 border-sky-200",
    border: "border-sky-200/80",
    countText: "text-sky-700",
    dot: "bg-sky-500",
  },
};

const STATUS_STYLES = {
  OPEN: "bg-sky-100 text-sky-800 border-sky-200",
  CLAIMED: "bg-amber-100 text-amber-800 border-amber-200",
  DELIVERED: "bg-emerald-100 text-emerald-800 border-emerald-200",
};

function readVolunteerFromSession() {
  try {
    return sessionStorage.getItem(VOLUNTEER_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function writeVolunteerToSession(name) {
  try {
    sessionStorage.setItem(VOLUNTEER_STORAGE_KEY, name);
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

function formatRelativeTime(isoString) {
  if (!isoString) return "";
  const timestamp = new Date(isoString).getTime();
  if (Number.isNaN(timestamp)) return "";
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return "just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

function isShelterFulfilled(shelter) {
  return (
    Number(shelter.neededBlankets || 0) <= 0 &&
    Number(shelter.neededJackets || 0) <= 0
  );
}

function sortShelters(list) {
  return [...list].sort((a, b) => {
    const rankA = URGENCY_RANK[a.urgency] ?? 99;
    const rankB = URGENCY_RANK[b.urgency] ?? 99;
    if (rankA !== rankB) return rankA - rankB;

    const aFulfilled = isShelterFulfilled(a) ? 1 : 0;
    const bFulfilled = isShelterFulfilled(b) ? 1 : 0;
    if (aFulfilled !== bFulfilled) return aFulfilled - bFulfilled;

    const needDiff =
      Number(b.neededBlankets || 0) +
      Number(b.neededJackets || 0) -
      (Number(a.neededBlankets || 0) + Number(a.neededJackets || 0));
    if (needDiff !== 0) return needDiff;

    return String(a.shelterName || "").localeCompare(
      String(b.shelterName || "")
    );
  });
}

export default function App() {
  const [useMock, setUseMock] = useState(!isApiConfigured);
  const [volunteerName, setVolunteerName] = useState(readVolunteerFromSession);
  const [volunteerPromptError, setVolunteerPromptError] = useState("");
  const [autoSync, setAutoSync] = useState(false);

  const [pickups, setPickups] = useState([]);
  const [shelters, setShelters] = useState([]);
  const [activeTab, setActiveTab] = useState("ALL");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const [claimingId, setClaimingId] = useState(null);
  const [deliveringId, setDeliveringId] = useState(null);
  const [selectedShelters, setSelectedShelters] = useState({});
  const [pickupActionErrors, setPickupActionErrors] = useState({});

  const [conflictAlert, setConflictAlert] = useState(null);
  const [generalError, setGeneralError] = useState("");
  const [successToast, setSuccessToast] = useState("");

  const [isDonationModalOpen, setIsDonationModalOpen] = useState(false);
  const [isShelterModalOpen, setIsShelterModalOpen] = useState(false);

  const volunteerInputRef = useRef(null);
  const syncInFlightRef = useRef(false);
  const requestSeqRef = useRef(0);

  const apiClient = useMemo(() => getApiClient(useMock), [useMock]);

  const loadDashboard = useCallback(
    async ({
      quiet = false,
      preserveAlerts = false,
      skipIfBusy = false,
    } = {}) => {
      if (skipIfBusy && syncInFlightRef.current) return null;
      const requestId = ++requestSeqRef.current;
      syncInFlightRef.current = true;

      if (!quiet) {
        setRefreshing(true);
      }
      if (!preserveAlerts) {
        setGeneralError("");
      }

      try {
        const { pickups: nextPickups, shelters: nextShelters } =
          await apiClient.getDashboard();
        if (requestId !== requestSeqRef.current) {
          return null;
        }
        const safePickups = Array.isArray(nextPickups) ? nextPickups : [];
        const safeShelters = Array.isArray(nextShelters) ? nextShelters : [];
        setPickups(safePickups);
        setShelters(safeShelters);
        setLastSyncedAt(new Date());
        return { pickups: safePickups, shelters: safeShelters };
      } catch (err) {
        if (requestId !== requestSeqRef.current) {
          return null;
        }
        setGeneralError(
          err?.message || "Unable to load winter drive dashboard data."
        );
        return null;
      } finally {
        if (requestId === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          syncInFlightRef.current = false;
        }
      }
    },
    [apiClient]
  );

  useEffect(() => {
    setLoading(true);
    loadDashboard({ quiet: false });
  }, [loadDashboard]);

  useEffect(() => {
    if (!autoSync) return undefined;
    const intervalId = window.setInterval(() => {
      loadDashboard({ quiet: true, preserveAlerts: true, skipIfBusy: true });
    }, 5000);
    return () => window.clearInterval(intervalId);
  }, [autoSync, loadDashboard]);

  useEffect(() => {
    if (!successToast) return undefined;
    const timeoutId = window.setTimeout(() => setSuccessToast(""), 4000);
    return () => window.clearTimeout(timeoutId);
  }, [successToast]);

  const handleVolunteerChange = (event) => {
    const nextValue = event.target.value.slice(0, MAX_SHORT_TEXT_LENGTH);
    setVolunteerName(nextValue);
    writeVolunteerToSession(nextValue);
    if (volunteerPromptError && nextValue.trim()) {
      setVolunteerPromptError("");
    }
  };

  const sortedShelters = useMemo(() => sortShelters(shelters), [shelters]);

  const shelterById = useMemo(() => {
    const map = new Map();
    for (const s of shelters) {
      map.set(s.shelterId, s);
    }
    return map;
  }, [shelters]);

  const stats = useMemo(() => {
    const openPickupsList = pickups.filter((p) => p.status === "OPEN");
    const claimedCount = pickups.filter((p) => p.status === "CLAIMED").length;
    const deliveredCount = pickups.filter(
      (p) => p.status === "DELIVERED"
    ).length;

    const totalBlanketsAvailable = openPickupsList.reduce(
      (sum, pickup) => sum + (Number(pickup.blankets) || 0),
      0
    );

    const totalJacketsAvailable = openPickupsList.reduce(
      (sum, pickup) => sum + (Number(pickup.jackets) || 0),
      0
    );

    const highUrgencyShelters = shelters.filter(
      (s) => s.urgency === "HIGH" && !isShelterFulfilled(s)
    ).length;

    return {
      totalBlanketsAvailable,
      totalJacketsAvailable,
      openPickupsCount: openPickupsList.length,
      claimedCount,
      deliveredCount,
      highUrgencyShelters,
    };
  }, [pickups, shelters]);

  const tabCounts = useMemo(
    () => ({
      ALL: pickups.length,
      OPEN: stats.openPickupsCount,
      CLAIMED: stats.claimedCount,
      DELIVERED: stats.deliveredCount,
    }),
    [pickups.length, stats]
  );

  const visiblePickups = useMemo(() => {
    if (activeTab === "ALL") return pickups;
    return pickups.filter((p) => p.status === activeTab);
  }, [pickups, activeTab]);

  const handleCreateDonation = async (payload) => {
    await apiClient.createPickup(payload);
    await loadDashboard({ quiet: true });
    setSuccessToast(
      `Logged ${payload.blankets} blankets${
        payload.jackets > 0 ? ` & ${payload.jackets} jackets` : ""
      } at ${payload.location}.`
    );
  };

  const handleCreateShelter = async (payload) => {
    await apiClient.createShelter(payload);
    await loadDashboard({ quiet: true });
    setSuccessToast(
      `Added ${payload.shelterName} (${payload.urgency} urgency).`
    );
  };

  const handleClaimPickup = async (pickup) => {
    const cleanVolunteer = volunteerName.trim();
    if (!cleanVolunteer) {
      setVolunteerPromptError(
        "Enter your Volunteer Name above before claiming a pickup."
      );
      volunteerInputRef.current?.focus();
      return;
    }

    setClaimingId(pickup.pickupId);
    setConflictAlert(null);
    setGeneralError("");
    setPickupActionErrors((prev) => ({ ...prev, [pickup.pickupId]: "" }));

    try {
      await apiClient.claimPickup(pickup.pickupId, {
        volunteerName: cleanVolunteer,
      });
      await loadDashboard({ quiet: true });
      setSuccessToast(
        `Claimed ${pickup.blankets} blankets${
          pickup.jackets > 0 ? ` & ${pickup.jackets} jackets` : ""
        } at ${pickup.location}.`
      );
    } catch (err) {
      const isConflict =
        (err instanceof ApiError && err.status === 409) || err?.status === 409;

      if (isConflict) {
        let conflictClaimedBy =
          err?.body?.claimedBy || err?.body?.pickup?.claimedBy || "";
        const refreshed = await loadDashboard({
          quiet: true,
          preserveAlerts: true,
        });

        if (!conflictClaimedBy && refreshed?.pickups) {
          const latestPickup = refreshed.pickups.find(
            (item) => item.pickupId === pickup.pickupId
          );
          conflictClaimedBy = latestPickup?.claimedBy || "";
        }

        const isSameVolunteer =
          Boolean(conflictClaimedBy) &&
          conflictClaimedBy.trim().toLowerCase() ===
            cleanVolunteer.toLowerCase();

        setConflictAlert({
          isSelf: isSameVolunteer,
          message: isSameVolunteer
            ? "You already claimed this pickup."
            : "Too late! Already claimed by another volunteer.",
          claimedBy: conflictClaimedBy || "another volunteer",
          location: pickup.location,
        });
      } else {
        setPickupActionErrors((prev) => ({
          ...prev,
          [pickup.pickupId]: err?.message || "Failed to claim pickup.",
        }));
      }
    } finally {
      setClaimingId(null);
    }
  };

  const handleDeliverPickup = async (pickup) => {
    const cleanVolunteer = volunteerName.trim();
    if (!cleanVolunteer) {
      setVolunteerPromptError(
        "Enter your Volunteer Name above before delivering a pickup."
      );
      volunteerInputRef.current?.focus();
      return;
    }

    const shelterId = selectedShelters[pickup.pickupId] || "";
    if (!shelterId) {
      setPickupActionErrors((prev) => ({
        ...prev,
        [pickup.pickupId]: "Select a destination shelter before marking delivered.",
      }));
      return;
    }

    const targetShelter = shelterById.get(shelterId);
    if (targetShelter && isShelterFulfilled(targetShelter)) {
      setPickupActionErrors((prev) => ({
        ...prev,
        [pickup.pickupId]: `${
          targetShelter.shelterName || "This shelter"
        } is already fulfilled. Please choose another shelter.`,
      }));
      return;
    }

    setDeliveringId(pickup.pickupId);
    setConflictAlert(null);
    setGeneralError("");
    setPickupActionErrors((prev) => ({ ...prev, [pickup.pickupId]: "" }));

    try {
      await apiClient.deliverPickup(pickup.pickupId, {
        shelterId,
        volunteerName: cleanVolunteer,
      });
      setSelectedShelters((prev) => {
        const next = { ...prev };
        delete next[pickup.pickupId];
        return next;
      });
      await loadDashboard({ quiet: true });
      setSuccessToast(
        `Delivered ${pickup.blankets} blankets${
          pickup.jackets > 0 ? ` & ${pickup.jackets} jackets` : ""
        } to ${targetShelter?.shelterName || "shelter"}.`
      );
    } catch (err) {
      const isConflict =
        (err instanceof ApiError && err.status === 409) || err?.status === 409;

      if (isConflict) {
        const conflictClaimedBy =
          err?.body?.claimedBy || err?.body?.pickup?.claimedBy || "";
        const currentStatus =
          err?.body?.currentStatus || err?.body?.pickup?.status || "";
        const serverMessage = err?.body?.message || err?.message || "";
        await loadDashboard({ quiet: true, preserveAlerts: true });

        setConflictAlert({
          isSelf: false,
          message:
            serverMessage ||
            (currentStatus === "DELIVERED"
              ? "Too late! This pickup was already marked delivered."
              : "Too late! Pickup status changed before delivery could complete."),
          claimedBy: conflictClaimedBy || undefined,
          location: pickup.location,
        });
      } else {
        setPickupActionErrors((prev) => ({
          ...prev,
          [pickup.pickupId]: err?.message || "Failed to mark pickup as delivered.",
        }));
      }
    } finally {
      setDeliveringId(null);
    }
  };

  const handleResetDemo = async () => {
    mockClient.resetSeedData();
    setConflictAlert(null);
    setGeneralError("");
    setPickupActionErrors({});
    setSelectedShelters({});
    await loadDashboard({ quiet: false });
    setSuccessToast("Reset demo pickups and shelters to initial winter data.");
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-sky-50/70 via-slate-50 to-slate-100/80 text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            {/* Title & Mode Badge */}
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-600 to-indigo-700 text-white shadow-sm">
                <Snowflake className="h-6 w-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                    Blanket &amp; Winter Drive Tracker
                  </h1>
                  <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-700">
                    AWS Winter Hacks
                  </span>
                </div>
                <p className="mt-0.5 text-sm text-slate-500">
                  Coordinate neighborhood blanket drop-offs and urgent warming
                  shelter deliveries.
                </p>
              </div>
            </div>

            {/* Volunteer Input & Sync Controls */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Volunteer Name (sessionStorage, tab-isolated) */}
              <div className="flex flex-col">
                <div
                  className={`flex items-center gap-2 rounded-xl border bg-white px-3 py-1.5 shadow-2xs transition ${
                    volunteerPromptError
                      ? "border-rose-400 ring-2 ring-rose-500/20"
                      : "border-slate-300 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/20"
                  }`}
                >
                  <User className="h-4 w-4 shrink-0 text-slate-400" />
                  <label htmlFor="volunteer-name" className="sr-only">
                    Volunteer Name
                  </label>
                  <input
                    ref={volunteerInputRef}
                    id="volunteer-name"
                    type="text"
                    maxLength={MAX_SHORT_TEXT_LENGTH}
                    value={volunteerName}
                    onChange={handleVolunteerChange}
                    placeholder="Volunteer Name (this tab)"
                    className="w-44 bg-transparent text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none sm:w-48"
                  />
                </div>
              </div>

              {/* API / Mock Mode Toggle if VITE_API_URL is configured */}
              {isApiConfigured ? (
                <button
                  type="button"
                  onClick={() => {
                    setConflictAlert(null);
                    setUseMock((prev) => !prev);
                  }}
                  title={
                    useMock
                      ? `Switch to Live API (${API_BASE_URL})`
                      : "Switch to Local Mock DB"
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    useMock
                      ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                      : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      useMock ? "bg-amber-500" : "bg-emerald-500"
                    }`}
                  />
                  <span>{useMock ? "Mock DB" : "Live AWS API"}</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  <span>Mock Mode (Local)</span>
                </span>
              )}

              {/* Auto-sync (5s) Toggle - Default OFF */}
              <button
                type="button"
                role="switch"
                aria-checked={autoSync}
                onClick={() => setAutoSync((prev) => !prev)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  autoSync
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 shadow-2xs"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Radio
                  className={`h-3.5 w-3.5 ${
                    autoSync
                      ? "animate-pulse text-emerald-600"
                      : "text-slate-400"
                  }`}
                />
                <span>Auto-sync (5s): {autoSync ? "ON" : "OFF"}</span>
              </button>

              {/* Refresh Button */}
              <button
                type="button"
                onClick={() => loadDashboard({ quiet: false })}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </button>

              {useMock ? (
                <button
                  type="button"
                  onClick={handleResetDemo}
                  title="Reset localStorage mock seed data"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Reset Demo</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Helper strip: Volunteer inline validation + sync timestamp */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              {volunteerPromptError ? (
                <span className="font-medium text-rose-600">
                  {volunteerPromptError}
                </span>
              ) : (
                <span className="text-slate-400">
                  Volunteer identity is saved per browser tab via sessionStorage.
                </span>
              )}
            </div>
            {lastSyncedAt ? (
              <span className="text-slate-400">
                Last synced{" "}
                {lastSyncedAt.toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </span>
            ) : null}
          </div>

          {/* 3 Stat Cards */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-sky-200/80 bg-gradient-to-br from-sky-50 to-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wide text-sky-800 uppercase">
                  Total Blankets Available
                </span>
                <Layers className="h-4 w-4 text-sky-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold text-slate-900">
                  {stats.totalBlanketsAvailable}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  OPEN only
                  {stats.totalJacketsAvailable > 0
                    ? ` • +${stats.totalJacketsAvailable} jackets`
                    : ""}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                  Open Pickups
                </span>
                <Package className="h-4 w-4 text-indigo-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold text-slate-900">
                  {stats.openPickupsCount}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  {stats.claimedCount} claimed • {stats.deliveredCount}{" "}
                  delivered
                </span>
              </div>
            </div>

            <div
              className={`rounded-2xl border p-4 shadow-2xs ${
                stats.highUrgencyShelters > 0
                  ? "border-rose-200 bg-gradient-to-br from-rose-50 to-white"
                  : "border-emerald-200 bg-gradient-to-br from-emerald-50 to-white"
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`text-xs font-semibold tracking-wide uppercase ${
                    stats.highUrgencyShelters > 0
                      ? "text-rose-800"
                      : "text-emerald-800"
                  }`}
                >
                  High-Urgency Shelters
                </span>
                <AlertTriangle
                  className={`h-4 w-4 ${
                    stats.highUrgencyShelters > 0
                      ? "text-rose-600"
                      : "text-emerald-600"
                  }`}
                />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold text-slate-900">
                  {stats.highUrgencyShelters}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  {stats.highUrgencyShelters > 0
                    ? "shelters with >0 needed"
                    : "all high-urgency needs met"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* 409 Conflict Alert Banner */}
        {conflictAlert ? (
          <div
            role="alert"
            className="mb-5 flex items-start justify-between gap-4 rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-amber-950 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-200/80 text-amber-900">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-amber-200 px-2 py-0.5 text-xs font-bold tracking-wide text-amber-950 uppercase">
                    409 Conflict
                  </span>
                  <h2 className="text-sm font-bold sm:text-base">
                    {conflictAlert.message}
                  </h2>
                </div>
                <p className="mt-1 text-sm text-amber-900/90">
                  {conflictAlert.location ? (
                    <span>
                      Pickup at{" "}
                      <strong className="font-semibold">
                        {conflictAlert.location}
                      </strong>
                      {conflictAlert.claimedBy ? " — " : ". "}
                    </span>
                  ) : null}
                  {conflictAlert.claimedBy ? (
                    <span>
                      Claimed by:{" "}
                      <strong className="font-semibold">
                        {conflictAlert.claimedBy}
                      </strong>
                      .{" "}
                    </span>
                  ) : null}
                  Dashboard refreshed automatically with live status.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setConflictAlert(null)}
              aria-label="Dismiss conflict alert"
              className="rounded-lg p-1 text-amber-700 transition hover:bg-amber-200/60 hover:text-amber-950"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        ) : null}

        {/* General Error Banner */}
        {generalError ? (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{generalError}</span>
            </div>
            <button
              type="button"
              onClick={() => setGeneralError("")}
              aria-label="Dismiss error"
              className="rounded-lg p-1 text-rose-500 hover:bg-rose-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        {/* Success Toast */}
        {successToast ? (
          <div
            role="status"
            className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900 shadow-2xs"
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{successToast}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessToast("")}
              aria-label="Dismiss notification"
              className="rounded-lg p-1 text-emerald-600 hover:bg-emerald-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        {/* Two-Column Dashboard */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Drop-Off Pickups */}
          <section className="lg:col-span-7">
            <div className="rounded-2xl border border-slate-200 bg-white shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Drop-Off Pickups
                  </h2>
                  <p className="text-xs text-slate-500">
                    Claim open pickups and route them to shelters in need.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDonationModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-sky-700"
                >
                  <Plus className="h-4 w-4" />
                  <span>Log Donation</span>
                </button>
              </div>

              {/* Tabs: All / Open / Claimed / Delivered */}
              <div className="flex flex-wrap gap-1.5 border-b border-slate-100 bg-slate-50/70 px-5 py-3">
                {PICKUP_TABS.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                        isActive
                          ? "bg-slate-900 text-white shadow-2xs"
                          : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {tabCounts[tab.id] ?? 0}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Pickups List */}
              <div className="p-4 sm:p-5">
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
                    <Loader2 className="h-5 w-5 animate-spin text-sky-600" />
                    <span>Loading winter pickups...</span>
                  </div>
                ) : visiblePickups.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-12 text-center">
                    <Package className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-slate-700">
                      No {activeTab === "ALL" ? "" : activeTab.toLowerCase()}{" "}
                      pickups right now
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Click{" "}
                      <span className="font-semibold">+ Log Donation</span> to
                      add a new winter blanket pickup.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {visiblePickups.map((pickup) => {
                      const isClaiming = claimingId === pickup.pickupId;
                      const isDelivering = deliveringId === pickup.pickupId;
                      const cardError = pickupActionErrors[pickup.pickupId];
                      const deliveredShelter = pickup.deliveredTo
                        ? shelterById.get(pickup.deliveredTo)
                        : null;
                      const blankets = Number(pickup.blankets) || 0;
                      const jackets = Number(pickup.jackets) || 0;

                      return (
                        <article
                          key={pickup.pickupId}
                          className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs transition hover:border-slate-300"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${
                                    STATUS_STYLES[pickup.status] ||
                                    "border-slate-200 bg-slate-100 text-slate-700"
                                  }`}
                                >
                                  {pickup.status}
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-800">
                                  <Layers className="h-3.5 w-3.5 text-sky-600" />
                                  {blankets}{" "}
                                  {blankets === 1 ? "blanket" : "blankets"}
                                  {jackets > 0
                                    ? ` • ${jackets} ${
                                        jackets === 1 ? "jacket" : "jackets"
                                      }`
                                    : ""}
                                </span>
                                {pickup.createdAt ? (
                                  <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                                    <Clock className="h-3 w-3" />
                                    {formatRelativeTime(pickup.createdAt)}
                                  </span>
                                ) : null}
                              </div>

                              <div className="mt-2.5 flex items-start gap-1.5 text-base font-semibold text-slate-900">
                                <MapPin className="mt-1 h-4 w-4 shrink-0 text-sky-600" />
                                <span>{pickup.location}</span>
                              </div>

                              {pickup.notes ? (
                                <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
                                  {pickup.notes}
                                </p>
                              ) : null}
                            </div>
                          </div>

                          {cardError ? (
                            <p className="mt-2.5 text-xs font-medium text-rose-600">
                              {cardError}
                            </p>
                          ) : null}

                          {/* Action Bar by Status */}
                          <div className="mt-3.5 border-t border-slate-100 pt-3">
                            {pickup.status === "OPEN" ? (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs text-slate-500">
                                  Ready for volunteer pickup
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleClaimPickup(pickup)}
                                  disabled={isClaiming}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {isClaiming ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <HandHeart className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {isClaiming
                                      ? "Claiming..."
                                      : "Claim Pickup"}
                                  </span>
                                </button>
                              </div>
                            ) : null}

                            {pickup.status === "CLAIMED" ? (() => {
                              const currentVolunteer = volunteerName.trim();
                              const isClaimOwner =
                                Boolean(currentVolunteer) &&
                                pickup.claimedBy === currentVolunteer;

                              return (
                                <div className="space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-800">
                                      <User className="h-3.5 w-3.5 text-amber-600" />
                                      Claimed by{" "}
                                      <strong className="font-semibold">
                                        {pickup.claimedBy || "Volunteer"}
                                      </strong>
                                    </span>
                                    {pickup.claimedAt ? (
                                      <span className="text-slate-400">
                                        {formatRelativeTime(pickup.claimedAt)}
                                      </span>
                                    ) : null}
                                  </div>

                                  {isClaimOwner ? (
                                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                      <select
                                        aria-label={`Select shelter for ${pickup.location}`}
                                        value={
                                          selectedShelters[pickup.pickupId] ||
                                          ""
                                        }
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setSelectedShelters((prev) => ({
                                            ...prev,
                                            [pickup.pickupId]: val,
                                          }));
                                          if (cardError) {
                                            setPickupActionErrors((prev) => ({
                                              ...prev,
                                              [pickup.pickupId]: "",
                                            }));
                                          }
                                        }}
                                        className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                                      >
                                        <option value="">
                                          Select destination shelter...
                                        </option>
                                        {sortedShelters.map((shelter) => {
                                          const fulfilled =
                                            isShelterFulfilled(shelter);
                                          return (
                                            <option
                                              key={shelter.shelterId}
                                              value={shelter.shelterId}
                                              disabled={fulfilled}
                                            >
                                              {shelter.shelterName} [
                                              {shelter.urgency}] —{" "}
                                              {fulfilled
                                                ? "Fulfilled"
                                                : `${shelter.neededBlankets} blankets${
                                                    shelter.neededJackets > 0
                                                      ? `, ${shelter.neededJackets} jackets`
                                                      : ""
                                                  } needed`}
                                            </option>
                                          );
                                        })}
                                      </select>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleDeliverPickup(pickup)
                                        }
                                        disabled={isDelivering}
                                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        {isDelivering ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Truck className="h-3.5 w-3.5" />
                                        )}
                                        <span>
                                          {isDelivering
                                            ? "Delivering..."
                                            : "Mark Delivered"}
                                        </span>
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                                      Only{" "}
                                      <strong className="font-semibold text-slate-800">
                                        {pickup.claimedBy ||
                                          "the claiming volunteer"}
                                      </strong>{" "}
                                      can mark this pickup delivered.
                                    </div>
                                  )}
                                </div>
                              );
                            })() : null}

                            {pickup.status === "DELIVERED" ? (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                                <span className="inline-flex items-center gap-1.5 font-medium">
                                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                  Delivered to{" "}
                                  <strong className="font-semibold">
                                    {deliveredShelter?.shelterName ||
                                      pickup.deliveredTo ||
                                      "Shelter"}
                                  </strong>
                                </span>
                                <span className="text-emerald-700">
                                  by {pickup.claimedBy || "Volunteer"}
                                  {pickup.deliveredAt
                                    ? ` • ${formatRelativeTime(
                                        pickup.deliveredAt
                                      )}`
                                    : ""}
                                </span>
                              </div>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Right Column: Shelter Needs */}
          <section className="lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-white shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Shelter Needs
                  </h2>
                  <p className="text-xs text-slate-500">
                    Prioritized HIGH → MEDIUM → LOW; updates automatically on
                    delivery.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsShelterModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Shelter</span>
                </button>
              </div>

              <div className="p-4 sm:p-5">
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
                    <Loader2 className="h-5 w-5 animate-spin text-slate-600" />
                    <span>Loading shelter needs...</span>
                  </div>
                ) : sortedShelters.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-12 text-center">
                    <Building2 className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-slate-700">
                      No shelters listed yet
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Click <span className="font-semibold">+ Add Shelter</span>{" "}
                      to post blanket requests.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {sortedShelters.map((shelter) => {
                      const remainingBlankets =
                        Number(shelter.neededBlankets) || 0;
                      const remainingJackets =
                        Number(shelter.neededJackets) || 0;
                      const isFulfilled = isShelterFulfilled(shelter);
                      const urgencyStyle =
                        URGENCY_STYLES[shelter.urgency] || URGENCY_STYLES.LOW;

                      return (
                        <article
                          key={shelter.shelterId}
                          className={`rounded-2xl border p-4 shadow-2xs transition ${
                            isFulfilled
                              ? "border-emerald-200 bg-emerald-50/50"
                              : `bg-white ${urgencyStyle.border}`
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${
                                    isFulfilled
                                      ? "border-slate-200 bg-white/80 text-slate-500"
                                      : urgencyStyle.badge
                                  }`}
                                >
                                  {!isFulfilled ? (
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${urgencyStyle.dot}`}
                                    />
                                  ) : null}
                                  {shelter.urgency}
                                </span>

                                {isFulfilled ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 uppercase">
                                    <CheckCircle2 className="h-3 w-3 text-emerald-700" />
                                    Fulfilled
                                  </span>
                                ) : null}
                              </div>

                              <h3
                                className={`mt-2 text-base font-semibold ${
                                  isFulfilled
                                    ? "text-slate-700"
                                    : "text-slate-900"
                                }`}
                              >
                                {shelter.shelterName}
                              </h3>

                              <div className="mt-1 flex items-start gap-1.5 text-xs text-slate-600">
                                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span>{shelter.address}</span>
                              </div>
                            </div>

                            {/* Remaining / Fulfilled Counter */}
                            <div
                              className={`shrink-0 rounded-xl px-3 py-2 text-right ${
                                isFulfilled
                                  ? "bg-emerald-100/80 text-emerald-900"
                                  : "bg-slate-50"
                              }`}
                            >
                              <div
                                className={`text-xl font-bold leading-none ${
                                  isFulfilled
                                    ? "text-emerald-700"
                                    : urgencyStyle.countText
                                }`}
                              >
                                {remainingBlankets}
                              </div>
                              <div className="mt-1 text-[11px] font-medium text-slate-500">
                                {isFulfilled ? "fulfilled" : "blankets"}
                              </div>
                              {!isFulfilled && remainingJackets > 0 ? (
                                <div className="mt-1 text-[11px] font-medium text-slate-500">
                                  +{remainingJackets} jackets
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Modals */}
      <LogDonationModal
        isOpen={isDonationModalOpen}
        onClose={() => setIsDonationModalOpen(false)}
        onSubmit={handleCreateDonation}
      />
      <AddShelterModal
        isOpen={isShelterModalOpen}
        onClose={() => setIsShelterModalOpen(false)}
        onSubmit={handleCreateShelter}
      />
    </div>
  );
}
