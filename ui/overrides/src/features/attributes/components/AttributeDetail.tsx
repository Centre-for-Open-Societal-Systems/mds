"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { ArrowLeft, Sparkles, CheckCircle, Clock, Settings } from "lucide-react";
import { toast } from "react-toastify";
import Button from "@/components/Button";
import TableSkeleton from "@/components/TableSkeleton";
import Can from "@/components/Can";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useFetch } from "@/shared/hooks/useFetch";
import { getErrorMessage } from "@/shared/utils/errorHandler";
import EditButton from "@/components/EditButton";
import { useRbac } from "@/context/RbacContext";
import { errorMessage, useCatalogueApi, useCatalogueQuery } from "@/features/catalogue/api";
import { useCatalogueConfig } from "@/features/catalogue/hooks";
import AttributeSchemaEditor from "@/features/catalogue/components/AttributeSchemaEditor";
import ListDiffView from "@/features/catalogue/components/ListDiffView";
import VersionBar, { LIST_DRAFT_OPS, findOpenDraft } from "@/features/catalogue/components/VersionBar";
import NoteDialog, { type NoteDialogResult } from "@/features/catalogue/components/NoteDialog";
import VersionHistoryActivity from "@/features/catalogue/components/VersionHistoryActivity";
import { ErrorBox, Panel, Tabs, localizedLabel } from "@/features/catalogue/components/ui";
import { LicenceText, VisibilityBadge } from "@/features/catalogue/components/Publication";
import { themeKey, themeLabel } from "@/features/catalogue/theme";
import { deriveDataSource } from "@/features/catalogue/dataSource";
import { isCatalogDataset } from "@/features/catalogue/classification";
import type { GetListResponse, GetListVersionsResponse, JsonSchema, VersionRef } from "@/features/catalogue/types";
import { LIST_ARTIFACT } from "@/features/approval";
import { useCatalogueLists } from "../hooks";
import AttributeDialog from "./AttributeDialog";
import AttributeValuesView from "./AttributeValuesView";
import { REFERENCE_DATA_ACTIONS } from "./AttributeListExplorer";

interface AttributeDetailProps {
    attributeId: string;
}

type TabKey = "values" | "schema" | "history" | "diff" | "details";

/**
 * One catalog: version selector and badge, draft lifecycle, values (edited in the draft),
 * attribute schema, history (version history, each version expanding to its activity, plus the
 * list's full change feed), diff between versions, and dedicated Version tab.
 */
export default function AttributeDetail({ attributeId }: AttributeDetailProps) {
    const t = useTranslations();
    const locale = useLocale();
    const router = useRouter();
    const call = useCatalogueApi();
    const { can } = useRbac();
    const { config } = useCatalogueConfig();
    const { allLists } = useCatalogueLists();

    const [tab, setTab] = useState<TabKey>("values");
    const [chosen, setChosen] = useState<VersionRef | null>(null);
    const [editOpen, setEditOpen] = useState(false);
    const [valuesNonce, setValuesNonce] = useState(0);
    const [openDraftDialog, setOpenDraftDialog] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const { execute: deleteList } = useFetch();

    const versionsQuery = useCatalogueQuery<GetListVersionsResponse>("get_list_versions", { list_code: attributeId });
    const versions = versionsQuery.data?.versions ?? [];
    const draft = findOpenDraft(versions);
    const hasPublished = versions.some((v) => v.status === "PUBLISHED" && v.is_latest);

    // Default: the version in effect, or the open draft for a list that was never published.
    const selected: VersionRef = chosen ?? (hasPublished || !draft ? "latest" : "draft");
    const effectiveSelected: VersionRef = selected === "draft" && !draft && versionsQuery.data ? "latest" : selected;

    const listQuery = useCatalogueQuery<GetListResponse>(
        "get_list",
        versionsQuery.data
            ? effectiveSelected === "latest" && !hasPublished
                ? { list_code: attributeId } // never published: metadata only
                : { list_code: attributeId, version: effectiveSelected }
            : null,
    );
    const list = listQuery.data?.list;

    // Keep ?type=catalog|lookup in the address so the sidebar highlights All Catalogs or
    // All Lookups by the list's own Table Type (Group plays no part). The state must be null, not
    // window.history.state: Next.js only syncs useSearchParams (which the sidebar reads) for a
    // state without its own __NA marker, so passing its state back changed the address bar only.
    const listType = list ? (isCatalogDataset(list) ? "catalog" : "lookup") : null;
    useEffect(() => {
        if (!listType || typeof window === "undefined") return;
        const url = new URL(window.location.href);
        if (url.searchParams.get("type") === listType) return;
        url.searchParams.set("type", listType);
        window.history.replaceState(null, "", url.toString());
    }, [listType]);
    const shown = listQuery.data?.version ?? null;

    const canEdit = can(REFERENCE_DATA_ACTIONS.edit);
    const editable = effectiveSelected === "draft" && draft?.status === "DRAFT" && canEdit;

    const reloadAll = (select?: VersionRef) => {
        if (select !== undefined) setChosen(select);
        versionsQuery.reload();
        listQuery.reload();
        setValuesNonce((n) => n + 1);
    };

    const handleCreateDraft = async (r: NoteDialogResult) => {
        try {
            await call(LIST_DRAFT_OPS.create, {
                list_code: attributeId,
                change_note: r.note,
                effective_from: r.effective_from,
            });
            toast.success(t("cat_draft_opened"));
            setOpenDraftDialog(false);
            reloadAll("draft");
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const handleEditCatalog = () => {
        if (!draft) {
            setOpenDraftDialog(true);
        } else if (effectiveSelected !== "draft") {
            setChosen("draft");
        } else {
            toast.info("Catalogue is already in editable draft mode.");
        }
    };

    const backBar = (title?: string) => {
        const isLookup = list ? !isCatalogDataset(list) : false;
        const backUrl = isLookup ? "/datasets?type=lookup" : "/datasets?type=catalog";
        const backLabel = isLookup ? "All Lookups" : "All Catalogues";
        return (
            <div className="flex items-center gap-2 mb-4">
                <button
                    type="button"
                    onClick={() => router.push(backUrl)}
                    className="flex items-center gap-2 text-[18px] font-semibold text-black/80 hover:text-black transition-colors cursor-pointer"
                >
                    <ArrowLeft size={18} />
                    {backLabel}
                </button>
                <span className="text-[22px] text-black">&gt;</span>
                {title ? (
                    <div className="flex items-center gap-2.5">
                        <h1 className="font-semibold text-[18px] text-black">{title}</h1>
                        {draft ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide bg-blue-50 text-blue-700 border border-blue-200">
                                {t("cat_status_DRAFT") || "Draft"}
                            </span>
                        ) : null}
                    </div>
                ) : (
                    <div className="h-6 bg-gray-200 rounded animate-pulse w-1/4"></div>
                )}
            </div>
        );
    };

    if (versionsQuery.error && !versionsQuery.data) {
        return (
            <div>
                {backBar(attributeId)}
                <ErrorBox message={versionsQuery.error} />
            </div>
        );
    }

    if (!list) {
        return (
            <div>
                {backBar()}
                {listQuery.error ? <ErrorBox message={listQuery.error} /> : <TableSkeleton rows={10} columns={4} />}
            </div>
        );
    }

    const title = localizedLabel(list.display, list.display_i18n, locale) || list.list_code || list.list_id;
    const listCode = list.list_code || list.list_id;

    // A list that was never published and has no open draft (its first draft was discarded or
    // rejected) is an empty shell: nothing is in effect and nothing to show. Offer the two ways
    // forward instead of the API's "no published version in effect" error.
    const neverPublished = !versions.some((v) => v.status === "PUBLISHED");
    if (neverPublished && !draft) {
        const typeLabel = isCatalogDataset(list) ? "catalogue" : "lookup";
        const proceedDelete = async () => {
            setDeleting(true);
            const result = await deleteList("/api/attributes/delete-attribute", {
                method: "POST",
                body: JSON.stringify({ attribute_id: list.list_id, cascade: true }),
            });
            setDeleting(false);
            setConfirmDelete(false);
            if (result?.attribute_id) {
                toast.success(t("attribute_deleted_successfully"));
                router.push(typeLabel === "lookup" ? "/datasets?type=lookup" : "/datasets?type=catalog");
            } else {
                toast.error(getErrorMessage(result?.error || result?.statusText, result?.code, t));
            }
        };
        return (
            <div className="space-y-4">
                {backBar(title)}
                <Panel>
                    <div className="space-y-4 py-2">
                        <div>
                            <h3 className="text-[17px] font-semibold text-gray-900">This {typeLabel} has never been published</h3>
                            <p className="text-[14px] text-gray-600 mt-1">
                                <b>{listCode}</b> exists, but it has no published version and no open draft
                                {versions.length > 0 ? " (its last draft was discarded or rejected)" : ""}. Nothing from it is in
                                effect, and other systems cannot see it. Start a draft to add fields and entries and send them
                                for approval, or delete it if it is not needed.
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-3">
                            <Can action={REFERENCE_DATA_ACTIONS.edit}>
                                <Button variant="primary" onClick={() => setOpenDraftDialog(true)}>
                                    Start a draft
                                </Button>
                            </Can>
                            <Can action={REFERENCE_DATA_ACTIONS.delete}>
                                <Button variant="secondary" onClick={() => setConfirmDelete(true)}>
                                    Delete this {typeLabel}
                                </Button>
                            </Can>
                        </div>
                    </div>
                </Panel>
                {openDraftDialog ? (
                    <NoteDialog
                        open
                        title={t("cat_open_draft")}
                        message={t("cat_open_draft_hint_first", { no: 1 })}
                        noteLabel={t("cat_change_note")}
                        showEffectiveFrom
                        confirmLabel={t("cat_open_draft")}
                        confirmVariant="primary"
                        onConfirm={handleCreateDraft}
                        onClose={() => setOpenDraftDialog(false)}
                    />
                ) : null}
                <ConfirmDialog
                    open={confirmDelete}
                    title={t("confirm_remove_attribute")}
                    message={`${t("confirm_remove_attribute_msg")} "${title}"?`}
                    danger
                    confirmLabel={t("delete")}
                    confirming={deleting}
                    onConfirm={proceedDelete}
                    onClose={() => setConfirmDelete(false)}
                />
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {backBar(title)}

            {/* Top version section ONLY shown for drafts. Hidden for published versions */}
            {draft ? (
                <VersionBar
                    versions={versions}
                    selected={effectiveSelected}
                    onSelect={setChosen}
                    shown={shown}
                    subject={{ list_code: list.list_id }}
                    ops={LIST_DRAFT_OPS}
                    editPermission={REFERENCE_DATA_ACTIONS.edit}
                    publishPermission={REFERENCE_DATA_ACTIONS.publish}
                    approvalMode={config?.approval_mode}
                    aweArtifactType={LIST_ARTIFACT}
                    onChanged={reloadAll}
                />
            ) : null}

            <ErrorBox message={listQuery.error} />

            {/* Navigation Tabs */}
            <Tabs<TabKey>
                tabs={[
                    { key: "values", label: t("cat_tab_values") },
                    { key: "schema", label: t("cat_tab_schema") },
                    { key: "history", label: t("cat_group_history") },
                    { key: "diff", label: t("cat_tab_diff") },
                    { key: "details", label: t("cat_tab_details") || t("cat_details") || "Details" },
                ]}
                active={tab}
                onChange={setTab}
            />

            {tab === "values" ? (
                <AttributeValuesView
                    key={`${list.list_id}-${String(effectiveSelected)}-${list.is_hierarchical}`}
                    list={list}
                    version={effectiveSelected}
                    editable={editable}
                    hasDraft={Boolean(draft)}
                    reloadNonce={valuesNonce}
                    onChanged={() => versionsQuery.reload()}
                    onEditCatalog={canEdit && !editable ? handleEditCatalog : undefined}
                    onEditSettings={canEdit ? () => setEditOpen(true) : undefined}
                />
            ) : null}

            {tab === "schema" ? (
                <Panel>
                    <AttributeSchemaEditor
                        key={`${String(effectiveSelected)}-${JSON.stringify(list.attribute_schema ?? null)}`}
                        value={list.attribute_schema}
                        knownLists={allLists.map((l) => l.list_code || l.list_id)}
                        readOnly={!editable}
                        onSave={async (schema: JsonSchema | null) => {
                            await call("update_list", { list_code: list.list_id, attribute_schema: schema });
                            toast.success(t("cat_schema_saved"));
                            reloadAll();
                        }}
                    />
                </Panel>
            ) : null}

            {tab === "history" ? (
                <VersionHistoryActivity
                    subjectType="list"
                    subjectId={list.list_id}
                    versions={versions}
                    onView={(ref) => {
                        setChosen(ref);
                        setTab("values");
                    }}
                />
            ) : null}

            {tab === "diff" ? (
                <Panel>
                    <ListDiffView listCode={list.list_id} versions={versions} />
                </Panel>
            ) : null}

            {/* Details Tab: Catalog Metadata & Version Lifecycle */}
            {tab === "details" ? (
                <Panel>
                    <div className="space-y-6">
                        {/* Catalog Details & Metadata Section */}
                        <div>
                            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-100 pb-3 mb-4">
                                <div>
                                    <h2 className="text-[18px] font-semibold text-black">
                                        {title}
                                    </h2>
                                    <p className="text-[13px] text-gray-500 font-mono mt-0.5">
                                        {listCode}
                                    </p>
                                </div>
                                <div className="flex items-center gap-3">
                                    <VisibilityBadge visibility={list.visibility} />
                                    {list.is_hierarchical ? (
                                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">
                                            {t("is_hierarchical")}
                                        </span>
                                    ) : null}
                                    {canEdit ? (
                                        <button
                                            type="button"
                                            onClick={() => setEditOpen(true)}
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-100 text-[13px] font-medium transition-colors cursor-pointer"
                                            title="Catalogue settings"
                                        >
                                            <Settings size={15} />
                                            <span>{t("cat_edit_list") || "Catalogue settings"}</span>
                                        </button>
                                    ) : null}
                                </div>
                            </div>

                            {/* Catalog Description */}
                            {list.description ? (
                                <div className="mb-6 p-4 bg-gray-50 rounded-lg border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider mb-1">
                                        Description
                                    </div>
                                    <p className="text-[14px] text-gray-800 leading-relaxed whitespace-pre-wrap">
                                        {list.description}
                                    </p>
                                </div>
                            ) : null}

                            {/* Metadata Grid */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                                <div className="p-3.5 bg-gray-50/50 rounded-lg border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">
                                        {t("cat_owner_org") || "Publisher"}
                                    </div>
                                    <div className="text-[14px] font-medium text-gray-900 mt-1">
                                        {list.owner_org || "—"}
                                    </div>
                                </div>

                                <div className="p-3.5 bg-gray-50/50 rounded-lg border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">
                                        {t("cat_theme") || "Theme / Group"}
                                    </div>
                                    <div className="text-[14px] font-medium text-gray-900 mt-1">
                                        {themeLabel(themeKey(list), t) || "—"}
                                    </div>
                                </div>

                                <div className="p-3.5 bg-gray-50/50 rounded-lg border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">
                                        Licence
                                    </div>
                                    <div className="text-[14px] font-medium text-gray-900 mt-1">
                                        {list.licence_label || list.licence_uri ? (
                                            <LicenceText uri={list.licence_uri} label={list.licence_label} />
                                        ) : (
                                            "—"
                                        )}
                                    </div>
                                </div>

                                <div className="p-3.5 bg-gray-50/50 rounded-lg border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">
                                        Data source{shown ? ` (v${shown.version_no})` : ""}
                                    </div>
                                    <div className="text-[14px] font-medium text-gray-900 mt-1">
                                        {deriveDataSource(shown, { ownerOrg: list.owner_org })}
                                    </div>
                                </div>
                            </div>

                            {/* Display i18n / Localized names if present */}
                            {list.display_i18n && Object.keys(list.display_i18n).length ? (
                                <div className="mt-4 p-3.5 bg-gray-50/50 rounded-lg border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider mb-1">
                                        Localized Display Names
                                    </div>
                                    <div className="flex flex-wrap gap-2 mt-1">
                                        {Object.entries(list.display_i18n).map(([lang, val]) => (
                                            <span
                                                key={lang}
                                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white border border-gray-200 text-gray-800 text-[13px]"
                                            >
                                                <span className="font-semibold uppercase text-[11px] text-gray-500">{lang}:</span>
                                                <span>{val}</span>
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                        </div>

                        {/* Version Management Section */}
                        <div className="pt-6 border-t border-gray-200">
                            <div className="mb-4">
                                <h3 className="text-[16px] font-semibold text-black">Version Management</h3>
                                <p className="text-[13px] text-gray-500">
                                    Manage versions, review drafts, and inspect lifecycle status.
                                </p>
                            </div>

                            <VersionBar
                                versions={versions}
                                selected={effectiveSelected}
                                onSelect={setChosen}
                                shown={shown}
                                subject={{ list_code: list.list_id }}
                                ops={LIST_DRAFT_OPS}
                                editPermission={REFERENCE_DATA_ACTIONS.edit}
                                publishPermission={REFERENCE_DATA_ACTIONS.publish}
                                approvalMode={config?.approval_mode}
                                aweArtifactType={LIST_ARTIFACT}
                                onChanged={reloadAll}
                            />

                            {/* Additional version summary information */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">
                                <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider mb-1">
                                        Current Viewing Version
                                    </div>
                                    <div className="text-[16px] font-bold text-gray-800">
                                        {effectiveSelected === "draft"
                                            ? `Draft v${draft?.version_no ?? ""}`
                                            : shown
                                              ? `v${shown.version_no} (${shown.status})`
                                              : String(effectiveSelected)}
                                    </div>
                                </div>

                                <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider mb-1">
                                        Total Versions
                                    </div>
                                    <div className="text-[16px] font-bold text-gray-800">
                                        {versions.length} {versions.length === 1 ? "version" : "versions"}
                                    </div>
                                </div>

                                <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                                    <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider mb-1">
                                        Draft Status
                                    </div>
                                    <div className="text-[16px] font-bold text-gray-800">
                                        {draft ? `Active (${draft.status})` : "No active draft"}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </Panel>
            ) : null}

            {editOpen ? (
                <AttributeDialog
                    open
                    mode="edit"
                    attribute={list}
                    onClose={() => setEditOpen(false)}
                    onSuccess={(result) => reloadAll(result.draft && !draft ? "draft" : undefined)}
                />
            ) : null}

            {openDraftDialog ? (
                <NoteDialog
                    open
                    title={t("cat_open_draft")}
                    message={t(list.latest_published_version_no ? "cat_open_draft_hint" : "cat_open_draft_hint_first", {
                        no: list.latest_published_version_no ?? 1,
                    })}
                    noteLabel={t("cat_change_note")}
                    showEffectiveFrom
                    confirmLabel={t("cat_open_draft")}
                    confirmVariant="primary"
                    onConfirm={handleCreateDraft}
                    onClose={() => setOpenDraftDialog(false)}
                />
            ) : null}
        </div>
    );
}

