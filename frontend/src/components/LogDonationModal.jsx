import { useEffect, useState } from "react";
import { AlertCircle, Loader2, PackagePlus } from "lucide-react";
import { Modal } from "./Modal.jsx";
import {
  MAX_ITEM_COUNT,
  MAX_NOTES_LENGTH,
  MAX_SHORT_TEXT_LENGTH,
} from "../api/mockClient.js";

const INITIAL_FORM = {
  location: "",
  blankets: "",
  jackets: "0",
  notes: "",
};

export function LogDonationModal({ isOpen, onClose, onSubmit }) {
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
    const location = form.location.trim();
    const notes = form.notes.trim();
    const blankets = form.blankets === "" ? 0 : Number(form.blankets);
    const jackets = form.jackets === "" ? 0 : Number(form.jackets);

    if (!location) {
      setError("Pickup location is required.");
      return;
    }
    if (location.length > MAX_SHORT_TEXT_LENGTH) {
      setError(
        `Pickup location must be at most ${MAX_SHORT_TEXT_LENGTH} characters.`
      );
      return;
    }
    if (
      !Number.isInteger(blankets) ||
      blankets < 0 ||
      blankets > MAX_ITEM_COUNT
    ) {
      setError(
        `Blankets must be a whole number between 0 and ${MAX_ITEM_COUNT}.`
      );
      return;
    }
    if (
      !Number.isInteger(jackets) ||
      jackets < 0 ||
      jackets > MAX_ITEM_COUNT
    ) {
      setError(
        `Jackets must be a whole number between 0 and ${MAX_ITEM_COUNT}.`
      );
      return;
    }
    if (blankets + jackets < 1) {
      setError("At least 1 blanket or jacket is required.");
      return;
    }
    if (notes.length > MAX_NOTES_LENGTH) {
      setError(`Notes must be at most ${MAX_NOTES_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await onSubmit({
        location,
        blankets,
        jackets,
        notes,
      });
      onClose();
    } catch (err) {
      setError(err?.message || "Failed to log donation pickup.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Log Winter Donation Pickup"
      subtitle="Post donated blankets and winter jackets so volunteers can claim and deliver them."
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
              htmlFor="donation-location"
              className="text-sm font-medium text-slate-700"
            >
              Pickup Location <span className="text-rose-500">*</span>
            </label>
            <span className="text-xs text-slate-400">
              {form.location.trim().length}/{MAX_SHORT_TEXT_LENGTH}
            </span>
          </div>
          <input
            id="donation-location"
            type="text"
            maxLength={MAX_SHORT_TEXT_LENGTH}
            value={form.location}
            onChange={handleChange("location")}
            placeholder="e.g. 450 Evergreen Way (Northside Church)"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            required
            autoFocus
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="donation-blankets"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              Blankets
            </label>
            <input
              id="donation-blankets"
              type="number"
              min={0}
              max={MAX_ITEM_COUNT}
              step={1}
              value={form.blankets}
              onChange={handleChange("blankets")}
              placeholder="e.g. 12"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>

          <div>
            <label
              htmlFor="donation-jackets"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              Winter Jackets
            </label>
            <input
              id="donation-jackets"
              type="number"
              min={0}
              max={MAX_ITEM_COUNT}
              step={1}
              value={form.jackets}
              onChange={handleChange("jackets")}
              placeholder="e.g. 0"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label
              htmlFor="donation-notes"
              className="text-sm font-medium text-slate-700"
            >
              Donor Contact &amp; Pickup Notes
            </label>
            <span className="text-xs text-slate-400">
              {form.notes.trim().length}/{MAX_NOTES_LENGTH}
            </span>
          </div>
          <textarea
            id="donation-notes"
            rows={3}
            maxLength={MAX_NOTES_LENGTH}
            value={form.notes}
            onChange={handleChange("notes")}
            placeholder="Optional: donor name, gate code, pickup hours, or blanket types..."
            className="w-full resize-y rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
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
            className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <PackagePlus className="h-4 w-4" />
            )}
            <span>{submitting ? "Logging..." : "Post Pickup"}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
