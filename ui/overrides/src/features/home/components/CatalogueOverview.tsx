"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
    ArrowRight,
    Beef,
    BookOpen,
    ChevronRight,
    Clock,
    Database,
    History,
    Layers,
    Leaf,
    MapPin,
    ShieldCheck,
    Sprout,
    Tractor,
    Wheat,
    type LucideIcon,
} from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import SearchInput from "@/components/SearchInput";
import Button from "@/components/Button";
import { useRbac } from "@/context/RbacContext";
import { useCatalogueQuery } from "@/features/catalogue/api";
import { useCatalogueConfig } from "@/features/catalogue/hooks";
import { describeChange, subjectTypeLabel } from "@/features/catalogue/components/ChangeFeed";
import { findOpenDraft } from "@/features/catalogue/components/VersionBar";
import {
    ErrorBox,
    Panel,
    StatusBadge,
    formatDateTime,
    localizedLabel,
    personLabel,
} from "@/features/catalogue/components/ui";
import { themeKey, themeLabel, themesOf } from "@/features/catalogue/theme";
import type {
    ChangeEvent,
    GetChangesResponse,
    GetGeoLevelsResponse,
    GetGeoUnitsResponse,
    GetGeoVersionsResponse,
    GetListsResponse,
    GetReleasesResponse,
    ListSummary,
} from "@/features/catalogue/types";

const EMPTY = {};
const LISTS_PAYLOAD = { include_unpublished: true };
const RECENT_PAYLOAD = { newest: true, limit: 10 };
const ONE_ROW = { current_page: 1, page_size: 1 };

const ACTIONS = {
    listEdit: "referenceData:edit",
    listPublish: "referenceData:publish",
    geoEdit: "geo:edit",
    geoPublish: "geo:publish",
};

import { isCatalogDataset } from "@/features/catalogue/classification";

const datasetHref = (listId: string) => `/datasets/${encodeURIComponent(listId)}`;

const isCatalogItem = (item: ListSummary) => isCatalogDataset(item);

// With ?type= so the sidebar highlights All Catalogues or All Lookups at once.
const listHref = (item: ListSummary) =>
    `${datasetHref(item.list_id)}?type=${isCatalogItem(item) ? "catalog" : "lookup"}`;

// ATI palette tones. Class names are written out in full so Tailwind generates them.
type Tone = "green" | "orange" | "red" | "yellow" | "green1" | "soil" | "aqua";
const TONES: Record<Tone, { card: string; solid: string; soft: string; icon: string; pill: string }> = {
    green: {
        card: "bg-linear-to-br from-[#009147]/12 to-[#009147]/4 border-[#009147]/15",
        solid: "bg-[#009147] text-white",
        soft: "bg-[#009147]/12",
        icon: "text-[#00703A]",
        pill: "bg-[#009147]/12 text-[#00703A]",
    },
    orange: {
        card: "bg-linear-to-br from-[#FAA819]/22 to-[#FAA819]/6 border-[#FAA819]/25",
        solid: "bg-[#FAA819] text-white",
        soft: "bg-[#FAA819]/18",
        icon: "text-[#B36E00]",
        pill: "bg-[#FAA819]/20 text-[#7A4B00]",
    },
    red: {
        card: "bg-linear-to-br from-[#DB2727]/14 to-[#DB2727]/4 border-[#DB2727]/15",
        solid: "bg-[#DB2727] text-white",
        soft: "bg-[#DB2727]/12",
        icon: "text-[#DB2727]",
        pill: "bg-[#DB2727]/12 text-[#A11B1B]",
    },
    yellow: {
        card: "bg-linear-to-br from-[#FFDB00]/25 to-[#FFDB00]/6 border-[#FFDB00]/30",
        solid: "bg-[#FFDB00] text-[#00703A]",
        soft: "bg-[#FFDB00]/25",
        icon: "text-[#8A7600]",
        pill: "bg-[#FFDB00]/30 text-[#5C4F00]",
    },
    green1: {
        card: "bg-linear-to-br from-[#91AC34]/18 to-[#91AC34]/5 border-[#91AC34]/20",
        solid: "bg-[#91AC34] text-white",
        soft: "bg-[#91AC34]/18",
        icon: "text-[#5E7020]",
        pill: "bg-[#91AC34]/18 text-[#4A5A18]",
    },
    soil: {
        card: "bg-linear-to-br from-[#625641]/14 to-[#625641]/4 border-[#625641]/15",
        solid: "bg-[#625641] text-white",
        soft: "bg-[#625641]/12",
        icon: "text-[#625641]",
        pill: "bg-[#625641]/12 text-[#4A412F]",
    },
    aqua: {
        card: "bg-linear-to-br from-[#6FCCDD]/22 to-[#6FCCDD]/6 border-[#6FCCDD]/25",
        solid: "bg-[#6FCCDD] text-[#0B4F5C]",
        soft: "bg-[#6FCCDD]/22",
        icon: "text-[#1F7F90]",
        pill: "bg-[#6FCCDD]/25 text-[#0B4F5C]",
    },
};

// A colour and an icon per catalogue group; groups not listed take the next palette colour.
const GROUP_STYLE: Record<string, { tone: Tone; Icon: LucideIcon }> = {
    crop: { tone: "green", Icon: Leaf },
    input: { tone: "orange", Icon: Tractor },
    livestock: { tone: "red", Icon: Beef },
    seed: { tone: "green1", Icon: Sprout },
    agriculture: { tone: "yellow", Icon: Wheat },
    core: { tone: "soil", Icon: Layers },
    geography: { tone: "aqua", Icon: MapPin },
};
const FALLBACK_TONES: Tone[] = ["aqua", "soil", "green1", "orange", "green", "red", "yellow"];
function groupStyle(key: string, index: number): { tone: Tone; Icon: LucideIcon } {
    return GROUP_STYLE[key] ?? { tone: FALLBACK_TONES[index % FALLBACK_TONES.length], Icon: Database };
}

function IconBubble({ tone, Icon, size = "md" }: { tone: Tone; Icon: LucideIcon; size?: "md" | "lg" }) {
    const box = size === "lg" ? "h-14 w-14" : "h-11 w-11";
    return (
        <span className={`flex ${box} shrink-0 items-center justify-center rounded-full shadow-sm ${TONES[tone].solid}`}>
            <Icon size={size === "lg" ? 26 : 20} strokeWidth={2.2} />
        </span>
    );
}

function CardHeader({
    title,
    sub,
    Icon,
    tone,
    href,
    linkLabel,
    right,
}: {
    title: string;
    sub?: string;
    Icon: LucideIcon;
    tone: Tone;
    href?: string;
    linkLabel?: string;
    right?: ReactNode;
}) {
    return (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
                <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${TONES[tone].soft}`}>
                    <Icon size={20} className={TONES[tone].icon} strokeWidth={2.2} />
                </span>
                <div>
                    <h2 className="text-[18px] font-semibold leading-tight text-black">{title}</h2>
                    {sub ? <p className="text-[13px] text-gray-500">{sub}</p> : null}
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
                {right}
                {href && linkLabel ? (
                    <Link
                        href={href}
                        className="flex items-center gap-1 whitespace-nowrap text-[14px] font-semibold text-[#00703A] hover:underline"
                    >
                        {linkLabel}
                        <ArrowRight size={14} />
                    </Link>
                ) : null}
            </div>
        </div>
    );
}

function StatCard({
    label,
    value,
    sub,
    href,
    tone,
    Icon,
}: {
    label: string;
    value: ReactNode;
    sub?: ReactNode;
    href: string;
    tone: Tone;
    Icon: LucideIcon;
}) {
    const className = `group relative flex items-center gap-4 overflow-hidden rounded-2xl border p-5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${TONES[tone].card}`;
    const body = (
        <>
            <IconBubble tone={tone} Icon={Icon} size="lg" />
            <div className="min-w-0">
                <div className="text-[15px] font-semibold text-gray-800">{label}</div>
                <div className="text-[30px] font-bold leading-tight text-black">{value}</div>
                {sub ? <div className="truncate text-[13px] text-gray-600">{sub}</div> : null}
            </div>
            {/* soft wave in the corner */}
            <svg className="pointer-events-none absolute -right-6 -bottom-6 h-24 w-40 opacity-40" viewBox="0 0 160 96" aria-hidden="true">
                <path d="M0 70 C40 40 80 100 160 50 L160 96 L0 96 Z" fill="white" />
            </svg>
        </>
    );
    return href.startsWith("#") ? (
        <a href={href} className={className}>
            {body}
        </a>
    ) : (
        <Link href={href} className={className}>
            {body}
        </Link>
    );
}

interface PendingItem {
    key: string;
    label: string;
    sub: string;
    href: string;
    status: string;
    canAct: boolean;
}

/**
 * Home page: separated primarily by Catalogs vs Lookups, and grouped by Group (theme) underneath,
 * alongside Geography in effect, Pending work, and Recent activity.
 */
export default function CatalogueOverview({ only }: { only?: "pending" } = {}) {
    const t = useTranslations();
    const locale = useLocale();
    const router = useRouter();
    const { can } = useRbac();
    const [search, setSearch] = useState("");
    const [overviewType, setOverviewType] = useState<"catalog" | "lookup">("catalog");
    const [panelFilter, setPanelFilter] = useState("");

    const { config } = useCatalogueConfig();
    const listsQuery = useCatalogueQuery<GetListsResponse>("get_lists", LISTS_PAYLOAD);
    const geoVersionsQuery = useCatalogueQuery<GetGeoVersionsResponse>("get_geo_versions", EMPTY);
    const releasesQuery = useCatalogueQuery<GetReleasesResponse>("get_releases", EMPTY);
    const recentQuery = useCatalogueQuery<GetChangesResponse>("get_changes", only ? null : RECENT_PAYLOAD);

    const lists = useMemo(() => listsQuery.data?.lists ?? [], [listsQuery.data]);
    const geoVersions = useMemo(() => geoVersionsQuery.data?.versions ?? [], [geoVersionsQuery.data]);
    const releases = useMemo(() => releasesQuery.data?.releases ?? [], [releasesQuery.data]);
    const recent: ChangeEvent[] = useMemo(
        () => [...(recentQuery.data?.events ?? [])].reverse(),
        [recentQuery.data],
    );

    const currentGeoNo =
        config?.geo_current_version_no ??
        geoVersions.filter((v) => v.status === "PUBLISHED").reduce<number | null>(
            (max, v) => (max == null || v.version_no > max ? v.version_no : max),
            null,
        );
    const currentGeo = geoVersions.find((v) => v.version_no === currentGeoNo) ?? null;
    const geoDraft = findOpenDraft(geoVersions);
    const levelsQuery = useCatalogueQuery<GetGeoLevelsResponse>(
        "get_geo_levels",
        currentGeoNo != null && !only ? { version: currentGeoNo } : null,
    );
    const geoShown = levelsQuery.data?.version ?? currentGeo;

    const label = useCallback(
        (l: ListSummary) => localizedLabel(l.display, l.display_i18n, locale) || l.list_code || l.list_id,
        [locale],
    );

    const catalogLists = useMemo(() => lists.filter(isCatalogItem), [lists]);
    const lookupLists = useMemo(() => lists.filter((l) => !isCatalogItem(l)), [lists]);

    const activeItems = useMemo(() => {
        const base = overviewType === "catalog" ? catalogLists : lookupLists;
        const q = panelFilter.trim().toLowerCase();
        if (!q) return base;
        return base.filter(
            (l) =>
                label(l).toLowerCase().includes(q) ||
                (l.list_code ?? "").toLowerCase().includes(q) ||
                themeLabel(themeKey(l), t).toLowerCase().includes(q),
        );
    }, [overviewType, catalogLists, lookupLists, panelFilter, label, t]);

    const groupedItems = useMemo(() => {
        const themes = themesOf(activeItems, t);
        return themes.map((k) => ({
            key: k,
            lists: activeItems
                .filter((l) => themeKey(l) === k)
                .sort((a, b) => label(a).localeCompare(label(b))),
        }));
    }, [activeItems, t, label]);

    const pending = useMemo(() => {
        const submitted: PendingItem[] = [];
        const drafts: PendingItem[] = [];
        for (const l of lists) {
            if (!l.open_draft_status) continue;
            const item: PendingItem = {
                key: `list:${l.list_id}`,
                label: label(l),
                sub: `${isCatalogItem(l) ? "Catalogue" : "Lookup"} · v${l.open_draft_version_no}`,
                href: listHref(l),
                status: l.open_draft_status,
                canAct:
                    l.open_draft_status === "SUBMITTED" ? can(ACTIONS.listPublish) : can(ACTIONS.listEdit),
            };
            (l.open_draft_status === "SUBMITTED" ? submitted : drafts).push(item);
        }
        if (geoDraft) {
            const item: PendingItem = {
                key: "geo",
                label: t("geo_locations"),
                sub: `${t("cat_subject_geo")} · v${geoDraft.version_no}`,
                href: "/geo-locations",
                status: geoDraft.status,
                canAct: geoDraft.status === "SUBMITTED" ? can(ACTIONS.geoPublish) : can(ACTIONS.geoEdit),
            };
            (geoDraft.status === "SUBMITTED" ? submitted : drafts).push(item);
        }
        for (const r of releases) {
            if (r.status !== "DRAFT") continue;
            drafts.push({
                key: `release:${r.release_code}`,
                label: r.title || r.release_code,
                sub: `${t("cat_subject_type_release")} · ${r.release_code}`,
                href: "/releases",
                status: "DRAFT",
                canAct: can(ACTIONS.listEdit) || can(ACTIONS.listPublish),
            });
        }
        return { submitted, drafts };
    }, [lists, geoDraft, releases, can, t, label]);

    const publishedReleases = releases.filter((r) => r.status === "PUBLISHED");
    const latestRelease = publishedReleases
        .slice()
        .sort((a, b) => String(b.published_at ?? "").localeCompare(String(a.published_at ?? "")))[0];

    const goSearch = () => {
        const q = search.trim();
        router.push(q ? `/datasets?type=catalog&q=${encodeURIComponent(q)}` : "/datasets?type=catalog");
    };

    const subjectHref = (e: ChangeEvent): string | null => {
        if (e.subject_type === "list" && e.subject_id) return datasetHref(e.subject_id);
        if (e.subject_type === "geo") return "/geo-locations";
        if (e.subject_type === "release") return "/releases";
        return null;
    };

    const pendingList = (items: PendingItem[], empty: string) =>
        items.length === 0 ? (
            <p className="py-2 text-[14px] text-gray-500">{empty}</p>
        ) : (
            <ul className="divide-y divide-gray-100">
                {items.map((i) => (
                    <li key={i.key}>
                        <Link
                            href={i.href}
                            className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-white/70"
                        >
                            <div className="min-w-0">
                                <div className="truncate text-[15px] text-black">{i.label}</div>
                                <div className="truncate text-[12px] text-gray-500">{i.sub}</div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                                <StatusBadge status={i.status} label={t(`cat_status_${i.status}`)} />
                                {i.canAct ? (
                                    <span className="text-[13px] font-semibold text-[#00703A]">
                                        {i.status === "SUBMITTED" ? t("home_review") : t("home_continue")}
                                    </span>
                                ) : null}
                            </div>
                        </Link>
                    </li>
                ))}
            </ul>
        );

    const tabClass = (active: boolean) =>
        `inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[14px] font-semibold transition-colors cursor-pointer ${
            active ? "bg-white text-black shadow-xs" : "text-gray-600 hover:text-black"
        }`;
    const pendingTotal = pending.submitted.length + pending.drafts.length;

    const pendingPanel = (
        <div id="pending" className={`rounded-2xl border p-5 shadow-sm ${pendingTotal ? TONES.yellow.card : TONES.green.card}`}>
            <CardHeader
                title={t("home_pending")}
                Icon={pendingTotal ? Clock : ShieldCheck}
                tone={pendingTotal ? "orange" : "green"}
                href={only ? undefined : "/pending-work"}
                linkLabel={only ? undefined : t("home_open")}
            />
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-gray-600">{t("home_awaiting_approval")}</h3>
            {pendingList(pending.submitted, t("home_nothing_awaiting"))}
            <h3 className="mt-3 text-[12px] font-semibold uppercase tracking-wide text-gray-600">{t("home_drafts_in_progress")}</h3>
            {pendingList(pending.drafts, t("home_no_drafts"))}
        </div>
    );

    // The Pending work menu: the same list, on its own page.
    if (only === "pending") {
        return (
            <div className="space-y-6">
                <div>
                    <h1 className="text-[24px] font-semibold text-black">{t("home_pending")}</h1>
                    <p className="text-[14px] text-gray-600">
                        {t("home_pending_sub", { submitted: pending.submitted.length, drafts: pending.drafts.length })}
                    </p>
                </div>
                <ErrorBox message={listsQuery.error || geoVersionsQuery.error || releasesQuery.error} />
                {pendingPanel}
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <ErrorBox message={listsQuery.error} />

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 2xl:grid-cols-[1fr_1fr_1fr_1.15fr]">
                <StatCard
                    label={t("reference_data")}
                    href="/datasets?type=catalog"
                    tone="green"
                    Icon={Database}
                    value={listsQuery.data ? catalogLists.length : "…"}
                />
                <StatCard
                    label={t("geo_locations")}
                    href="/geo-locations"
                    tone="orange"
                    Icon={MapPin}
                    value={currentGeoNo != null ? `v${currentGeoNo}` : "—"}
                    sub={
                        geoShown?.unit_count != null
                            ? t("cat_units_total", { total: geoShown.unit_count.toLocaleString() })
                            : geoVersionsQuery.data && currentGeoNo == null
                              ? t("cat_not_published")
                              : undefined
                    }
                />
                <StatCard
                    label={t("home_pending")}
                    href="/pending-work"
                    tone="red"
                    Icon={Clock}
                    value={pendingTotal}
                    sub={
                        pendingTotal === 0
                            ? "No pending approvals"
                            : t("home_pending_sub", { submitted: pending.submitted.length, drafts: pending.drafts.length })
                    }
                />
                <form
                    className="flex items-center gap-2 self-start rounded-2xl bg-white p-2 shadow-sm md:col-span-3 2xl:col-span-1"
                    onSubmit={(e) => {
                        e.preventDefault();
                        goSearch();
                    }}
                >
                    <div className="min-w-0 flex-1">
                        <SearchInput value={search} onChange={setSearch} placeholder={t("search_attributes")} width="w-full" />
                    </div>
                    <Button type="submit" variant="warning">
                        {t("search")}
                    </Button>
                </form>
            </div>

            <div className="space-y-6">
                <Panel className="rounded-2xl!">
                    <CardHeader
                        title={overviewType === "catalog" ? "Catalogues" : "Lookups"}
                        sub={overviewType === "catalog" ? "Manage your data catalogues" : "Reference lists used by the catalogues"}
                        Icon={overviewType === "catalog" ? Database : BookOpen}
                        tone="green"
                        href={`/datasets?type=${overviewType}`}
                        linkLabel="View all"
                        right={
                            <>
                                <div className="inline-flex rounded-xl bg-gray-100 p-1">
                                    <button type="button" onClick={() => setOverviewType("catalog")} className={tabClass(overviewType === "catalog")}>
                                        <span>Catalogues</span>
                                        <span className={`rounded-full px-2 py-0.5 text-[12px] ${TONES.green.pill}`}>{catalogLists.length}</span>
                                    </button>
                                    <button type="button" onClick={() => setOverviewType("lookup")} className={tabClass(overviewType === "lookup")}>
                                        <span>Lookups</span>
                                        <span className={`rounded-full px-2 py-0.5 text-[12px] ${TONES.aqua.pill}`}>{lookupLists.length}</span>
                                    </button>
                                </div>
                                <SearchInput
                                    value={panelFilter}
                                    onChange={setPanelFilter}
                                    placeholder={overviewType === "catalog" ? "Filter catalogues..." : "Filter lookups..."}
                                    width="w-44 sm:w-52"
                                />
                            </>
                        }
                    />

                    {listsQuery.loading && !listsQuery.data ? (
                        <p className="text-[14px] text-gray-500">{t("loading")}</p>
                    ) : groupedItems.length === 0 ? (
                        <p className="py-4 text-[14px] text-gray-500">{t("no_results")}</p>
                    ) : (
                        <ul className="divide-y divide-gray-100 border-t border-gray-100">
                            {groupedItems.map((g, index) => {
                                const { tone, Icon } = groupStyle(g.key, index);
                                const groupHref = `/datasets?type=${overviewType}&theme=${encodeURIComponent(g.key || "other")}`;
                                return (
                                    <li key={g.key || "other"} className="group flex items-center gap-4 rounded-xl px-2 py-3.5 transition-colors hover:bg-gray-50">
                                        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${TONES[tone].soft}`}>
                                            <Icon size={22} className={TONES[tone].icon} strokeWidth={2.2} />
                                        </span>
                                        <div className="min-w-0 flex-1">
                                            <Link href={groupHref} className="text-[16px] font-semibold text-black hover:underline">
                                                {themeLabel(g.key, t)}
                                            </Link>
                                            <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-gray-500">
                                                {g.lists.map((l) => (
                                                    <Link key={l.list_id} href={listHref(l)} title={l.list_code ?? l.list_id} className="hover:text-[#00703A] hover:underline">
                                                        {label(l)}
                                                        {l.open_draft_status ? (
                                                            <span className="ml-1 text-[#DB2727]" title={t(`cat_status_${l.open_draft_status}`)}>
                                                                •
                                                            </span>
                                                        ) : null}
                                                    </Link>
                                                ))}
                                            </div>
                                        </div>
                                        <span className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-semibold ${TONES.green.pill}`}>
                                            {g.lists.length} {g.lists.length === 1 ? "item" : "items"}
                                        </span>
                                        <Link href={groupHref} aria-label={`Open ${themeLabel(g.key, t)}`} className="shrink-0 rounded-full p-1 text-gray-400 transition-colors group-hover:text-[#00703A]">
                                            <ChevronRight size={20} />
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </Panel>

                {pendingPanel}
            </div>

            <Panel className="rounded-2xl!">
                <CardHeader title={t("home_recent_activity")} Icon={History} tone="aqua" href="/changes" linkLabel={t("home_all_activity")} />
                <ErrorBox message={recentQuery.error} />
                {recentQuery.loading && !recentQuery.data ? (
                    <p className="text-[14px] text-gray-500">{t("loading")}</p>
                ) : recent.length === 0 ? (
                    <p className="text-[14px] text-gray-500">{t("cat_feed_empty")}</p>
                ) : (
                    <ol className="divide-y divide-gray-100">
                        {recent.map((e) => {
                            const href = subjectHref(e);
                            const subject = `${subjectTypeLabel(e.subject_type, t)}${e.subject_id ? `: ${e.subject_id}` : ""}${
                                e.version_no != null ? ` · v${e.version_no}` : ""
                            }`;
                            return (
                                <li key={e.event_id} className="grid gap-x-4 gap-y-0.5 py-2.5 text-[13px] md:grid-cols-[170px_1fr]">
                                    <span className="whitespace-nowrap text-gray-500">{formatDateTime(e.at)}</span>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-baseline gap-x-3">
                                            {href ? (
                                                <Link href={href} className="font-medium text-black hover:underline">
                                                    {subject}
                                                </Link>
                                            ) : (
                                                <span className="font-medium text-black">{subject}</span>
                                            )}
                                            <span className={`rounded-full px-2 py-0.5 font-mono text-[12px] ${TONES.aqua.pill}`}>{e.event_type}</span>
                                            <span className="text-gray-600">{personLabel(e.actor, e.actor_name)}</span>
                                        </div>
                                        <div className="truncate text-gray-700" title={e.details ? JSON.stringify(e.details) : ""}>
                                            {describeChange(e, t)}
                                        </div>
                                    </div>
                                </li>
                            );
                        })}
                    </ol>
                )}
            </Panel>
        </div>
    );
}

