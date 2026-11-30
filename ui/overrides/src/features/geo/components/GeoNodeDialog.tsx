"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/Button";
import { toast } from "react-toastify";
import { errorMessage, useCatalogueApi } from "@/features/catalogue/api";
import I18nLabelsEditor from "@/features/catalogue/components/I18nLabelsEditor";
import { ErrorBox } from "@/features/catalogue/components/ui";

export type GeoNodeDialogMode = "add" | "edit";

export type GeoNodeDialogField = {
  label: string;
  value: string;
  readOnly?: boolean;
};

interface GeoNodeDialogProps {
  open: boolean;
  mode: GeoNodeDialogMode;
  title?: string;
  contextFields?: GeoNodeDialogField[];
  nameLabel?: string;
  levelId: string;
  parentLevelValueId?: string | null;
  levelValueId?: string;
  initialName?: string;
  initialNameI18n?: Record<string, string> | null;
  initialAttributes?: Record<string, unknown> | null;
  levelChoices?: { levelId: string; label: string }[];
  onClose: () => void;
  onSuccess?: () => void;
}

const STRING_META_FIELDS: Array<{ key: string; label: string; placeholder?: string }> = [
  { key: "pcode", label: "P-Code", placeholder: "e.g. ET0101" },
  { key: "ref_name", label: "Reference Name", placeholder: "Official reference name" },
  { key: "alt_name", label: "Alternate Name", placeholder: "Alternate spelling or local name" },
  { key: "admin1_name", label: "Admin 1 (Region)", placeholder: "Region name" },
  { key: "admin1_pcode", label: "Admin 1 P-Code", placeholder: "e.g. ET01" },
  { key: "admin2_name", label: "Admin 2 (Zone)", placeholder: "Zone name" },
  { key: "admin2_pcode", label: "Admin 2 P-Code", placeholder: "e.g. ET0101" },
  { key: "source_date", label: "Source Date", placeholder: "YYYY-MM-DD" },
  { key: "valid_on", label: "Valid On", placeholder: "YYYY-MM-DD" },
];

const NUMBER_META_FIELDS: Array<{ key: string; label: string; placeholder?: string }> = [
  { key: "object_id", label: "Object ID", placeholder: "e.g. 1" },
  { key: "lat", label: "Latitude", placeholder: "e.g. 9.03" },
  { key: "long", label: "Longitude", placeholder: "e.g. 38.74" },
  { key: "shape_area", label: "Shape Area", placeholder: "e.g. 0.04437" },
  { key: "shape_leng", label: "Shape Length", placeholder: "e.g. 1.01087" },
];

export default function GeoNodeDialog({
  open,
  mode,
  title,
  contextFields,
  nameLabel,
  levelId,
  parentLevelValueId = null,
  levelValueId,
  initialName = "",
  initialNameI18n = null,
  initialAttributes = null,
  levelChoices = [],
  onClose,
  onSuccess,
}: GeoNodeDialogProps) {
  const t = useTranslations();
  const titleId = useId();
  const call = useCatalogueApi();
  const [name, setName] = useState(initialName);
  const [unitId, setUnitId] = useState("");
  const [nameI18n, setNameI18n] = useState<Record<string, string>>(initialNameI18n ?? {});
  const [parentId, setParentId] = useState(parentLevelValueId ?? "");
  const [attrs, setAttrs] = useState<Record<string, unknown>>(() => ({ ...(initialAttributes ?? {}) }));
  const [showMetadata, setShowMetadata] = useState(Boolean(initialAttributes && Object.keys(initialAttributes).length > 0));
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedLevelId, setSelectedLevelId] = useState(
    levelChoices[0]?.levelId || levelId
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const setMetaField = (key: string, raw: string, numeric = false) => {
    setAttrs((prev) => {
      const next = { ...prev };
      const trimmed = raw.trim();
      if (!trimmed) {
        delete next[key];
      } else if (numeric) {
        const parsed = key === "object_id" ? parseInt(trimmed, 10) : parseFloat(trimmed);
        if (!Number.isNaN(parsed)) next[key] = parsed;
      } else {
        next[key] = trimmed;
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    if (!name.trim()) return;
    if (mode === "add" && !unitId.trim()) {
      setSaveError(t("cat_unit_id_required"));
      return;
    }

    setSaving(true);
    setSaveError(null);
    const cleanedAttrs = Object.keys(attrs).length > 0 ? attrs : null;
    try {
      await call("upsert_draft_units", {
        units: [
          {
            unit_id: mode === "add" ? unitId.trim() : levelValueId,
            level_id: mode === "add" ? selectedLevelId : levelId,
            name: name.trim(),
            name_i18n: nameI18n,
            parent_unit_id: (mode === "add" ? parentLevelValueId ?? "" : parentId.trim()) || null,
            attributes: cleanedAttrs,
          },
        ],
      });
      toast.success(mode === "add" ? t("geo_value_added_successfully") : t("geo_value_updated_successfully"));
      onSuccess?.();
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setSaveError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const chosenChoice = levelChoices.find(
    (choice) => choice.levelId === selectedLevelId
  );
  const dialogTitle =
    mode === "add" && chosenChoice
      ? t("geo_add_named", { name: chosenChoice.label })
      : mode === "add"
      ? t("geo_add_level_value")
      : title || t("geo_edit_level_value");
  const dialogNameLabel = chosenChoice
    ? t("geo_name_field", { name: chosenChoice.label })
    : nameLabel;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative w-full bg-white rounded-[10px] shadow-lg max-h-[85vh] p-8 border-4 border-[#EABB13]"
        style={{ maxWidth: "680px" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <h2 id={titleId} className="text-[22px] font-bold text-[#ED7C22]">{dialogTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-500 hover:text-gray-800 transition-colors cursor-pointer"
            aria-label={t("close")}
          >
            <X size={30} />
          </button>
        </div>

        <form
          className="modal-scroll overflow-y-auto max-h-[calc(85vh-120px)] pr-2"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <div className="space-y-4">
            {levelChoices.length >= 1 ? (
              <div className="space-y-1.5">
                <span className="text-[12px] font-semibold uppercase tracking-wide text-black">
                  {t("geo_child_level")}
                </span>
                <div className="flex flex-wrap gap-2">
                  {levelChoices.map((choice) => {
                    const isActive = choice.levelId === selectedLevelId;
                    return (
                      <button
                        key={choice.levelId}
                        type="button"
                        onClick={() => setSelectedLevelId(choice.levelId)}
                        className={`h-9 cursor-pointer rounded-[10px] border px-3 text-[14px] font-medium ${
                          isActive
                            ? "border-(--color-yellow) bg-(--color-yellow) text-black"
                            : "border-gray-300 bg-white text-gray-600 hover:border-(--color-yellow)/60 hover:text-black"
                        }`}
                      >
                        {choice.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {contextFields && contextFields.length > 0 ? (
              <div className="space-y-1.5">
                <span className="text-[12px] font-semibold uppercase tracking-wide text-black">
                  {t("geo_hierarchy_path")}
                </span>
                <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2.5">
                  <p className="wrap-break-word text-[13px] leading-relaxed text-gray-700">
                    {contextFields.map((field, index) => (
                      <span key={`${field.label}-${index}`}>
                        {index > 0 ? (
                          <span className="mx-1.5 text-gray-400" aria-hidden>
                            /
                          </span>
                        ) : null}
                        <span className="text-gray-500">{field.label}:</span>{" "}
                        <span>{field.value}</span>
                      </span>
                    ))}
                  </p>
                </div>
              </div>
            ) : null}

            <label className="block space-y-1.5">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-black">
                {dialogNameLabel}
              </span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
                placeholder={t("geo_level_value_mnemonic_placeholder")}
                className="h-10 w-full rounded border border-gray-300 bg-white px-3 text-[14px] text-black outline-none focus:border-(--color-yellow)"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-black">
                {t("cat_unit_id")}
                {mode === "add" ? <span className="ml-1 text-red-500">*</span> : null}
              </span>
              <input
                type="text"
                value={mode === "add" ? unitId : levelValueId ?? ""}
                onChange={(event) => setUnitId(event.target.value)}
                readOnly={mode !== "add"}
                placeholder={t("cat_unit_id_placeholder")}
                className={`h-10 w-full rounded border border-gray-300 px-3 font-mono text-[14px] text-black outline-none focus:border-(--color-yellow) ${mode === "add" ? "bg-white" : "bg-gray-50"}`}
              />
              {mode !== "add" ? (
                <span className="block text-[12px] text-gray-500">{t("cat_unit_id_recode_hint")}</span>
              ) : null}
            </label>

            {mode === "edit" ? (
              <label className="block space-y-1.5">
                <span className="text-[12px] font-semibold uppercase tracking-wide text-black">
                  {t("cat_parent_unit")}
                </span>
                <input
                  type="text"
                  value={parentId}
                  onChange={(event) => setParentId(event.target.value)}
                  className="h-10 w-full rounded border border-gray-300 bg-white px-3 font-mono text-[14px] text-black outline-none focus:border-(--color-yellow)"
                />
                <span className="block text-[12px] text-gray-500">{t("cat_parent_unit_hint")}</span>
              </label>
            ) : null}

            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setShowMetadata((v) => !v)}
                className="w-full flex items-center justify-between px-3.5 py-2.5 bg-gray-50 hover:bg-gray-100 text-left cursor-pointer"
              >
                <span className="text-[13px] font-semibold uppercase tracking-wide text-black flex items-center gap-2">
                  {showMetadata ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  Administrative &amp; Spatial Metadata
                </span>
                <span className="text-[12px] text-gray-500">
                  {Object.keys(attrs).length} field{Object.keys(attrs).length === 1 ? "" : "s"}
                </span>
              </button>
              {showMetadata ? (
                <div className="p-4 bg-white border-t border-gray-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {STRING_META_FIELDS.map(({ key, label, placeholder }) => (
                    <label key={key} className="block space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-600">{label}</span>
                      <input
                        type="text"
                        value={attrs[key] == null ? "" : String(attrs[key])}
                        onChange={(e) => setMetaField(key, e.target.value, false)}
                        placeholder={placeholder}
                        className="h-9 w-full rounded border border-gray-300 bg-white px-2.5 text-[13px] text-black outline-none focus:border-(--color-yellow)"
                      />
                    </label>
                  ))}
                  {NUMBER_META_FIELDS.map(({ key, label, placeholder }) => (
                    <label key={key} className="block space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-600">{label}</span>
                      <input
                        type="number"
                        step="any"
                        value={attrs[key] == null ? "" : String(attrs[key])}
                        onChange={(e) => setMetaField(key, e.target.value, true)}
                        placeholder={placeholder}
                        className="h-9 w-full rounded border border-gray-300 bg-white px-2.5 font-mono text-[13px] text-black outline-none focus:border-(--color-yellow)"
                      />
                    </label>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-black">
                {t("cat_name_i18n")}
              </span>
              <I18nLabelsEditor value={nameI18n} onChange={setNameI18n} />
            </div>

            <ErrorBox message={saveError} />
          </div>

          <div className="flex gap-4 w-full justify-end pt-4">
            <Button
              variant="secondary"
              onClick={onClose}
              disabled={saving}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={saving}
            >
              {saving && (
                <svg
                  className="animate-spin h-4 w-4 mr-2"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  ></circle>
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  ></path>
                </svg>
              )}
              {saving ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
