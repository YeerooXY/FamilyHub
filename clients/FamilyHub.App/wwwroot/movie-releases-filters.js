// Quality filters, recommendations and the quality guide.
import { text as t } from "./strings.js";
import { pickReleases } from "./movie-picks.js";
import { chip, downloadTime } from "./movie-releases-metadata.js";

const TIERS = [
    ["8k", "8K", "Eight times HD picture; most are upscaled from 4K or less"],
    ["4k-remux", "4K HDR or Remux", "HDR, Dolby Vision or original 4K disc video"],
    ["4k-bluray", "4K Blu-ray", "Compressed 4K disc video"],
    ["4k-web", "4K Web", "4K streaming copy"],
    ["remux", "1080p Remux", "Original HD disc video"],
    ["bluray", "1080p Blu-ray", "Compressed HD disc video"],
    ["web", "1080p Web", "HD streaming copy"],
    ["hd", "720p", "Smaller HD picture"],
    ["tv", "SD", "Standard-definition video"],
    ["poor", "Camera copy", "Filmed in a cinema"]
];

export function toggleDisclosure(button, content) {
    const open = content.toggleAttribute("data-expanded");
    button.setAttribute("aria-expanded", String(open));
    content.setAttribute("aria-hidden", String(!open));
    content.toggleAttribute("inert", !open);
}

export function createReleaseFilters({panel, list, guide, guideButton, legendWrap, showAllButton, visibleCount, icon, getRows, reorderRows}) {
    // Recommendations collapse the list only for a fresh search. Rows that arrive later never hide what is already on screen.
    let showAll = false, collapsed = false;
    const tiers = [["all", t("All")], ["8k", "8K"], ["4k-remux", "4K HDR or Remux"], ["4k-web", "4K"], ["web", "1080p"],
        ["hd", "720p"], ["tv", "SD"], ["poor", t("Camera copy")], ["unknown", t("Unknown")]];
    const tierOrder = new Map(tiers.map(([tier], index) => [tier, index]));
    const legend = panel.querySelector(".movie-release-legend");
    let selectedTier = "all";
    const tierButtons = new Map(tiers.map(([tier, label]) => {
        const entry = document.createElement("button");
        entry.type = "button";
        entry.className = "movie-release-tier movie-release-quality";
        entry.dataset.level = tier;
        entry.setAttribute("aria-controls", list.id);
        const count = chip("movie-release-tier-count", "0");
        entry.append(label, " ", count);
        legend.append(entry);
        entry.addEventListener("click", () => {
            entry.focus({preventScroll: true});
            selectedTier = selectedTier === tier ? "all" : tier;
            filterRows();
        });
        return [tier, entry];
    }));
    function filterRows(added = 0) {
        const rows = getRows();
        let count = 0;
        const recommending = collapsed && !showAll;
        for (const row of list.children) {
            row.hidden = recommending ? !row.dataset.pick : selectedTier !== "all" && row.dataset.tier !== selectedTier;
            if (!row.hidden) count++;
        }
        legendWrap.hidden = recommending;
        list.toggleAttribute("data-recommending", recommending && count > 0);
        list.style.setProperty("--picks", String(Math.max(1, Math.min(3, count))));
        showAllButton.hidden = !collapsed || rows.length <= count && recommending;
        showAllButton.setAttribute("aria-expanded", String(showAll));
        showAllButton.textContent = showAll ? t("Show recommended only") : t("Show all releases ({0})", rows.length);
        for (const [tier, entry] of tierButtons) entry.setAttribute("aria-pressed", String(tier === selectedTier));
        const total = recommending ? t("{0} recommended releases", count) : count === 1 ? "1 result" : count ? t("{0} results", count) : t("No results at this quality");
        const message = added ? `${added} ${added === 1 ? "result" : "results"} added. ${total}` : total;
        if (visibleCount.textContent !== message) visibleCount.textContent = message;
        // Three picks need no heading: the count stays for screen readers only.
        visibleCount.classList.toggle("movie-visually-hidden", recommending && count > 0);
    }
    showAllButton.addEventListener("click", () => {
        showAll = !showAll;
        if (!showAll) selectedTier = "all";
        reorderRows();
        filterRows();
    });
    const hasServerPicks = rows => rows.some(row => row.recommended);
    // Three recommended releases come first; the rest wait behind "Show all releases".
    const pickNames = {best: "Best quality", middle: "Best middle ground", budget: "Budget"};
    const pickText = {
        best: "The best picture and sound among well shared releases. Ready in {0}.",
        middle: "A good picture without a huge file. Ready in {0}.",
        budget: "The smallest file that still looks good. Ready in {0}."
    };
    function applyPicks(rows) {
        // The server ranks. Its recommendation wins; the app's own rules only cover rows the server did not rank.
        const chosen = hasServerPicks(rows) ? new Map(rows.filter(row => row.recommended).map(row => [row, row.recommended]))
            : new Map(pickReleases(rows).map(({slot, row}) => [row, slot]));
        for (const row of rows) {
            row.pick = chosen.get(row) ?? "";
            row.item.dataset.pick = row.pick;
            row.pickNote.hidden = !row.pick;
            if (!row.pick) continue;
            const time = downloadTime(row.size, row.seeders);
            row.pickLabel.textContent = t(pickNames[row.pick]);
            row.pickDetail.textContent = time ? t(pickText[row.pick], time) : "";
        }
        const slots = ["best", "middle", "budget"];
        const largest = Math.max(1, ...rows.filter(row => row.pick).map(row => row.size ?? 0));
        for (const row of rows) row.item.style.setProperty("--size-share", `${Math.max(4, Math.round((row.size ?? 0) / largest * 100))}%`);
        for (const row of rows) row.item.dataset.rank = row.pick ? String(slots.indexOf(row.pick) + 1) : "";
        // Collapsed: the picks lead. Expanded: the normal ranking, with the picks still labelled in place.
        const lead = row => showAll || !collapsed || !row.pick ? 9 : slots.indexOf(row.pick);
        const ordered = [...rows].sort((a, b) => lead(a) - lead(b) || a.seq - b.seq);
        if (ordered.some((row, index) => list.children[index] !== row.item)) {
            const focused = list.contains(document.activeElement) ? document.activeElement : null;
            list.append(...ordered.map(row => row.item));
            if (focused && document.activeElement !== focused) focused.focus({preventScroll: true});
        }
        return ordered;
    }
    guideButton.append(icon("M12 11v5m0-8h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z"));
    guideButton.addEventListener("click", () => toggleDisclosure(guideButton, guide));

    const guideTable = guide.querySelector("tbody");
    for (const [id, label, meaning] of TIERS) {
        const row = guideTable.insertRow();
        row.insertCell().append(chip("movie-chip movie-release-quality", t(label), id));
        row.insertCell().textContent = t(meaning);
    }

    function updateCounts(rows) {
        for (const [tier, entry] of tierButtons) {
            const count = tier === "all" ? rows.length : rows.filter(row => row.tier === tier).length;
            entry.lastElementChild.textContent = count;
            entry.hidden = !count && ["poor", "unknown"].includes(tier) && !entry.matches(":focus");
            if (entry.hidden && selectedTier === tier) selectedTier = "all";
        }
    }
    function resetPicks(rows) {
        showAll = false;
        collapsed = hasServerPicks(rows) || pickReleases(rows).length > 0;
    }
    return {tierOrder, applyPicks, filterRows, updateCounts, resetPicks};
}
