// The radar's arithmetic: read the snapshot, price a future token, plan the farm.
//
// The value model avoids invented constants. A pre-token protocol is priced at the multiple its own
// category already pays: the median of market_cap / TVL across the snapshot's protocols in that
// category whose token does trade. Two of the snapshot's own figures then move it — seven-day TVL
// growth and how long the protocol has run without a token — and nothing else does. A category with
// no traded peer falls back to the snapshot-wide median, and the row says which of the two it used.

import { readFileSync } from 'node:fs';

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {}

const DAY = 86_400_000;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/** The model's tunables, all named on the page so a reader can disagree with each one. */
export const TUNING = {
  growth_weight: 0.5,
  growth_clamp: 60,
  age_half_life_days: 540,
  age_floor: 0.55,
  age_ceiling: 1.15,
  multiple_floor: 0.02,
  multiple_ceiling: 3,
  min_peers: 3,
};

export const MODEL_NAME = 'peer-multiple/1';

/** A pre-token protocol is one DefiLlama records no token for at all. */
export const recordsNoToken = (p: Protocol): boolean =>
  p.symbol === null && p.gecko_id === null && p.mcap_usd === null;

/** A protocol whose token trades and whose figures give a usable multiple of TVL. */
const pricesMultiple = (p: Protocol): boolean =>
  p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !recordsNoToken(p);

export const median = (values: number[]): number => {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/** Each category's observed multiple of TVL, and the snapshot-wide one, from traded tokens only. */
export interface Peers {
  by_category: Map<string, { multiple: number; n: number }>;
  overall: { multiple: number; n: number };
}

export function peerMultiples(snapshot: Snapshot): Peers {
  const grouped = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (!pricesMultiple(p)) continue;
    const m = p.mcap_usd! / p.tvl_usd;
    if (!Number.isFinite(m) || m <= 0) continue;
    all.push(m);
    const key = (p.category ?? '').trim().toLowerCase();
    if (key === '') continue;
    const list = grouped.get(key);
    if (list === undefined) grouped.set(key, [m]);
    else list.push(m);
  }
  const by_category = new Map<string, { multiple: number; n: number }>();
  for (const [key, values] of grouped) {
    if (values.length < TUNING.min_peers) continue;
    by_category.set(key, { multiple: clamp(median(values), TUNING.multiple_floor, TUNING.multiple_ceiling), n: values.length });
  }
  return {
    by_category,
    overall: { multiple: clamp(median(all), TUNING.multiple_floor, TUNING.multiple_ceiling), n: all.length },
  };
}

export interface Score {
  implied: number;
  multiple: number;
  multiple_basis: 'category peers' | 'snapshot median';
  peer_count: number;
  growth_pct: number;
  growth_factor: number;
  age_days: number | null;
  age_factor: number;
}

export function scoreProtocol(p: Protocol, snapshot: Snapshot, peers: Peers): Score {
  const key = (p.category ?? '').trim().toLowerCase();
  const peer = peers.by_category.get(key);
  const basis = peer === undefined ? 'snapshot median' : 'category peers';
  const multiple = peer === undefined ? peers.overall.multiple : peer.multiple;
  const peer_count = peer === undefined ? peers.overall.n : peer.n;

  const growth_pct = clamp(p.change_7d ?? 0, -TUNING.growth_clamp, TUNING.growth_clamp);
  const growth_factor = 1 + (growth_pct / 100) * TUNING.growth_weight;

  const age_days = p.listed_at === null ? null : ageInDays(snapshot.as_of, p.listed_at);
  // A long run with no token is evidence the protocol is real and its launch is not priced in yet,
  // so value rises with age to a ceiling; a brand-new protocol gets the floor.
  const age_factor =
    age_days === null
      ? (TUNING.age_floor + TUNING.age_ceiling) / 2
      : clamp(
          TUNING.age_floor + (TUNING.age_ceiling - TUNING.age_floor) * (age_days / (age_days + TUNING.age_half_life_days)),
          TUNING.age_floor,
          TUNING.age_ceiling,
        );

  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growth_factor * age_factor));
  return {
    implied,
    multiple: round(multiple, 4),
    multiple_basis: basis,
    peer_count,
    growth_pct: round(growth_pct, 2),
    growth_factor: round(growth_factor, 4),
    age_days,
    age_factor: round(age_factor, 4),
  };
}

export function ageInDays(asOf: string, listedAt: string): number | null {
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY));
}

export interface Row extends Score {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  symbol: string | null;
  watchlist: boolean;
  farm_steps: string[];
}

/** The snapshot's version marker: a name that ends in one is another protocol's pool, not a launch. */
const VERSIONED_NAME = /\s(v\d+|\d+\.\d+)$/i;
const EXCHANGES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];
const NOT_A_LAUNCH = new Set(['cex', 'bridge', 'canonical bridge', 'liquid staking', 'liquid restaking', 'restaked btc']);

/** Whether a protocol is a subject the radar may rank: no token, no exchange product, no pool. */
export function rankable(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  const category = (p.category ?? '').trim().toLowerCase();
  if (NOT_A_LAUNCH.has(category)) return false;
  if (VERSIONED_NAME.test(p.name.trim())) return false;
  const first = p.name.trim().toLowerCase();
  if (EXCHANGES.some((e) => first.startsWith(e))) return false;
  return !/\b(wrapped|staked|staking)\b/i.test(p.name);
}

/** The board's size: the watchlist, then the biggest pre-token protocols below the floor. */
export const EARLY_LIMIT = 260;

export interface Board {
  rows: Row[];
  peers: Peers;
  watchlist_size: number;
  early_size: number;
  below_floor_size: number;
}

export function buildBoard(snapshot: Snapshot, peers: Peers = peerMultiples(snapshot)): Board {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const picked = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) picked.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !picked.has(p.slug) && rankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug))
    .slice(0, EARLY_LIMIT);
  for (const p of early) picked.set(p.slug, p);

  const watchlist = new Set(snapshot.watchlist);
  const scored = [...picked.values()].map((p) => ({ p, score: scoreProtocol(p, snapshot, peers) }));
  scored.sort((a, b) => b.score.implied - a.score.implied || a.p.slug.localeCompare(b.p.slug));

  const rows: Row[] = scored.map(({ p, score }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    symbol: p.symbol,
    watchlist: watchlist.has(p.slug),
    ...score,
    farm_steps: farmPlan(p, score),
  }));

  return {
    rows,
    peers,
    watchlist_size: snapshot.watchlist.length,
    early_size: rows.filter((r) => !r.watchlist).length,
    below_floor_size: rows.filter((r) => r.tvl_usd < snapshot.floor_usd).length,
  };
}

/** The action that fits a category, in the words someone would actually follow. */
function actionFor(p: Protocol, chain: string, capital: number): string {
  const c = (p.category ?? '').toLowerCase();
  if (/lend|cdp|collateral/.test(c)) return `Supply $${capital} of USDC to ${p.name} on ${chain}, borrow a little against it, and leave both positions open.`;
  if (/dex|yield|farm|liquidity/.test(c)) return `Add $${capital} of liquidity to ${p.name}'s deepest pool on ${chain} and leave it in range.`;
  if (/bridge/.test(c)) return `Move $${capital} of USDC to ${chain} through ${p.name} and deploy it inside the app it unlocks.`;
  if (/stak|restak/.test(c)) return `Stake $${capital} of ${chain}'s staking asset through ${p.name} and hold the receipt token.`;
  if (/perp|deriv|option/.test(c)) return `Deposit $${capital} of USDC as margin on ${p.name} and hold one small hedge open.`;
  if (/predict/.test(c)) return `Fund $${capital} and take one position on a market ${p.name} lists.`;
  if (/curator|allocator|vault/.test(c)) return `Deposit $${capital} into a ${p.name} vault on ${chain} and keep the shares.`;
  if (/rwa|real world/.test(c)) return `Mint $${capital} of ${p.name}'s yield asset on ${chain} and hold it in the wallet.`;
  if (/insur/.test(c)) return `Buy $${capital} of cover from ${p.name} on ${chain} and keep the policy active.`;
  if (/stable/.test(c)) return `Mint $${capital} of the stable asset through ${p.name} on ${chain} and hold it.`;
  if (/payment|card/.test(c)) return `Route $${capital} of real spending through ${p.name} on ${chain} and keep the account active.`;
  return `Deposit $${capital} of USDC into ${p.name} on ${chain} and leave the position open.`;
}

/** Capital and holding period, scaled to the protocol's size and how new it is. */
function sizingFor(tvl: number, age: number | null): { capital: number; hold: number } {
  const capital = tvl >= 5e9 ? 250 : tvl >= 1e9 ? 150 : tvl >= 1e8 ? 100 : 50;
  const hold = age === null ? 30 : age < 180 ? 60 : age < 540 ? 45 : 30;
  return { capital, hold };
}

/** Six steps for one protocol: wallet hygiene, the action, upkeep, the hold, the claim, the record. */
export function farmPlan(p: Protocol, score: Score): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const { capital, hold } = sizingFor(p.tvl_usd, score.age_days);
  const gas = capital >= 150 ? 8 : 4;
  const steps = [
    `Create a fresh wallet for this farm alone and write its seed phrase on paper. Cost: about $3 of gas to fund it. Time: 5 minutes.`,
    `${actionFor(p, chain, capital)} Cost: $${capital} of capital plus about $${gas} of gas. Time: 15 minutes.`,
    `Do one more qualifying action every week — a deposit, a borrow, a swap or a governance vote. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Keep the position open for at least ${hold} days so it shows in more than one snapshot of activity. Cost: the $${capital} stays locked in the position. Time: ${hold} days.`,
    `Check ${p.name}'s own site or docs for a points or rewards page, and claim only from the address it publishes there. Cost: no fee to look; never pay to claim. Time: 10 minutes.`,
    `Log the wallet, the dates and every transaction in a file so you can repeat or unwind the farm later. Cost: nothing. Time: 5 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)} ...` : s.length < 20 ? `${s} Keep a record of it.` : s));
}

/** What the gate refuses, or null. The same rules the scorer applies, checked before writing. */
export function boardProblem(board: Row[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, not 100 to 4,000`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `watchlist slugs missing: ${missing.slice(0, 4).join(', ')}`;
  if (slugs.size !== board.length) return 'a slug appears twice';
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `rank ${r.rank} sits at position ${i + 1}`;
    if (i > 0 && r.implied > board[i - 1]!.implied) return `rank ${r.rank} outranks rank ${r.rank - 1} on value`;
    if (!Number.isSafeInteger(r.implied) || r.implied <= 0 || r.implied > 1e14) return `${r.slug} has implied value ${r.implied}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  if (board.length > 1 && new Set(board.map((r) => r.implied)).size === 1) return 'every row carries the same implied value';
  return null;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

/** Protocols whose token already trades: the market's own multiple, which the model borrows. */
export function liveRows(snapshot: Snapshot, limit = 24): LiveRow[] {
  return snapshot.protocols
    .filter((p) => pricesMultiple(p) && (p.category ?? '').toLowerCase() !== 'cex')
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: round(p.mcap_usd! / p.tvl_usd, 3),
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd)
    .slice(0, limit);
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const o = raw as Record<string, unknown>;
  const as_of = o.as_of;
  const source = o.source;
  const floor_usd = o.floor_usd;
  if (typeof as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(as_of)) throw new SnapshotError('snapshot.json has no as_of');
  if (typeof source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof floor_usd !== 'number' || !Number.isSafeInteger(floor_usd) || floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist');

  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  const protocols = (o.protocols as unknown[]).map((v, i) => {
    if (typeof v !== 'object' || v === null) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} has no slug, name or TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? (p.chains as unknown[]).filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return { as_of, source, floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function readSnapshot(path: string): Snapshot {
  return parseSnapshot(readFileSync(path, 'utf8'));
}

/** The dashboard's one script: the board, the peer table and the model's tunables, no network. */
export function dataFile(snapshot: Snapshot, board: Board): string {
  const peers = [...board.peers.by_category].map(([category, v]) => ({ category, multiple: round(v.multiple, 4), n: v.n }));
  const payload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: MODEL_NAME,
    tuning: TUNING,
    peers,
    overall: { multiple: round(board.peers.overall.multiple, 4), n: board.peers.overall.n },
    counts: {
      protocols: snapshot.protocols.length,
      watchlist: board.watchlist_size,
      board: board.rows.length,
      early: board.early_size,
      below_floor: board.below_floor_size,
    },
    rows: board.rows,
    live: liveRows(snapshot),
  };
  return `window.RADAR=${JSON.stringify(payload)};\n`;
}
