"use client";

import { useState, type CSSProperties } from "react";
import styles from "./MarketHub.module.css";
import { useHubSound } from "./useHubSound";

type Company = {
  /** File stem inside public/company-logos. */
  file: string;
  symbol: string;
  name: string;
};

/**
 * Eight recognisable tokenized-equity issuers. The artwork is the local,
 * compressed issuer logo set documented in public/company-logos/manifest.json.
 */
const COMPANIES: Company[] = [
  { file: "aapl", symbol: "AAPLx", name: "Apple" },
  { file: "msft", symbol: "MSFTx", name: "Microsoft" },
  { file: "nvda", symbol: "NVDAx", name: "NVIDIA" },
  { file: "amzn", symbol: "AMZNx", name: "Amazon" },
  { file: "tsla", symbol: "TSLAx", name: "Tesla" },
  { file: "googl", symbol: "GOOGLx", name: "Alphabet" },
  { file: "meta", symbol: "METAx", name: "Meta" },
  { file: "jpm", symbol: "JPMx", name: "JPMorgan Chase" },
];

/* ------------------------------------------------------------------ *
 * Isometric hairline geometry
 *
 * The board is a short throw of the classic Hairline "Hub" figure:
 * eight tilted tiles around a raised centre, booleans resolved by a
 * painter's sort and a silhouette hull rather than a 3D engine.
 * ------------------------------------------------------------------ */

type Vec2 = [number, number];
type Vec3 = [number, number, number];
type RingPoint = { u: number; v: number; nu: number; nv: number };

const RAD = Math.PI / 180;
const round2 = (n: number) => Math.round(n * 100) / 100;

const CAM = { az: 45 * RAD, k: 0.5, S: 1.76, ox: 0, oy: 0 };
const COS_AZ = Math.cos(CAM.az);
const SIN_AZ = Math.sin(CAM.az);
const Z_FACTOR = Math.sqrt(1 - CAM.k * CAM.k);

function project(x: number, y: number, z: number): Vec2 {
  const sx = x * COS_AZ - y * SIN_AZ;
  const sy = x * SIN_AZ + y * COS_AZ;
  return [CAM.ox + CAM.S * sx, CAM.oy + CAM.S * (sy * CAM.k - z * Z_FACTOR)];
}

function fitCamera(points: Vec3[], cx: number, cy: number) {
  CAM.ox = 0;
  CAM.oy = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    const [x, y] = project(...point);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  CAM.ox = cx - (minX + maxX) / 2;
  CAM.oy = cy - (minY + maxY) / 2;
}

/** A rounded rectangle sampled into a world-space ring with surface normals. */
function roundedRing(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  radius: number,
  steps = 5,
): RingPoint[] {
  const r = Math.max(0, Math.min(radius, (u1 - u0) / 2, (v1 - v0) / 2));
  const corners: Array<[number, number, number]> = [
    [u1 - r, v1 - r, 0],
    [u0 + r, v1 - r, 90],
    [u0 + r, v0 + r, 180],
    [u1 - r, v0 + r, 270],
  ];
  const ring: RingPoint[] = [];
  for (const [cu, cv, start] of corners) {
    for (let step = 0; step <= steps; step += 1) {
      const angle = (start + (90 * step) / steps) * RAD;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      ring.push({ u: cu + r * ca, v: cv + r * sa, nu: ca, nv: sa });
    }
  }
  return ring;
}

function convexHull(points: Vec2[]): Vec2[] {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [];
  const upper: Vec2[] = [];
  for (const point of sorted) {
    while (
      lower.length > 1 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = sorted[index];
    while (
      upper.length > 1 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

const atHeight = (ring: RingPoint[], z: number): Vec2[] =>
  ring.map((point) => project(point.u, point.v, z));

const facesViewer = (point: RingPoint) =>
  point.nu * SIN_AZ + point.nv * COS_AZ >= -1e-6;

/** The visible contiguous stretch of a ring, used for the top crease line. */
function visibleRun(ring: RingPoint[], keep: (p: RingPoint) => boolean) {
  const total = ring.length;
  let start = -1;
  for (let index = 0; index < total; index += 1) {
    const previous = ring[(index + total - 1) % total];
    if (keep(ring[index]) && !keep(previous)) {
      start = index;
      break;
    }
  }
  if (start < 0) return keep(ring[0]) ? ring.slice() : [];
  const run: RingPoint[] = [];
  for (let step = 0; step < total; step += 1) {
    const point = ring[(start + step) % total];
    if (!keep(point)) break;
    run.push(point);
  }
  return run;
}

const polygonPath = (points: Vec2[]) =>
  `M${points.map((point) => `${round2(point[0])} ${round2(point[1])}`).join("L")}Z`;

const polylinePath = (points: Vec2[]) =>
  points.length < 2
    ? ""
    : `M${points.map((point) => `${round2(point[0])} ${round2(point[1])}`).join("L")}`;

const segmentPath = (from: Vec2, to: Vec2) =>
  `M${round2(from[0])} ${round2(from[1])}L${round2(to[0])} ${round2(to[1])}`;

function prismSilhouette(
  ring: RingPoint[],
  inner: RingPoint[] | null,
  zBottom: number,
  zTop: number,
) {
  return {
    silhouette: polygonPath(
      convexHull(atHeight(ring, zTop).concat(atHeight(ring, zBottom))),
    ),
    crease: inner
      ? polylinePath(atHeight(visibleRun(inner, facesViewer), zTop))
      : "",
  };
}

/* Tile radii: half-size, height, hub size, hub height, logo half-size. */
const D = 54;
const HALF = 13;
const THICK = 3.5;
const HUB = 20;
const HUB_THICK = 9;
const EDGE = (3 * D) / 2 - 4;
const LOGO_HALF = 9;

const JITTER: Vec2[] = [
  [1.5, -1.5],
  [-1.5, 1],
  [1, 2],
  [-2, -1],
  [1.5, 1],
  [-1, 1.5],
  [2, -1],
  [-1.5, -2],
];

const CELLS: Vec2[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];

/** Headroom reserved in the frame so the entrance rise never clips. */
const LIFT = 16;

const TILES = CELLS.map(([column, row], index) => {
  const x = column * D + JITTER[index][0];
  const y = row * D + JITTER[index][1];
  return { index, x, y, company: COMPANIES[index] };
});

const framePoints: Vec3[] = [
  [-EDGE, -EDGE, 0],
  [EDGE, -EDGE, 0],
  [EDGE, EDGE, 0],
  [-EDGE, EDGE, 0],
];
for (const tile of TILES) {
  framePoints.push([tile.x - HALF, tile.y - HALF, LIFT + THICK]);
  framePoints.push([tile.x + HALF, tile.y + HALF, LIFT + THICK]);
}
fitCamera(framePoints, 200, 166);

/** Tight frame around the projected artwork so the layout has no dead space. */
const VIEW_BOX = (() => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of framePoints) {
    const [x, y] = project(...point);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const pad = 4;
  return `${round2(minX - pad)} ${round2(minY - pad)} ${round2(
    maxX - minX + pad * 2,
  )} ${round2(maxY - minY + pad * 2)}`;
})();

const HUB_SILHOUETTE = convexHull(
  (
    [
      [-HUB, -HUB],
      [HUB, -HUB],
      [HUB, HUB],
      [-HUB, HUB],
    ] as Vec2[]
  ).flatMap(([x, y]) => [project(x, y, 0), project(x, y, HUB_THICK)]),
);

function insideQuad(quad: Vec2[], [px, py]: Vec2) {
  let sign = 0;
  for (let index = 0; index < quad.length; index += 1) {
    const a = quad[index];
    const b = quad[(index + 1) % quad.length];
    const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    if (cross * sign < 0) return false;
    if (cross) sign = cross;
  }
  return true;
}

type TileShape = {
  index: number;
  company: Company;
  x: number;
  silhouette: string;
  crease: string;
  logoMatrix: string;
  hitPoints: string;
  link: string;
  key: number;
};

const TILE_SHAPES: TileShape[] = TILES.map((tile) => {
  const ring = roundedRing(
    tile.x - HALF,
    tile.y - HALF,
    tile.x + HALF,
    tile.y + HALF,
    5,
  );
  const innerRing = roundedRing(
    tile.x - HALF + 1.3,
    tile.y - HALF + 1.3,
    tile.x + HALF - 1.3,
    tile.y + HALF - 1.3,
    4,
  );
  const { silhouette, crease } = prismSilhouette(ring, innerRing, 0, THICK);

  const corner = project(tile.x - LOGO_HALF, tile.y - LOGO_HALF, THICK);
  const acrossX = project(tile.x + LOGO_HALF, tile.y - LOGO_HALF, THICK);
  const acrossY = project(tile.x - LOGO_HALF, tile.y + LOGO_HALF, THICK);
  const logoMatrix = `matrix(${acrossX[0] - corner[0]} ${
    acrossX[1] - corner[1]
  } ${acrossY[0] - corner[0]} ${acrossY[1] - corner[1]} ${corner[0]} ${
    corner[1]
  })`;

  const hit = (
    [
      [-HALF - 2, -HALF - 2],
      [HALF + 2, -HALF - 2],
      [HALF + 2, HALF + 2],
      [-HALF - 2, HALF + 2],
    ] as Vec2[]
  )
    .map(([dx, dy]) => project(tile.x + dx, tile.y + dy, THICK))
    .map((point) => point.join(","))
    .join(" ");

  // Link runs from the hub edge to the tile edge, hidden behind both solids.
  const reach = Math.max(Math.abs(tile.x), Math.abs(tile.y));
  const tileEdge = 1 - HALF / reach;
  let start = HUB / reach;
  while (
    start < tileEdge - 0.05 &&
    insideQuad(HUB_SILHOUETTE, project(tile.x * start, tile.y * start, 0))
  ) {
    start += 0.005;
  }
  const from = Math.min(start + 0.01, tileEdge - 0.1);

  return {
    index: tile.index,
    company: tile.company,
    x: tile.x,
    silhouette,
    crease,
    logoMatrix,
    hitPoints: hit,
    link: segmentPath(
      project(tile.x * from, tile.y * from, 0),
      project(tile.x * tileEdge, tile.y * tileEdge, 0),
    ),
    key: tile.x + tile.y,
  };
});

const HUB_RING = roundedRing(-HUB, -HUB, HUB, HUB, 8);
const HUB_INNER = roundedRing(
  -HUB + 1.4,
  -HUB + 1.4,
  HUB - 1.4,
  HUB - 1.4,
  6.6,
);
const HUB_PRISM = prismSilhouette(HUB_RING, HUB_INNER, 0, HUB_THICK);
const HUB_INSET = roundedRing(-HUB + 3.2, -HUB + 3.2, HUB - 3.2, HUB - 3.2, 5);
const HUB_INSET_PATH = polylinePath(
  atHeight(HUB_INSET.concat(HUB_INSET.slice(0, 1)), HUB_THICK),
);

const HUB_MARK_HALF = 17;
const markCorner = project(-HUB_MARK_HALF, -HUB_MARK_HALF, HUB_THICK);
const markAcrossX = project(HUB_MARK_HALF, -HUB_MARK_HALF, HUB_THICK);
const markAcrossY = project(-HUB_MARK_HALF, HUB_MARK_HALF, HUB_THICK);
const HUB_MARK_MATRIX = `matrix(${markAcrossX[0] - markCorner[0]} ${
  markAcrossX[1] - markCorner[1]
} ${markAcrossY[0] - markCorner[0]} ${markAcrossY[1] - markCorner[1]} ${
  markCorner[0]
} ${markCorner[1]})`;
const HUB_MARK_SCALE = 0.034;

const GRID_PATH = (() => {
  let path = "";
  for (let line = -EDGE; line <= EDGE + 1; line += D / 2) {
    path += segmentPath(project(line, -EDGE, 0), project(line, EDGE, 0));
    path += segmentPath(project(-EDGE, line, 0), project(EDGE, line, 0));
  }
  return path;
})();

const DRAW_ORDER: Array<{
  kind: "tile" | "hub";
  key: number;
  tile?: TileShape;
}> = [
  ...TILE_SHAPES.map((tile) => ({
    kind: "tile" as const,
    key: tile.key,
    tile,
  })),
  { kind: "hub" as const, key: 0 },
].sort((a, b) => a.key - b.key);

const KITE_MARK = (
  <>
    <path d="M2 6.5C7.5 1.5 16.5 1.2 25.5 4.2C20.2 6.2 15.2 7.8 9.5 8.5C6.2 8.9 3.6 8.1 2 6.5Z" />
    <path d="M5.5 11.2C11.2 8.2 19.2 8.2 26.5 10.6C21.8 12.6 16.5 13.8 11.2 13.8C8.4 13.8 6.6 12.8 5.5 11.2Z" />
    <path d="M8.5 15.2C11.8 14.4 16.2 14.8 19.5 16.5C17.2 19.4 12.8 20.8 9.2 19.6C7.6 19.1 7.1 16.8 8.5 15.2Z" />
  </>
);

export function MarketHub({
  ready = false,
  animate = false,
}: {
  ready?: boolean;
  animate?: boolean;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const { enabled, supported, toggle, playTile } = useHubSound();
  const entrance = animate ? (ready ? styles.ready : styles.pending) : "";

  const description = `Eight tokenized equity tiles — ${COMPANIES.map(
    (company) => company.name,
  ).join(", ")} — linked to a central Kite hub.`;

  return (
    <div className={styles.stage}>
      <figure className={styles.figure} role="img" aria-label={description}>
        <svg
          className={styles.canvas}
          viewBox={VIEW_BOX}
          aria-hidden="true"
          focusable="false"
        >
          <path className={styles.grid} d={GRID_PATH} />

          <g className={styles.links}>
            {TILE_SHAPES.map((tile) => (
              <g key={tile.index}>
                <path className={styles.link} d={tile.link} />
                <path
                  className={`${styles.linkSolid} ${
                    hovered === tile.index ? styles.linkOn : ""
                  }`}
                  d={tile.link}
                />
              </g>
            ))}
          </g>

          {DRAW_ORDER.map((item) => {
            if (item.kind === "hub") {
              return (
                <g key="hub">
                  <path className={styles.hubPlate} d={HUB_PRISM.silhouette} />
                  <path className={styles.hubCrease} d={HUB_PRISM.crease} />
                  <path className={styles.hubInset} d={HUB_INSET_PATH} />
                  <g transform={HUB_MARK_MATRIX} className={styles.hubMark}>
                    <g
                      transform={`translate(0.06 0.17) scale(${HUB_MARK_SCALE})`}
                    >
                      {KITE_MARK}
                    </g>
                  </g>
                </g>
              );
            }

            const tile = item.tile as TileShape;
            return (
              <g
                key={tile.index}
                className={`${styles.tile} ${entrance}`}
                style={{ "--order": tile.index } as CSSProperties}
                onPointerEnter={() => {
                  setHovered(tile.index);
                  playTile(tile.index, tile.x);
                }}
                onPointerLeave={() =>
                  setHovered((current) =>
                    current === tile.index ? null : current,
                  )
                }
              >
                <polygon className={styles.hit} points={tile.hitPoints} />
                <g
                  className={`${styles.tileBody} ${
                    hovered === tile.index ? styles.tileUp : ""
                  }`}
                >
                  <path className={styles.plate} d={tile.silhouette} />
                  <path className={styles.crease} d={tile.crease} />
                  <image
                    className={styles.logo}
                    href={`/company-logos/${tile.company.file}.webp`}
                    x={0}
                    y={0}
                    width={1}
                    height={1}
                    preserveAspectRatio="none"
                    transform={tile.logoMatrix}
                  />
                </g>
              </g>
            );
          })}
        </svg>
      </figure>

      <button
        type="button"
        className={styles.soundToggle}
        aria-pressed={enabled}
        aria-label={
          enabled ? "Turn market hub sound off" : "Turn market hub sound on"
        }
        onClick={toggle}
        disabled={!supported}
      >
        <svg
          className={styles.soundIcon}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M4 9.4h3.1L11.8 5.6v12.8L7.1 14.6H4z" />
          <g className={styles.soundWaves}>
            <path d="M15.2 9.1a4.3 4.3 0 0 1 0 5.8" />
            <path d="M17.8 6.7a7.8 7.8 0 0 1 0 10.6" />
          </g>
          <path
            className={styles.soundSlash}
            d="M15.6 9.2l5 5.6M20.6 9.2l-5 5.6"
          />
        </svg>
        
      </button>
    </div>
  );
}
