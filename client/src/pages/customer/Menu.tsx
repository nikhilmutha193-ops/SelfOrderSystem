import axios from "axios";
import { useQuery } from "@tanstack/react-query";
import { Flame, Menu as MenuIcon, ScanLine, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import DishDialog, { type DishAddPayload } from "../../components/DishDialog";
import { EditDetailsDialog } from "../../components/EditDetailsDialog";
import { GuestDetailsDialog, type GuestDetails } from "../../components/GuestDetailsDialog";
import { BestsellerTag, FoodTypeIcon, RatingChip } from "../../components/FoodBadges";
import { PairingRow, PopularStrip } from "../../components/MenuSuggestions";
import { FeedbackPanel, ReviewDialog, StarPicker } from "../../components/ReviewFab";
import ChatFab from "../../features/chat/components/ChatFab";
import QuickRequests from "../../features/chat/components/QuickRequests";
import { useSendChatMessage } from "../../features/chat/queries";
import { ordersApi } from "../../features/orders/api";
import { useAddOrderItems, useMyOrders, useOrder } from "../../features/orders/queries";
import { LANGS, loadLang, saveLang, tr, ui, type Lang } from "../../lib/i18n";
import { isGuestAlias } from "../../lib/guestName";
import { newId } from "../../lib/id";
import { suggestionsFor } from "../../lib/recommendations";
import { SERVE_WHEN_LABEL, type CartLine, type MenuCategory, type MenuFoodItem, type MenuRecommendations } from "../../lib/types";
import { useDineInPayment } from "../../lib/useDineInPayment";
import { useGuestAccess } from "../../lib/useGuestAccess";
import { TokenTrackDialog, useTokenTrackAllowed } from "../../components/TokenTrackDialog";
import { ServedReleasePrompt } from "../../components/ServedReleasePrompt";
import { useServiceFlow } from "../../lib/useServiceFlow";
import { useTableSession } from "../../lib/useTableSession";
import { api, clearStoredToken, extractErrorMessage, setActiveAuth, storeToken } from "../../shared/api/client";
import { POLL } from "../../shared/api/queryClient";
import { Button, ErrorText, Input, Select, Textarea } from "../../shared/ui/ui";

type SortOption = "recommended" | "priceLowHigh" | "priceHighLow" | "nameAsc" | "bestsellerFirst";

function LeaveIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

function UserIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M20 21a8 8 0 1 0-16 0" />
      <circle cx="12" cy="7.5" r="4.5" />
    </svg>
  );
}

function StarOutlineIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M12 2.5l2.9 6.6 7.1.6-5.4 4.7 1.7 7-6.3-3.8-6.3 3.8 1.7-7-5.4-4.7 7.1-.6z" />
    </svg>
  );
}

function sortItems(sortBy: SortOption, items: MenuFoodItem[]): MenuFoodItem[] {
  const copy = [...items];
  switch (sortBy) {
    case "priceLowHigh":
      return copy.sort((a, b) => a.price - b.price);
    case "priceHighLow":
      return copy.sort((a, b) => b.price - a.price);
    case "nameAsc":
      return copy.sort((a, b) => a.name.localeCompare(b.name));
    case "bestsellerFirst":
      return copy.sort((a, b) => Number(!!b.isBestseller) - Number(!!a.isBestseller));
    default:
      return copy;
  }
}

const ACTIVE_ITEM_STATUSES = new Set(["pending", "preparing", "ready"]);

const SORT_LABELS: Record<SortOption, string> = {
  recommended: "Recommended",
  bestsellerFirst: "Bestsellers first",
  priceLowHigh: "Price: Low to High",
  priceHighLow: "Price: High to Low",
  nameAsc: "Name: A to Z",
};

export default function Menu() {
  const { orderId, tableId, via } = useTableSession();
  const access = useGuestAccess();
  const addOrderItems = useAddOrderItems();
  const orderQuery = useOrder(orderId, POLL.guestInvoice);
  // The cafe flow is pay-first too (the public setting only holds the dine-in choice).
  const dineInPayment = useDineInPayment();
  const serviceFlow = useServiceFlow();
  const payFirst = dineInPayment === "upfront" || serviceFlow === "cafe";
  // Paying when ordering: once an order is paid, the guest's next order is a new one.
  const paidOrder = payFirst && orderQuery.data?.order.status === "closed" ? orderQuery.data.order : null;
  const billReady = !!orderQuery.data && orderQuery.data.order.status !== "open" && !paidOrder;
  const navigate = useNavigate();
  const [menu, setMenu] = useState<MenuCategory[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  // A cart line the guest is changing (spice, Jain, notes, add-ons...) before placing the order.
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [showCart, setShowCart] = useState(false);
  const [detailFood, setDetailFood] = useState<MenuFoodItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [trackOpen, setTrackOpen] = useState(false);
  // Only for a table that has no order yet; once an order exists, "My order" already shows it.
  // The table code is known from the sign-in, so it shows before the first order exists.
  const ownTable = useQuery({
    queryKey: ["guest", "table", tableId ?? ""],
    queryFn: () =>
      api.get<{ code: string | null; showNotifyStaff?: boolean }>("/tables/session").then((res) => res.data),
    enabled: !!tableId,
    staleTime: 60_000,
  });
  const myOrders = useMyOrders(!!orderId && via !== "token", POLL.guestInvoice).data;
  const tableCode = orderQuery.data?.tableCode ?? ownTable.data?.code ?? null;
  // Every round of this table session has its own token, so show them all.
  const tokenNumbers = [
    ...new Set([
      ...(orderQuery.data?.items ?? [])
        .filter((i) => i.status !== "cancelled" && i.tokenNumber != null)
        .map((i) => i.tokenNumber as number),
      ...(orderId ? (myOrders ?? []) : []).filter((o) => o.status !== "cancelled").flatMap((o) => o.tokens),
    ]),
  ].sort((a, b) => a - b);
  const tokenText = tokenNumbers.length ? `${tokenNumbers.length > 1 ? "Tokens" : "Token"} ${tokenNumbers.join(", ")}` : "";
  const canTrackToken = useTokenTrackAllowed() && via !== "token" && !orderId;
  const [guestOpen, setGuestOpen] = useState(false);
  const [pendingRequest, setPendingRequest] = useState<string | null>(null);
  const sendChat = useSendChatMessage();
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  // Once a dish is ordered the table can't be left from here (see releaseOwnTableSession on the server).
  const orderPlaced =
    (myOrders ?? []).some((o) => o.status !== "cancelled" && o.itemCount > 0 && !(o.status === "closed" && o.served)) ||
    (orderQuery.data?.items ?? []).some((i) => i.status !== "cancelled" && orderQuery.data?.order.status !== "closed");
  const [activeItemCount, setActiveItemCount] = useState<number | null>(null);
  const [leavingTable, setLeavingTable] = useState(false);
  const leavingRef = useRef(false);
  const [leaveRating, setLeaveRating] = useState(0);
  const [leaveComment, setLeaveComment] = useState("");
  const [leaveCustomerName, setLeaveCustomerName] = useState("");

  const [lang, setLang] = useState<Lang>(loadLang);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("recommended");
  const [bestsellerOnly, setBestsellerOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);

  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const navRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tableId && !orderId) {
      navigate("/order", { replace: true });
      return;
    }
    api
      .get<MenuCategory[]>("/menu")
      .then((res) => {
        setMenu(res.data);
        if (res.data.length > 0) setActiveCategoryId(res.data[0]._id);
      })
      .catch((err) => setError(extractErrorMessage(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId, orderId]);

  const recsQuery = useQuery({
    queryKey: ["menu", "recommendations"],
    queryFn: () => api.get<MenuRecommendations>("/menu/recommendations").then((r) => r.data),
    enabled: !!tableId || !!orderId,
    staleTime: 5 * 60 * 1000,
  });
  const recs = recsQuery.data;
  const foodById = useMemo(() => {
    const map = new Map<string, MenuFoodItem>();
    for (const c of menu) for (const sub of c.subcategories) for (const food of sub.foodItems) map.set(food._id, food);
    return map;
  }, [menu]);
  const popularFoods = useMemo(
    () => (recs?.popular ?? []).map((id) => foodById.get(id)).filter((f): f is MenuFoodItem => Boolean(f)),
    [recs, foodById],
  );
  const popularRank = useMemo(() => new Map(popularFoods.slice(0, 3).map((f, i) => [f._id, i + 1])), [popularFoods]);
  const pairingFoods = useMemo(
    () =>
      suggestionsFor(
        recs,
        cart.map((l) => l.foodItemId),
      )
        .map((id) => foodById.get(id))
        .filter((f): f is MenuFoodItem => Boolean(f)),
    [recs, cart, foodById],
  );

  const cartTotal = useMemo(() => cart.reduce((sum, l) => sum + l.price * l.quantity, 0), [cart]);
  const cartCount = useMemo(() => cart.reduce((sum, l) => sum + l.quantity, 0), [cart]);

  // The "plain" line for a dish: no modifiers and no note. Customized picks live on their own lines.
  const isPlain = (l: CartLine) => (!l.modifiers || l.modifiers.length === 0) && !l.note && !l.isJain && !l.isPacked && !l.serveWhen;

  // Cart lines keep the English name; show them in the guest's language when the dish has a translation.
  function lineName(line: CartLine) {
    const food = foodById.get(line.foodItemId);
    return food ? tr(food, lang, "name") : line.name;
  }

  function getCartQty(foodItemId: string) {
    return cart.find((l) => l.foodItemId === foodItemId && isPlain(l))?.quantity ?? 0;
  }

  function incrementCart(food: MenuFoodItem) {
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.foodItemId === food._id && isPlain(l));
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          lineId: newId(),
          foodItemId: food._id,
          name: food.name,
          price: food.price,
          quantity: 1,
        },
      ];
    });
  }

  function decrementCart(foodItemId: string) {
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.foodItemId === foodItemId && isPlain(l));
      if (idx < 0) return prev;
      if (prev[idx].quantity <= 1) return prev.filter((_, i) => i !== idx);
      const next = [...prev];
      next[idx] = { ...next[idx], quantity: next[idx].quantity - 1 };
      return next;
    });
  }

  function addCustomized(food: MenuFoodItem, payload: DishAddPayload) {
    const unitPrice = food.price + payload.modifiers.reduce((s, m) => s + m.priceDelta, 0);
    setCart((prev) => [
      ...prev,
      {
        lineId: newId(),
        foodItemId: food._id,
        name: food.name,
        price: unitPrice,
        quantity: payload.quantity,
        modifiers: payload.modifiers,
        note: payload.note || undefined,
        isJain: payload.isJain || undefined,
        serveWhen: payload.serveWhen || undefined,
        isPacked: payload.isPacked || undefined,
      },
    ]);
  }

  function quickAddOrOpen(food: MenuFoodItem) {
    if (!access.placeOrder) return;
    if ((food.modifierGroups?.length ?? 0) > 0 || food.askServeTiming) setDetailFood(food);
    else incrementCart(food);
  }

  const editingLine = cart.find((l) => l.lineId === editingLineId) ?? null;
  const editingFood = editingLine ? (foodById.get(editingLine.foodItemId) ?? null) : null;
  const editingInitial = useMemo(
    () =>
      editingLine
        ? {
            quantity: editingLine.quantity,
            note: editingLine.note ?? "",
            modifiers: editingLine.modifiers ?? [],
            isJain: !!editingLine.isJain,
            serveWhen: editingLine.serveWhen ?? null,
            isPacked: !!editingLine.isPacked,
          }
        : undefined,
    // Only the line being edited matters; cart changes elsewhere must not reset the dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editingLineId],
  );

  function updateLine(food: MenuFoodItem, payload: DishAddPayload) {
    const unitPrice = food.price + payload.modifiers.reduce((s, m) => s + m.priceDelta, 0);
    setCart((prev) =>
      prev.map((l) =>
        l.lineId === editingLineId
          ? {
              ...l,
              price: unitPrice,
              quantity: payload.quantity,
              modifiers: payload.modifiers,
              note: payload.note || undefined,
              isJain: payload.isJain || undefined,
              serveWhen: payload.serveWhen || undefined,
              isPacked: payload.isPacked || undefined,
            }
          : l,
      ),
    );
  }

  function removeLine(idx: number) {
    setCart((prev) => prev.filter((_, i) => i !== idx));
  }

  async function submitItems(targetOrderId: string) {
    await addOrderItems.mutateAsync({
      orderId: targetOrderId,
      items: cart.map((l) => ({
        foodItemId: l.foodItemId,
        quantity: l.quantity,
        note: l.note,
        isJain: l.isJain || undefined,
        serveWhen: l.serveWhen || undefined,
        isPacked: l.isPacked || undefined,
        modifiers: l.modifiers?.map((m) => ({
          groupName: m.groupName,
          label: m.label,
        })),
      })),
    });
    setCart([]);
    setReviewOpen(false);
    navigate("/order/invoice");
  }

  async function placeOrder() {
    if (cart.length === 0) return;
    if (paidOrder) {
      setConfirming(true);
      setError(null);
      try {
        await startOrderAndPlace({
          customerName: paidOrder.customerName || "Guest",
          members: paidOrder.members || 1,
          customerPhone: paidOrder.customerPhone || undefined,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : extractErrorMessage(err));
      } finally {
        setConfirming(false);
      }
      return;
    }
    // The order is only created once the guest has given the required details.
    if (!orderId) {
      const needsDetails = Object.values(access.required).some(Boolean);
      if (needsDetails) {
        setReviewOpen(false);
        setGuestOpen(true);
        return;
      }
      setConfirming(true);
      setError(null);
      try {
        await startOrderAndPlace({ customerName: "Guest", members: 1 });
      } catch (err) {
        setError(err instanceof Error ? err.message : extractErrorMessage(err));
      } finally {
        setConfirming(false);
      }
      return;
    }
    setConfirming(true);
    setError(null);
    try {
      await submitItems(orderId);
    } catch (err) {
      setError(extractErrorMessage(err));
      orderQuery.refetch();
    } finally {
      setConfirming(false);
    }
  }

  async function startOrderAndPlace(details: GuestDetails, request: string | null = pendingRequest) {
    try {
      const started = await ordersApi.startDineIn(details);
      storeToken("table", started.token);
      setActiveAuth({ role: "table", token: started.token });
      if (request) {
        await sendChat.mutateAsync({ orderId: started.order._id, message: request });
        setPendingRequest(null);
      } else {
        await submitItems(started.order._id);
      }
      setGuestOpen(false);
    } catch (err) {
      throw new Error(extractErrorMessage(err));
    }
  }

  // A quick request ("call waiter", ...) before the first order: chat needs an order, so one is started
  // for the table without asking for personal details (those are only asked when placing an order).
  async function requestWithoutOrder(message: string) {
    setPendingRequest(message);
    try {
      await startOrderAndPlace({ customerName: "Guest", members: 1 }, message);
    } catch (err) {
      setError(err instanceof Error ? err.message : extractErrorMessage(err));
    } finally {
      setPendingRequest(null);
    }
  }

  async function openLeaveConfirm() {
    setLeaveConfirmOpen(true);
    setActiveItemCount(null);
    setLeaveRating(0);
    setLeaveComment("");
    if (!orderId) return;
    try {
      const detail = await ordersApi.get(orderId);
      const active = detail.items.filter((it) => ACTIVE_ITEM_STATUSES.has(it.status)).length;
      setActiveItemCount(active);
      setLeaveCustomerName(detail.order.customerName || "");
    } catch {
      // Non-critical - the dialog still works without the extra warning if this fails.
    }
  }

  async function leaveTable() {
    if (leavingRef.current) return; // guards a double-tap from firing the release twice
    leavingRef.current = true;
    setLeavingTable(true);
    if (leaveRating > 0) {
      try {
        await api.post("/reviews", {
          customerName: leaveCustomerName || "Guest",
          rating: leaveRating,
          comment: leaveComment,
        });
      } catch {
        // Non-critical - a failed review submission shouldn't block leaving the table.
      }
    }
    if (tableId) {
      try {
        await api.patch("/tables/session/release");
      } catch (err) {
        // The table is refused (an order was placed meanwhile): stay signed in rather than abandon it.
        if (axios.isAxiosError(err) && err.response?.status === 409) {
          setError(extractErrorMessage(err));
          setLeaveConfirmOpen(false);
          setLeavingTable(false);
          leavingRef.current = false;
          return;
        }
      }
    }
    clearStoredToken("table");
    setActiveAuth(null);
    try {
      localStorage.removeItem("selforder_table_code");
    } catch {}
    navigate("/order", { replace: true });
  }

  const isFiltering = search.trim().length > 0 || bestsellerOnly || vegOnly || sortBy !== "recommended";

  const filteredMenu = useMemo(() => {
    const query = search.trim().toLowerCase();

    return menu
      .map((category) => ({
        ...category,
        subcategories: category.subcategories
          .map((sub) => ({
            ...sub,
            foodItems: sortItems(
              sortBy,
              sub.foodItems.filter((food) => {
                if (bestsellerOnly && !food.isBestseller) return false;
                if (vegOnly && (food.foodType ?? "veg") !== "veg") return false;
                if (query) {
                  const hay =
                    `${food.name} ${food.description ?? ""} ${tr(food, lang, "name")} ${tr(food, lang, "description")}`.toLowerCase();
                  if (!hay.includes(query)) return false;
                }
                return true;
              }),
            ),
          }))
          .filter((sub) => sub.foodItems.length > 0),
      }))
      .filter((category) => category.subcategories.length > 0);
  }, [menu, search, sortBy, bestsellerOnly, vegOnly, lang]);

  const flatResults = useMemo(
    () =>
      sortItems(
        sortBy,
        filteredMenu.flatMap((c) => c.subcategories.flatMap((sub) => sub.foodItems)),
      ),
    [filteredMenu, sortBy],
  );

  useEffect(() => {
    if (isFiltering) return;
    const sections = Object.entries(sectionRefs.current).filter(([, el]) => el);
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = visible[0].target.getAttribute("data-category-id");
          if (id) setActiveCategoryId(id);
        }
      },
      { rootMargin: "-120px 0px -70% 0px", threshold: 0 },
    );
    sections.forEach(([, el]) => el && observer.observe(el));
    return () => observer.disconnect();
  }, [filteredMenu, isFiltering]);

  function scrollToCategory(categoryId: string) {
    setActiveCategoryId(categoryId);
    sectionRefs.current[categoryId]?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  function clearFilters() {
    setSearch("");
    setSortBy("recommended");
    setBestsellerOnly(false);
    setVegOnly(false);
  }

  return (
    <div className="mx-auto max-w-3xl pb-32">
      <TokenTrackDialog forceOpen={trackOpen} onForceClose={() => setTrackOpen(false)} />
      <ServedReleasePrompt />
      {billReady && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          <span>
            Your bill
            {orderQuery.data?.order.invoiceNumber ? ` ${orderQuery.data.order.invoiceNumber}` : ""} is ready, so
            ordering is closed. Ask staff if you'd like to add something.
          </span>
          <Button className="rounded-xl" onClick={() => navigate("/order/invoice")}>
            View bill
          </Button>
        </div>
      )}
      <div className="border-b border-slate-200/80 bg-white">
        <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {access.showMenu ? ui(lang, "menu") : "Feedback"}
            </h1>
            <p className="text-xs text-slate-500">
              {access.showMenu ? ui(lang, "tapDish") : "Tell us how we are doing"}
            </p>
            {(tableCode || tokenText) && (
              <p className="mt-1 flex flex-wrap gap-1.5 text-xs font-semibold">
                {tableCode && (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">Table {tableCode}</span>
                )}
                {tokenText && (
                  <span className="rounded-md bg-orange-50 px-2 py-0.5 text-orange-800">{tokenText}</span>
                )}
              </p>
            )}
          </div>
          <div className="relative flex items-center gap-2">
            {canTrackToken && (
              <Button variant="secondary" className="rounded-xl" aria-label="Track by token" onClick={() => setTrackOpen(true)}>
                <ScanLine className="h-4 w-4" aria-hidden="true" /> <span className="hidden min-[430px]:inline">Track by token</span>
              </Button>
            )}
            {access.showMenu && (
              <Button variant="secondary" className="rounded-xl" onClick={() => navigate("/order/invoice")}>
                {ui(lang, "myOrder")}
              </Button>
            )}
            <button
              type="button"
              onClick={() => setOptionsOpen((v) => !v)}
              aria-label="More options"
              aria-expanded={optionsOpen}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-600 hover:bg-slate-50"
            >
              <MenuIcon className="h-[18px] w-[18px]" />
            </button>
            {optionsOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setOptionsOpen(false)} aria-hidden="true" />
                <div
                  role="menu"
                  className="absolute right-0 top-11 z-40 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
                >
                  {access.showMenu && (
                    <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm text-slate-700">
                      Language
                      <select
                        value={lang}
                        onChange={(e) => {
                          const l = e.target.value as Lang;
                          setLang(l);
                          saveLang(l);
                        }}
                        aria-label="Menu language"
                        className="min-h-[36px] rounded-lg border border-slate-300 px-2 text-sm"
                      >
                        {LANGS.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {orderId && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOptionsOpen(false);
                        setDetailsOpen(true);
                      }}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <UserIcon className="h-[18px] w-[18px]" />{" "}
                      {isGuestAlias(orderQuery.data?.order.customerName) ? "Add your name and details" : "Add your details"}
                    </button>
                  )}
                  {access.showRateUs && access.showFeedback && access.showMenu && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOptionsOpen(false);
                        setFeedbackOpen(true);
                      }}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50"
                    >
                      <StarOutlineIcon className="h-[18px] w-[18px]" /> Rate us
                    </button>
                  )}
                  {orderPlaced ? (
                    <p className="px-3 py-2.5 text-xs text-slate-500">
                      Your table stays with you once an order is placed. Use Checkout on your order page when you are
                      done, or ask the staff.
                    </p>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOptionsOpen(false);
                        openLeaveConfirm();
                      }}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-red-600 hover:bg-red-50"
                    >
                      <LeaveIcon className="h-[18px] w-[18px]" /> Leave table
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {access.showMenu && (
        <div className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur">
          <div className="relative px-4 pt-3">
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="pointer-events-none absolute left-7 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              style={{ marginTop: "0.375rem" }}
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
            </svg>
            <Input
              className="!pl-9 rounded-xl"
              placeholder={ui(lang, "search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-6 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-600"
                style={{ marginTop: "0.375rem" }}
              >
                ✕
              </button>
            )}
          </div>

          {!isFiltering && menu.length > 0 && (
            <div ref={navRef} className="mt-3 flex gap-2 overflow-x-auto px-4 pb-1">
              {menu.map((category) => (
                <button
                  key={category._id}
                  onClick={() => scrollToCategory(category._id)}
                  className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                    activeCategoryId === category._id
                      ? "bg-orange-600 text-white shadow-sm"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tr(category, lang, "name")}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 overflow-x-auto px-4 py-2">
            <button
              onClick={() => setVegOnly((v) => !v)}
              aria-pressed={vegOnly}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                vegOnly
                  ? "border-green-600 bg-green-50 text-green-700"
                  : "border-slate-300 text-slate-600 hover:bg-slate-50"
              }`}
            >
              <FoodTypeIcon type="veg" size={12} /> {ui(lang, "veg")}
            </button>
            <button
              onClick={() => setBestsellerOnly((v) => !v)}
              aria-pressed={bestsellerOnly}
              className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-xl border px-3 text-sm font-semibold transition-colors ${
                bestsellerOnly
                  ? "border-amber-500 bg-amber-50 text-amber-700"
                  : "border-slate-300 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {ui(lang, "bestsellers")}
            </button>
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="!w-auto min-h-[36px] shrink-0 rounded-xl !py-1 text-sm"
            >
              {(Object.keys(SORT_LABELS) as SortOption[]).map((opt) => (
                <option key={opt} value={opt}>
                  {ui(lang, "sort")}: {ui(lang, opt)}
                </option>
              ))}
            </Select>
            {isFiltering && (
              <button onClick={clearFilters} className="shrink-0 px-1 text-sm font-semibold text-orange-700 underline">
                {ui(lang, "clear")}
              </button>
            )}
          </div>
        </div>
      )}

      {ownTable.data?.showNotifyStaff !== false && <QuickRequests onNeedOrder={requestWithoutOrder} />}

      {!isFiltering && access.showMenu && access.placeOrder && (
        <PopularStrip
          foods={popularFoods}
          lang={lang}
          cartQty={(id) => cart.filter((l) => l.foodItemId === id).reduce((n, l) => n + l.quantity, 0)}
          onAdd={quickAddOrOpen}
          onOpen={setDetailFood}
        />
      )}

      <div className="px-4 pt-2">
        <ErrorText>{error}</ErrorText>
      </div>

      {!access.showMenu && (
        <div className="mx-4 mt-4 flex flex-col gap-4">
          <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-600">
            The menu is not available on this device. Please ask the staff for help.
          </p>
          {access.showFeedback && <FeedbackPanel defaultName={orderQuery.data?.order.customerName ?? ""} />}
        </div>
      )}

      <div className={`flex flex-col gap-6 px-4 pt-2 ${access.showMenu ? "" : "hidden"}`}>
        {isFiltering ? (
          <div>
            <p className="mb-2 text-sm text-slate-500">
              {flatResults.length} dish{flatResults.length === 1 ? "" : "es"}
              {sortBy !== "recommended" && ` · sorted by ${SORT_LABELS[sortBy].toLowerCase()}`}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {flatResults.map((food) => (
                <FoodCard
                  canOrder={access.placeOrder}
                  key={food._id}
                  food={food}
                  lang={lang}
                  cartQty={getCartQty(food._id)}
                  onAdd={quickAddOrOpen}
                  onDecrement={decrementCart}
                  onOpen={setDetailFood}
                  popularRank={popularRank.get(food._id)}
                />
              ))}
            </div>
          </div>
        ) : (
          filteredMenu.map((category) => (
            <div
              key={category._id}
              data-category-id={category._id}
              ref={(el) => {
                sectionRefs.current[category._id] = el;
              }}
              className="scroll-mt-44"
            >
              <h2 className="mb-3 text-xl font-bold tracking-tight text-slate-900">{tr(category, lang, "name")}</h2>
              {category.subcategories.map((sub) => (
                <div key={sub._id} className="mb-4">
                  <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                    {tr(sub, lang, "name")}
                    <span className="h-px flex-1 bg-slate-200" />
                    <span className="font-semibold normal-case tracking-normal">{sub.foodItems.length}</span>
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {sub.foodItems.map((food) => (
                      <FoodCard
                        canOrder={access.placeOrder}
                        key={food._id}
                        food={food}
                        lang={lang}
                        cartQty={getCartQty(food._id)}
                        onAdd={quickAddOrOpen}
                        onDecrement={decrementCart}
                        onOpen={setDetailFood}
                        popularRank={popularRank.get(food._id)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
        {menu.length === 0 && !error && (
          <div className="grid gap-3 sm:grid-cols-2" aria-label="Loading menu">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="flex animate-pulse items-center gap-3 rounded-xl border border-slate-200 bg-white p-3"
              >
                <div className="h-20 w-20 shrink-0 rounded-xl bg-slate-100" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-16 rounded bg-slate-100" />
                  <div className="h-4 w-2/3 rounded bg-slate-100" />
                  <div className="h-3 w-12 rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        )}
        {menu.length > 0 && filteredMenu.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-4xl" aria-hidden>
              🍽️
            </p>
            <p className="mt-2 text-sm font-medium text-slate-600">No dishes match your search or filters.</p>
            <button onClick={clearFilters} className="mt-2 text-sm font-semibold text-orange-700 underline">
              Clear filters
            </button>
          </div>
        )}
      </div>

      <DishDialog
        allowPack
        food={detailFood}
        lang={lang}
        canOrder={access.placeOrder}
        onAdd={addCustomized}
        onClose={() => setDetailFood(null)}
      />

      <DishDialog
        allowPack
        food={editingFood}
        initial={editingInitial}
        submitLabel="Update"
        lang={lang}
        canOrder={access.placeOrder}
        onAdd={updateLine}
        onClose={() => setEditingLineId(null)}
      />

      <GuestDetailsDialog
        open={guestOpen}
        required={access.required}
        onClose={() => {
          setGuestOpen(false);
          setPendingRequest(null);
        }}
        onSubmit={startOrderAndPlace}
      />

      <ReviewDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />

      {orderId && (
        <EditDetailsDialog
          open={detailsOpen}
          onClose={() => setDetailsOpen(false)}
          orderId={orderId}
          defaultName={orderQuery.data?.order.customerName ?? ""}
          defaultPhone={(orderQuery.data?.order.customerPhone ?? "").replace(/\D/g, "").slice(-10)}
          defaultBirthday={orderQuery.data?.order.customerBirthday ?? ""}
          defaultMarketingConsent={orderQuery.data?.order.customerMarketingConsent ?? false}
        />
      )}

      {leaveConfirmOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Leave table"
          >
            <h2 className="text-base font-bold text-slate-800">Leave this table?</h2>

            {activeItemCount !== null && activeItemCount > 0 && (
              <p className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <span aria-hidden>⚠️</span>
                <span>
                  Active order in progress - {activeItemCount} item
                  {activeItemCount === 1 ? "" : "s"} still on the way from the kitchen. Anything not yet sent will be
                  cancelled; anything already being prepared stays with staff to serve.
                </span>
              </p>
            )}

            <p className="mt-1.5 text-sm text-slate-500">
              This frees the table for other guests - you can sign back in from this table's QR code or code anytime.
            </p>

            {access.showFeedback && (
              <div className="mt-3 rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-700">Rate your visit</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Optional - tap a star to leave a quick review as you go.
                </p>
                <div className="mt-2">
                  <StarPicker value={leaveRating} onChange={setLeaveRating} />
                </div>
                {leaveRating > 0 && (
                  <Textarea
                    className="mt-2"
                    rows={2}
                    value={leaveComment}
                    onChange={(e) => setLeaveComment(e.target.value)}
                    placeholder="Anything you'd like to add? (optional)"
                  />
                )}
              </div>
            )}

            <div className="mt-4 flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={() => setLeaveConfirmOpen(false)}
                disabled={leavingTable}
              >
                Cancel
              </Button>
              <Button variant="danger" className="flex-1" onClick={leaveTable} disabled={leavingTable}>
                {leavingTable ? "Leaving…" : "Leave table"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {cartCount === 0 && <ChatFab />}

      {cartCount > 0 && !billReady && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur shadow-[0_-4px_20px_rgba(0,0,0,0.08)]">
          <div className="mx-auto max-w-3xl px-4 py-3">
            {showCart && (
              <div className="mb-3 flex max-h-56 flex-col gap-2 overflow-y-auto rounded-xl bg-slate-50 p-2">
                {cart.map((line, idx) => (
                  <div key={line.lineId} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 flex-1 text-slate-700">
                      <span className="truncate">
                        {lineName(line)} <span className="text-slate-400">x {line.quantity}</span>
                      </span>
                      {(line.modifiers?.length || line.note || line.isJain || line.isPacked || line.serveWhen) && (
                        <span className="block truncate text-xs text-slate-400">
                          {[line.isJain ? "Jain" : "", line.isPacked ? "Pack" : "", line.serveWhen ? SERVE_WHEN_LABEL[line.serveWhen] : "", ...(line.modifiers?.map((m) => m.label) ?? []), line.note]
                            .filter(Boolean)
                            .join(", ")}
                        </span>
                      )}
                    </span>
                    <span className="font-semibold tabular-nums text-slate-800">
                      ₹{(line.price * line.quantity).toFixed(2)}
                    </span>
                    {foodById.has(line.foodItemId) && (
                      <button
                        className="shrink-0 px-1 text-xs font-semibold text-orange-700"
                        aria-label={`Customize ${lineName(line)}`}
                        onClick={() => setEditingLineId(line.lineId)}
                      >
                        Edit
                      </button>
                    )}
                    <button
                      className="flex h-9 w-9 items-center justify-center text-red-600"
                      aria-label={`Remove ${lineName(line)}`}
                      onClick={() => removeLine(idx)}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            {showCart && pairingFoods.length > 0 && (
              <div className="mb-3">
                <PairingRow foods={pairingFoods} lang={lang} onAdd={quickAddOrOpen} onCustomize={setDetailFood} />
              </div>
            )}
            <div className="flex items-center gap-3">
              <button
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                onClick={() => setShowCart((v) => !v)}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-600 text-sm font-bold text-white">
                  {cartCount}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold tabular-nums text-slate-900">₹{cartTotal.toFixed(2)}</span>
                  <span className="block text-xs font-medium text-orange-700 underline">
                    {showCart ? ui(lang, "hideItems") : ui(lang, "viewItems")}
                  </span>
                </span>
              </button>
              <Button className="shrink-0 rounded-xl px-6" onClick={() => setReviewOpen(true)} disabled={confirming}>
                Place order
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden while a dish is being edited, so the two popups never sit on top of each other. */}
      {reviewOpen && !editingLineId && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        >
          <div
            className="flex w-full max-w-md flex-col rounded-2xl bg-white p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-800">{ui(lang, "confirmOrder")}</h2>
              <button
                type="button"
                className="text-slate-400 hover:text-slate-600"
                onClick={() => setReviewOpen(false)}
                disabled={confirming}
                aria-label="Close"
              >
                ✕
              </button>
            </div>
            <p className="mb-3 text-xs text-slate-500">{ui(lang, "checkBelow")}</p>

            <div className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-xl bg-slate-50 p-2">
              {cart.map((line, idx) => (
                <div
                  key={line.lineId}
                  className="flex items-center justify-between gap-2 rounded-lg bg-white px-2 py-2 text-sm shadow-sm"
                >
                  <span className="min-w-0 flex-1 text-slate-700">
                    <span className="block truncate font-medium">
                      {lineName(line)} <span className="font-normal text-slate-400">x {line.quantity}</span>
                    </span>
                    {(line.modifiers?.length || line.note || line.isJain || line.isPacked || line.serveWhen) && (
                      <span className="block truncate text-xs text-slate-400">
                        {[line.isJain ? "Jain" : "", line.isPacked ? "Pack" : "", line.serveWhen ? SERVE_WHEN_LABEL[line.serveWhen] : "", ...(line.modifiers?.map((m) => m.label) ?? []), line.note]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-slate-800">
                    ₹{(line.price * line.quantity).toFixed(2)}
                  </span>
                  {foodById.has(line.foodItemId) && (
                    <button
                      className="shrink-0 px-1 text-xs font-semibold text-orange-700 disabled:opacity-50"
                      aria-label={`Customize ${lineName(line)}`}
                      onClick={() => setEditingLineId(line.lineId)}
                      disabled={confirming}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    className="flex h-8 w-8 shrink-0 items-center justify-center text-red-600"
                    aria-label={`Remove ${lineName(line)}`}
                    onClick={() => removeLine(idx)}
                    disabled={confirming}
                  >
                    ✕
                  </button>
                </div>
              ))}
              {cart.length === 0 && <p className="py-6 text-center text-sm text-slate-400">{ui(lang, "cartEmpty")}</p>}
            </div>

            {pairingFoods.length > 0 && (
              <div className="mt-3">
                <PairingRow
                  foods={pairingFoods}
                  lang={lang}
                  onAdd={quickAddOrOpen}
                  onCustomize={setDetailFood}
                  title="Add something to go with it?"
                />
              </div>
            )}

            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-sm font-bold text-slate-900">
              <span>{ui(lang, "total")}</span>
              <span className="tabular-nums">₹{cartTotal.toFixed(2)}</span>
            </div>

            <ErrorText>{error}</ErrorText>

            {payFirst && <p className="mt-2 text-xs text-slate-500">{ui(lang, "payFirstNote")}</p>}

            <div className="mt-3 flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setReviewOpen(false)} disabled={confirming}>
                {ui(lang, "addMore")}
              </Button>
              <Button className="flex-1" onClick={placeOrder} disabled={confirming || cart.length === 0}>
                {confirming ? ui(lang, "placing") : ui(lang, "confirmPlace")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FoodCard({
  food,
  lang,
  cartQty,
  onAdd,
  onDecrement,
  onOpen,
  popularRank,
  canOrder = true,
}: {
  canOrder?: boolean;
  food: MenuFoodItem;
  lang: Lang;
  cartQty: number;
  onAdd: (food: MenuFoodItem) => void;
  onDecrement: (foodItemId: string) => void;
  onOpen: (food: MenuFoodItem) => void;
  popularRank?: number;
}) {
  const qty = cartQty;
  const name = tr(food, lang, "name");
  const description = tr(food, lang, "description");
  const hasOptions = (food.modifierGroups?.length ?? 0) > 0;
  const displayRating = food.guestRating ?? food.rating;

  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition-shadow hover:shadow-md">
      <button type="button" onClick={() => onOpen(food)} aria-label={`View ${name}`} className="shrink-0">
        {food.imageUrl ? (
          <img src={food.imageUrl} alt={name} loading="lazy" className="h-20 w-20 rounded-xl object-cover shadow-sm" />
        ) : (
          <div className="flex h-20 w-20 items-center justify-center rounded-xl bg-gradient-to-br from-orange-100 to-amber-50 text-2xl font-bold text-orange-400">
            {name.charAt(0).toUpperCase()}
          </div>
        )}
      </button>

      <button type="button" onClick={() => onOpen(food)} className="min-w-0 flex-1 text-left">
        <div className="flex flex-wrap items-center gap-1.5">
          <FoodTypeIcon type={food.foodType} />
          <RatingChip rating={displayRating} />
          {food.reviewCount ? <span className="text-[10px] text-slate-400">({food.reviewCount})</span> : null}
          {food.isBestseller && <BestsellerTag emoji={food.bestsellerEmoji} />}
          {popularRank && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">
              <Flame size={11} aria-hidden="true" />
              Most ordered
            </span>
          )}
        </div>

        <p className="mt-1 text-[15px] font-semibold leading-snug text-slate-900">{name}</p>
        <p className="mt-0.5 text-sm font-bold text-slate-800">₹{food.price.toFixed(2)}</p>

        {(food.components ?? []).length > 0 && (
          <p className="mt-1 text-xs font-medium text-orange-700">
            Combo: {food.components!.map((p) => (p.quantity > 1 ? `${p.quantity}× ${p.name}` : p.name)).join(" + ")}
          </p>
        )}
        {description && (
          <p
            className={`mt-1 text-xs leading-relaxed text-slate-500 ${canOrder ? "line-clamp-2" : "whitespace-pre-line"}`}
          >
            {description}
          </p>
        )}
        <span className="mt-1 inline-block text-[11px] font-semibold text-orange-600">{ui(lang, "moreDetails")}</span>
      </button>

      <div className={`flex w-24 shrink-0 flex-col gap-1 ${canOrder ? "" : "hidden"}`}>
        {qty === 0 || hasOptions ? (
          <button
            onClick={() => onAdd(food)}
            className="flex h-11 w-full flex-col items-center justify-center rounded-xl border border-orange-600 bg-white text-sm font-bold tracking-wide text-orange-600 shadow-sm hover:bg-orange-50"
          >
            {ui(lang, "add")}
            {hasOptions && <span className="text-[9px] font-medium normal-case">{ui(lang, "customize")}</span>}
          </button>
        ) : (
          <div className="flex h-11 w-full items-center justify-between rounded-xl bg-orange-600 px-0.5 text-white shadow-sm">
            <button
              onClick={() => onDecrement(food._id)}
              aria-label={`Remove one ${name}`}
              className="flex h-full w-8 items-center justify-center text-xl font-bold leading-none"
            >
              −
            </button>
            <span className="text-base font-bold tabular-nums">{qty}</span>
            <button
              onClick={() => onAdd(food)}
              aria-label={`Add one ${name}`}
              className="flex h-full w-8 items-center justify-center text-xl font-bold leading-none"
            >
              +
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => onOpen(food)}
          aria-label={`Customize ${name}`}
          className="flex min-h-[32px] w-full items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-600"
        >
          <SlidersHorizontal size={13} aria-hidden="true" />
          {ui(lang, "customizeBtn")}
        </button>
      </div>
    </div>
  );
}
