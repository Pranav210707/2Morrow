import { useEffect, useState } from "react";
import { AlertCircle, Building2, Loader2 } from "lucide-react";
import { Modal } from "./Modal.jsx";
import {
  MAX_ITEM_COUNT,
  MAX_SHORT_TEXT_LENGTH,
  URGENCY_LEVELS,
} from "../api/mockClient.js";

const INITIAL_FORM = {
  shelterName: "",
  address: "",
  urgency: "HIGH",
  neededBlankets: "",
  neededJackets: "0",
};

const URGENCY_LABELS = {
  HIGH: {
    activeClass:
      "border-rose-500 bg-rose-50 text-rose-800 ring-2 ring-rose-500/20",
  },
  MEDIUM: {
    activeClass:
      "border-amber-500 bg-amber-50 text-amber-800 ring-2 ring-amber-500/20",
  },
  LOW: {
    activeClass:
      "border-sky-500 bg-sky-50 text-sky-800 ring-2 ring-sky-500/20",
  },
};

export function AddShelterModal({ isOpen, onClose, onSubmit }) {
  const [form, setForm] = useState(INITIAL_FORM);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setForm(INITIAL_FORM);
      setError("");
      setSubmitting(false);
    }
  }, [isOpen]);

  const handleChange = (field) => (event) => {
    setForm((prev) => ({ ...prev, [field]: event.target.value }));
    if (error) setError("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const shelterName = form.shelterName.trim();
    const address = form.address.trim();
    const neededBlankets =
      form.neededBlankets === "" ? NaN : Number(form.neededBlankets);
    const neededJackets =
      form.neededJackets === "" ? 0 : Number(form.neededJackets);

    if (!shelterName) {
      setError("Shelter name is required.");
      return;
    }
    if (shelterName.length > MAX_SHORT_TEXT_LENGTH) {
      setError(
        `Shelter name must be at most ${MAX_SHORT_TEXT_LENGTH} characters.`
      );
      return;
    }
    if (!address) {
      setError("Shelter address is required.");
      return;
    }
    if (address.length > MAX_SHORT_TEXT_LENGTH) {
      setError(
        `Shelter address must be at most ${MAX_SHORT_TEXT_LENGTH} characters.`
      );
      return;
    }
    if (!URGENCY_LEVELS.includes(form.urgency)) {
      setError("Select a valid urgency level.");
      return;
    }
    if (
      !Number.isInteger(neededBlankets) ||
      neededBlankets < 0 ||
      neededBlankets > MAX_ITEM_COUNT
    ) {
      setError(
        `Blankets needed must be a whole number between 0 and ${MAX_ITEM_COUNT}.`
      );
      return;
    }
    if (
      !Number.isInteger(neededJackets) ||
      neededJackets < 0 ||
      neededJackets > MAX_ITEM_COUNT
    ) {
      setError(
        `Jackets needed must be a whole number between 0 and ${MAX_ITEM_COUNT}.`
      );
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await onSubmit({
        shelterName,
        address,
        urgency: form.urgency,
        neededBlankets,
        neededJackets,
      });
      onClose();
    } catch (err) {
      setError(err?.message || "Failed to add shelter.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Add Shelter Need"
      subtitle="Register a warming shelter or outreach site requesting blankets and jackets."
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        ) : null}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="shelter-name"
              className="text-sm font-medium text-slate-700"
            >
              Shelter Name <span className="text-rose-500">*</span>
            </label>
            <span className="text-xs text-slate-400">
              {form.shelterName.trim().length}/{MAX_SHORT_TEXT_LENGTH}
            </span>
          </div>
          <input
            id="shelter-name"
            type="text"
            maxLength={MAX_SHORT_TEXT_LENGTH}
            value={form.shelterName}
            onChange={handleChange("shelterName")}
            placeholder="e.g. Eastside Overnight Warming Center"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            required
            autoFocus
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="shelter-address"
              className="text-sm font-medium text-slate-700"
            >
              Shelter Address <span className="text-rose-500">*</span>
            </label>
            <span className="text-xs text-slate-400">
              {form.address.trim().length}/{MAX_SHORT_TEXT_LENGTH}
            </span>
          </div>
          <input
            id="shelter-address"
            type="text"
            maxLength={MAX_SHORT_TEXT_LENGTH}
            value={form.address}
            onChange={handleChange("address")}
            placeholder="e.g. 720 Winterberry Ave"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            required
          />
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-slate-700">
            Urgency Level <span className="text-rose-500">*</span>
          </span>
          <div className="grid grid-cols-3 gap-2">
            {URGENCY_LEVELS.map((level) => {
              const selected = form.urgency === level;
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => {
                    setForm((prev) => ({ ...prev, urgency: level }));
                    if (error) setError("");
                  }}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    selected
                      ? URGENCY_LABELS[level].activeClass
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {level}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="shelter-needed-blankets"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              Blankets Needed <span className="text-rose-500">*</span>
            </label>
            <input
              id="shelter-needed-blankets"
              type="number"
              min={0}
              max={MAX_ITEM_COUNT}
              step={1}
              value={form.neededBlankets}
              onChange={handleChange("neededBlankets")}
              placeholder="e.g. 25"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
              required
            />
          </div>

          <div>
            <label
              htmlFor="shelter-needed-jackets"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              Jackets Needed
            </label>
            <input
              id="shelter-needed-jackets"
              type="number"
              min={0}
              max={MAX_ITEM_COUNT}
              step={1}
              value={form.neededJackets}
              onChange={handleChange("neededJackets")}
              placeholder="e.g. 0"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Building2 className="h-4 w-4" />
            )}
            <span>{submitting ? "Adding..." : "Add Shelter"}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
