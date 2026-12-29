"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Link, usePathname } from "@/i18n/navigation";
import { useAuth } from "@/context/Authcontext";
import { Home, MapPin, Database, BookOpen, Package, History, RefreshCw, LogOut, ClipboardCheck } from "lucide-react";

export default function Layout({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user, logout } = useAuth();

  const typeParam = searchParams.get("type");

  const NAV = [
    {
      id: "home",
      href: "/",
      label: "Home",
      Icon: Home,
      isActive: pathname === "/",
    },
    {
      id: "all-catalogs",
      href: "/datasets?type=catalog",
      label: "All Catalogues",
      Icon: Database,
      isActive: pathname.startsWith("/datasets") && typeParam !== "lookup",
    },
    {
      id: "all-lookups",
      href: "/datasets?type=lookup",
      label: "All Lookups",
      Icon: BookOpen,
      isActive: pathname.startsWith("/datasets") && typeParam === "lookup",
    },
    {
      id: "geo",
      href: "/geo-locations",
      label: "Geography",
      Icon: MapPin,
      isActive: pathname === "/geo-locations" || pathname.startsWith("/geo-locations/"),
    },
    {
      id: "pending-work",
      href: "/pending-work",
      label: "Pending Work",
      Icon: ClipboardCheck,
      isActive: pathname === "/pending-work",
    },
    {
      id: "integrations",
      href: "/integrations",
      label: "Integrations",
      Icon: RefreshCw,
      isActive: pathname === "/integrations" || pathname.startsWith("/integrations/"),
    },
    {
      id: "changes",
      href: "/changes",
      label: "Activity",
      Icon: History,
      isActive: pathname === "/changes" || pathname.startsWith("/changes/"),
    },
  ];

  const displayName =
    user?.name ||
    user?.preferred_username ||
    user?.email ||
    user?.sub ||
    "User";

  const initials =
    String(displayName)
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part: string) => part[0]?.toUpperCase())
      .join("") || "U";

  return (
    <div className="flex min-h-screen flex-col pt-2.5 md:flex-row">
      {/* ATI strip across the top of every page, as on ATI's own sites: Soil, then the brand colours. */}
      <div className="fixed inset-x-0 top-0 z-50 flex h-2.5" aria-hidden="true">
        <span className="basis-[52%] bg-(--color-ati-soil)" />
        <span className="flex-1 bg-(--color-ati-green)" />
        <span className="flex-1 bg-(--color-ati-yellow)" />
        <span className="flex-1 bg-(--color-ati-red)" />
        <span className="flex-1 bg-(--color-ati-orange)" />
        <span className="flex-1 bg-(--color-ati-green-1)" />
      </div>
      <aside className="sticky top-2.5 flex h-[calc(100vh-0.625rem)] w-(--sidebar-width) shrink-0 flex-col bg-linear-to-b from-(--color-sidebar) to-(--color-sidebar-deep) text-white shadow-[4px_0_24px_rgba(0,64,32,0.18)]">
        <Link
          href="/"
          title={t("home")}
          className="mx-3 mt-6 mb-5 flex flex-col items-start gap-4 rounded-2xl px-3 py-2 transition-colors duration-150 hover:bg-white/5"
        >
          {/* ARTI logo as on ATI's own sites on a dark background: the symbol in its colours, the lettering white. */}
          <img src="/arti-logo.png" alt="Ethiopian ARTI" className="block h-auto w-full max-w-56" />
          <span className="text-[22px] font-extrabold uppercase leading-none tracking-[0.03em] text-white">{t("master_data")}</span>
        </Link>
        <div className="mx-6 mb-4 h-px bg-white/12" />
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {NAV.map((item) => {
            return (
              <Link
                key={item.id}
                href={item.href}
                className={`group relative flex items-center gap-3 rounded-xl px-4 py-2.5 text-[15px] font-medium transition-all duration-150 ${item.isActive ? "bg-(--color-sidebar-active) font-semibold text-(--color-ati-green-dark) shadow-[0_4px_14px_rgba(0,0,0,0.18)]" : "text-white/85 hover:bg-white/10 hover:text-white"}`}
              >
                <item.Icon size={18} className={item.isActive ? "text-(--color-ati-green-dark)" : "text-white/75 group-hover:text-white"} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="relative z-10 mx-3 mb-6 rounded-2xl border border-white/15 bg-[#00552C]/80 p-3 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-(--color-sidebar-active) text-[14px] font-bold text-(--color-ati-green-dark)">
              {initials}
            </span>
            <div className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[15px] font-medium text-white" title={displayName}>
              {displayName}
            </div>
          </div>
          <button
            type="button"
            className="mt-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/35 bg-transparent px-3 py-2 text-[14px] font-medium text-white transition-all duration-150 hover:border-white/60 hover:bg-white/10"
            onClick={logout}
          >
            <LogOut size={16} />
            {t("logout")}
          </button>
        </div>
      </aside>
      <main className="flex-1 min-w-0 p-8">{children}</main>
    </div>
  );
}
