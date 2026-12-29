"use client";

import { Suspense } from "react";
import CatalogueOverview from "@/features/home/components/CatalogueOverview";

// Pending work menu: drafts and versions awaiting approval, the same list as on Home.
export default function PendingWorkPage() {
    return (
        <Suspense>
            <CatalogueOverview only="pending" />
        </Suspense>
    );
}
