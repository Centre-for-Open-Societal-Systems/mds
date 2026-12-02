// Group (domain) suggestions for the catalogue/lookup settings dialog.
// Built from the groups the lists already use, so a group added on any list is offered everywhere.

/** Groups always offered, even before any list uses them (the upstream defaults). */
export const DEFAULT_GROUPS = ["core", "agriculture"];

/** Same normalisation the dialog saves with: trimmed, lower case. */
export function groupKey(domain: string | null | undefined): string {
    return (domain ?? "").trim().toLowerCase();
}

/**
 * Every distinct group of the given lists plus the defaults, without blanks or duplicates:
 * "core" first, then alphabetical.
 */
export function groupOptions(lists: { domain?: string | null }[]): string[] {
    const keys = new Set(DEFAULT_GROUPS);
    for (const l of lists) {
        const k = groupKey(l.domain);
        if (k) keys.add(k);
    }
    return Array.from(keys).sort((a, b) => (a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b)));
}
