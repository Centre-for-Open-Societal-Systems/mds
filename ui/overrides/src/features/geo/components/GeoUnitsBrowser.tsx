"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Edit3, Maximize2, Settings } from "lucide-react";
import { toast } from "react-toastify";
import AddButton from "@/components/AddButton";
import EditButton from "@/components/EditButton";
import DeleteButton from "@/components/DeleteButton";
import SearchInput from "@/components/SearchInput";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useRbac } from "@/context/RbacContext";
import { errorMessage, useCatalogueApi, useCatalogueQuery } from "@/features/catalogue/api";
import { ErrorBox, StatusBadge, formatDate, localizedLabel, tdClass, thClass } from "@/features/catalogue/components/ui";
import type { CatalogueGeoLevel, GeoUnit, GetGeoUnitsResponse, VersionRef } from "@/features/catalogue/types";
import GeoNodeDialog from "./GeoNodeDialog";
import GeoUnitDetailDrawer, { type GeoUnitDetailSubject } from "./GeoUnitDetailDrawer";

const PAGE_SIZE = 20;

/**
 * Flat, searchable list of a geography version's units (`get_geo_units`, paged on the server):
 * filter by level and parent, search by P-code or name, include retired. In the draft, units can
 * be edited (rename, labels, reparent), retired and re-activated.
 */
export default function GeoUnitsBrowser({
    version,
    levels,
    editable,
    onChanged,
    onEditCatalog,
    onEditSettings,
}: {
    version: VersionRef;
    levels: CatalogueGeoLevel[];
    editable: boolean;
    onChanged: () => void;
    onEditCatalog?: () => void;
    onEditSettings?: () => void;
}) {
    const t = useTranslations();
    const locale = useLocale();
    const call = useCatalogueApi();
    const { can } = useRbac();
    const canEditGeo = editable && can("geo:edit");
    const [level, setLevel] = useState("");
    const [parent, setParent] = useState("");
    const [search, setSearch] = useState("");
    const [includeRetired, setIncludeRetired] = useState(false);
    const [page, setPage] = useState(1);
    const [adding, setAdding] = useState(false);
    const [editing, setEditing] = useState<GeoUnit | null>(null);
    const [retiring, setRetiring] = useState<GeoUnit | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [drawerUnit, setDrawerUnit] = useState<GeoUnitDetailSubject | null>(null);

    const { data, loading, error, reload } = useCatalogueQuery<GetGeoUnitsResponse>(
        "get_geo_units",
        {
            version,
            ...(level ? { level } : {}),
            ...(parent.trim() ? { parent_unit_id: parent.trim() } : {}),
            ...(search.trim() ? { search: search.trim() } : {}),
            include_retired: includeRetired,
        },
        { current_page: page, page_size: PAGE_SIZE },
    );

    const levelName = (id: string) => {
        const l = levels.find((x) => x.level_id === id);
        return l ? localizedLabel(l.display || l.level_mnemonic, l.display_i18n, locale) : id;
    };

    const changed = () => {
        reload();
        onChanged();
    };

    const retire = async () => {
        if (!retiring) return;
        setBusy(retiring.unit_id);
        try {
            const { payload } = await call<{ retired: string[]; removed: string[] }>("retire_draft_units", {
                unit_ids: [retiring.unit_id],
                cascade: true,
            });
            toast.success(t("cat_units_retired", { retired: payload.retired.length, removed: payload.removed.length }));
            changed();
        } catch (e) {
            toast.error(errorMessage(e));
        } finally {
            setBusy(null);
            setRetiring(null);
        }
    };

    const reactivate = async (u: GeoUnit) => {
        setBusy(u.unit_id);
        try {
            await call("upsert_draft_units", {
                units: [{ unit_id: u.unit_id, level_id: u.level_id, name: u.name, status: "ACTIVE" }],
            });
            toast.success(t("cat_unit_reactivated"));
            changed();
        } catch (e) {
            toast.error(errorMessage(e));
        } finally {
            setBusy(null);
        }
    };

    const units = data?.units ?? [];
    const total = data?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <select
                    value={level}
                    onChange={(e) => {
                        setLevel(e.target.value);
                        setPage(1);
                    }}
                    className="h-9 rounded border border-gray-300 bg-white px-2 text-[14px] outline-none focus:border-[#EABB13]"
                    aria-label={t("geo_level")}
                >
                    <option value="">{t("cat_all_levels")}</option>
                    {levels.map((l) => (
                        <option key={l.level_id} value={l.level_id}>
                            {levelName(l.level_id)}
                        </option>
                    ))}
                </select>
                <input
                    type="text"
                    value={parent}
                    onChange={(e) => {
                        setParent(e.target.value);
                        setPage(1);
                    }}
                    placeholder={t("cat_parent_unit_filter")}
                    className="h-9 w-48 rounded border border-gray-300 bg-white px-3 font-mono text-[14px] outline-none focus:border-[#EABB13]"
                />
                {onEditSettings && (
                    <button
                        type="button"
                        onClick={onEditSettings}
                        className="inline-flex items-center justify-center p-2 rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 hover:text-black transition-colors cursor-pointer shadow-2xs"
                        title={t("cat_geo_settings") || "Publication settings"}
                        aria-label={t("cat_geo_settings") || "Publication settings"}
                    >
                        <Settings size={18} />
                    </button>
                )}
                {onEditCatalog && (
                    <button
                        type="button"
                        onClick={onEditCatalog}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[14px] font-semibold text-black bg-[#f4bb1b] hover:bg-[#e5ad10] rounded-lg transition-colors cursor-pointer shadow-2xs"
                    >
                        <Edit3 size={16} />
                        <span>Edit geography</span>
                    </button>
                )}
                <SearchInput
                    value={search}
                    onChange={(v) => {
                        setSearch(v);
                        setPage(1);
                    }}
                    placeholder={t("cat_search_units")}
                />
                {canEditGeo ? (
                    <AddButton onClick={() => setAdding(true)} label={t("geo_add_level_value")} />
                ) : null}
                <label className="flex cursor-pointer items-center gap-2 text-[14px] text-gray-700">
                    <input
                        type="checkbox"
                        checked={includeRetired}
                        onChange={(e) => {
                            setIncludeRetired(e.target.checked);
                            setPage(1);
                        }}
                        className="h-4 w-4 accent-[#f4bb1b]"
                    />
                    {t("cat_include_retired")}
                </label>
                <span className="ml-auto text-[13px] text-gray-500">{t("cat_units_total", { total })}</span>
            </div>

            <ErrorBox message={error} />

            {total > PAGE_SIZE && (
                <div className="shrink-0 flex justify-end items-center gap-3 text-[13px] text-gray-500">
                    <span>
                        {(page - 1) * PAGE_SIZE + 1} - {Math.min(page * PAGE_SIZE, total)} of {total}
                    </span>
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            disabled={page <= 1}
                            onClick={() => setPage(page - 1)}
                            className="p-1 rounded-md border border-gray-200 hover:bg-gray-100 text-gray-700 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                            aria-label="Previous page"
                        >
                            <ChevronLeft size={15} />
                        </button>
                        <button
                            type="button"
                            disabled={page >= totalPages}
                            onClick={() => setPage(page + 1)}
                            className="p-1 rounded-md border border-gray-200 hover:bg-gray-100 text-gray-700 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                            aria-label="Next page"
                        >
                            <ChevronRight size={15} />
                        </button>
                    </div>
                </div>
            )}

            <div className="overflow-auto">
                <table className="w-full min-w-[1150px] border-collapse table-auto">
                    <thead>
                        <tr>
                            <th className={thClass} style={{ width: "44px" }}></th>
                            <th className={thClass} style={{ width: "50px" }}>{t("col_no")}</th>
                            <th className={thClass}>{t("cat_unit_id")}</th>
                            <th className={thClass}>P-Code</th>
                            <th className={thClass}>{t("col_name")}</th>
                            <th className={thClass}>{t("geo_level")}</th>
                            <th className={thClass}>{t("cat_parent_unit")}</th>
                            <th className={thClass}>Shape Area</th>
                            <th className={thClass}>Coordinates</th>
                            <th className={thClass}>{t("cat_valid")}</th>
                            <th className={thClass}>{t("col_status")}</th>
                            {editable ? <th className={thClass}>{t("col_actions")}</th> : null}
                        </tr>
                    </thead>
                    <tbody>
                        {loading && units.length === 0 ? (
                            <tr>
                                <td colSpan={editable ? 12 : 11} className="py-8 text-center text-gray-500">
                                    {t("loading")}
                                </td>
                            </tr>
                        ) : units.length === 0 ? (
                            <tr>
                                <td colSpan={editable ? 12 : 11} className="py-8 text-center text-gray-500">
                                    {t("no_results")}
                                </td>
                            </tr>
                        ) : (
                            units.map((u, i) => {
                                const retired = u.status === "RETIRED";
                                const attrs = u.attributes ?? {};
                                const pcode = attrs.pcode ? String(attrs.pcode) : "—";
                                const shapeArea =
                                    typeof attrs.shape_area === "number"
                                        ? attrs.shape_area.toFixed(4)
                                        : attrs.shape_area != null
                                          ? String(attrs.shape_area)
                                          : "—";
                                const coords =
                                    attrs.lat != null && attrs.long != null
                                        ? `${Number(attrs.lat).toFixed(3)}, ${Number(attrs.long).toFixed(3)}`
                                        : "—";
                                return (
                                    <tr key={u.unit_id} className={`${i % 2 ? "bg-white" : "bg-gray-50"} ${retired ? "text-gray-400" : ""}`}>
                                        <td className="py-2.5 pl-4 pr-1 align-middle text-center">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setDrawerUnit({
                                                        unit_id: u.unit_id,
                                                        name: localizedLabel(u.name, u.name_i18n, locale),
                                                        level_label: levelName(u.level_id),
                                                        parent_unit_id: u.parent_unit_id,
                                                        status: u.status,
                                                        valid_from: u.valid_from,
                                                        valid_to: u.valid_to,
                                                        name_i18n: u.name_i18n,
                                                        attributes: u.attributes,
                                                    })
                                                }
                                                title="View full geographic details"
                                                aria-label="View full geographic details"
                                                className="p-1 rounded-md border border-gray-200 hover:bg-gray-100 text-gray-600 hover:text-black cursor-pointer transition-colors"
                                            >
                                                <Maximize2 size={14} />
                                            </button>
                                        </td>
                                        <td className={`${tdClass} text-gray-500 font-mono text-[13px]`}>
                                            {String((page - 1) * PAGE_SIZE + i + 1).padStart(2, "0")}
                                        </td>
                                        <td className={`${tdClass} font-mono text-[13px]`}>{u.unit_id}</td>
                                        <td className={`${tdClass} font-mono text-[13px]`}>{pcode}</td>
                                        <td className={tdClass}>
                                            <div className={retired ? "line-through" : ""}>{localizedLabel(u.name, u.name_i18n, locale)}</div>
                                            {u.name_i18n && Object.keys(u.name_i18n).length ? (
                                                <div className="text-[12px] text-gray-500">
                                                    {Object.entries(u.name_i18n)
                                                        .map(([l, v]) => `${l}: ${v}`)
                                                        .join(" · ")}
                                                </div>
                                            ) : null}
                                        </td>
                                        <td className={`${tdClass} text-[13px]`}>{levelName(u.level_id)}</td>
                                        <td className={`${tdClass} font-mono text-[13px]`}>{u.parent_unit_id || "—"}</td>
                                        <td className={`${tdClass} font-mono text-[13px]`}>{shapeArea}</td>
                                        <td className={`${tdClass} font-mono text-[12px]`}>{coords}</td>
                                        <td className={`${tdClass} text-[12px]`}>
                                            {formatDate(u.valid_from)} – {u.valid_to ? formatDate(u.valid_to) : "…"}
                                        </td>
                                        <td className={tdClass}>
                                            <StatusBadge status={u.status} label={t(`cat_status_${u.status}`)} />
                                        </td>
                                        {editable ? (
                                            <td className={tdClass}>
                                                <div className="flex flex-wrap gap-2">
                                                    {retired ? (
                                                        <EditButton disabled={busy === u.unit_id} onClick={() => void reactivate(u)}>
                                                            {t("cat_reactivate")}
                                                        </EditButton>
                                                    ) : (
                                                        <>
                                                            <EditButton onClick={() => setEditing(u)}>{t("edit")}</EditButton>
                                                            <DeleteButton loading={busy === u.unit_id} onClick={() => setRetiring(u)}>
                                                                {t("cat_retire")}
                                                            </DeleteButton>
                                                        </>
                                                    )}
                                                </div>
                                            </td>
                                        ) : null}
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {adding && canEditGeo ? (
                <GeoNodeDialog
                    open
                    mode="add"
                    title={t("geo_add_level_value")}
                    nameLabel={t("geo_level_value_mnemonic")}
                    levelId={level || levels[0]?.level_id || ""}
                    levelChoices={levels.map((l) => ({
                        levelId: l.level_id,
                        label: levelName(l.level_id),
                    }))}
                    parentLevelValueId={parent.trim() || null}
                    onClose={() => setAdding(false)}
                    onSuccess={changed}
                />
            ) : null}

            {editing ? (
                <GeoNodeDialog
                    open
                    mode="edit"
                    title={t("geo_edit_level_value")}
                    nameLabel={t("geo_level_value_mnemonic")}
                    levelId={editing.level_id}
                    parentLevelValueId={editing.parent_unit_id ?? null}
                    levelValueId={editing.unit_id}
                    initialName={editing.name}
                    initialNameI18n={editing.name_i18n}
                    initialAttributes={editing.attributes}
                    onClose={() => setEditing(null)}
                    onSuccess={changed}
                />
            ) : null}

            <ConfirmDialog
                open={Boolean(retiring)}
                title={t("cat_retire_unit_title")}
                message={t("cat_retire_unit_message", { name: retiring?.name ?? "" })}
                confirmLabel={t("cat_retire")}
                confirmingLabel={t("cat_retiring")}
                danger
                confirming={busy !== null}
                onConfirm={() => void retire()}
                onClose={() => setRetiring(null)}
            />

            <GeoUnitDetailDrawer unit={drawerUnit} onClose={() => setDrawerUnit(null)} />
        </div>
    );
}

