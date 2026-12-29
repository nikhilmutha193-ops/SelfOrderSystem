import type { Award, TeamMember } from "../../../lib/types";
import { Art } from "./Art";
import { SHOP } from "./drawings";
import { CafePeople } from "./People";

// The cafe front is always shown whole (the design cropped it to fill the width, which cut the sign on wide screens).
const SHOP_WHOLE = SHOP.replace('preserveAspectRatio="xMidYMid slice"', 'preserveAspectRatio="xMidYMid meet"');

const FACES = [
  ["#1c5a2b", "#fff3cf"],
  ["#f7c93e", "#35190b"],
  ["#8a4a1d", "#fff3cf"],
  ["#a92f17", "#fff3cf"],
];

function Person({ member, index }: { member: TeamMember; index: number }) {
  const [bg, fg] = FACES[index % FACES.length];
  return (
    <article className="bk-person">
      {member.photoUrl ? (
        <img className="bk-person__face" src={member.photoUrl} alt={member.name} loading="lazy" />
      ) : (
        <div className="bk-person__face bk-person__face--plain" style={{ background: bg, color: fg }} aria-hidden="true">
          {member.name.charAt(0).toUpperCase()}
        </div>
      )}
      <div className="bk-person__body">
        <h4 className="bk-display">{member.name}</h4>
        {member.title && <p className="bk-person__role">{member.title}</p>}
        {member.bio && <p>{member.bio}</p>}
      </div>
    </article>
  );
}

/** Our story: the drawn cafe front (or the owner's photo), the story, the people and the awards. */
export function Story({
  show,
  name,
  eyebrow,
  title,
  paragraphs,
  quote,
  imageUrl,
  caption,
  owners,
  team,
  awards,
}: {
  show: boolean;
  name: string;
  eyebrow: string;
  title: string;
  paragraphs: string[];
  quote: { text: string; cite: string } | null;
  imageUrl: string;
  caption: string;
  owners: TeamMember[];
  team: TeamMember[];
  awards: Award[];
}) {
  if (!show && !owners.length && !team.length && !awards.length) return null;
  const [first, ...rest] = paragraphs;
  return (
    <section className="bk-story" id="story" aria-labelledby={show ? "bk-story-title" : undefined}>
      {/* The drawn cafe front always opens the story; the owner's own story photo goes beside the text. */}
      {show && (
        <div className="bk-story__scene">
          <Art svg={SHOP_WHOLE} className="bk-story__shop" />
          <CafePeople owners={owners} />
        </div>
      )}
      <div className={`bk-wrap bk-story__inner${show ? " bk-story__inner--merged" : ""}`}>
        {show && (
          <>
            <div className={`bk-story__lead bk-story__card${imageUrl ? " bk-story__lead--photo" : ""}`}>
              <div>
                <div className="bk-story__heading">
                  {eyebrow && <p className="bk-eyebrow">{eyebrow}</p>}
                  <h2 className="bk-display" id="bk-story-title">
                    {title}
                  </h2>
                </div>
                {first && <p className="bk-story__first">{first}</p>}
              </div>
              {imageUrl && (
                <figure className="bk-story__figure">
                  <img className="bk-story__photo" src={imageUrl} alt={caption || name} loading="lazy" />
                  {caption && <figcaption>{caption}</figcaption>}
                </figure>
              )}
            </div>
            {rest.length > 0 && (
              <div className="bk-story__chapters">
                {rest.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            )}
            {quote && (
              <blockquote className="bk-story__quote">
                <p>“{quote.text}”</p>
                {quote.cite && <cite>{quote.cite}</cite>}
              </blockquote>
            )}
          </>
        )}

        {owners.length > 0 && (
          <>
            <h3 className="bk-display bk-story__sub" id="people">
              {owners.length > 1 ? "Founders and owners" : "Meet the founder"}
            </h3>
            <div className="bk-people">
              {owners.map((m, i) => (
                <Person key={m._id} member={m} index={i} />
              ))}
            </div>
          </>
        )}

        {team.length > 0 && (
          <>
            <h3 className="bk-display bk-story__sub" id="team">
              Our team
            </h3>
            <div className="bk-people">
              {team.map((m, i) => (
                <Person key={m._id} member={m} index={i + owners.length} />
              ))}
            </div>
          </>
        )}

        {awards.length > 0 && (
          <>
            <h3 className="bk-display bk-story__sub" id="awards">
              Awards and recognition
            </h3>
            <div className="bk-awards">
              {awards.map((a) => (
                <article className="bk-award" key={a._id}>
                  {a.imageUrl && <img src={a.imageUrl} alt="" loading="lazy" />}
                  {a.year && <p className="bk-award__year">{a.year}</p>}
                  <h4 className="bk-display">{a.title}</h4>
                  {a.issuer && <p className="bk-award__issuer">{a.issuer}</p>}
                  {a.description && <p>{a.description}</p>}
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
