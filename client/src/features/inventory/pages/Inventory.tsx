import {
  ChartColumn,
  ChevronDown,
  Carrot,
  ClipboardCheck,
  Info,
  Package,
  ReceiptText,
  ScrollText,
  Trash2,
  Warehouse,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useCanEdit } from "../../../lib/adminAuth";
import { usePageTour, type TourStep } from "../../../shared/ui/PageTour";
import { Page, PageHeader, SearchInput, Tabs } from "../../../shared/ui/ui";
import { CountsTab } from "../components/CountsTab";
import { DisposableRules } from "../components/DisposableRules";
import { DisposalTab } from "../components/DisposalTab";
import { GodownTab } from "../components/GodownTab";
import { PurchasesTab } from "../components/PurchasesTab";
import { RecipesTab } from "../components/RecipesTab";
import { ReportsTab } from "../components/ReportsTab";
import { StockTab } from "../components/StockTab";
import { useGodownAccess, useGodownOn } from "../queries";

const TABS = [
  { value: "stock", label: "Stock", icon: Package },
  { value: "godown", label: "Godown", icon: Warehouse },
  { value: "vegetables", label: "Vegetables", icon: Carrot },
  { value: "recipes", label: "Recipes", icon: ScrollText },
  { value: "purchases", label: "Purchases", icon: ReceiptText },
  { value: "counts", label: "Stock count", icon: ClipboardCheck },
  { value: "disposal", label: "Disposables", icon: Trash2 },
  { value: "reports", label: "Reports", icon: ChartColumn },
] as const;

type TabKey = (typeof TABS)[number]["value"];

/** What the one search box looks through on each tab. */
const SEARCH_HINT: Record<TabKey, string> = {
  stock: "Search stock items",
  godown: "Search items in the godown",
  vegetables: "Search vegetables",
  recipes: "Search dishes or ingredients",
  purchases: "Search vendor, invoice or item",
  counts: "Search items or past counts",
  disposal: "Search items",
  reports: "Search items or dishes",
};

const GUIDE_CLOSED_KEY = "selforder_inventory_guide_closed";

/** The short guide: it folds up to its heading and opens again, and is never taken off the page. */
function GuideCard({
  open,
  onToggle,
  godown,
}: {
  open: boolean;
  onToggle: () => void;
  /** False for a login that has no access to the godown: its guide says nothing about it. */
  godown: boolean;
}) {
  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50 text-sm text-sky-900">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-4 py-3 text-left font-semibold"
      >
        <Info size={16} aria-hidden="true" className="shrink-0" />
        <span className="flex-1">How Inventory works, in short</span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 transition-transform ${open ? "" : "-rotate-90"}`} />
      </button>
      {open && (
      <ul className="list-disc space-y-1 px-4 pb-4 pl-8">
        <li>
          <b>Stock</b>: add the ingredients you buy. Setting the "Bought in" unit is optional - it just labels how
          much you get for the money, the app always tracks the actual count.
        </li>
        <li>
          <b>Vegetables</b>: the vegetables and herbs you buy often (onion, tomato, coriander...), kept apart from the other
          ingredients. Use <b>Quick add</b> or <b>Add vegetable</b>, then <b>Add stock</b> on a vegetable to enter how much
          you bought and what one kg cost: the cost follows the latest price. Recipes use them like any ingredient, and
          the <b>Category</b> pick (when adding a stock item, or on <b>Edit</b>) puts an item on Stock, Vegetables or
          Disposables.
        </li>
        {godown && (
        <li>
          <b>Godown</b>: a backup store for bulk stock (switch on <i>Keep a godown</i> on the Stock tab). Purchases go into
          the godown; use <b>Move to kitchen</b> to take over what the kitchen needs. Dishes, the Stock count and the{" "}
          <b>running-low alert</b> use the <b>kitchen's stock only</b>, so the alert rings when the kitchen's shelf is low
          even if the godown has plenty. A dish is sold out only when both stores are out. Correct the godown with{" "}
          <b>Update stock</b>.
        </li>
        )}
        <li>
          <b>Recipes</b>: give each dish its ingredients so stock goes down automatically when a KOT is sent - dishes
          without a recipe never touch stock. The same place holds the dish's <b>cost</b>: it is worked out from the
          recipe, or you type the dish's <b>own cost</b> per plate (handy for bought-in items), and you pick which one
          counts for food cost and Menu engineering.
        </li>
        <li>
          <b>Used in dishes</b>: under an item's name on the Stock tab, "Used in N dishes" lists which dishes use it and how
          much one portion takes.
        </li>
        <li>
          <b>Update stock</b> (on the Stock tab): the everyday action. Just type what's actually on the shelf -
          no need to work out wastage vs. adjustment yourself.
        </li>
        <li>
          <b>Purchases</b>: record what you bought and at what price - this is what keeps the average cost accurate.{" "}
          {godown ? "With a godown it goes into the godown. " : ""}A wrong purchase can be deleted from the register: the
          stock it added comes back out.
        </li>
        <li>
          <b>Stock count</b>: for a full physical count of everything at once, e.g. weekly or month-end, or one item at a
          time with the Save button on its row. Each item shows when it was last counted, and the list can be sorted.
        </li>
        <li>
          <b>Search</b>: the box under the tabs narrows the list on every tab (Stock, {godown ? "Godown, " : ""}Vegetables, Recipes,
          Purchases, Stock count, Disposables and Reports); what you type stays when you change tab.
        </li>
        <li>
          <b>Disposables</b>: plates, plastic cups and cutlery. Use <b>Add stock</b> on an item to enter how many you
          bought and the price of each, so its cost shows. Under "What an order uses" set how many an order takes (for
          example takeaway: 1 plate per dish) and the stock comes off by itself when the KOT is sent. Stock that is
          thrown away or sent back is recorded on the same tab.
        </li>
        <li>
          <b>Deactivate vs. Delete</b>: turn an item off to retire it while keeping its history (it drops off lists);
          Delete only works for an item that's never had any purchases, counts or wastage recorded.
        </li>
      </ul>
      )}
    </div>
  );
}

export default function Inventory() {
  const canEdit = useCanEdit("inventory");
  const [params, setParams] = useSearchParams();
  const openTab = (key: TabKey) => setParams({ tab: key }, { replace: true });
  // The Godown tab only shows once a godown is kept (or while stock is still in it).
  const godownOn = useGodownOn();
  // Changing the godown needs its own access (Admin Users → Godown); a login that only views it can look.
  const godownAccess = useGodownAccess();
  const canEditGodown = canEdit && godownAccess === "edit";
  const tabs = TABS.filter((t) => t.value !== "godown" || godownOn);
  // A login with no godown access is not told the godown exists (guide, tour); the server hides its data too.
  const godownVisible = godownAccess !== "none";
  const tab = (tabs.find((t) => t.value === params.get("tab"))?.value ?? "stock") as TabKey;
  // One search box for every tab: what is typed stays when the tab changes.
  const [search, setSearch] = useState("");
  // Open the first time; after that it stays as it was left (folded or open).
  const [guideOpen, setGuideOpen] = useState(() => {
    try {
      return localStorage.getItem(GUIDE_CLOSED_KEY) !== "1";
    } catch {
      return true;
    }
  });

  function toggleGuide() {
    setGuideOpen((open) => {
      try {
        localStorage.setItem(GUIDE_CLOSED_KEY, open ? "1" : "0");
      } catch {
        /* ignore */
      }
      return !open;
    });
  }

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        target: "inventory-tabs",
        title: "The tabs",
        description:
          `Stock: your ingredients and updating what's on the shelf. ${godownVisible ? "Godown (when you keep one): a backup store for bulk stock that you move to the kitchen as needed. " : ""}Vegetables: the vegetables and herbs you buy often, with Quick add and a price for each purchase. Recipes: give each dish its ingredients and its cost (from the recipe, or your own cost per plate). Purchases: record what you bought and at what price. Stock count: a full physical count at once, or one item at a time. Disposables: plates, plastic cups and cutlery, used up by your order rules, plus a record of stock thrown away. Reports: usage, purchases and food cost.`,
      },
      {
        target: "inventory-search",
        title: "One search for every tab",
        description:
          "Under the tabs: type a name to narrow the list on whichever tab is open. What you typed stays when you change tab; clear it to see everything again.",
      },
      ...(godownVisible
        ? [
            {
              target: "godown-switch",
              title: "A godown for bulk stock",
              description:
                "Switch on Keep a godown to get a Godown tab: every purchase goes into it, you move what the kitchen needs over, and see what was moved. Dishes, the Stock count and the running-low alert use only the kitchen's stock.",
            },
          ]
        : []),
    ],
    [godownVisible]
  );
  usePageTour(tourSteps);

  return (
    <Page>
      <PageHeader
        title="Inventory"
        description="Ingredients, recipes and purchases. Stock goes down when a KOT is sent and comes back if an item is cancelled before cooking."
      />
      <GuideCard open={guideOpen} onToggle={toggleGuide} godown={godownVisible} />
      <div data-tour="inventory-tabs">
        <Tabs<TabKey>
          value={tab}
          onChange={openTab}
          items={tabs.map((t) => ({ ...t }))}
        />
      </div>
      <div data-tour="inventory-search" className="w-full sm:w-80">
        <SearchInput
          aria-label="Search inventory"
          placeholder={SEARCH_HINT[tab]}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {tab === "stock" && <StockTab canEdit={canEdit} search={search} onOpenTab={openTab} />}
      {tab === "godown" && <GodownTab canEdit={canEditGodown} search={search} />}
      {tab === "vegetables" && <StockTab canEdit={canEdit} category="vegetable" search={search} onOpenTab={openTab} />}
      {tab === "recipes" && <RecipesTab canEdit={canEdit} search={search} />}
      {tab === "purchases" && <PurchasesTab canEdit={canEdit} search={search} />}
      {tab === "counts" && <CountsTab canEdit={canEdit} search={search} />}
      {tab === "disposal" && (
        <>
          <StockTab canEdit={canEdit} category="disposable" search={search} onOpenTab={openTab} />
          <DisposableRules canEdit={canEdit} />
          <DisposalTab canEdit={canEdit} search={search} />
        </>
      )}
      {tab === "reports" && <ReportsTab search={search} />}
    </Page>
  );
}
