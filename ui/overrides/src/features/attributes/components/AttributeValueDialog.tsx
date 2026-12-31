"use client";

import { useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, ChevronRight, Lock, Sparkles, Layers } from "lucide-react";
import Button from "@/components/Button";
import { toast } from "react-toastify";
import { CatalogueApiError, errorMessage, useCatalogueApi, useCatalogueQuery } from "@/features/catalogue/api";
import I18nLabelsEditor from "@/features/catalogue/components/I18nLabelsEditor";
import TypedAttributeFields from "@/features/catalogue/components/TypedAttributeFields";
import { Field, Modal, inputClass, localizedLabel } from "@/features/catalogue/components/ui";
import {
    checkEntryAttributes,
    duplicateCodeMessage,
    explainSaveError,
    problemText,
    type FieldProblem,
    ownFieldProblems,
} from "@/features/catalogue/entryErrors";
import { isCatalogDataset } from "@/features/catalogue/classification";
import { certificationLabel, certificationOptions, initialCertification } from "@/features/catalogue/certification";
import type {
    DraftValueInput,
    GetListValueResponse,
    ListSummary,
    ListValue,
    UpsertDraftValuesResponse,
} from "@/features/catalogue/types";

type AttributeValueDialogProps = {
    open: boolean;
    mode: "add" | "edit";
    list: ListSummary;
    /** All values of the draft (for the parent picker). */
    allValues: ListValue[];
    parentCode?: string | null;
    value?: ListValue;
    onClose: () => void;
    onSuccess?: () => void;
};

/** Codes of `code` and all its descendants (a value cannot move under itself). */
function subtree(code: string, values: ListValue[]): Set<string> {
    const out = new Set([code]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const v of values) {
            if (v.parent_code && out.has(v.parent_code) && !out.has(v.value_code)) {
                out.add(v.value_code);
                grew = true;
            }
        }
    }
    return out;
}

/**
 * Form view for catalog entry:
 * - Code is automated from Display Name in add mode
 * - Structured form view with clear sections: Primary Details, Schema Fields, Localization
 */
export default function AttributeValueDialog({
    open,
    mode,
    list,
    allValues,
    parentCode,
    value,
    onClose,
    onSuccess,
}: AttributeValueDialogProps) {
    const t = useTranslations();
    const locale = useLocale();
    const call = useCatalogueApi();

    const [code, setCode] = useState(value?.value_code ?? "");
    const [codeUserEdited, setCodeUserEdited] = useState(false);
    const [display, setDisplay] = useState(value?.display ?? "");
    const [displayI18n, setDisplayI18n] = useState<Record<string, string>>(value?.display_i18n ?? {});
    const [parent, setParent] = useState<string>((mode === "edit" ? value?.parent_code : parentCode) ?? "");
    const [sortOrder, setSortOrder] = useState(String(value?.sort_order ?? 0));
    const [attributes, setAttributes] = useState<Record<string, unknown>>(value?.attributes ?? {});

    const isCatalog = isCatalogDataset(list);
    const schemaObj = (list.attribute_schema ?? null) as Record<string, unknown> | null;
    const schemaProps = (schemaObj?.properties ?? null) as Record<string, unknown> | null;
    const hasExplicitCert = Boolean(schemaProps && "certification_status" in schemaProps);
    const hasDeclaredFields = Object.keys(schemaProps ?? {}).some((k) => k !== "certification_status" && k !== "mds_id");
    // Every catalog has a Certification Status (the API hook adds the field to catalog drafts).
    const allowsCertField = isCatalog;

    const certOptions = useMemo(
        () => certificationOptions(schemaProps as Record<string, any> | null),
        [schemaProps],
    );
    const [certificationStatus, setCertificationStatus] = useState<string>(() =>
        initialCertification(certOptions, value?.attributes?.certification_status, mode),
    );
    const [showTranslations, setShowTranslations] = useState<boolean>(
        Boolean(value?.display_i18n && Object.keys(value.display_i18n).length > 0)
    );
    const [error, setError] = useState("");
    const [displayError, setDisplayError] = useState("");
    // What stops the entry from being saved, each naming its field (G2R-810). An empty Label or
    // Code is listed here too (G2R-812), as well as under its field (error / displayError).
    const [problems, setProblems] = useState<FieldProblem[]>([]);
    const displayInputRef = useRef<HTMLInputElement>(null);
    const codeInputRef = useRef<HTMLInputElement>(null);
    // Drops a Label or Code entry from the list next to Save once that field is filled.
    const clearOwnProblem = (...fields: string[]) =>
        setProblems((prev) => (prev.some((p) => p.field && fields.includes(p.field)) ? prev.filter((p) => !p.field || !fields.includes(p.field)) : prev));
    const [saving, setSaving] = useState(false);

    // Is this entry (same value_id) in the latest published version? Then its code is fixed.
    const publishedNo = list.latest_published_version_no ?? null;
    const published = useCatalogueQuery<GetListValueResponse>(
        "get_list_value",
        mode === "edit" && value && publishedNo != null
            ? { list_code: list.list_id, value_code: value.value_code, version: publishedNo }
            : null,
    );
    const codeLocked = published.data?.value?.value_id != null && published.data.value.value_id === value?.value_id;

    // Requirement 6: Automated code generation from display name
    const handleDisplayChange = (val: string) => {
        setDisplay(val);
        if (val.trim()) {
            setDisplayError("");
            clearOwnProblem("display");
        }
        if (mode === "add" && !codeUserEdited) {
            const auto = val
                .trim()
                .toUpperCase()
                .replace(/[^A-Z0-9]+/g, "_")
                .replace(/^_+|_+$/g, "");
            setCode(auto);
            if (auto) {
                setError("");
                clearOwnProblem("value_code");
            }
        }
    };

    const parentChoices = useMemo(() => {
        if (!list.is_hierarchical) return [];
        const excluded = value ? subtree(value.value_code, allValues) : new Set<string>();
        return allValues.filter((v) => v.status !== "RETIRED" && !excluded.has(v.value_code));
    }, [list.is_hierarchical, allValues, value]);

    const schemaPropsCount = Object.keys(list.attribute_schema?.properties ?? {}).length;

    // The entry that already has this code, in the open draft or else the published version, inactive
    // ones included; null when the code is free. G2P-CAT-404 is the API's "not there" (no such code,
    // no draft, nothing published yet); any other error is passed on.
    const findValueByCode = async (valueCode: string): Promise<ListValue | null> => {
        for (const version of ["draft", "latest"] as const) {
            try {
                const res = await call<GetListValueResponse>("get_list_value", {
                    list_code: list.list_id,
                    value_code: valueCode,
                    version,
                });
                if (res.payload?.value) return res.payload.value;
            } catch (e) {
                if (e instanceof CatalogueApiError && e.code === "G2P-CAT-404") continue;
                throw e;
            }
        }
        return null;
    };

    const handleSubmit = async () => {
        // Label and Code are both required, as the form marks them: an empty one is an error,
        // never filled in silently (no made-up "<LIST>_<n>" code, no code copied into the label).
        const finalDisplay = display.trim();
        let finalCode = code.trim();
        // A new entry's code may be left to the auto-generation from the label.
        if (!finalCode && mode === "add" && finalDisplay) {
            finalCode = finalDisplay
                .toUpperCase()
                .replace(/[^A-Z0-9]+/g, "_")
                .replace(/^_+|_+$/g, "");
        }
        const displayMissing = mode === "add" && !finalDisplay;
        setDisplayError(displayMissing ? t("value_display_required") : "");
        setError(finalCode ? "" : t("value_code_required"));
        // The catalogue's own fields, checked against its schema before anything is sent.
        // certification_status is set by its own dropdown; mds_id is assigned by the server.
        const fieldProblems = checkEntryAttributes(list.attribute_schema, attributes, ["certification_status", "mds_id"]);
        // The list next to Save names every problem, Label and Code first (G2R-812): their own
        // messages sit at the top of the dialog, out of view when Save is pressed.
        setProblems([...ownFieldProblems(displayMissing, !finalCode), ...fieldProblems]);
        if (displayMissing || !finalCode || fieldProblems.length) {
            // Take the person to the first empty field of the two.
            if (displayMissing) displayInputRef.current?.focus();
            else if (!finalCode) codeInputRef.current?.focus();
            return;
        }

        setSaving(true);
        const finalAttributes: Record<string, unknown> = { ...attributes };
        delete finalAttributes.mds_id;
        if (allowsCertField) {
            finalAttributes.certification_status = certificationStatus;
        } else if (!hasExplicitCert) {
            delete finalAttributes.certification_status;
        }
        const item: DraftValueInput = {
            value_code: finalCode,
            display: finalDisplay || finalCode,
            display_i18n: displayI18n,
            sort_order: Number(sortOrder) || 0,
            attributes: Object.keys(finalAttributes).length ? finalAttributes : null,
        };
        // Editing sends the entry's own id. A new entry sends no id, so the API gives it the code
        // as its id (registries read value_id), and create_only (G2R-814, review of #35): the API
        // hook then refuses the save (G2P-CAT-409) if the code is already in the draft, in the same
        // transaction that locks the list, instead of updating that entry. Two people saving one
        // new code at once cannot overwrite each other. CSV import does not send it and keeps its
        // upsert by code.
        if (value) item.value_id = value.value_id;
        else item.create_only = true;
        if (list.is_hierarchical) item.parent_code = parent || null;
        try {
            // G2R-814: the API updates the entry that has this code when a new one is sent with it,
            // so a new entry must never reuse a code. Checked on the loaded entries first, then with
            // the API (other pages, inactive entries).
            if (mode === "add") {
                const existing = allValues.find((v) => v.value_code === finalCode) ?? (await findValueByCode(finalCode));
                if (existing) {
                    const message = duplicateCodeMessage(finalCode, existing);
                    setError(message);
                    toast.error(message);
                    return;
                }
            }
            await call<UpsertDraftValuesResponse>("upsert_draft_values", {
                list_code: list.list_id,
                values: [item],
            });
            toast.success(mode === "add" ? t("attr_value_added_successfully") : t("attr_value_updated_successfully"));
            onSuccess?.();
            onClose();
        } catch (e) {
            // The API names the field by its key and in schema terms ("attributes invalid at (root):
            // Additional properties are not allowed ..."); show which field and what to do instead.
            const explained = explainSaveError(errorMessage(e), list.attribute_schema);
            const codeProblem = explained.find((p) => p.field === "value_code");
            const displayProblem = explained.find((p) => p.field === "display");
            let codeText = codeProblem ? problemText(codeProblem) : "";
            // Someone else saved this code first (the API refused it): name the entry that has it.
            if (codeProblem && mode === "add") {
                const taken = await findValueByCode(finalCode).catch(() => null);
                if (taken) codeText = duplicateCodeMessage(finalCode, taken);
            }
            if (codeProblem) setError(codeText);
            if (displayProblem) setDisplayError(problemText(displayProblem));
            const rest = explained.filter((p) => p !== codeProblem && p !== displayProblem);
            setProblems(rest);
            toast.error(
                explained.length > 1
                    ? `${explained.length} fields need fixing`
                    : codeProblem
                      ? codeText
                      : problemText(explained[0]),
            );
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            open={open}
            title={mode === "edit" ? t("edit_reference_data_value") : t("add_entry") || "New Entry"}
            onClose={onClose}
            maxWidth={780}
            zIndex="z-50"
        >
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    void handleSubmit();
                }}
                className="space-y-6"
            >
                {/* Form View: Section 1 - General Information */}
                <div className="bg-gray-50/70 border border-gray-200 rounded-lg p-5 space-y-4">
                    <div className="flex items-center gap-2 border-b border-gray-200 pb-2">
                        <Layers size={18} className="text-[#ED7C22]" />
                        <h3 className="text-[15px] font-semibold text-gray-900">General Information</h3>
                    </div>

                    {/* Display Name placed first for natural entry workflow */}
                    <Field label={t("cat_display")} required={mode === "add"}>
                        <input
                            ref={displayInputRef}
                            type="text"
                            value={display}
                            onChange={(e) => handleDisplayChange(e.target.value)}
                            className={inputClass}
                            placeholder="Enter entry display name..."
                            autoFocus={mode === "add"}
                        />
                        {displayError && <p className="text-[14px] text-red-500 mt-1">{displayError}</p>}
                    </Field>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Automated Code */}
                        <Field
                            label={mode === "add" ? `${t("value_code")} (Auto-generated)` : t("value_code")}
                            required
                            hint={mode === "edit" ? t(codeLocked ? "cat_code_locked_hint" : "cat_recode_hint") : "Auto-generated from Display Name. Can be customized."}
                        >
                            <input
                                type="text"
                                value={code}
                                ref={codeInputRef}
                                onChange={(e) => {
                                    setCode(e.target.value);
                                    setCodeUserEdited(true);
                                    if (e.target.value.trim()) {
                                        setError("");
                                        clearOwnProblem("value_code");
                                    }
                                }}
                                readOnly={codeLocked}
                                className={`${inputClass}${codeLocked ? " bg-gray-100 text-gray-600" : ""}`}
                                placeholder={t("value_code_placeholder")}
                            />
                            {error && <p className="text-[14px] text-red-500 mt-1">{error}</p>}
                        </Field>

                        {/* Sort Order */}
                        <Field label={t("sort_order")}>
                            <input
                                type="number"
                                value={sortOrder}
                                onChange={(e) => setSortOrder(e.target.value)}
                                className={inputClass}
                            />
                        </Field>
                    </div>

                    {/* Certification Status (Only for Catalogs whose schema allows it) */}
                    {allowsCertField ? (
                        <Field
                            label="Certification Status"
                            hint={mode === "add" ? "New entries default to Uncertified until verified" : "Select certification status"}
                        >
                            <select
                                value={certificationStatus}
                                onChange={(e) => setCertificationStatus(e.target.value)}
                                className={inputClass}
                            >
                                {(certOptions.includes(certificationStatus) ? certOptions : [certificationStatus, ...certOptions]).map((opt) => (
                                    <option key={opt} value={opt}>
                                        {certificationLabel(opt)}
                                    </option>
                                ))}
                            </select>
                        </Field>
                    ) : null}

                    {/* Hierarchical Parent if applicable */}
                    {list.is_hierarchical ? (
                        <Field label={t("cat_parent_value")}>
                            <select value={parent} onChange={(e) => setParent(e.target.value)} className={inputClass}>
                                <option value="">{t("cat_top_level")}</option>
                                {parentChoices.map((v) => (
                                    <option key={v.value_id} value={v.value_code}>
                                        {localizedLabel(v.display, v.display_i18n, locale) || v.value_code} ({v.value_code})
                                    </option>
                                ))}
                            </select>
                        </Field>
                    ) : null}
                </div>

                {/* Form View: Section 2 - Entity Attributes / Schema Form. Only fields declared in the
                    schema are editable; a list without fields shows a hint instead of a free JSON box
                    (stored fields are kept as they are). */}
                {!hasDeclaredFields ? (
                    <p className="text-[13px] text-gray-500 px-1">
                        This list has no fields. Add them under <b>Add Fields &amp; Rules</b> (or import a CSV into a fresh list).
                    </p>
                ) : (
                <div className="bg-gray-50/70 border border-gray-200 rounded-lg p-5 space-y-4">
                    <div className="flex items-center justify-between border-b border-gray-200 pb-2">
                        <div className="flex items-center gap-2">
                            <h3 className="text-[15px] font-semibold text-gray-900">{t("cat_attributes")}</h3>
                            {schemaPropsCount > 0 ? (
                                <span className="px-2 py-0.5 rounded-full text-[12px] font-medium bg-blue-100 text-blue-800">
                                    {schemaPropsCount} schema {schemaPropsCount === 1 ? "field" : "fields"}
                                </span>
                            ) : null}
                        </div>
                    </div>

                    <TypedAttributeFields
                        schema={
                            allowsCertField && schemaProps && "certification_status" in schemaProps
                                ? {
                                      ...schemaObj,
                                      properties: Object.fromEntries(
                                          Object.entries(schemaProps).filter(([k]) => k !== "certification_status"),
                                      ),
                                  }
                                : list.attribute_schema
                        }
                        value={attributes}
                        onChange={setAttributes}
                    />
                </div>
                )}

                {/* Form View: Section 3 - Localization / Translations (Collapsible) */}
                <div className="border border-gray-200 rounded-lg overflow-hidden">
                    <button
                        type="button"
                        onClick={() => setShowTranslations(!showTranslations)}
                        className="w-full flex items-center justify-between p-3.5 bg-gray-50 hover:bg-gray-100 text-left transition-colors cursor-pointer"
                    >
                        <span className="text-[14px] font-semibold text-gray-800 flex items-center gap-2">
                            {showTranslations ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            {t("cat_display_i18n")} (Multi-language translations)
                        </span>
                        <span className="text-[12px] text-gray-500">
                            {Object.keys(displayI18n).length > 0
                                ? `${Object.keys(displayI18n).length} translated`
                                : "Optional"}
                        </span>
                    </button>

                    {showTranslations ? (
                        <div className="p-4 bg-white border-t border-gray-200">
                            <I18nLabelsEditor value={displayI18n} onChange={setDisplayI18n} />
                        </div>
                    ) : null}
                </div>

                {problems.length > 0 ? (
                    <div className="rounded border border-red-200 bg-red-50 px-4 py-2 text-[14px] text-red-700" role="alert">
                        {problems.length > 1 || problems[0].label ? (
                            <p className="font-semibold">Please fix before saving:</p>
                        ) : null}
                        <ul className={problems.length > 1 || problems[0].label ? "mt-1 list-disc pl-5 space-y-0.5" : ""}>
                            {problems.map((p, i) => (
                                <li key={`${p.field ?? ""}-${i}`}>
                                    {p.label ? <b>{p.label}</b> : null}
                                    {p.label ? ` ${p.message}` : p.message}
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}

                {/* Footer Buttons */}
                <div className="flex gap-4 w-full justify-end pt-3 border-t border-gray-200">
                    <Button variant="secondary" onClick={onClose} disabled={saving}>
                        {t("cancel")}
                    </Button>
                    <Button variant="primary" type="submit" loading={saving}>
                        {saving ? t("saving") : t("save")}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}

