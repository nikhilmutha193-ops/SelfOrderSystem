import type { TeamMember } from "../../../lib/types";

/**
 * The two owners drawn in front of the cafe, in the design's flat style. They share the cafe drawing's 1200 x 520
 * frame (and its "meet" fit), so they stand on its pavement at any screen size. The first owner (Admin > Team order)
 * is the one in the olive jacket, the second the one in glasses and a black bandhgala; each has a name tag above
 * the head when an owner is set. They sway, blink and (the second) wave now and then; reduce motion stops all of it.
 */
export function CafePeople({ owners }: { owners: TeamMember[] }) {
  const [first, second] = owners;
  return (
    <svg className="bk-people-art" viewBox="0 0 1200 520" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
      <g transform="translate(455 474)">
        <PersonJacket />
        {first && <NameTag name={first.name} />}
      </g>
      <g transform="translate(830 474)">
        <PersonBandhgala />
        {second && <NameTag name={second.name} />}
      </g>
    </svg>
  );
}

/** A small cream tag with a pointer, above the head. */
function NameTag({ name }: { name: string }) {
  const text = name.length > 22 ? `${name.slice(0, 21)}…` : name;
  const width = Math.max(64, text.length * 8.4 + 24);
  return (
    <g transform="translate(0 -236)">
      <rect x={-width / 2} y="-16" width={width} height="30" rx="15" fill="#fff3cf" stroke="#35190b" strokeWidth="2" />
      <path d="M-7 13L0 22L7 13Z" fill="#fff3cf" stroke="#35190b" strokeWidth="2" strokeLinejoin="round" />
      <path d="M-6 12H6" stroke="#fff3cf" strokeWidth="3" />
      <text x="0" y="5" textAnchor="middle" fontFamily="Mukta, sans-serif" fontWeight="700" fontSize="15" fill="#35190b">
        {text}
      </text>
    </g>
  );
}

/** Short swept dark hair, light stubble, an olive-brown zip jacket over a white collar, hands together in front. */
function PersonJacket() {
  const skin = "#c58c63";
  return (
    <g className="bk-person-idle">
      <ellipse cx="0" cy="2" rx="38" ry="7" fill="#000" opacity="0.18" />
      {/* legs and shoes */}
      <path d="M-21 -84H-3L-4 -2H-19Z" fill="#2f3340" />
      <path d="M3 -84H21L19 -2H4Z" fill="#2f3340" />
      <ellipse cx="-12" cy="-2" rx="13" ry="5" fill="#1b1b1f" />
      <ellipse cx="12" cy="-2" rx="13" ry="5" fill="#1b1b1f" />
      {/* jacket */}
      <path d="M-34 -150Q-40 -118 -37 -80H37Q40 -118 34 -150Q18 -162 0 -162Q-18 -162 -34 -150Z" fill="#5d5140" />
      <path d="M-37 -88H37V-79H-37Z" fill="#4c4233" />
      <path d="M0 -156V-82" stroke="#3a3226" strokeWidth="2.5" />
      <path d="M12 -120h12v6h-12z" fill="#8f8a80" />
      {/* arms, hands held together in front */}
      <path d="M-34 -148Q-48 -120 -42 -98Q-34 -86 -12 -88L-10 -97Q-27 -98 -31 -106Q-34 -126 -26 -146Z" fill="#54493a" />
      <path d="M34 -148Q48 -120 42 -98Q34 -86 12 -88L10 -97Q27 -98 31 -106Q34 -126 26 -146Z" fill="#54493a" />
      <ellipse cx="0" cy="-91" rx="13" ry="8" fill={skin} />
      {/* collar and white shirt */}
      <path d="M-15 -166L-11 -150L0 -145L11 -150L15 -166Q0 -160 -15 -166Z" fill="#4c4233" />
      <path d="M-7 -160L0 -149L7 -160Z" fill="#f4f1ea" />
      {/* neck and head */}
      <path d="M-6 -172H6V-160H-6Z" fill="#b57c56" />
      <ellipse cx="-17" cy="-189" rx="4" ry="6" fill={skin} />
      <ellipse cx="17" cy="-189" rx="4" ry="6" fill={skin} />
      <ellipse cx="0" cy="-189" rx="17" ry="21" fill={skin} />
      <path d="M-16 -187Q-15 -170 0 -168Q15 -170 16 -187Q12 -177 0 -175Q-12 -177 -16 -187Z" fill="#6b4a37" opacity="0.5" />
      <path d="M-18 -192Q-21 -215 -2 -216Q18 -217 19 -197Q15 -206 5 -207Q-6 -211 -13 -202Q-16 -197 -18 -192Z" fill="#2a1d17" />
      <path d="M-4 -215Q8 -222 17 -210Q9 -214 -1 -211Z" fill="#2a1d17" />
      <path d="M-11 -196L-3 -197M3 -197L11 -196" stroke="#2a1d17" strokeWidth="2" strokeLinecap="round" />
      <g className="bk-person-blink">
        <circle cx="-6" cy="-191" r="1.9" fill="#2a1d17" />
        <circle cx="6" cy="-191" r="1.9" fill="#2a1d17" />
      </g>
      <path d="M-4 -177Q0 -175 4 -177" stroke="#7a4a35" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </g>
  );
}

/** Glasses, a full beard and a black embroidered bandhgala; waves now and then. */
function PersonBandhgala() {
  const skin = "#b97c56";
  return (
    <g className="bk-person-idle bk-person-idle--late">
      <ellipse cx="0" cy="2" rx="42" ry="7" fill="#000" opacity="0.18" />
      <path d="M-23 -84H-4L-5 -2H-21Z" fill="#141216" />
      <path d="M4 -84H23L21 -2H5Z" fill="#141216" />
      <ellipse cx="-13" cy="-2" rx="14" ry="5" fill="#0c0b0d" />
      <ellipse cx="13" cy="-2" rx="14" ry="5" fill="#0c0b0d" />
      {/* bandhgala with its circle embroidery and a row of buttons */}
      <path d="M-38 -150Q-44 -116 -40 -76H40Q44 -116 38 -150Q20 -163 0 -163Q-20 -163 -38 -150Z" fill="#1e1b22" />
      <g fill="none" stroke="#3a3540" strokeWidth="1.6">
        <circle cx="-22" cy="-128" r="8" />
        <circle cx="-24" cy="-100" r="9" />
        <circle cx="22" cy="-126" r="9" />
        <circle cx="24" cy="-98" r="8" />
      </g>
      <g fill="#0b0a0d">
        <circle cx="0" cy="-146" r="2" />
        <circle cx="0" cy="-134" r="2" />
        <circle cx="0" cy="-122" r="2" />
        <circle cx="0" cy="-110" r="2" />
        <circle cx="0" cy="-98" r="2" />
      </g>
      <path d="M22 -132L30 -126" stroke="#3a3540" strokeWidth="3" strokeLinecap="round" />
      <path d="M-13 -168H13V-154Q0 -150 -13 -154Z" fill="#141216" />
      {/* the left arm hangs; the right one waves */}
      <path d="M-38 -148Q-50 -118 -46 -88L-36 -88Q-36 -118 -28 -144Z" fill="#191620" />
      <circle cx="-41" cy="-84" r="6.5" fill={skin} />
      <g className="bk-person-wave">
        <path d="M38 -148Q50 -118 46 -88L36 -88Q36 -118 28 -144Z" fill="#191620" />
        <circle cx="41" cy="-84" r="6.5" fill={skin} />
      </g>
      {/* neck and head */}
      <path d="M-7 -174H7V-164H-7Z" fill="#a86d4a" />
      <ellipse cx="-18" cy="-191" rx="4" ry="6" fill={skin} />
      <ellipse cx="18" cy="-191" rx="4" ry="6" fill={skin} />
      <ellipse cx="0" cy="-191" rx="18" ry="22" fill={skin} />
      <path d="M-18 -190Q-19 -166 0 -164Q19 -166 18 -190Q16 -180 10 -178Q4 -181 0 -180Q-4 -181 -10 -178Q-16 -180 -18 -190Z" fill="#231915" />
      <path d="M-6 -176Q0 -173 6 -176" stroke="#5a3a2a" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M-18 -194Q-20 -216 0 -216Q20 -216 18 -194Q15 -206 0 -207Q-15 -206 -18 -194Z" fill="#1c1411" />
      <path d="M-12 -199L-3 -200M3 -200L12 -199" stroke="#1c1411" strokeWidth="2" strokeLinecap="round" />
      <g className="bk-person-blink">
        <circle cx="-7" cy="-193" r="1.9" fill="#1c1411" />
        <circle cx="7" cy="-193" r="1.9" fill="#1c1411" />
      </g>
      <g fill="none" stroke="#d9d4cc" strokeWidth="1.8">
        <rect x="-15" y="-198" width="12" height="10" rx="3" />
        <rect x="3" y="-198" width="12" height="10" rx="3" />
        <path d="M-3 -194H3M-15 -194L-18 -195M15 -194L18 -195" />
      </g>
    </g>
  );
}
