"use client";

import type { SyncFrequency, SyncStatus } from "../types";

const STATUS_STYLES: Record<SyncStatus, string> = {
    NOT_CONFIGURED: "bg-gray-100 text-gray-600 border-gray-200",
    SUCCESS: "bg-emerald-50 text-emerald-700 border-emerald-200",
    NO_CHANGES: "bg-sky-50 text-sky-700 border-sky-200",
    RUNNING: "bg-amber-50 text-amber-700 border-amber-200",
    FAILED: "bg-red-50 text-red-700 border-red-200",
};

const STATUS_LABELS: Record<SyncStatus, string> = {
    NOT_CONFIGURED: "Not configured",
    SUCCESS: "Success",
    NO_CHANGES: "No changes",
    RUNNING: "Running",
    FAILED: "Failed",
};

export function SyncStatusBadge({ status }: { status: SyncStatus }) {
    return (
        <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[12px] font-semibold border whitespace-nowrap ${STATUS_STYLES[status]}`}
        >
            {STATUS_LABELS[status]}
        </span>
    );
}

const FREQUENCY_LABELS: Record<SyncFrequency, string> = {
    manual: "Manual only",
    hourly: "Hourly",
    daily: "Daily",
    weekly: "Weekly",
    custom: "Custom cron",
};

export function formatFrequency(freq?: SyncFrequency | null, isConfigured?: boolean): string {
    if (!isConfigured || !freq) return "—";
    return FREQUENCY_LABELS[freq] || freq;
}

export function formatSyncDate(iso?: string | null): string {
    if (!iso) return "Never";
    try {
        return new Date(iso).toLocaleString();
    } catch {
        return iso;
    }
}
