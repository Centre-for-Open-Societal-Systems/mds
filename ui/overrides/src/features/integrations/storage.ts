import type { IntegrationConfig, SyncLogEntry } from "./types";

const CONFIGS_STORAGE_KEY = "mds_integration_configs_v1";
const LOGS_STORAGE_KEY = "mds_integration_logs_v1";

export const DEFAULT_FIELD_MAPPING = JSON.stringify(
    {
        value_code: "code",
        display: "name",
        attributes: {
            description: "description",
        },
    },
    null,
    2,
);

export const DEFAULT_GEO_FIELD_MAPPING = JSON.stringify(
    {
        unit_id: "code",
        name: "name",
        parent_unit_id: "parent_code",
    },
    null,
    2,
);

export function createDefaultConfig(listId: string): IntegrationConfig {
    const isGeo = listId.startsWith("GEO_LEVEL:");
    return {
        listId,
        sourceName: "",
        endpointUrl: "",
        httpMethod: "GET",
        authType: "bearer",
        authHeaderName: "X-API-Key",
        authToken: "",
        frequency: "daily",
        cronExpression: "0 2 * * *",
        isEnabled: false,
        autoPublish: false,
        fieldMappingJson: isGeo ? DEFAULT_GEO_FIELD_MAPPING : DEFAULT_FIELD_MAPPING,
        lastSyncAt: null,
        lastSyncStatus: "NOT_CONFIGURED",
        updatedAt: new Date().toISOString(),
    };
}

export function loadIntegrationConfigs(): Record<string, IntegrationConfig> {
    if (typeof window === "undefined") return {};
    try {
        const raw = localStorage.getItem(CONFIGS_STORAGE_KEY);
        return raw ? (JSON.parse(raw) as Record<string, IntegrationConfig>) : {};
    } catch {
        return {};
    }
}

export function saveIntegrationConfig(config: IntegrationConfig): Record<string, IntegrationConfig> {
    const all = loadIntegrationConfigs();
    const next: Record<string, IntegrationConfig> = {
        ...all,
        [config.listId]: {
            ...config,
            updatedAt: new Date().toISOString(),
        },
    };
    if (typeof window !== "undefined") {
        localStorage.setItem(CONFIGS_STORAGE_KEY, JSON.stringify(next));
    }
    return next;
}

export function loadSyncLogs(listId?: string): SyncLogEntry[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = localStorage.getItem(LOGS_STORAGE_KEY);
        const all = raw ? (JSON.parse(raw) as SyncLogEntry[]) : [];
        return listId ? all.filter((entry) => entry.listId === listId) : all;
    } catch {
        return [];
    }
}

export function appendSyncLog(entry: SyncLogEntry): SyncLogEntry[] {
    const all = loadSyncLogs();
    const next = [entry, ...all].slice(0, 200);
    if (typeof window !== "undefined") {
        localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(next));
    }
    return next.filter((item) => item.listId === entry.listId);
}
