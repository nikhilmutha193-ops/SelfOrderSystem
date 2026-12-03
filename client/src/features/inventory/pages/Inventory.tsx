import { ChartColumn, ChevronDown, ClipboardCheck, Info, Package, ReceiptText, ScrollText, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useCanEdit } from "../../../lib/adminAuth";
import { usePageTour, type TourStep } from "../../../shared/ui/PageTour";
import { Page, PageHeader, Tabs } from "../../../shared/ui/ui";
import { CountsTab } from "../components/CountsTab";
import { DisposableRules } from "../components/DisposableRules";
import { DisposalTab } from "../components/DisposalTab";
import { PurchasesTab } from "../components/PurchasesTab";
import { RecipesTab } from "../components/RecipesTab";
import { ReportsTab } from "../components/ReportsTab";
import { StockTab } from "../components/StockTab";

const TABS = [
  { value: "stock", label: "Stock", icon: Package },
  { value: "recipes", label: "Recipes", icon: ScrollText },
  { value: "purchases", label: "Purchases", icon: ReceiptText },
  { value: "counts", label: "Stock count", icon: ClipboardCheck },
  { value: "disposal", label: "Disposables", icon: Trash2 },
  { value: "reports", label: "Reports", icon: ChartColumn },
] as const;

type TabKey = (typeof TABS)[number]["value"];

const GUIDE_CLOSED_KEY = "selforder_inventory_guide_closed";

/** The short guide: it folds up to its heading and opens again, and is never taken off the page. */
function GuideCard({ open, onToggle }: { open: boolean; onToggle: () => void }) {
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
          <b>Recipes</b>: give each dish its ingredients so stock goes down automatically when a KOT is sent - dishes
          without a recipe never touch stock.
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
          <b>Purchases</b>: record what you bought and at what price - this is what keeps the average cost accurate.
        </li>
        <li>
          <b>Stock count</b>: for a full physical count of everything at once, e.g. weekly or month-end.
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
  const tab = (TABS.find((t) => t.value === params.get("tab"))?.value ?? "stock") as TabKey;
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
        title: "Six tabs",
        description:
          "Stock: your ingredients and updating what's on the shelf. Recipes: give each dish its ingredients. Purchases: record what you bought and at what price. Stock count: a full physical count at once. Disposables: plates, plastic cups and cutlery, used up by your order rules, plus a record of stock thrown away. Reports: usage, purchases and food cost.",
      },
    ],
    []
  );
  usePageTour(tourSteps);

  return (
    <Page>
      <PageHeader
        title="Inventory"
        description="Ingredients, recipes and purchases. Stock goes down when a KOT is sent and comes back if an item is cancelled before cooking."
      />
      <GuideCard open={guideOpen} onToggle={toggleGuide} />
      <div data-tour="inventory-tabs">
        <Tabs<TabKey>
          value={tab}
          onChange={(key) => setParams({ tab: key }, { replace: true })}
          items={TABS.map((t) => ({ ...t }))}
        />
      </div>
      {tab === "stock" && <StockTab canEdit={canEdit} />}
      {tab === "recipes" && <RecipesTab canEdit={canEdit} />}
      {tab === "purchases" && <PurchasesTab canEdit={canEdit} />}
      {tab === "counts" && <CountsTab canEdit={canEdit} />}
      {tab === "disposal" && (
        <>
          <StockTab canEdit={canEdit} category="disposable" />
          <DisposableRules canEdit={canEdit} />
          <DisposalTab canEdit={canEdit} />
        </>
      )}
      {tab === "reports" && <ReportsTab />}
    </Page>
  );
}
