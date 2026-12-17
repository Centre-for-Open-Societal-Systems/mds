"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import Button from "@/components/Button";
import { toast } from "react-toastify";
import { errorMessage, useCatalogueApi } from "@/features/catalogue/api";
import I18nLabelsEditor from "@/features/catalogue/components/I18nLabelsEditor";
import { PublicationFields, type PublicationValue } from "@/features/catalogue/components/Publication";
import { useCatalogueConfig } from "@/features/catalogue/hooks";
import { ErrorBox, Field, Modal, inputClass, textareaClass } from "@/features/catalogue/components/ui";
import { resolveTableType } from "@/features/catalogue/classification";
import { groupOptions } from "@/features/catalogue/groups";
import { useCatalogueLists } from "../hooks";
import { codeFromLabel, newListCode, newListProblems } from "../listCreate";
import type { ListAndDraftResponse, ListSummary } from "@/features/catalogue/types";

type AttributeDialogProps = {
    open: boolean;
    mode: "add" | "edit";
    attribute?: ListSummary;
    onClose: () => void;
    onSuccess?: (result: ListAndDraftResponse) => void;
};

/**
 * Create a dataset (`create_list`, opens its first draft) or edit a dataset's metadata
 * (`update_list`): description, publisher, theme, visibility and licence apply at once; code, label, labels and the
 * hierarchy flag go into the dataset's draft. Mount while open (or change `key`) to reset the fields.
 */
export default function AttributeDialog({ open, mode, attribute, onClose, onSuccess }: AttributeDialogProps) {
    const t = useTranslations();
    const call = useCatalogueApi();

    const [code, setCode] = useState(attribute?.list_code ?? "");
    const [codeUserEdited, setCodeUserEdited] = useState(false);
    const [display, setDisplay] = useState(attribute?.display ?? "");
    const [displayI18n, setDisplayI18n] = useState<Record<string, string>>(attribute?.display_i18n ?? {});
    const [description, setDescription] = useState(attribute?.description ?? "");
    const [ownerOrg, setOwnerOrg] = useState(attribute?.owner_org ?? "");
    const [domain, setDomain] = useState(attribute?.domain ?? "");
    const [isHierarchical, setIsHierarchical] = useState(attribute?.is_hierarchical ?? false);
    const [tableType, setTableType] = useState<string>(resolveTableType(attribute));

    const handleDisplayChange = (val: string) => {
        setDisplay(val);
        if (mode === "add" && !codeUserEdited) {
            setCode(codeFromLabel(val));
        }
    };
    const [publication, setPublication] = useState<PublicationValue>({
        visibility: attribute?.visibility ?? "private",
        licenceUri: attribute?.licence_uri ?? "",
        licenceLabel: attribute?.licence_label ?? "",
    });
    const { config } = useCatalogueConfig();
    // Group suggestions: every group already used by a catalogue or lookup (new ones included).
    const { allLists } = useCatalogueLists();
    const groups = useMemo(() => groupOptions(allLists), [allLists]);
    const [changeNote, setChangeNote] = useState("");
    const [error, setError] = useState("");
    const [labelError, setLabelError] = useState("");
    const [saveError, setSaveError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const handleSubmit = async () => {
        // A new list needs a Label; its Code is the typed one or derived from the Label. No code is
        // invented any more: a nameless "CAT_..." draft is not something anyone can find or finish.
        const finalCode = newListCode(display, code);
        if (mode === "add") {
            const problems = newListProblems(display, code);
            setLabelError(problems.label ? t("value_display_required") : "");
            setError(problems.code ? t("attr_code_required") : "");
            if (problems.label || problems.code) return;
        }
        if (!finalCode) {
            setError(t("attr_code_required"));
            return;
        }
        setLabelError("");
        setError("");
        setSaveError(null);
        setSaving(true);
        try {
            let result: ListAndDraftResponse;
            if (mode === "add") {
                ({ payload: result } = await call<ListAndDraftResponse>("create_list", {
                    list_code: finalCode,
                    display: display.trim() || finalCode,
                    display_i18n: Object.keys(displayI18n).length ? displayI18n : undefined,
                    description: description.trim() || undefined,
                    owner_org: ownerOrg.trim() || undefined,
                    domain: domain.trim().toLowerCase() || undefined,
                    visibility: publication.visibility,
                    licence_uri: publication.licenceUri.trim() || undefined,
                    licence_label: publication.licenceLabel.trim() || undefined,
                    is_hierarchical: isHierarchical,
                    table_type: tableType,
                    change_note: changeNote.trim() || undefined,
                }));
            } else {
                const a = attribute!;
                const payload: Record<string, unknown> = { list_code: a.list_id };
                if ((a.description ?? "") !== description.trim()) payload.description = description.trim();
                if ((a.owner_org ?? "") !== ownerOrg.trim()) payload.owner_org = ownerOrg.trim();
                if ((a.domain ?? "") !== domain.trim().toLowerCase()) payload.domain = domain.trim().toLowerCase();
                if ((a.table_type ?? "") !== tableType) payload.table_type = tableType;
                if ((a.visibility ?? "private") !== publication.visibility) payload.visibility = publication.visibility;
                if ((a.licence_uri ?? "") !== publication.licenceUri.trim()) payload.licence_uri = publication.licenceUri.trim();
                if ((a.licence_label ?? "") !== publication.licenceLabel.trim()) payload.licence_label = publication.licenceLabel.trim();
                if ((a.list_code ?? "") !== code.trim()) payload.new_list_code = code.trim();
                if ((a.display ?? "") !== display.trim()) payload.display = display.trim() || code.trim();
                if (JSON.stringify(a.display_i18n ?? {}) !== JSON.stringify(displayI18n)) payload.display_i18n = displayI18n;
                if (a.is_hierarchical !== isHierarchical) payload.is_hierarchical = isHierarchical;
                if (Object.keys(payload).length === 1) {
                    onClose();
                    return;
                }
                ({ payload: result } = await call<ListAndDraftResponse>("update_list", payload));
            }
            toast.success(mode === "add" ? t("attribute_added_successfully") : t("attribute_updated_successfully"));
            onSuccess?.(result);
            onClose();
        } catch (e) {
            const message = errorMessage(e);
            setSaveError(message);
            toast.error(message);
        } finally {
            setSaving(false);
        }
    };

    // Settings apply at once on edit (update_list); on create they are saved with the dataset.
    const settingsFields = (
        <>
            <Field label={t("cat_description")}>
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={textareaClass} />
            </Field>
            <Field label={t("cat_owner_org")} hint={t("cat_owner_org_hint")}>
                <input type="text" value={ownerOrg} onChange={(e) => setOwnerOrg(e.target.value)} className={inputClass} />
            </Field>
            <Field label={t("cat_theme")} hint={t("cat_theme_hint")}>
                <input
                    type="text"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    className={inputClass}
                    list="dataset-theme-options"
                    placeholder={t("cat_theme_placeholder")}
                />
                <datalist id="dataset-theme-options">
                    {groups.map((g) => (
                        <option key={g} value={g} />
                    ))}
                </datalist>
            </Field>
            <Field label={t("table_type") || "Table Type"} hint="Set whether this dataset is a Catalogue entity or a Lookup reference table.">
                <select
                    value={tableType}
                    onChange={(e) => setTableType(e.target.value)}
                    className={inputClass}
                >
                    <option value="catalog">Catalogue</option>
                    <option value="lookup">Lookup</option>
                </select>
            </Field>
            <PublicationFields
                value={publication}
                onChange={setPublication}
                publicCatalogueEnabled={config?.public_catalogue_enabled}
            />
        </>
    );

    return (
        <Modal open={open} title={mode === "edit" ? t("edit_reference_data") : t("add_new_attribute")} onClose={onClose} maxWidth={680}>
            <form
                className="space-y-5"
                onSubmit={(e) => {
                    e.preventDefault();
                    void handleSubmit();
                }}
            >
                {mode === "edit" ? (
                    <p className="rounded bg-blue-50 px-3 py-2 text-[13px] text-blue-800">{t("cat_list_edit_hint")}</p>
                ) : (
                    <p className="rounded bg-blue-50 px-3 py-2 text-[13px] text-blue-800">{t("cat_list_create_hint")}</p>
                )}
                {mode === "edit" ? <h3 className="text-[14px] font-semibold text-black">{t("cat_settings_now")}</h3> : null}
                {mode === "edit" ? settingsFields : null}
                {mode === "edit" ? <h3 className="text-[14px] font-semibold text-black">{t("cat_settings_draft")}</h3> : null}
                <Field label={t("cat_display")} required={mode === "add"}>
                    <input
                        type="text"
                        value={display}
                        onChange={(e) => {
                            handleDisplayChange(e.target.value);
                            if (labelError && e.target.value.trim()) setLabelError("");
                            if (error && newListCode(e.target.value, codeUserEdited ? code : "")) setError("");
                        }}
                        autoFocus={mode === "add"}
                        className={inputClass}
                        placeholder="e.g. Crop Variety"
                        aria-invalid={labelError ? true : undefined}
                    />
                    {labelError && <p className="text-[14px] text-red-500">{labelError}</p>}
                </Field>
                <Field label={t("attribute_code")} required hint={mode === "add" ? "Auto-generated from display name, or customize" : undefined}>
                    <input
                        type="text"
                        value={code}
                        onChange={(e) => {
                            setCode(e.target.value);
                            setCodeUserEdited(true);
                            if (error && e.target.value.trim()) setError("");
                        }}
                        className={inputClass}
                        placeholder={t("attr_code_placeholder")}
                    />
                    {error && <p className="text-[14px] text-red-500">{error}</p>}
                </Field>
                <Field label={t("cat_display_i18n")} group>
                    <I18nLabelsEditor value={displayI18n} onChange={setDisplayI18n} />
                </Field>
                <label className="flex cursor-pointer items-center gap-3">
                    <input
                        type="checkbox"
                        checked={isHierarchical}
                        onChange={(e) => setIsHierarchical(e.target.checked)}
                        className="h-5 w-5 accent-[#f4bb1b]"
                    />
                    <span className="text-[16px] font-medium text-black">{t("is_hierarchical")}</span>
                </label>
                {mode === "add" ? settingsFields : null}
                {mode === "add" ? (
                    <Field label={t("cat_change_note")}>
                        <input type="text" value={changeNote} onChange={(e) => setChangeNote(e.target.value)} className={inputClass} />
                    </Field>
                ) : null}

                <ErrorBox message={saveError} />

                <div className="flex gap-4 w-full justify-end pt-2">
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
