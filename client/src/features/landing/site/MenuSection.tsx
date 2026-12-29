import { useState } from "react";
import { Link } from "react-router-dom";

import { Plate, StarIcon } from "./Art";
import { dishArt, rupees } from "./content";

const TINTS = ["#f7c93e", "#8a4a1d", "#1c5a2b", "#f0a92b"];

export interface MenuDish {
  _id: string;
  name: string;
  price: number;
  description?: string;
  imageUrl?: string;
  /** The owner's mark for a bestseller (Food Items). */
  emoji?: string;
  /** The category, shown on today's specials. */
  group?: string;
}

export interface MenuTab {
  key: string;
  label: string;
  lead: string;
  badge: "best" | "today";
  dishes: MenuDish[];
}

function DishCard({
  dish,
  index,
  badge,
  showPrice,
}: {
  dish: MenuDish;
  index: number;
  badge: MenuTab["badge"];
  showPrice: boolean;
}) {
  const art = dish.imageUrl ? null : dishArt(dish.name);
  return (
    <article className="bk-dish">
      <div className="bk-dish__pic" style={{ background: TINTS[index % TINTS.length] }}>
        {dish.imageUrl ? (
          <img className="bk-dish__img bk-dish__turn" src={dish.imageUrl} alt={dish.name} loading="lazy" />
        ) : art ? (
          <Plate art={art} className="bk-dish__plate bk-dish__turn" />
        ) : (
          <span className="bk-dish__letter" aria-hidden="true">
            {dish.name.charAt(0).toUpperCase()}
          </span>
        )}
      </div>
      <div className="bk-dish__body">
        <h3 className="bk-display">
          {dish.emoji ? `${dish.emoji} ` : ""}
          {dish.name}
        </h3>
        {dish.description && <p className="bk-dish__text">{dish.description}</p>}
        <div className="bk-dish__foot">
          {showPrice && <p className="bk-dish__price">{rupees(dish.price)}</p>}
          {badge === "best" ? (
            <span className="bk-badge bk-badge--red">
              <StarIcon />
              Best seller
            </span>
          ) : (
            <span className="bk-badge bk-badge--green">
              <StarIcon />
              {dish.group || "Today"}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

/** The menu: one tab for the bestsellers and one for today's specials, with the buttons under them. */
export function MenuSection({
  eyebrow,
  title,
  tabs,
  orderButton,
  cardButton,
  showPrices = true,
}: {
  eyebrow: string;
  title: string;
  tabs: MenuTab[];
  orderButton: string | null;
  cardButton: boolean;
  /** Admin → Landing page → Menu highlights → Show prices on the dish cards. */
  showPrices?: boolean;
}) {
  const [pick, setPick] = useState(tabs[0]?.key);
  const tab = tabs.find((t) => t.key === pick) ?? tabs[0];
  if (!tab) return null;
  return (
    <section className="bk-menu" id="menu" aria-labelledby="bk-menu-title">
      <span id="today-special" className="bk-anchor" aria-hidden="true" />
      <div className="bk-wrap">
        <div className="bk-menu__head">
          <div>
            {eyebrow && <p className="bk-eyebrow">{eyebrow}</p>}
            <h2 className="bk-display" id="bk-menu-title">
              {title}
            </h2>
          </div>
          {tabs.length > 1 && (
            <div className="bk-tabs" role="group" aria-label="Menu section">
              {tabs.map((t) => (
                <button key={t.key} type="button" aria-pressed={t.key === tab.key} onClick={() => setPick(t.key)}>
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {tab.lead && <p className="bk-menu__lead">{tab.lead}</p>}
        <div className="bk-menu__grid" key={tab.key}>
          {tab.dishes.map((dish, i) => (
            <DishCard key={dish._id} dish={dish} index={i} badge={tab.badge} showPrice={showPrices} />
          ))}
        </div>
        {(orderButton || cardButton) && (
          <div className="bk-menu__foot">
            {orderButton && (
              <Link className="bk-btn bk-btn--dark" to="/order">
                {orderButton}
              </Link>
            )}
            {cardButton && (
              <Link className={`bk-btn ${orderButton ? "bk-btn--outline" : "bk-btn--dark"}`} to="/menu-card">
                View the menu card
              </Link>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
