import type { VersionInfo } from "./types";

interface DataSourceOptions {
    ownerOrg?: string | null;
    isGeo?: boolean;
}

/**
 * Automatically derives the Data Source label for a catalog, lookup, or geography version
 * based on how the version's data entered MDS (initial seed, Ethioseed/API sync, CSV import, or UI entry).
 */
export function deriveDataSource(
    version: VersionInfo | null | undefined,
    options: DataSourceOptions = {},
): string {
    const ownerLower = (options.ownerOrg || "").toLowerCase();

    if (!version) {
        if (ownerLower.includes("ethioseed")) return "Ethioseed";
        return options.isGeo ? "OpenAgriNet Ethiopia Country Pack" : "System Seed";
    }

    const note = (version.change_note || "").toLowerCase();
    const actor = (version.created_by_name || version.created_by || "").trim();
    const actorLower = actor.toLowerCase();

    if (note.includes("ethioseed") || actorLower.includes("ethioseed")) {
        return version.version_no === 1 ? "Ethioseed (Initial Seed)" : "Ethioseed API Sync";
    }
    if (note.includes("csv") || note.includes("import")) {
        return actor ? `CSV Import (${actor})` : "CSV / Bulk Import";
    }
    if (note.includes("api") || note.includes("sync")) {
        return actor ? `External API Sync (${actor})` : "External API Sync";
    }
    if (version.version_no === 1 && !actor) {
        if (options.isGeo) return "OpenAgriNet Ethiopia Country Pack (CSA)";
        if (ownerLower.includes("ethioseed")) return "Ethioseed (Initial Seed)";
        return "Initial Seed / System Import";
    }
    if (actor) {
        return `Manual Entry (UI — ${actor})`;
    }
    return "System Import";
}
