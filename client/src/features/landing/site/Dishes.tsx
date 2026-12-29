import { useEffect, useState, type CSSProperties } from "react";

import { Art, PauseIcon, PlayIcon } from "./Art";
import { REEL_A, REEL_B, REEL_C, REEL_D, REEL_E, REEL_F } from "./drawings";
import { FILMS, filmsFor, type FilmKey } from "./content";

const FILM_ART: Record<FilmKey, string> = { A: REEL_A, B: REEL_B, C: REEL_C, D: REEL_D, E: REEL_E, F: REEL_F };
const TINTS = ["#1c5a2b", "#8a4a1d", "#a92f17", "#f0a92b"];
/** How long a dish without a film (only its photo) stays before the next one. */
const PHOTO_SECONDS = 7;

interface Dish {
  title: string;
  text: string;
  imageUrl: string;
}

const still = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** "Meet the dishes": the What We Serve dishes, each with its little film (or its photo), one after another. */
export function Dishes({ title, lead, hint, dishes }: { title: string; lead: string; hint: string; dishes: Dish[] }) {
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(() => !still());
  const films = filmsFor(dishes.map((d) => d.title));

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setPlaying(!media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  if (!dishes.length) return null;
  const at = Math.min(current, dishes.length - 1);
  const film = films[at];
  const dish = dishes[at];
  const seconds = film ? FILMS.find((f) => f.key === film)!.seconds : PHOTO_SECONDS;
  const run = { "--run": playing ? "running" : "paused" } as CSSProperties;

  return (
    <section className="bk-dishes" id="dishes" aria-labelledby="bk-dishes-title">
      <span id="serve" className="bk-anchor" aria-hidden="true" />
      <div className="bk-dishes__inner">
        <div className="bk-dishes__stage" style={run}>
          {film ? (
            <Art key={film} svg={FILM_ART[film]} className="bk-dishes__film" />
          ) : dish.imageUrl ? (
            <img key={dish.imageUrl} className="bk-dishes__photo" src={dish.imageUrl} alt={dish.title} />
          ) : (
            <div className="bk-dishes__letter" style={{ background: TINTS[at % TINTS.length] }} aria-hidden="true">
              {dish.title.charAt(0).toUpperCase()}
            </div>
          )}
          {dishes.length > 1 && (
            <button
              type="button"
              className="bk-dishes__play"
              aria-label={playing ? "Pause animation" : "Play animation"}
              onClick={() => setPlaying(!playing)}
            >
              {playing ? <PauseIcon /> : <PlayIcon size={26} />}
            </button>
          )}
        </div>
        <div className="bk-dishes__intro">
          <h2 className="bk-display" id="bk-dishes-title">
            {title}
          </h2>
          {lead && <p className="bk-dishes__lead">{lead}</p>}
          <ul className="bk-dishes__list">
            {dishes.map((d, i) => {
              const live = i === at;
              return (
                <li key={`${d.title}-${i}`}>
                  <button
                    type="button"
                    className="bk-display bk-dishes__name"
                    aria-expanded={live}
                    style={{ color: live ? "#ffe08a" : "#fff3cf" }}
                    onClick={() => {
                      setCurrent(i);
                      setPlaying(!still());
                    }}
                  >
                    {d.title}
                  </button>
                  {live && (
                    <div className="bk-dishes__open">
                      {d.text && <p>{d.text}</p>}
                      <div className="bk-dishes__bar" aria-hidden="true">
                        <div
                          key={`${i}-${seconds}`}
                          style={{
                            animation: `bk-bar ${seconds}s linear forwards`,
                            animationPlayState: playing ? "running" : "paused",
                          }}
                          onAnimationEnd={() => {
                            setCurrent((i + 1) % dishes.length);
                            setPlaying(true);
                          }}
                        />
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {hint && <p className="bk-dishes__hint">{hint}</p>}
        </div>
      </div>
    </section>
  );
}
