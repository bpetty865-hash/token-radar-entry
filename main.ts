// Token Radar: rank pre-token protocols by what their token would be worth, and say how to farm each.
//
// node main.ts [--input <snapshot.json|dir>] [--output <dir>]
//
// Reads the sealed snapshot, prices every protocol that records no token, writes:
//   <out>/board.json   the ranked board the scorer reads
//   <out>/data.js      the same board as one script the page reads (no fetch, no network)
//   <out>/dashboard/   index.html, app.css, app.js
//   <out>/screenshots/ the three images this repository ships
//   <out>/dossier.json the screenshots plus the page's source text, via vendor/makefun-board.ts
//
// Outside the scorer, --output defaults to $MAKEFUN_OUTPUT_DIR or ./out.

import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardProblem, buildBoard, dataFile, readSnapshot } from './lib/radar.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));
const flag = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && process.argv[at + 1] !== undefined) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
};

const input = flag('input', '/input');
const snapshotFile = input.endsWith('.json') ? input : join(input, 'snapshot.json');
if (!existsSync(snapshotFile)) {
  console.error(`token radar: no snapshot at ${snapshotFile}; pass --input <snapshot.json|dir>`);
  process.exit(2);
}
const out = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? 'out');

const snapshot = readSnapshot(snapshotFile);
const board = buildBoard(snapshot);
const problem = boardProblem(board.rows, snapshot);
if (problem !== null) {
  console.error(`token radar: refusing to write a board the gate rejects: ${problem}`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: 'peer-multiple/1', as_of: snapshot.as_of, rows: board.rows })}\n`);
writeFileSync(join(out, 'data.js'), dataFile(snapshot, board));

const copyInto = (name: string): string[] => {
  const from = join(root, name);
  const to = join(out, name);
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const entry of readdirSync(from)) {
    if (entry.startsWith('.')) continue;
    if (!statSync(join(from, entry)).isFile()) continue;
    copyFileSync(join(from, entry), join(to, entry));
    copied.push(entry);
  }
  return copied;
};

copyInto('dashboard');
const shots = copyInto('screenshots');
if (shots.length < 3) {
  console.error(`token radar: screenshots/ holds ${shots.length}; the gate wants 3 or 4`);
  process.exit(1);
}

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const leaders = board.rows.slice(0, 3).map((r) => `#${r.rank} ${r.name} $${Math.round(r.implied / 1e6)}M`).join(', ');
console.log(
  `token radar: ${snapshot.protocols.length} protocols, ${board.watchlist_size} on the watchlist, ` +
    `${board.rows.length} rows (${board.early_size} below the floor, ${board.below_floor_size} under $${snapshot.floor_usd / 1e6}M)`,
);
console.log(`token radar: leaders ${leaders}`);
console.log(`token radar: wrote ${out}/board.json, data.js, dashboard/, screenshots/ (${shots.length}) and dossier.json`);
