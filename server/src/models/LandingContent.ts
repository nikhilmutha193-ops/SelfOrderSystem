import { model, Schema, Types } from "mongoose";

export interface ILandingLink {
  label: string;
  url: string;
}

export interface ILandingContent {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;

  hero: {
    eyebrow: string;
    headline: string;
    subtitle: string;
    showEyebrow: boolean;
    showHeadline: boolean;
    showSubtitle: boolean;
    primaryLabel: string;
    secondaryLabel: string;
    /** The two buttons under the headline: shown or hidden, and where they go ("" = the order page / the menu section). */
    primaryShow: boolean;
    primaryUrl: string;
    secondaryShow: boolean;
    secondaryUrl: string;
    eyebrowColor: string;
    headlineColor: string;
    subtitleColor: string;
    slides: { desktopUrl: string; mobileUrl: string }[];
    textAlignMobile: "" | "left" | "center" | "right";
    textAlignDesktop: "" | "left" | "center" | "right";
    verticalAlignMobile: "" | "top" | "center" | "bottom";
    verticalAlignDesktop: "" | "top" | "center" | "bottom";
  };

  /** The "Book a table" button (shown only while table booking is on): its text and where it shows. */
  bookButton: {
    show: boolean;
    label: string;
    where: "hero" | "menu" | "both";
  };

  serve: {
    enabled: boolean;
    title: string;
    lead: string;
    hint: string;
    /** `hidden` keeps a dish saved but off the website. */
    items: { title: string; text: string; imageUrl: string; hidden: boolean }[];
  };

  menu: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    lead: string;
    ctaLabel: string;
    /** The order button under the dishes, and the "View the menu card" button next to it. */
    showCta: boolean;
    showCardButton: boolean;
    /** The price on each dish card (Best sellers and Today's specials); off hides it on the landing page only. */
    showPrices: boolean;
  };

  todaySpecial: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    lead: string;
  };

  /** "What our guests say": the feedback marked Show on website (Admin > Feedback), the guests' own and Google's. */
  reviews: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    lead: string;
    /** How many show at most (1 to 12). */
    maxItems: number;
    showGoogle: boolean;
  };

  story: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    text: string;
    quote: string;
    quoteCite: string;
    imageUrl: string;
    caption: string;
  };

  outlets: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    /** The "Dining in? Order from your table" card that sits after the outlets. */
    showOrderCard: boolean;
    orderCardEyebrow: string;
    orderCardTitle: string;
    orderCardText: string;
    items: {
      city: string;
      area: string;
      address: string;
      /** Free text, used only when no opening times are set (older outlets). */
      hours: string;
      /**
       * Opening hours: "HH:mm" in the restaurant's timezone ("" = not set). A closing time earlier than the opening
       * time runs past midnight. With `weekendDifferent`, Saturday and Sunday use their own times.
       */
      daysLabel: string;
      openTime: string;
      closeTime: string;
      weekendDifferent: boolean;
      weekendOpenTime: string;
      weekendCloseTime: string;
      /** Days the outlet is closed, 0 = Sunday ... 6 = Saturday. */
      closedDays: number[];
      mapUrl: string;
      /** The Google Maps embed the owner pasted (only its address is kept). */
      mapEmbed: string;
      /** Worked out on save: the map shown on the page, and whether it came from the embed, the map link or the address. */
      mapSrc: string;
      mapSource: "embed" | "link" | "address" | "";
      comingSoon: boolean;
      /** Kept in the admin but not shown on the page. */
      hidden: boolean;
    }[];
  };

  /** Photos of the printed menu card, shown as a gallery (tap to enlarge). */
  menuCard: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    lead: string;
    images: { imageUrl: string; caption: string }[];
  };

  /** What Google and social apps read: page title, description, keywords and the share picture. */
  seo: {
    title: string;
    description: string;
    keywords: string;
    imageUrl: string;
    structuredData: boolean;
  };

  /** HTML the owner pastes in (maps, widgets, analytics, site verification). */
  embed: {
    items: { name: string; code: string; position: "head" | "page" | "end"; visible: boolean }[];
  };

  /** The links in the top menu and the footer. Empty means the standard ones. */
  nav: {
    items: { label: string; href: string; visible: boolean }[];
  };

  reels: {
    enabled: boolean;
    title: string;
    lead: string;
    followUrl: string;
    followLabel: string;
    items: { caption: string; url: string; imageUrl: string }[];
  };

  /**
   * The three drawn scenes of the landing page (Jaipur, the tiffin table, the coffee filter): each can be switched off and
   * has its own words. The drawings themselves are part of the site.
   */
  scenes: {
    jaipur: { enabled: boolean; title: string; text: string; places: { title: string; text: string }[] };
    tiffin: { enabled: boolean; title: string; text: string; buttonLabel: string };
    kaffi: { enabled: boolean; title: string; text: string; steps: { title: string; text: string }[] };
  };

  /**
   * Admin → Landing page → Buttons: a switch for each landing page button that has no switch of its own elsewhere
   * (the hero buttons, Book a table and the menu buttons keep theirs). All on by default.
   */
  buttons: {
    /** The yellow Order Now pill in the top menu (apart from the one under the headline). */
    navOrder: boolean;
    tiffinButton: boolean;
    /** Follow on the Instagram page card, Follow us on Instagram above Latest posts, the play button on each reel. */
    reelsFollow: boolean;
    postsFollow: boolean;
    reelPlay: boolean;
    reviewArrows: boolean;
    bandButton: boolean;
    /** Find us: Get directions, See the menu, and Start ordering on the order card. */
    directions: boolean;
    outletMenu: boolean;
    orderCardButton: boolean;
  };

  partnership: {
    enabled: boolean;
    title: string;
    text: string;
    ctaLabel: string;
    ctaUrl: string;
  };

  footer: {
    tagline: string;
    contacts: ILandingLink[];
    socials: ILandingLink[];
    showLogo: boolean;
    /** Each column: shown or not, and its heading (empty = the standard one). */
    explore: { show: boolean; title: string };
    contact: { show: boolean; title: string };
    social: { show: boolean; title: string };
    /** The "Order" column (a Start your order link), shown in place of the social links when there are none. */
    order: { show: boolean; title: string };
    /** "Good to know": label and value lines (Service, Payment, Parking...); shown only when it has lines. */
    info: { show: boolean; title: string; lines: { label: string; value: string }[] };
    /** The bottom line: its own copyright text (empty = "© <year> <name>. All rights reserved."), FSSAI and GSTIN. */
    copyright: string;
    fssai: string;
    gstin: string;
  };

  createdAt: Date;
  updatedAt: Date;
}

const linkSchema = new Schema<ILandingLink>({ label: String, url: String }, { _id: false });

const landingContentSchema = new Schema<ILandingContent>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, unique: true, index: true },

    hero: {
      eyebrow: { type: String, default: "Authentic South Indian Cafe" },
      headline: { type: String, default: "Taste of Bengaluru" },
      subtitle: { type: String, default: "" },
      showEyebrow: { type: Boolean, default: true },
      showHeadline: { type: Boolean, default: true },
      showSubtitle: { type: Boolean, default: true },
      primaryLabel: { type: String, default: "Order Now" },
      secondaryLabel: { type: String, default: "Explore Menu" },
      primaryShow: { type: Boolean, default: true },
      primaryUrl: { type: String, default: "" },
      secondaryShow: { type: Boolean, default: true },
      secondaryUrl: { type: String, default: "" },
      eyebrowColor: { type: String, default: "" },
      headlineColor: { type: String, default: "" },
      subtitleColor: { type: String, default: "" },
      slides: {
        type: [new Schema({ desktopUrl: String, mobileUrl: String }, { _id: false })],
        default: [],
      },
      textAlignMobile: { type: String, enum: ["", "left", "center", "right"], default: "" },
      textAlignDesktop: { type: String, enum: ["", "left", "center", "right"], default: "" },
      verticalAlignMobile: { type: String, enum: ["", "top", "center", "bottom"], default: "" },
      verticalAlignDesktop: { type: String, enum: ["", "top", "center", "bottom"], default: "" },
    },

    bookButton: {
      show: { type: Boolean, default: true },
      label: { type: String, default: "Book a table", trim: true, maxlength: 30 },
      where: { type: String, enum: ["hero", "menu", "both"], default: "both" },
    },

    serve: {
      enabled: { type: Boolean, default: true },
      title: { type: String, default: "What We Serve" },
      lead: { type: String, default: "" },
      hint: { type: String, default: "Tap a dish to know more" },
      items: {
        type: [
          new Schema(
            { title: String, text: String, imageUrl: String, hidden: { type: Boolean, default: false } },
            { _id: false }
          ),
        ],
        default: [],
      },
    },

    menu: {
      enabled: { type: Boolean, default: true },
      eyebrow: { type: String, default: "Menu Highlights" },
      title: { type: String, default: "Crowd favourites" },
      lead: { type: String, default: "A taste of what keeps our regulars coming back." },
      ctaLabel: { type: String, default: "See the full menu" },
      showCta: { type: Boolean, default: true },
      showCardButton: { type: Boolean, default: true },
      showPrices: { type: Boolean, default: true },
    },

    todaySpecial: {
      enabled: { type: Boolean, default: true },
      eyebrow: { type: String, default: "Fresh Today" },
      title: { type: String, default: "Today's Specials" },
      lead: { type: String, default: "Chef's picks, made fresh for today." },
    },

    reviews: {
      enabled: { type: Boolean, default: true },
      eyebrow: { type: String, default: "Testimonials" },
      title: { type: String, default: "What our guests say" },
      lead: { type: String, default: "" },
      maxItems: { type: Number, default: 6 },
      showGoogle: { type: Boolean, default: true },
    },

    story: {
      enabled: { type: Boolean, default: true },
      eyebrow: { type: String, default: "Our Story" },
      title: { type: String, default: "" },
      text: { type: String, default: "" },
      quote: { type: String, default: "" },
      quoteCite: { type: String, default: "" },
      imageUrl: { type: String, default: "" },
      caption: { type: String, default: "" },
    },

    outlets: {
      enabled: { type: Boolean, default: true },
      eyebrow: { type: String, default: "Visit Us" },
      title: { type: String, default: "Find us" },
      showOrderCard: { type: Boolean, default: true },
      orderCardEyebrow: { type: String, default: "Dining in?" },
      orderCardTitle: { type: String, default: "Order from your table" },
      orderCardText: {
        type: String,
        default: "Scan the QR code on your table to browse the menu and order without waiting.",
      },
      items: {
        type: [
          new Schema(
            {
              city: String,
              area: String,
              address: String,
              hours: String,
              daysLabel: { type: String, default: "" },
              openTime: { type: String, default: "" },
              closeTime: { type: String, default: "" },
              weekendDifferent: { type: Boolean, default: false },
              weekendOpenTime: { type: String, default: "" },
              weekendCloseTime: { type: String, default: "" },
              closedDays: { type: [Number], default: [] },
              mapUrl: String,
              mapEmbed: { type: String, default: "" },
              mapSrc: { type: String, default: "" },
              mapSource: { type: String, default: "" },
              comingSoon: { type: Boolean, default: false },
              hidden: { type: Boolean, default: false },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
    },

    menuCard: {
      enabled: { type: Boolean, default: true },
      eyebrow: { type: String, default: "Our Menu" },
      title: { type: String, default: "The menu card" },
      lead: { type: String, default: "" },
      images: {
        type: [new Schema({ imageUrl: String, caption: { type: String, default: "" } }, { _id: false })],
        default: [],
      },
    },

    seo: {
      title: { type: String, default: "" },
      description: { type: String, default: "" },
      keywords: { type: String, default: "" },
      imageUrl: { type: String, default: "" },
      structuredData: { type: Boolean, default: true },
    },

    embed: {
      items: {
        type: [
          new Schema(
            {
              name: { type: String, default: "" },
              code: { type: String, default: "" },
              position: { type: String, enum: ["head", "page", "end"], default: "page" },
              visible: { type: Boolean, default: true },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
    },

    nav: {
      items: {
        type: [
          new Schema(
            { label: String, href: String, visible: { type: Boolean, default: true } },
            { _id: false }
          ),
        ],
        default: [],
      },
    },

    reels: {
      enabled: { type: Boolean, default: false },
      title: { type: String, default: "Catch Our Reels" },
      lead: { type: String, default: "" },
      followUrl: { type: String, default: "" },
      followLabel: { type: String, default: "Follow on Instagram" },
      items: {
        type: [new Schema({ caption: String, url: String, imageUrl: String }, { _id: false })],
        default: [],
      },
    },

    scenes: {
      jaipur: {
        enabled: { type: Boolean, default: true },
        title: { type: String, default: "Bengaluru taste in the Pink City" },
        text: {
          type: String,
          default:
            "Butter dosa and filter kaffi have found a home in Jaipur. After the sights, the darshan or an evening walk, come in for something hot.",
        },
        places: {
          type: [new Schema({ title: String, text: String }, { _id: false })],
          default: [
            {
              title: "Hawa Mahal",
              text: "The Palace of Winds, built in 1799, with hundreds of little windows looking over the old city.",
            },
            {
              title: "Govind Dev Ji Temple",
              text: "Krishna’s temple in the City Palace complex, where the day moves from one aarti to the next.",
            },
            {
              title: "Jawahar Circle",
              text: "A big round garden with the painted Patrika Gate, at its best as evening comes on.",
            },
          ],
        },
      },
      tiffin: {
        enabled: { type: Boolean, default: true },
        title: { type: String, default: "Tiffin on the table" },
        text: {
          type: String,
          default: "Crisp dosa, soft idli, crunchy vada and kaffi with a good head of froth. Order one of each and share.",
        },
        buttonLabel: { type: String, default: "Choose your plates" },
      },
      kaffi: {
        enabled: { type: Boolean, default: true },
        title: { type: String, default: "Slow drip, long pour" },
        text: {
          type: String,
          default:
            "Hot water drips through ground coffee in a two-storey filter. The decoction meets hot milk, then goes back and forth between tumbler and davara until it froths.",
        },
        steps: {
          type: [new Schema({ title: String, text: String }, { _id: false })],
          default: [
            { title: "Drip", text: "Dark decoction" },
            { title: "Mix", text: "Hot milk, sugar" },
            { title: "Pull", text: "Pour until frothy" },
          ],
        },
      },
    },

    buttons: {
      navOrder: { type: Boolean, default: true },
      tiffinButton: { type: Boolean, default: true },
      reelsFollow: { type: Boolean, default: true },
      postsFollow: { type: Boolean, default: true },
      reelPlay: { type: Boolean, default: true },
      reviewArrows: { type: Boolean, default: true },
      bandButton: { type: Boolean, default: true },
      directions: { type: Boolean, default: true },
      outletMenu: { type: Boolean, default: true },
      orderCardButton: { type: Boolean, default: true },
    },

    partnership: {
      enabled: { type: Boolean, default: true },
      title: { type: String, default: "Hungry already?" },
      text: { type: String, default: "Scan the QR code at your table, or tap below to start your order." },
      ctaLabel: { type: String, default: "Start Ordering" },
      ctaUrl: { type: String, default: "" },
    },

    footer: {
      tagline: { type: String, default: "" },
      contacts: { type: [linkSchema], default: [] },
      socials: { type: [linkSchema], default: [] },
      showLogo: { type: Boolean, default: true },
      explore: { show: { type: Boolean, default: true }, title: { type: String, default: "" } },
      contact: { show: { type: Boolean, default: true }, title: { type: String, default: "" } },
      social: { show: { type: Boolean, default: true }, title: { type: String, default: "" } },
      order: { show: { type: Boolean, default: true }, title: { type: String, default: "" } },
      info: {
        show: { type: Boolean, default: true },
        title: { type: String, default: "" },
        lines: { type: [new Schema({ label: String, value: String }, { _id: false })], default: [] },
      },
      copyright: { type: String, default: "" },
      fssai: { type: String, default: "" },
      gstin: { type: String, default: "" },
    },
  },
  { timestamps: true }
);

export default model<ILandingContent>("LandingContent", landingContentSchema);
