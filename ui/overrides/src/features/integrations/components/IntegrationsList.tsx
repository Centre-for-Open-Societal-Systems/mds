"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, RefreshCw, Search, Settings2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import TableSkeleton from "@/components/TableSkeleton";
import { useCatalogueQuery } from "@/features/catalogue/api";
import { ErrorBox, Panel, localizedLabel } from "@/features/catalogue/components/ui";
import { useCatalogueLists } from "@/features/attributes/hooks";
import { isCatalogDataset } from "@/features/catalogue/classification";
import type { GetGeoLevelsResponse } from "@/features/catalogue/types";
import { loadIntegrationConfigs } from "../storage";
import type { IntegrationConfig } from "../types";
import { SyncStatusBadge, formatFrequency, formatSyncDate } from "./SyncStatusBadge";

const DEFAULT_PAGE_SIZE = 10;

type TypeFilter = "all" | "catalog" | "geography";

interface IntegrationTargetRow {
    id: string;
    code: string;
    label: string;
    kind: "catalog" | "geography";
}

export default function IntegrationsList() {
    const t = useTranslations();
    const locale = useLocale();
    const router = useRouter();

    const [searchText, setSearchText] = useState("");
    const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
    const [page, setPage] = useState(1);
    const [configs, setConfigs] = useState<Record<string, IntegrationConfig>>({});

    const { allLists, loading: listsLoading, error: listsError } = useCatalogueLists("");
    const geoLevelsQuery = useCatalogueQuery<GetGeoLevelsResponse>("get_geo_levels", { version: "latest" });

    useEffect(() => {
        setConfigs(loadIntegrationConfigs());
    }, []);

    const items: IntegrationTargetRow[] = useMemo(() => {
        const catalogRows: IntegrationTargetRow[] = allLists
            .filter((item) => isCatalogDataset(item))
            .map((item) => ({
                // Use list_code as the stable external ID (e.g. "CROP_COMMODITY")
                id: item.list_code ?? item.list_id,
                code: item.list_code ?? item.list_id,
                label: localizedLabel(item.display, item.display_i18n, locale) || item.list_code || item.list_id,
                kind: "catalog",
            }));

        const geoRows: IntegrationTargetRow[] = (geoLevelsQuery.data?.levels ?? []).map((lvl) => {
            const levelLabel =
                localizedLabel(lvl.display, lvl.display_i18n, locale) ||
                lvl.level_mnemonic.charAt(0).toUpperCase() + lvl.level_mnemonic.slice(1);
            return {
                id: `GEO_LEVEL:${lvl.level_id}`,
                code: lvl.level_id,
                label: `Geography — ${levelLabel}`,
                kind: "geography",
            };
        });

        return [...catalogRows, ...geoRows];
    }, [allLists, geoLevelsQuery.data, locale]);

    const filtered = useMemo(() => {
        const q = searchText.trim().toLowerCase();
        return items.filter((item) => {
            if (typeFilter !== "all" && item.kind !== typeFilter) return false;
            if (!q) return true;
            return item.label.toLowerCase().includes(q) || item.code.toLowerCase().includes(q);
        });
    }, [items, typeFilter, searchText]);

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE));
    const currentPage = Math.min(page, totalPages);
    const rows = filtered.slice((currentPage - 1) * DEFAULT_PAGE_SIZE, currentPage * DEFAULT_PAGE_SIZE);

    const openIntegration = (item: IntegrationTargetRow) => {
        router.push(`/integrations/${encodeURIComponent(item.id)}`);
    };

    const loading = listsLoading || geoLevelsQuery.loading;
    const error = listsError || geoLevelsQuery.error;
    const th = "text-left text-[15px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3.5 px-4";

    return (
        <div>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2.5">
                        <RefreshCw size={22} className="text-[#ED7C22]" />
                        <h1 className="text-[22px] font-semibold text-black">Integration Catalogues</h1>
                    </div>
                    <p className="text-[13px] text-gray-500 mt-1">
                        Configure external API endpoints (e.g. Ethioseed), sync schedules, and monitor sync status for core catalogues and geography levels.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center bg-gray-100 p-1 rounded-[10px] border border-gray-200">
                        {(
                            [
                                { key: "all", label: "All" },
                                { key: "catalog", label: "Catalogues" },
                                { key: "geography", label: "Geography" },
                            ] as const
                        ).map((opt) => (
                            <button
                                key={opt.key}
                                type="button"
                                onClick={() => {
                                    setTypeFilter(opt.key);
                                    setPage(1);
                                }}
                                className={`px-3 py-1.5 rounded-[7px] text-[13px] font-medium transition-colors cursor-pointer ${
                                    typeFilter === opt.key
                                        ? "bg-white text-black shadow-xs"
                                        : "text-gray-600 hover:text-black"
                                }`}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>

                    <div className="relative">
                        <input
                            type="search"
                            value={searchText}
                            onChange={(e) => {
                                setSearchText(e.target.value);
                                setPage(1);
                            }}
                            placeholder="Search catalogues..."
                            className="h-9.5 w-60 rounded-[10px] border border-[#F7BA2D] bg-white pl-3.5 pr-9 text-[15px] text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#F7BA2D]/40"
                        />
                        <Search size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gray-500" />
                    </div>
                </div>
            </div>

            {error ? <ErrorBox message={error} /> : null}

            {loading ? (
                <TableSkeleton rows={8} columns={8} />
            ) : (
                <Panel className="overflow-x-auto p-0">
                    <div className="w-full">
                        {total > 0 ? (
                            <div className="flex items-center justify-end gap-2 px-5 py-2.5 border-b border-gray-100 text-[13px] text-gray-600">
                                <span>
                                    {(currentPage - 1) * DEFAULT_PAGE_SIZE + 1} -{" "}
                                    {Math.min(currentPage * DEFAULT_PAGE_SIZE, total)} of {total}
                                </span>
                                <div className="flex items-center gap-1 ml-1">
                                    <button
                                        type="button"
                                        disabled={currentPage <= 1}
                                        onClick={() => setPage(currentPage - 1)}
                                        className="p-1 rounded-md border border-gray-200 hover:bg-gray-100 text-gray-700 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                                        aria-label="Previous page"
                                    >
                                        <ChevronLeft size={15} />
                                    </button>
                                    <button
                                        type="button"
                                        disabled={currentPage >= totalPages}
                                        onClick={() => setPage(currentPage + 1)}
                                        className="p-1 rounded-md border border-gray-200 hover:bg-gray-100 text-gray-700 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                                        aria-label="Next page"
                                    >
                                        <ChevronRight size={15} />
                                    </button>
                                </div>
                            </div>
                        ) : null}

                        <table className="w-full border-collapse bg-white table-fixed">
                            <thead>
                                <tr>
                                    <th className={th} style={{ width: "5%" }}>{t("col_no")}</th>
                                    <th className={th} style={{ width: "21%" }}>Catalogue / Level</th>
                                    <th className={th} style={{ width: "10%" }}>Type</th>
                                    <th className={th} style={{ width: "11%" }}>Source</th>
                                    <th className={th} style={{ width: "18%" }}>Endpoint</th>
                                    <th className={th} style={{ width: "9%" }}>Schedule</th>
                                    <th className={th} style={{ width: "9%" }}>Last Sync</th>
                                    <th className={th} style={{ width: "10%" }}>Status</th>
                                    <th className={th} style={{ width: "7%" }}>{t("col_actions")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.length === 0 ? (
                                    <tr>
                                        <td colSpan={9} className="text-center py-10 px-4 text-gray-600">
                                            {t("no_attributes")}
                                        </td>
                                    </tr>
                                ) : (
                                    rows.map((item, idx) => {
                                        const cfg = configs[item.id];
                                        const configured = Boolean(cfg?.endpointUrl?.trim());
                                        const isCat = item.kind === "catalog";

                                        return (
                                            <tr
                                                key={item.id}
                                                onClick={() => openIntegration(item)}
                                                className={`cursor-pointer transition-colors duration-150 ${
                                                    idx % 2 === 1 ? "bg-white" : "bg-gray-50"
                                                } hover:bg-gray-100`}
                                            >
                                                <td className="py-2.5 px-4 align-middle text-[15px] text-gray-500">
                                                    {String((currentPage - 1) * DEFAULT_PAGE_SIZE + idx + 1).padStart(2, "0")}
                                                </td>
                                                <td className="py-2.5 px-4 align-middle">
                                                    <span className="text-[15px] font-medium text-black truncate block" title={item.label}>
                                                        {item.label}
                                                    </span>
                                                    <div className="text-[12px] font-mono text-gray-500 truncate">{item.code}</div>
                                                </td>
                                                <td className="py-2.5 px-4 align-middle">
                                                    <span
                                                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                                            isCat
                                                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                                                : "bg-blue-50 text-blue-800 border-blue-200"
                                                        }`}
                                                    >
                                                        {isCat ? "Catalogue" : "Geography"}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 px-4 align-middle text-[14px] text-gray-800 truncate">
                                                    {cfg?.sourceName?.trim() || "—"}
                                                </td>
                                                <td
                                                    className="py-2.5 px-4 align-middle text-[13px] font-mono text-gray-600 truncate"
                                                    title={cfg?.endpointUrl || ""}
                                                >
                                                    {configured ? cfg.endpointUrl : <span className="font-sans text-gray-400">Not configured</span>}
                                                </td>
                                                <td className="py-2.5 px-4 align-middle text-[13px] text-gray-700 truncate">
                                                    {formatFrequency(cfg?.frequency, configured)}
                                                </td>
                                                <td className="py-2.5 px-4 align-middle text-[13px] text-gray-600 truncate">
                                                    {formatSyncDate(cfg?.lastSyncAt)}
                                                </td>
                                                <td className="py-2.5 px-4 align-middle">
                                                    <SyncStatusBadge status={cfg?.lastSyncStatus || "NOT_CONFIGURED"} />
                                                </td>
                                                <td className="py-2.5 px-4 align-middle" onClick={(e) => e.stopPropagation()}>
                                                    <button
                                                        type="button"
                                                        onClick={() => openIntegration(item)}
                                                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-300 bg-white text-[13px] font-medium text-gray-800 hover:bg-gray-100 transition-colors cursor-pointer"
                                                    >
                                                        <Settings2 size={14} />
                                                        <span>Configure</span>
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </Panel>
            )}
        </div>
    );
}
