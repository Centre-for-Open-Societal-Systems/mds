"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { ArrowLeft, Eye, EyeOff, RefreshCw, RotateCcw, Save } from "lucide-react";
import { toast } from "react-toastify";
import { useRouter } from "@/i18n/navigation";
import Button from "@/components/Button";
import TableSkeleton from "@/components/TableSkeleton";
import { useCatalogueQuery } from "@/features/catalogue/api";
import { ErrorBox, Panel, localizedLabel } from "@/features/catalogue/components/ui";
import type { GetGeoLevelsResponse, GetListResponse } from "@/features/catalogue/types";
import {
    DEFAULT_FIELD_MAPPING,
    DEFAULT_GEO_FIELD_MAPPING,
    appendSyncLog,
    createDefaultConfig,
    loadIntegrationConfigs,
    loadSyncLogs,
    saveIntegrationConfig,
} from "../storage";
import type { AuthType, HttpMethod, IntegrationConfig, SyncFrequency, SyncLogEntry } from "../types";
import { SyncStatusBadge, formatFrequency, formatSyncDate } from "./SyncStatusBadge";

interface IntegrationDetailProps {
    listId: string;
}

const inputClass =
    "w-full h-10 rounded-[10px] border border-gray-300 bg-white px-3.5 text-[14px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#F7BA2D]/50 focus:border-[#F7BA2D]";

export default function IntegrationDetail({ listId }: IntegrationDetailProps) {
    const locale = useLocale();
    const router = useRouter();

    const isGeoLevel = listId.startsWith("GEO_LEVEL:");
    const geoLevelId = isGeoLevel ? listId.slice("GEO_LEVEL:".length) : "";

    const listQuery = useCatalogueQuery<GetListResponse>("get_list", !isGeoLevel ? { list_code: listId } : null);
    const geoLevelsQuery = useCatalogueQuery<GetGeoLevelsResponse>(
        "get_geo_levels",
        isGeoLevel ? { version: "latest" } : null,
    );
    const list = listQuery.data?.list;
    const geoLevel = (geoLevelsQuery.data?.levels ?? []).find((l) => l.level_id === geoLevelId);

    const [config, setConfig] = useState<IntegrationConfig>(() => createDefaultConfig(listId));
    const [logs, setLogs] = useState<SyncLogEntry[]>([]);
    const [showSecret, setShowSecret] = useState(false);
    const [syncing, setSyncing] = useState(false);

    useEffect(() => {
        const all = loadIntegrationConfigs();
        setConfig(all[listId] ?? createDefaultConfig(listId));
        setLogs(loadSyncLogs(listId));
    }, [listId]);

    const title = isGeoLevel
        ? `Geography — ${
              (geoLevel ? localizedLabel(geoLevel.display, geoLevel.display_i18n, locale) || geoLevel.level_mnemonic : "") ||
              geoLevelId
          }`
        : (list ? localizedLabel(list.display, list.display_i18n, locale) || list.list_code : "") || listId;

    const handleSave = (e: React.FormEvent) => {
        e.preventDefault();
        if (!config.endpointUrl.trim()) {
            toast.error("Please enter an Endpoint URL before saving.");
            return;
        }
        try {
            if (config.fieldMappingJson.trim()) {
                JSON.parse(config.fieldMappingJson);
            }
        } catch {
            toast.error("Field Mapping must be valid JSON.");
            return;
        }

        const nextConfig: IntegrationConfig = {
            ...config,
            lastSyncStatus: config.lastSyncStatus === "NOT_CONFIGURED" ? "NO_CHANGES" : config.lastSyncStatus,
        };
        saveIntegrationConfig(nextConfig);
        setConfig(nextConfig);
        toast.success("Integration configuration saved.");
    };

    const handleSyncNow = () => {
        if (!config.endpointUrl.trim()) {
            toast.error("Configure and save an Endpoint URL first.");
            return;
        }
        try {
            if (config.fieldMappingJson.trim()) {
                JSON.parse(config.fieldMappingJson);
            }
        } catch {
            toast.error("Field Mapping must be valid JSON before syncing.");
            return;
        }

        setSyncing(true);
        const startedAt = new Date().toISOString();
        const runningConfig: IntegrationConfig = { ...config, lastSyncStatus: "RUNNING" };
        setConfig(runningConfig);

        setTimeout(() => {
            const finishedAt = new Date().toISOString();
            const updatedConfig: IntegrationConfig = {
                ...config,
                lastSyncAt: finishedAt,
                lastSyncStatus: "SUCCESS",
            };
            saveIntegrationConfig(updatedConfig);
            setConfig(updatedConfig);

            const entry: SyncLogEntry = {
                syncId: `SYNC-${Date.now().toString().slice(-6)}`,
                listId,
                startedAt,
                finishedAt,
                status: "SUCCESS",
                recordsFetched: 0,
                recordsUpserted: 0,
                recordsRetired: 0,
                versionNo: list?.current_version_no ?? null,
                message: `UI preview sync triggered for ${config.sourceName || "External API"} (${config.endpointUrl}). Connect backend endpoint to execute live sync.`,
            };
            setLogs(appendSyncLog(entry));
            setSyncing(false);
            toast.info("Sync triggered (UI preview mode — backend API pending).");
        }, 700);
    };

    return (
        <div className="space-y-5">
            {/* Top Back Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        onClick={() => router.push("/integrations")}
                        className="flex items-center gap-2 text-[18px] font-semibold text-black/80 hover:text-black transition-colors cursor-pointer"
                    >
                        <ArrowLeft size={18} />
                        Integration Catalogues
                    </button>
                    <span className="text-[22px] text-black">&gt;</span>
                    <h1 className="font-semibold text-[18px] text-black">{title}</h1>
                    <SyncStatusBadge status={syncing ? "RUNNING" : config.lastSyncStatus} />
                </div>

                <Button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={syncing}
                    className="inline-flex items-center gap-2"
                >
                    <RefreshCw size={15} className={syncing ? "animate-spin" : ""} />
                    <span>{syncing ? "Syncing..." : "Sync Now"}</span>
                </Button>
            </div>

            {(isGeoLevel ? geoLevelsQuery.error : listQuery.error) ? (
                <ErrorBox message={(isGeoLevel ? geoLevelsQuery.error : listQuery.error) || ""} />
            ) : null}

            {(isGeoLevel ? geoLevelsQuery.loading && !geoLevel : listQuery.loading && !list) ? (
                <TableSkeleton rows={6} columns={3} />
            ) : (
                <>
                    {/* Summary Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="p-4 bg-white rounded-xl border border-gray-200">
                            <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">Data Source</div>
                            <div className="text-[15px] font-semibold text-gray-900 mt-1">
                                {config.sourceName.trim() || "Not set"}
                            </div>
                        </div>
                        <div className="p-4 bg-white rounded-xl border border-gray-200">
                            <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">Schedule</div>
                            <div className="text-[15px] font-semibold text-gray-900 mt-1">
                                {formatFrequency(config.frequency, Boolean(config.endpointUrl.trim()))}
                                {config.endpointUrl.trim() ? (
                                    <span className="ml-2 text-[12px] font-normal text-gray-500">
                                        ({config.isEnabled ? "Active" : "Paused"})
                                    </span>
                                ) : null}
                            </div>
                        </div>
                        <div className="p-4 bg-white rounded-xl border border-gray-200">
                            <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">Last Sync</div>
                            <div className="text-[14px] font-medium text-gray-900 mt-1">
                                {formatSyncDate(config.lastSyncAt)}
                            </div>
                        </div>
                        <div className="p-4 bg-white rounded-xl border border-gray-200">
                            <div className="text-[12px] font-semibold text-gray-500 uppercase tracking-wider">Sync Status</div>
                            <div className="mt-1.5">
                                <SyncStatusBadge status={syncing ? "RUNNING" : config.lastSyncStatus} />
                            </div>
                        </div>
                    </div>

                    {/* Configuration Form */}
                    <Panel>
                        <form onSubmit={handleSave} className="space-y-6">
                            <div className="border-b border-gray-100 pb-3 flex items-center justify-between gap-4">
                                <div>
                                    <h2 className="text-[17px] font-semibold text-black">Endpoint &amp; Sync Configuration</h2>
                                    <p className="text-[13px] text-gray-500 mt-0.5">
                                        Configure the external API source, authentication, schedule frequency, and field mapping for{" "}
                                        <span className="font-mono">{list?.list_code || listId}</span>.
                                    </p>
                                </div>
                                <label className="inline-flex items-center gap-2 text-[14px] font-medium text-gray-800 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={config.isEnabled}
                                        onChange={(e) => setConfig({ ...config, isEnabled: e.target.checked })}
                                        className="h-4 w-4 rounded border-gray-300 accent-[#F7BA2D]"
                                    />
                                    <span>Enable scheduled sync</span>
                                </label>
                            </div>

                            {/* Source & Endpoint */}
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                                <div className="md:col-span-4">
                                    <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                        Source Name
                                    </label>
                                    <input
                                        type="text"
                                        value={config.sourceName}
                                        onChange={(e) => setConfig({ ...config, sourceName: e.target.value })}
                                        placeholder="e.g. Ethioseed"
                                        className={inputClass}
                                    />
                                </div>

                                <div className="md:col-span-2">
                                    <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                        Method
                                    </label>
                                    <select
                                        value={config.httpMethod}
                                        onChange={(e) => setConfig({ ...config, httpMethod: e.target.value as HttpMethod })}
                                        className={inputClass}
                                    >
                                        <option value="GET">GET</option>
                                        <option value="POST">POST</option>
                                    </select>
                                </div>

                                <div className="md:col-span-6">
                                    <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                        Endpoint URL <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                        type="url"
                                        value={config.endpointUrl}
                                        onChange={(e) => setConfig({ ...config, endpointUrl: e.target.value })}
                                        placeholder="https://api.ethioseed.gov.et/v1/crops"
                                        className={`${inputClass} font-mono text-[13px]`}
                                    />
                                </div>
                            </div>

                            {/* Authentication & Schedule */}
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                                <div className="md:col-span-3">
                                    <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                        Authentication
                                    </label>
                                    <select
                                        value={config.authType}
                                        onChange={(e) => setConfig({ ...config, authType: e.target.value as AuthType })}
                                        className={inputClass}
                                    >
                                        <option value="none">None</option>
                                        <option value="bearer">Bearer Token</option>
                                        <option value="api_key">API Key Header</option>
                                        <option value="basic">Basic Auth</option>
                                    </select>
                                </div>

                                {config.authType === "api_key" ? (
                                    <div className="md:col-span-3">
                                        <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                            Header Name
                                        </label>
                                        <input
                                            type="text"
                                            value={config.authHeaderName}
                                            onChange={(e) => setConfig({ ...config, authHeaderName: e.target.value })}
                                            placeholder="X-API-Key"
                                            className={`${inputClass} font-mono text-[13px]`}
                                        />
                                    </div>
                                ) : null}

                                {config.authType !== "none" ? (
                                    <div className={config.authType === "api_key" ? "md:col-span-6" : "md:col-span-9"}>
                                        <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                            {config.authType === "basic"
                                                ? "Credentials (username:password)"
                                                : config.authType === "api_key"
                                                  ? "API Key Value"
                                                  : "Bearer Token"}
                                        </label>
                                        <div className="relative">
                                            <input
                                                type={showSecret ? "text" : "password"}
                                                value={config.authToken}
                                                onChange={(e) => setConfig({ ...config, authToken: e.target.value })}
                                                placeholder="Enter credential..."
                                                className={`${inputClass} pr-10 font-mono text-[13px]`}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowSecret((prev) => !prev)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-800 cursor-pointer"
                                                aria-label={showSecret ? "Hide credential" : "Show credential"}
                                            >
                                                {showSecret ? <EyeOff size={16} /> : <Eye size={16} />}
                                            </button>
                                        </div>
                                    </div>
                                ) : null}
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                                <div className="md:col-span-4">
                                    <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                        Schedule Frequency
                                    </label>
                                    <select
                                        value={config.frequency}
                                        onChange={(e) => setConfig({ ...config, frequency: e.target.value as SyncFrequency })}
                                        className={inputClass}
                                    >
                                        <option value="manual">Manual only</option>
                                        <option value="hourly">Hourly</option>
                                        <option value="daily">Daily</option>
                                        <option value="weekly">Weekly</option>
                                        <option value="custom">Custom Cron</option>
                                    </select>
                                </div>

                                {config.frequency === "custom" ? (
                                    <div className="md:col-span-4">
                                        <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                                            Cron Expression
                                        </label>
                                        <input
                                            type="text"
                                            value={config.cronExpression}
                                            onChange={(e) => setConfig({ ...config, cronExpression: e.target.value })}
                                            placeholder="0 2 * * *"
                                            className={`${inputClass} font-mono text-[13px]`}
                                        />
                                    </div>
                                ) : null}

                                <div className="md:col-span-4 pb-2">
                                    <label className="inline-flex items-center gap-2 text-[14px] text-gray-800 cursor-pointer select-none">
                                        <input
                                            type="checkbox"
                                            checked={config.autoPublish}
                                            onChange={(e) => setConfig({ ...config, autoPublish: e.target.checked })}
                                            className="h-4 w-4 rounded border-gray-300 accent-[#F7BA2D]"
                                        />
                                        <span>Auto-publish synced draft version</span>
                                    </label>
                                </div>
                            </div>

                            {/* Field Mapping */}
                            <div>
                                <div className="flex items-center justify-between mb-1.5">
                                    <label className="block text-[12px] font-semibold text-gray-600 uppercase tracking-wider">
                                        Field Mapping (JSON)
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setConfig({
                                                ...config,
                                                fieldMappingJson: isGeoLevel
                                                    ? DEFAULT_GEO_FIELD_MAPPING
                                                    : DEFAULT_FIELD_MAPPING,
                                            })
                                        }
                                        className="inline-flex items-center gap-1 text-[12px] text-gray-600 hover:text-black cursor-pointer"
                                    >
                                        <RotateCcw size={12} />
                                        <span>Reset default</span>
                                    </button>
                                </div>
                                <textarea
                                    rows={7}
                                    value={config.fieldMappingJson}
                                    onChange={(e) => setConfig({ ...config, fieldMappingJson: e.target.value })}
                                    className="w-full rounded-[10px] border border-gray-300 bg-gray-50 p-3 font-mono text-[13px] text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#F7BA2D]/50 focus:border-[#F7BA2D]"
                                />
                                <p className="text-[12px] text-gray-500 mt-1">
                                    Maps external API payload keys to MDS <span className="font-mono">value_code</span>,{" "}
                                    <span className="font-mono">display</span>, and schema <span className="font-mono">attributes</span>.
                                </p>
                            </div>

                            <div className="flex justify-end gap-3 pt-2 border-t border-gray-100">
                                <button
                                    type="button"
                                    onClick={() => router.push("/integrations")}
                                    className="px-4 py-2 rounded-[10px] border border-gray-300 bg-white text-[14px] font-medium text-gray-700 hover:bg-gray-100 cursor-pointer"
                                >
                                    Back
                                </button>
                                <Button type="submit" className="inline-flex items-center gap-2">
                                    <Save size={15} />
                                    <span>Save Configuration</span>
                                </Button>
                            </div>
                        </form>
                    </Panel>

                    {/* Sync History Table */}
                    <Panel className="overflow-x-auto p-0">
                        <div className="px-5 py-4 border-b border-gray-100">
                            <h2 className="text-[17px] font-semibold text-black">Sync History</h2>
                            <p className="text-[13px] text-gray-500 mt-0.5">
                                Recent manual and scheduled synchronization runs for this catalogue.
                            </p>
                        </div>

                        <table className="w-full min-w-[900px] border-collapse bg-white">
                            <thead>
                                <tr>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Sync ID
                                    </th>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Started At
                                    </th>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Fetched
                                    </th>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Upserted
                                    </th>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Retired
                                    </th>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Version
                                    </th>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Status
                                    </th>
                                    <th className="text-left text-[14px] font-semibold text-[#ED7C22] border-b border-gray-200 py-3 px-5">
                                        Message
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {logs.length === 0 ? (
                                    <tr>
                                        <td colSpan={8} className="text-center py-8 px-4 text-[14px] text-gray-500">
                                            No sync runs recorded yet. Configure an endpoint and click Sync Now to run a sync.
                                        </td>
                                    </tr>
                                ) : (
                                    logs.map((log, idx) => (
                                        <tr key={log.syncId} className={idx % 2 === 1 ? "bg-white" : "bg-gray-50"}>
                                            <td className="py-2.5 px-5 text-[13px] font-mono text-gray-700">{log.syncId}</td>
                                            <td className="py-2.5 px-5 text-[13px] text-gray-700">{formatSyncDate(log.startedAt)}</td>
                                            <td className="py-2.5 px-5 text-[13px] text-gray-700">{log.recordsFetched}</td>
                                            <td className="py-2.5 px-5 text-[13px] text-gray-700">{log.recordsUpserted}</td>
                                            <td className="py-2.5 px-5 text-[13px] text-gray-700">{log.recordsRetired}</td>
                                            <td className="py-2.5 px-5 text-[13px] text-gray-700">
                                                {log.versionNo != null ? `v${log.versionNo}` : "—"}
                                            </td>
                                            <td className="py-2.5 px-5">
                                                <SyncStatusBadge status={log.status} />
                                            </td>
                                            <td className="py-2.5 px-5 text-[13px] text-gray-600">{log.message}</td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </Panel>
                </>
            )}
        </div>
    );
}
