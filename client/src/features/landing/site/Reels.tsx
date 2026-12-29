import type { LandingData } from "../../../lib/types";
import { CameraIcon, PlayIcon, Plate } from "./Art";
import { instagramHandle, shortCount } from "./content";

/** Colours of the reel cards (background, text), as in the design. */
const COVERS: [string, string][] = [
  ["#1c5a2b", "#fff3cf"],
  ["#f7c93e", "#35190b"],
  ["#35190b", "#fff3cf"],
  ["#f0a92b", "#35190b"],
  ["#fff3cf", "#35190b"],
  ["#8a4a1d", "#fff3cf"],
];
/** The drawn dish a reel without a picture shows. */
const REEL_ART = ["#d-dosa", "#d-kaffi", "#d-idli", "#d-vada", "#d-tatte", "#d-milo"];

/** "Latest posts" while no photo posts have been fetched from Instagram: the design's drawn stand-ins. */
const POSTS = [
  { name: "Benne dosa, extra benne", art: "#d-dosa", bg: "#f7c93e", fg: "#35190b" },
  { name: "Kaffi, frothed high", art: "#d-kaffi", bg: "#8a3d14", fg: "#fff3cf" },
  { name: "Idli out of the steamer", art: "#d-idli", bg: "#f0a92b", fg: "#35190b" },
  { name: "Uttapam, loaded", art: "#d-utt", bg: "#fff3cf", fg: "#35190b" },
  { name: "Kesari bath to finish", art: "#d-kesari", bg: "#35190b", fg: "#fff3cf" },
];

type Profile = NonNullable<LandingData["instagramProfile"]>;

/** The top of the Instagram page: picture, handle and name, posts / followers / following, bio, and Follow. */
function ProfileCard({
  profile,
  link,
  handle,
  logo,
  name,
  followLabel,
  showFollow,
}: {
  profile: Profile;
  showFollow: boolean;
  link: string;
  handle: string;
  logo: string;
  name: string;
  followLabel: string;
}) {
  const counts = profile.counts
    ? ([
        [profile.counts.posts, "posts", "post"],
        [profile.counts.followers, "followers", "follower"],
        [profile.counts.following, "following", "following"],
      ] as const).filter(([n]) => n != null)
    : [];
  return (
    <div className="bk-ig">
      <div className="bk-ig__top">
        <img className="bk-ig__pic" src={profile.pictureUrl || logo} alt="" width={84} height={84} />
        <p className="bk-ig__who">
          {handle && <strong>{handle}</strong>}
          <span>{profile.name || name}</span>
        </p>
      </div>
      {counts.length > 0 && (
        <ul className="bk-ig__counts">
          {counts.map(([n, many, one]) => (
            <li key={many}>
              <b>{shortCount(n!)}</b> {n === 1 ? one : many}
            </li>
          ))}
        </ul>
      )}
      {profile.biography && <p className="bk-ig__bio">{profile.biography}</p>}
      {showFollow && link && (
        <a className="bk-btn bk-btn--gold bk-ig__follow" href={link} target="_blank" rel="noopener">
          <CameraIcon />
          {followLabel || "Follow"}
        </a>
      )}
    </div>
  );
}

interface Reel {
  caption: string;
  url: string;
  imageUrl: string;
}

/** While Reels is on but none are added or fetched yet: six drawn stand-ins, so the section never looks empty. */
const STAND_IN_REELS: Reel[] = REEL_ART.map(() => ({ caption: "", url: "", imageUrl: "" }));

/** Reels from Instagram (added by hand or fetched), then "Latest posts", each in a row that scrolls sideways. */
export function Reels({
  title,
  lead,
  followUrl,
  followLabel,
  reels,
  logo,
  name,
  posts,
  profile,
  buttons = {},
}: {
  title: string;
  lead: string;
  followUrl: string;
  followLabel: string;
  reels: Reel[];
  logo: string;
  name: string;
  /** Photo posts fetched from Instagram (Admin → Landing page → Reels → Fetch reels and posts). */
  posts: Reel[];
  /** The page's details (fetched with the reels, or typed in the admin); null: the plain logo, handle and Follow. */
  profile?: LandingData["instagramProfile"];
  /** Admin → Landing page → Buttons: Follow, Follow us on Instagram, and the play button on each reel. */
  buttons?: { follow?: boolean; postsFollow?: boolean; play?: boolean };
}) {
  const showFollow = buttons.follow !== false;
  const showPlay = buttons.play !== false;
  // The Follow link: the one typed on the Reels card, else the page link of the Instagram fetch.
  const link = followUrl || profile?.pageUrl || "";
  const handle = instagramHandle(link) || (profile?.username ? `@${profile.username}` : "");
  const shown = reels.length ? reels : STAND_IN_REELS;
  const openNew = (href: string) => (href ? { href, target: "_blank", rel: "noopener" } : null);
  return (
    <section className="bk-reels" id="reels" aria-labelledby="bk-reels-title">
      <span id="gallery" className="bk-anchor" aria-hidden="true" />
      <div className="bk-wrap bk-reels__head">
        <div className="bk-reels__words">
          <h2 className="bk-display" id="bk-reels-title">
            {title}
          </h2>
          {lead && <p>{lead}</p>}
        </div>
        {profile ? (
          <ProfileCard
            profile={profile}
            link={link}
            handle={handle}
            logo={logo}
            name={name}
            followLabel={followLabel}
            showFollow={showFollow}
          />
        ) : (
        <div className="bk-reels__follow">
          <img src={logo} alt="" width={84} height={84} />
          <p>
            {handle && <strong>{handle}</strong>}
            {name}
          </p>
          {showFollow && link && (
            <a className="bk-btn bk-btn--gold" href={link} target="_blank" rel="noopener">
              <CameraIcon />
              {followLabel || "Follow"}
            </a>
          )}
        </div>
        )}
      </div>

      <div className="bk-row" tabIndex={0} role="region" aria-label="Instagram reels">
        {shown.map((reel, i) => {
          const [bg, fg] = COVERS[i % COVERS.length];
          const href = reel.url || link;
          return (
            <article className="bk-reel" key={`${reel.url}-${i}`} style={{ background: bg, color: fg }}>
              {reel.imageUrl ? (
                <img className="bk-reel__cover" src={reel.imageUrl} alt="" loading="lazy" />
              ) : (
                <Plate art={REEL_ART[i % REEL_ART.length]} className="bk-reel__art dish" />
              )}
              {reel.caption && <p className="bk-reel__caption">{reel.caption}</p>}
              {showPlay && openNew(href) && (
                <a className="bk-reel__play" {...openNew(href)} aria-label={`Watch reel ${i + 1} on Instagram`}>
                  <PlayIcon />
                </a>
              )}
            </article>
          );
        })}
      </div>

      <div className="bk-wrap bk-reels__posts-head">
        <div>
          <h3 className="bk-display">Latest posts</h3>
          <p>Daily specials and what's fresh today.</p>
        </div>
        {buttons.postsFollow !== false && link && (
          <a className="bk-btn bk-btn--cream" href={link} target="_blank" rel="noopener">
            <CameraIcon />
            Follow us on Instagram
          </a>
        )}
      </div>
      <div className="bk-row bk-row--posts" tabIndex={0} role="region" aria-label="Instagram posts">
        {posts.map((post, i) => {
          const look = POSTS[i % POSTS.length];
          const label = post.caption || `Instagram post ${i + 1}`;
          const body = (
            <>
              {post.imageUrl ? (
                <img className="bk-post__photo" src={post.imageUrl} alt="" loading="lazy" />
              ) : (
                <Plate art={look.art} className="bk-post__art dish" />
              )}
              {post.caption && <p className="bk-post__caption">{post.caption}</p>}
            </>
          );
          return (
            <article className="bk-post" key={`${post.url}-${i}`} style={{ background: look.bg, color: look.fg }}>
              {post.url ? (
                <a className="bk-post__link" href={post.url} target="_blank" rel="noopener" aria-label={`${label}, on Instagram`}>
                  {body}
                </a>
              ) : (
                body
              )}
            </article>
          );
        })}
        {!posts.length && POSTS.map((post) => {
          const body = (
            <>
              <Plate art={post.art} className="bk-post__art dish" />
              <p>{post.name}</p>
            </>
          );
          return (
            <article className="bk-post" key={post.name} style={{ background: post.bg, color: post.fg }}>
              {link ? (
                <a className="bk-post__link" href={link} target="_blank" rel="noopener" aria-label={`${post.name}, on Instagram`}>
                  {body}
                </a>
              ) : (
                body
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
