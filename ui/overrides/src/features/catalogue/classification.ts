/**
 * Canonical classification of datasets into Catalogs vs Lookups.
 *
 * Explicit `table_type` ("catalog" | "lookup") persisted in `g2p_attributes` is
 * always authoritative and completely independent of `domain` (Group). When an
 * older backend does not return `table_type`, known core ETH/COSS catalogs fall
 * back to `"catalog"`.
 */
export const DEFAULT_CATALOG_CODES = new Set([
    "CROP_COMMODITY",
    "SEED_VARIETY",
    "LIVESTOCK_BREED",
    "INPUT_CATALOG",
]);

export const CROP_CATALOG_CODES = new Set([
    "CROP_COMMODITY",
    "CROP_CATALOG",
]);

export function normalizeDatasetCode(
    item?: { list_id?: string | null; list_code?: string | null } | null,
): string {
    return (item?.list_code || item?.list_id || "").trim().toUpperCase();
}

export function resolveTableType(
    item?: {
        list_id?: string | null;
        list_code?: string | null;
        table_type?: string | null;
    } | null,
): "catalog" | "lookup" {
    const raw = (item?.table_type || "").trim().toLowerCase();
    if (raw === "catalog") return "catalog";
    if (raw === "lookup") return "lookup";
    return DEFAULT_CATALOG_CODES.has(normalizeDatasetCode(item)) ? "catalog" : "lookup";
}

export function isCatalogDataset(
    item?: {
        list_id?: string | null;
        list_code?: string | null;
        table_type?: string | null;
    } | null,
): boolean {
    if (!item) return false;
    return resolveTableType(item) === "catalog";
}

export function isCropCatalogDataset(
    item?: {
        list_id?: string | null;
        list_code?: string | null;
    } | null,
): boolean {
    return CROP_CATALOG_CODES.has(normalizeDatasetCode(item));
}
