export type HttpMethod = "GET" | "POST";
export type AuthType = "none" | "bearer" | "api_key" | "basic";
export type SyncFrequency = "manual" | "hourly" | "daily" | "weekly" | "custom";
export type SyncStatus = "NOT_CONFIGURED" | "SUCCESS" | "NO_CHANGES" | "RUNNING" | "FAILED";

export interface IntegrationConfig {
    listId: string;
    sourceName: string;
    endpointUrl: string;
    httpMethod: HttpMethod;
    authType: AuthType;
    authHeaderName: string;
    authToken: string;
    frequency: SyncFrequency;
    cronExpression: string;
    isEnabled: boolean;
    autoPublish: boolean;
    fieldMappingJson: string;
    lastSyncAt: string | null;
    lastSyncStatus: SyncStatus;
    updatedAt: string;
}

export interface SyncLogEntry {
    syncId: string;
    listId: string;
    startedAt: string;
    finishedAt: string;
    status: Exclude<SyncStatus, "NOT_CONFIGURED">;
    recordsFetched: number;
    recordsUpserted: number;
    recordsRetired: number;
    versionNo: number | null;
    message: string;
}
