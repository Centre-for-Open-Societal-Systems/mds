/**
 * certification_status on catalog values.
 *
 * The stored spelling is upper case (CERTIFIED / UNCERTIFIED / PROVISIONAL), the same as the
 * extension SQL, scripts/install_auto_certification_triggers.sql and the staging schemas. When a
 * list's schema declares its own enum, those values are used instead, so the dialog never offers a
 * value the API would reject.
 */
export const CERTIFICATION_VALUES = ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"] as const;

/** The schema property every catalog carries (same as the API hook and the extension SQL). */
export const CERTIFICATION_PROPERTY = {
    type: "string",
    title: "Certification Status",
    enum: [...CERTIFICATION_VALUES],
    default: "UNCERTIFIED",
    description: "CERTIFIED, UNCERTIFIED or PROVISIONAL. New entries start UNCERTIFIED.",
};

/** The value a new entry gets when nobody chose one. */
export const NEW_ENTRY_CERTIFICATION = "UNCERTIFIED";

export type CertificationState = "certified" | "uncertified" | "provisional" | "unknown";

/** Values to offer in the dropdown: the schema's enum when it has one, else the standard three. */
export function certificationOptions(schemaProps?: Record<string, any> | null): string[] {
    const declared = schemaProps?.certification_status?.enum;
    if (Array.isArray(declared)) {
        const values = declared.filter((v: unknown): v is string => typeof v === "string" && v.trim() !== "");
        if (values.length > 0) return values;
    }
    return [...CERTIFICATION_VALUES];
}

/** Reads any spelling ("Certified", "CERTIFIED", " uncertified ") into one state. */
export function certificationState(value: unknown): CertificationState {
    const s = String(value ?? "").trim().toLowerCase();
    if (s === "certified") return "certified";
    if (s === "uncertified") return "uncertified";
    if (s === "provisional") return "provisional";
    return "unknown";
}

/** Label for a stored value: "Certified", "Uncertified", "Provisional", or the raw text. */
export function certificationLabel(value: unknown): string {
    switch (certificationState(value)) {
        case "certified":
            return "Certified";
        case "uncertified":
            return "Uncertified";
        case "provisional":
            return "Provisional";
        default:
            return String(value ?? "").trim() || "—";
    }
}

/**
 * Value the dropdown starts on. An existing value keeps its own state (matched to an option by
 * letter case); a new value starts as uncertified, an existing value without one as certified.
 */
export function initialCertification(
    options: string[],
    current: unknown,
    mode: "add" | "edit",
): string {
    const find = (state: CertificationState) => options.find((o) => certificationState(o) === state);
    const currentState = certificationState(current);
    if (currentState !== "unknown") return find(currentState) ?? String(current);
    if (current != null && String(current).trim() !== "") return String(current);
    const wanted = mode === "add" ? "uncertified" : "certified";
    return find(wanted) ?? options[0] ?? "";
}

/**
 * Maps any spelling ("certified", "Certified") to the option the schema accepts, so an import
 * or edit never fails on letter case. Unknown values are returned unchanged (the API rejects them).
 */
export function matchCertification(value: unknown, options: string[]): string {
    const raw = String(value ?? "").trim();
    const state = certificationState(raw);
    if (state === "unknown") return raw;
    return options.find((o) => certificationState(o) === state) ?? raw.toUpperCase();
}
