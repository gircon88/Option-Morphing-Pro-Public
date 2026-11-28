import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { OptionLeg, OptionType } from '../types';
import {
  commitTicker,
  ownPortfolio,
  ownsPortfolio,
  portfolioKey,
  PortfolioIdentity,
  saveableLegs,
  UNOWNED,
} from './portfolioIdentity';

/**
 * F2 (audit 68bcece7): accepting an imported portfolio takes its slice targets
 * from the file, whole.
 *
 * F1 made an import ONE commit — the file's legs arrive owned by the file's
 * ticker — and that is what keeps the load effect from reading the stored record
 * back over the import. It has a consequence F1 did not address: the load
 * effect's `setPriceSlices([])` is part of the very branch that gets skipped, so
 * for an import the handler is the ONLY place the ticker being left can lose its
 * slice targets. The handler set them conditionally — `if (Array.isArray(...))` —
 * so a file that omits `priceSlices` (every legacy export predates the field) or
 * carries something that is not an array left the previous ticker's slices on
 * screen. The imported position owns the new ticker, so the save effect, whose
 * dependency list carries `priceSlices`, filed them under it: an AAPL position
 * imported from a legacy file woke up with NVDA's slice targets, on the chart and
 * in AAPL's own record.
 *
 * The fix is one line: the import commits the slices unconditionally — the
 * imported array, or `[]` when the file omitted them or they are not an array.
 * The file owns the position it describes, slices included; a file without them
 * describes a position without them.
 *
 * As in `portfolioIdentityF1`, the transition is replayed against a
 * transcription of the handler's rules, and the old conditional is kept so the
 * sequences show the leak itself rather than only its absence: a regression test
 * that passes against both the fix and the bug is not pinning the fix. `App.tsx`
 * itself is component code this project's node-environment vitest cannot mount,
 * so the handler is also pinned by reading the source.
 */
const here = dirname(fileURLToPath(import.meta.url));
const APP_PATH = resolve(here, '..', 'App.tsx');

/** Source with comment lines blanked, so a needle cannot match prose. */
const code = () =>
  readFileSync(APP_PATH, 'utf8')
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`App.tsx no longer contains "${needle}". The import wiring moved; this test has to be re-read against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

const leg = (id: string, strike: number): OptionLeg => ({
  id,
  symbol: 'NVDA',
  type: OptionType.CALL,
  strike,
  expiration: '2026-12-18',
  side: 'BUY',
  quantity: 1,
  price: 4.2,
  iv: 35,
  isLocked: true,
  isActive: true,
});

/** A file as it arrives out of `JSON.parse`: a legacy export has no
 *  `priceSlices` at all, and a corrupt one can have anything where they live. */
interface ImportFile {
  symbol: string;
  legs: OptionLeg[];
  priceSlices?: unknown;
}

/** What the save effect writes: the legs AND the slices on screen. */
const savedSlices = (store: Map<string, string>, ticker: string): number[] | null => {
  const raw = store.get(portfolioKey(ticker));
  return raw ? (JSON.parse(raw) as { priceSlices: number[] }).priceSlices : null;
};

/**
 * The workspace over one question: which slices survive an import. Load, import
 * and save are transcriptions of the load effect, `handleImportPortfolio` and
 * the save effect of `App.tsx`. `rule` selects the import's slice commit:
 * `'current'` is the fix, `'pre-f2'` is the conditional that let the previous
 * ticker's slices survive a file that carried none.
 */
class Workspace {
  draft = '';
  ticker = '';
  position: PortfolioIdentity<OptionLeg[]> = UNOWNED;
  priceSlices: number[] = [];

  constructor(private store: Map<string, string>, private rule: 'current' | 'pre-f2') {}

  /** The load effect, on the commit that moved `symbol`. */
  load(): void {
    const next = this.ticker;
    if (!next) return;
    if (!ownsPortfolio(this.position, next)) {
      this.draft = next;
      this.position = UNOWNED;
      this.priceSlices = [];
      const saved = this.store.get(portfolioKey(next));
      if (saved) {
        const parsed = JSON.parse(saved) as { legs: OptionLeg[]; priceSlices: number[] };
        this.position = ownPortfolio(Array.isArray(parsed.legs) ? parsed.legs : [], next);
        if (Array.isArray(parsed.priceSlices)) this.priceSlices = parsed.priceSlices;
      } else {
        this.position = ownPortfolio([], next);
      }
    }
  }

  commit(raw: string): boolean {
    const next = commitTicker(raw);
    if (!next) return false;
    this.draft = next;
    if (next === this.ticker) return true;
    this.ticker = next;
    this.load();
    return true;
  }

  /** `handleImportPortfolio`: file position and ticker as ONE commit, then the effect. */
  importPortfolio(file: ImportFile): void {
    const imported = commitTicker(file.symbol);
    if (!imported) return;
    this.ticker = imported;
    this.draft = imported;
    if (Array.isArray(file.legs)) this.position = ownPortfolio(file.legs, imported);
    const importedSlices: number[] = Array.isArray(file.priceSlices) ? (file.priceSlices as number[]) : [];
    this.priceSlices = this.rule === 'pre-f2'
      ? (Array.isArray(file.priceSlices) ? importedSlices : this.priceSlices) // `if (Array.isArray(...)) setPriceSlices(...)`
      : importedSlices; // the fix: always commit, `[]` when omitted or invalid
    // The load effect fires on the commit and skips everything — the import
    // already owns the ticker (F1). Which is exactly why the old conditional
    // had no net under it.
    this.load();
  }

  /** The save effect: ownership-gated, and it writes the slices on screen. */
  save(): void {
    const owned = saveableLegs(this.position, this.ticker);
    if (owned === null) return;
    this.store.set(
      portfolioKey(this.ticker),
      JSON.stringify({ legs: owned, priceSlices: this.priceSlices }),
    );
  }
}

// ---------------------------------------------------------------------------

describe('F2: an import’s slices come from the file, whole', () => {
  it('leaves no slice of the previous ticker behind a file that carries none', () => {
    const store = new Map([[portfolioKey('NVDA'), JSON.stringify({ legs: [leg('nvda-1', 100)], priceSlices: [170, 180] })]]);
    const ws = new Workspace(store, 'current');
    ws.commit('NVDA');
    expect(ws.priceSlices).toEqual([170, 180]);

    // A legacy export: a position and a ticker, no slices field at all.
    ws.importPortfolio({ symbol: 'AAPL', legs: [leg('file-1', 240)] });
    expect(ownsPortfolio(ws.position, 'AAPL')).toBe(true); // the position still lands owned (F1 intact)
    expect(ws.priceSlices).toEqual([]);
    ws.save();
    // The leak itself, closed: what the ownership-gated save files under AAPL is
    // no slices, not the NVDA targets left on screen by the conditional.
    expect(savedSlices(store, 'AAPL')).toEqual([]);

    // Something that is not an array where the slices live behaves like no field.
    ws.importPortfolio({ symbol: 'MSFT', legs: [leg('file-2', 400)], priceSlices: '350,360' });
    expect(ws.priceSlices).toEqual([]);

    // And a file that DOES carry slices still imports them — legacy and current
    // exports with a valid array keep working exactly as before.
    ws.importPortfolio({ symbol: 'AMD', legs: [leg('file-3', 120)], priceSlices: [110, 130] });
    expect(ws.priceSlices).toEqual([110, 130]);
  });

  it('shows what the old conditional did — the previous ticker’s slices survive and get filed', () => {
    const store = new Map([[portfolioKey('NVDA'), JSON.stringify({ legs: [leg('nvda-1', 100)], priceSlices: [170, 180] })]]);
    const old = new Workspace(store, 'pre-f2');
    old.commit('NVDA');
    old.importPortfolio({ symbol: 'AAPL', legs: [leg('file-1', 240)] });
    // `if (Array.isArray(json.priceSlices))` left what was already on screen, and
    // the load effect that would otherwise clear it stays deliberately silent on
    // an owned import. The position says AAPL, so nothing downstream can tell.
    expect(old.priceSlices).toEqual([170, 180]);
    old.save();
    expect(savedSlices(store, 'AAPL')).toEqual([170, 180]); // NVDA's targets, in AAPL's record
  });

  it('pins the import handler’s unconditional slice commit in App.tsx', () => {
    const source = code();
    const handler = sliceBetween(source, 'const handleImportPortfolio =', 'reader.readAsText(file);');
    expect(handler).toContain('setPriceSlices(Array.isArray(json.priceSlices) ? json.priceSlices : []);');
    expect(handler).not.toContain('if (Array.isArray(json.priceSlices))');
    // The safeguards this sits on are untouched: the file's legs arrive owned by
    // the file's ticker (F1's one commit), and a plain ticker switch still clears
    // the slices through the load effect.
    expect(handler).toContain('showPosition(ownPortfolio(json.legs, importedSymbol));');
    expect(handler).toContain('setSymbol(importedSymbol);');
    expect(source).toContain('setPriceSlices([]);');
  });
});
