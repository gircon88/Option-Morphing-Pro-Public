import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { OptionLeg, OptionType, PricingModel } from '../types';
import {
  commitTicker,
  ownsPortfolio,
  ownPortfolio,
  portfolioKey,
  PortfolioIdentity,
  saveableLegs,
  UNOWNED,
} from './portfolioIdentity';

/**
 * F1: the ticker being typed is not the portfolio being worked on.
 *
 * The header box holds text the user is typing and, until recently, that text WAS
 * the workspace's ticker: every keystroke moved `symbol`, and everything keyed on
 * `symbol` moved with it — the quote request, the chain, the analytics windows and,
 * the part that costs money, the portfolio record. So `NVDA` on screen, a hand on
 * the box and three keystrokes toward `AAPL` read `om_portfolio_A` on the way to
 * `AAPL` and, one render later, saved NVDA's position into `om_portfolio_A`. The
 * record for a ticker nobody selected was overwritten by the position of another,
 * silently, while typing.
 *
 * The old code knew about this and answered with a timer: a boolean plus
 * `setTimeout(0)` around every ticker transition, saying "for the next moment, do
 * not save". A guess about how long React needs to settle, and wrong in both
 * directions — the save effect of the commit that moved the ticker still read the
 * PREVIOUS render's `false`, and the window was also long enough to swallow the
 * legs an import had just written.
 *
 * The fix removes the guess. The box keeps its own state (`tickerDraft`); the
 * ticker the workspace is on (`symbol`) only moves when the user submits it, and
 * the position on screen says which ticker it belongs to (`PortfolioIdentity`,
 * owned by the commit that produced it). A record is then written when the
 * position on screen is the record's own — a property of the data, true in the very
 * commit that moved, with no moment to time and no flag to go stale.
 *
 * Like the other identity files, the module is tested as the pure thing it is, and
 * the sequence it has to survive is replayed against a transcription of `App.tsx`'s
 * transitions (the load effect, the save effect, the import). Where a rule is only
 * visible in what it corrupts, the file also runs the OLD rule over the same
 * sequence and asserts it breaks: a regression test that passes against both the
 * fix and the bug is not pinning the fix. `App.tsx` itself is component code this
 * project's node-environment vitest cannot mount, so its half is pinned by reading
 * the file, as in `insightIdentityF3`, `insightSpotF4` and `selectionIdentityWiring`.
 */
const here = dirname(fileURLToPath(import.meta.url));
const APP_PATH = resolve(here, '..', 'App.tsx');
const TOOLS_PATH = resolve(here, '..', 'components', 'analytics', 'storage.ts');
const TOOL_SHELL_PATH = resolve(here, '..', 'components', 'analytics', 'ToolShell.tsx');

const app = () =>
  readFileSync(APP_PATH, 'utf8')
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');

const toolsStorage = () => readFileSync(TOOLS_PATH, 'utf8');

/** The source, comment lines blanked, so a needle cannot match prose. */
const code = app;

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`App.tsx no longer contains "${needle}". The portfolio wiring moved; this test has to be re-read against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

// ---------------------------------------------------------------------------
// A workspace, in the two rules, over the same keystrokes.
// ---------------------------------------------------------------------------

const leg = (over: Partial<OptionLeg> = {}): OptionLeg => ({
  id: 'l1',
  symbol: 'NVDA',
  type: OptionType.CALL,
  strike: 100,
  expiration: '2026-12-18',
  side: 'BUY',
  quantity: 1,
  price: 4.2,
  iv: 35,
  isLocked: true,
  isActive: true,
  ...over,
});

const nvdaLeg = leg({ id: 'nvda-1', strike: 100 });
const nvdaLeg2 = leg({ id: 'nvda-2', strike: 105 });
const aaplLeg = leg({ id: 'aapl-1', strike: 240 });
const importedLeg = leg({ id: 'file-1', strike: 180 });

/** What one ticker's record holds. Mirrors `StoredPortfolio`. */
interface Stored {
  symbol: string;
  legs: OptionLeg[];
  pricingModel: PricingModel;
  priceSlices: number[];
  analysis: string;
}

const stored = (symbol: string, legs: OptionLeg[]): Stored => ({
  symbol,
  legs,
  pricingModel: PricingModel.BLACK_SCHOLES,
  priceSlices: [90, 100, 110],
  analysis: '',
});

/** Every write, as `<key> <- <leg ids>`, oldest first: the audit trail the audit reads. */
type Trail = string[];

/** The record's legs as they landed on disk. */
const storedLegs = (store: Map<string, string>, ticker: string): OptionLeg[] | null => {
  const raw = store.get(portfolioKey(ticker));
  return raw ? (JSON.parse(raw) as Stored).legs : null;
};

const ids = (legs: OptionLeg[]) => legs.map(l => l.id).join('+');

/**
 * The workspace as `App.tsx` runs it now: `draft` is the box, `ticker` is the
 * committed selection, and the position carries the ticker that produced it. Every
 * method is a transcription of one effect or handler, in that handler's order.
 */
class Workspace {
  draft = '';
  ticker = '';
  position: PortfolioIdentity<OptionLeg[]> = UNOWNED;
  priceSlices: number[] = [];
  readonly writes: Trail = [];
  readonly requests: string[] = [];

  constructor(private store: Map<string, string>) {}

  /** `handleSearch` / `selectFromHistory` / an import: the one door into `symbol`. */
  commit(raw: string): boolean {
    const next = commitTicker(raw);
    if (!next) return false;
    // The box shows what was typed, spelled the way the workspace spells it, and the
    // data request is asked for the same string the record is keyed on.
    this.draft = next;
    this.requests.push(next);
    if (next === this.ticker) return true; // a re-submit of the same ticker: no transition
    this.ticker = next;
    this.load();
    return true;
  }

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
        const parsed = JSON.parse(saved) as Stored;
        this.position = ownPortfolio(Array.isArray(parsed.legs) ? parsed.legs : [], next);
        if (parsed.priceSlices) this.priceSlices = parsed.priceSlices;
      } else {
        this.position = ownPortfolio([], next);
      }
    }
  }

  /** The legs on screen, spelled the way `App.tsx` spells them: always an array, empty
   *  when the position has been taken off screen. */
  get legs(): OptionLeg[] {
    return this.position.value ?? [];
  }

  /** The save effect. */
  save(): void {
    const owned = saveableLegs(this.position, this.ticker);
    if (owned === null) return;
    this.writes.push(`${portfolioKey(this.ticker)} <- ${ids(owned)}`);
    this.store.set(
      portfolioKey(this.ticker),
      JSON.stringify(stored(this.ticker, owned)),
    );
  }

  /** `handleImportPortfolio`: file legs and ticker as ONE commit, then the effect. */
  importPortfolio(file: { symbol: string; legs: OptionLeg[]; priceSlices?: number[] }): void {
    const imported = commitTicker(file.symbol);
    if (!imported) return;
    this.draft = imported;
    // F2: the file's slices commit with the position — a file that omits them, or
    // carries something that is not an array, is a position with NO slices, because
    // the load effect's reset below deliberately never fires for an import.
    this.priceSlices = Array.isArray(file.priceSlices) ? file.priceSlices : [];
    this.position = ownPortfolio(file.legs, imported);
    this.requests.push(imported);
    this.ticker = imported;
    this.load();
  }

  /** `handleAddStock`: a new leg, on the ticker the workspace is committed to. */
  addLeg(next: OptionLeg): void {
    this.position = ownPortfolio([...this.legs, next], this.ticker);
    this.save();
  }

  /** A board moving the workspace to a ticker with a position of its own. */
  showPositionFromBoard(legs: OptionLeg[], boardTicker: string): void {
    const next = commitTicker(boardTicker);
    if (!next) return;
    this.ticker = next;
    this.draft = next;
    this.position = ownPortfolio(legs, next);
    this.save();
  }
}

/**
 * The rule before F1: the key is the text in the box, the position written under it
 * is whatever is on screen, and a boolean plus `setTimeout(0)` is trusted to keep
 * the two apart. Kept here so the sequences below show what the old code did,
 * rather than only what the new one does not: a regression test that passes against
 * both the fix and the bug is not pinning the fix.
 */
class LegacyWorkspace {
  symbol = '';
  legs: OptionLeg[] = [];
  restoring = false;
  readonly writes: Trail = [];

  constructor(private store: Map<string, string>) {}

  /** Every keystroke: the box IS the ticker, and the effect pair runs again. */
  type(raw: string): void {
    this.symbol = raw.trim().toUpperCase();
    if (!this.symbol) return;
    // The load effect runs first (it is declared first) and asks for the lock; the
    // SAVE effect of the same commit reads that lock as the PREVIOUS render left it,
    // which after a settled moment is `false`. So the position the ticker is leaving
    // is written under the ticker being entered.
    const lockAsThisCommitSeesIt = this.restoring;
    this.restoring = true;
    const saved = this.store.get(portfolioKey(this.symbol));
    const loaded: OptionLeg[] = saved ? (JSON.parse(saved) as Stored).legs : [];
    this.save(lockAsThisCommitSeesIt);
    // The load effect's own state updates then settle, and the timer clears the lock.
    this.legs = loaded;
    this.restoring = false; // `setTimeout(0)` — gone before the next real arrival
  }

  /** Any later change — a leg edit, a price tick — reaches the same save effect. */
  save(lock: boolean = this.restoring): void {
    // The old effect's own guards, kept. `lock` is the flag as the commit that is
    // running sees it, which is not what `type` has just set it to.
    if (lock || !this.symbol || !this.legs.length) return;
    this.writes.push(`${portfolioKey(this.symbol)} <- ${ids(this.legs)}`);
    this.store.set(portfolioKey(this.symbol), JSON.stringify(stored(this.symbol, this.legs)));
  }
}

// ---------------------------------------------------------------------------

describe('F1: the ticker is read, written and requested by its committed spelling', () => {
  it('keys a record on the committed ticker, in the spelling every reader already uses', () => {
    // The analytics tools' `loadPortfolio`/`savePortfolio` build
    // `om_portfolio_${symbol.toUpperCase()}`. One ticker, one key, for as long as
    // `om_portfolio_*` is what sits in localStorage.
    expect(portfolioKey('NVDA')).toBe('om_portfolio_NVDA');
    expect(portfolioKey(' nvda ')).toBe('om_portfolio_NVDA');
    for (const toolsLine of [toolsStorage(), app()]) {
      expect(toolsLine).toContain('portfolioKey(');
    }
    expect(toolsStorage()).not.toContain('om_portfolio_${symbol.toUpperCase()}');
    expect(toolsStorage()).not.toContain('om_portfolio_${portfolio.symbol.toUpperCase()}');
  });

  it('commits a typed string to one spelling, so the box cannot name a record twice', () => {
    // The draft is where stray spacing comes from: a paste with whitespace around it,
    // a lowercase line, a shift-key miss. Each has to arrive at the record the user
    // already has open, not beside it.
    const key = portfolioKey('NVDA');
    for (const typed of ['nvda', '  nvda  ', 'NvDa', '\tnvda\n']) {
      const committed = commitTicker(typed);
      expect(committed, `${typed} did not commit`).toBe('NVDA');
      expect(portfolioKey(committed!)).toBe(key);
    }
    // A character that is part of a real ticker survives the door: `BRK.B` is one
    // company, and a spelling the data request cannot resolve is worse for the record
    // than no commit at all.
    expect(commitTicker('brk.b')).toBe('BRK.B');
    // And nothing that is not a ticker gets in: an empty or whitespace-only draft
    // leaves the workspace exactly where it was, rather than opening a record called
    // `om_portfolio_`.
    expect(commitTicker('')).toBeNull();
    expect(commitTicker('   ')).toBeNull();
    expect(commitTicker('\n')).toBeNull();
  });

  it('does not let typing name another ticker’s record', () => {
    const store = new Map([
      [portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg]))],
      [portfolioKey('AAPL'), JSON.stringify(stored('AAPL', [aaplLeg]))],
    ]);
    const before = new Map(store);
    const ws = new Workspace(store);
    ws.commit('NVDA');
    expect(ws.legs.map(l => l.id)).toEqual(['nvda-1']);

    // Three keystrokes toward AAPL, stopping halfway through a word.
    for (const typed of ['A', 'AA', 'AAP', ' aapl ']) ws.draft = typed;

    // Nothing happened. No record was read under a partial name, nothing was
    // written, and the position on screen still says NVDA — so a save of this state
    // would still be NVDA's.
    expect(store).toEqual(before);
    expect(ws.requests).toEqual(['NVDA']);
    expect(ownsPortfolio(ws.position, 'NVDA')).toBe(true);
    expect(ownsPortfolio(ws.position, 'AAPL')).toBe(false);
    expect(saveableLegs(ws.position, 'NVDA')).toEqual([nvdaLeg]);
    // Half-typed text cannot even name a record, so it cannot save into one either.
    expect(saveableLegs(ws.position, ' aapl ')).toBeNull();

    // Submitting is what moves the workspace, and it moves to AAPL's own record.
    expect(ws.commit(' aapl ')).toBe(true);
    expect(ws.legs.map(l => l.id)).toEqual(['aapl-1']);
    expect(ws.draft).toBe('AAPL');
    expect(ws.requests).toEqual(['NVDA', 'AAPL']);
    expect(store).toEqual(before);
    // The position that used to be able to leak is now unable to: it belongs to
    // NVDA, so this ticker refuses to write it.
    expect(saveableLegs(ws.position, 'NVDA')).toBeNull();
  });

  it('refuses a save whose position belongs to a different ticker', () => {
    // The heart of the audit finding, as one call: NVDA's legs and the ticker AAPL.
    const nvdaPosition = ownPortfolio([nvdaLeg], 'NVDA');
    expect(saveableLegs(nvdaPosition, 'AAPL')).toBeNull();
    // Unowned means "in transition": whatever is on screen is on its way somewhere
    // and no record may take it.
    expect(saveableLegs(UNOWNED, 'AAPL')).toBeNull();
    // Owned and matching is the only answer that names a record — including an empty
    // board, which is a brand-new ticker's own record, not a reason to skip the save.
    expect(saveableLegs(nvdaPosition, 'nvda')).toEqual([nvdaLeg]);
    expect(saveableLegs(ownPortfolio([], 'AAPL'), 'AAPL')).toEqual([]);
  });

  it('lets the first leg on a new ticker create that ticker’s record', () => {
    const store = new Map<string, string>();
    const ws = new Workspace(store);
    ws.commit('AAPL');
    expect(ws.legs).toEqual([]);
    ws.addLeg(aaplLeg);
    expect(ws.writes.length).toBe(1);
    // The old gate was `if (!legs.length) return;` on top of everything else, which
    // is harmless here but is not what decides: an empty owned board is a save.
    expect(storedLegs(store, 'AAPL')!.map(l => l.id)).toEqual(['aapl-1']);
  });

  it('keeps an imported position through the load effect the import itself triggers', () => {
    const store = new Map([[portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg, nvdaLeg2]))]]);
    const ws = new Workspace(store);
    ws.commit('NVDA');
    ws.importPortfolio({ symbol: ' nvda ', legs: [importedLeg], priceSlices: [170, 180] });

    // The file won, and the record that follows the switch says so too.
    expect(ws.legs.map(l => l.id)).toEqual(['file-1']);
    expect(ws.draft).toBe('NVDA');
    expect(ws.requests).toEqual(['NVDA', 'NVDA']);
    expect(ownsPortfolio(ws.position, 'NVDA')).toBe(true);
    expect(ws.priceSlices).toEqual([170, 180]);
    ws.save();
    expect(storedLegs(store, 'NVDA')!.map(l => l.id)).toEqual(['file-1']);
  });

  it('loses the imported position when the record is read over it — the bug the timer could not close', () => {
    // Same sequence, old rule. The import's legs do reach the record, and then the
    // effect that the import's own ticker change triggers reads the stored legs back
    // over them, so the very next save files the OLD position as the imported one.
    const legacy = new Map([[portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg, nvdaLeg2]))]]);
    const old = new LegacyWorkspace(legacy);
    old.type('NVDA');
    old.legs = [importedLeg]; // the import, before the debounced ticker change lands
    old.type('NVDA');
    expect(old.legs.map(l => l.id)).not.toEqual(['file-1']);
    old.save(); // the next thing the user does
    expect(storedLegs(legacy, 'NVDA')!.map(l => l.id)).toEqual(['nvda-1', 'nvda-2']);
    // The same sequence on the fixed workspace, above, ends with `file-1`.
  });

  it('writes the ticker being left into the record of the ticker being typed — the corruption itself', () => {
    const legacy = new Map([
      [portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg]))],
      [portfolioKey('AAPL'), JSON.stringify(stored('AAPL', [aaplLeg]))],
    ]);
    const old = new LegacyWorkspace(legacy);
    old.type('NVDA');
    expect(old.legs.map(l => l.id)).toEqual(['nvda-1']);
    old.type(' aapl ');
    // NVDA's position, filed under AAPL, on a keystroke. The `isRestoring` lock was
    // set in this same commit and read as the previous render's `false`.
    expect(legacy.get(portfolioKey('AAPL'))).toContain('nvda-1');
    expect(storedLegs(legacy, 'AAPL')!.map(l => l.id)).not.toEqual(['aapl-1']);

    // The fixed workspace on the same two keystrokes never writes at all: the box
    // moved, the workspace did not, and the position on screen still says NVDA.
    const store = new Map([
      [portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg]))],
      [portfolioKey('AAPL'), JSON.stringify(stored('AAPL', [aaplLeg]))],
    ]);
    const before = new Map(store);
    const ws = new Workspace(store);
    ws.commit('NVDA');
    ws.draft = ' aapl ';
    expect(store).toEqual(before);
    expect(ws.writes).toEqual([]);
  });

  it('saves the ticker being left into its own record, not the one being entered', () => {
    const store = new Map([
      [portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg]))],
      [portfolioKey('AAPL'), JSON.stringify(stored('AAPL', []))],
    ]);
    const ws = new Workspace(store);
    ws.commit('NVDA');
    ws.commit('AAPL');
    // Whatever the transition leaves behind — NVDA's legs in a board that has moved
    // to AAPL — is not AAPL's to save.
    expect(saveableLegs(ownPortfolio([nvdaLeg], 'NVDA'), 'AAPL')).toBeNull();
    expect(ws.writes).toEqual([]);
    expect(storedLegs(store, 'AAPL')).toEqual([]);
    expect(storedLegs(store, 'NVDA')!.map(l => l.id)).toEqual(['nvda-1']);
  });

  it('survives a board that moves the workspace onto another ticker with its own position', () => {
    const store = new Map([
      [portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg]))],
      [portfolioKey('AAPL'), JSON.stringify(stored('AAPL', [aaplLeg]))],
    ]);
    const ws = new Workspace(store);
    ws.commit('NVDA');
    // A board hands over AAPL's position and the ticker in the same commit.
    ws.showPositionFromBoard([aaplLeg], 'aapl');
    expect(ownsPortfolio(ws.position, 'AAPL')).toBe(true);
    ws.addLeg(leg({ id: 'aapl-2', strike: 245 }));
    expect(storedLegs(store, 'AAPL')!.map(l => l.id)).toEqual(['aapl-1', 'aapl-2']);
    expect(storedLegs(store, 'NVDA')!.map(l => l.id)).toEqual(['nvda-1']);
  });

  it('leaves a ticker’s record alone on the way back to it', () => {
    const store = new Map([
      [portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg]))],
      [portfolioKey('AAPL'), JSON.stringify(stored('AAPL', [aaplLeg]))],
    ]);
    const ws = new Workspace(store);
    ws.commit('NVDA');
    ws.commit('AAPL');
    ws.addLeg(leg({ id: 'aapl-2', strike: 245 }));
    ws.commit('NVDA');
    ws.addLeg(nvdaLeg2);

    expect(storedLegs(store, 'NVDA')!.map(l => l.id)).toEqual(['nvda-1', 'nvda-2']);
    expect(storedLegs(store, 'AAPL')!.map(l => l.id)).toEqual(['aapl-1', 'aapl-2']);
    // Every write in the sequence named the record its position belonged to.
    expect(ws.writes).toEqual([
      'om_portfolio_AAPL <- aapl-1+aapl-2',
      'om_portfolio_NVDA <- nvda-1+nvda-2',
    ]);
  });

  it('re-submits the current ticker without moving the workspace or re-reading its record', () => {
    const store = new Map([[portfolioKey('NVDA'), JSON.stringify(stored('NVDA', [nvdaLeg]))]]);
    const ws = new Workspace(store);
    ws.commit('NVDA');
    ws.addLeg(nvdaLeg2);
    // Enter on a ticker already on screen is a refresh, and the board keeps its
    // unsaved work instead of being replaced by the record.
    ws.commit('nvda');
    expect(ws.legs.map(l => l.id)).toEqual(['nvda-1', 'nvda-2']);
    expect(ws.writes.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------

describe('F1: the workspace keeps the draft and the committed ticker apart', () => {
  it('has two states, and only the committed one is the ticker the workspace is on', () => {
    const source = code();
    expect(source).toContain('const [symbol, setSymbol] = useState(INITIAL_WORKSPACE.symbol);');
    expect(source).toContain('const [tickerDraft, setTickerDraft] = useState(INITIAL_WORKSPACE.symbol);');
    // The box shows the draft: an input bound to `symbol` IS the bug, because the
    // value it shows is then the value every effect keys on.
    const box = sliceBetween(source, '<form onSubmit={handleSearch}', '</form>');
    expect(box).toContain('value={tickerDraft}');
    expect(box).toContain('onChange={(e) => setTickerDraft(e.target.value.toUpperCase())}');
    expect(box).not.toContain('value={symbol}');
    // And everything downstream reads the committed one: the analytics tools —
    // embedded as tabs of the analysis area, or popped out into their own window —
    // are opened on `symbol`, never on the draft.
    expect(source).toContain('<EmbeddedTool key={`${analysisTab}:${symbol}`} tool={analysisTab} symbol={symbol} />');
    expect(source).toContain('openAnalyticsWindow(analysisTab, symbol ? { symbol } : {})');
    expect(source).not.toMatch(/EmbeddedTool[^>]*tickerDraft|openAnalyticsWindow\([^)]*tickerDraft/);
  });

  it('moves the committed ticker only through the door that normalises it', () => {
    const source = code();
    // Every entry point that sets the ticker goes through `commitTicker`, and each
    // takes the draft with it: a ticker on screen that the box does not show is the
    // same class of bug as the box naming a record nobody selected.
    for (const entry of [
      'const upSymbol = commitTicker(tickerDraft);',
      'const upSymbol = commitTicker(s);',
      'const importedSymbol = commitTicker(json.symbol);',
    ]) {
      expect(source, `${entry} no longer commits through commitTicker`).toContain(entry);
    }
    // Three doors, and no fourth: a fourth `setSymbol` would be a ticker that moves
    // without the box moving, or a draft left showing a ticker the workspace is not
    // on. Each is followed by the draft, in the same commit.
    expect((source.match(/setSymbol\(/g) ?? []).length).toBe(3);
    // Five writes of the box: the four above plus the keystroke handler, which is the
    // only one that does not move the ticker.
    expect((source.match(/setTickerDraft\(/g) ?? []).length).toBe(5);
    for (const commit of [
      sliceBetween(source, 'const importedSymbol = commitTicker(json.symbol);', 'reader.readAsText(file);'),
      sliceBetween(source, 'const upSymbol = commitTicker(tickerDraft);', 'const selectFromHistory = ('),
      sliceBetween(source, 'const upSymbol = commitTicker(s);', 'const removeLeg = '),
    ]) {
      expect(commit).toContain('setSymbol(');
      expect(commit).toContain('setTickerDraft(');
    }
  });

  it('hands ownership of the position only where a position arrives from somewhere', () => {
    const source = code();
    // A position changes hands in four places and nowhere else: the three outcomes of
    // reading a record, and the file an import read. Everything else — striking a leg
    // off the board, editing one, deleting one, adding the stock — edits the position
    // that is already on screen, and so keeps the owner it arrived with.
    expect((source.match(/ownPortfolio\(/g) ?? []).length).toBe(4);
    expect((source.match(/showPosition\(/g) ?? []).length).toBe(5);
    const board = sliceBetween(source, 'const handleAddLeg = (', 'const handleAddStock = ');
    expect(board).toContain('setLegs([...legs, newLeg]);');
    expect(board).not.toContain('showPosition(');
    const stock = sliceBetween(source, 'const handleAddStock = () => {', 'const updateLeg = ');
    expect(stock).toContain('setLegs([...legs, newLeg]);');
    expect(stock).not.toContain('showPosition(');
    // A leg struck off the board is stamped with the CHAIN's validated ticker and a
    // stock leg with the committed one — never `market.symbol`, which is a quote that
    // may still be the ticker being left behind.
    expect(board).toContain('symbol: chainSymbol');
    expect(stock).toContain('symbol: normalizeSymbol(symbol)');
  });

  it('gates the save on ownership and keys it on the committed ticker', () => {
    const source = code();
    const save = sliceBetween(source, 'const owned = saveableLegs(', 'localStorage.setItem(portfolioKey(symbol)');
    expect(source).toContain('const owned = saveableLegs({ value: legs, owner: positionOwner }, symbol);');
    expect(save).toContain('if (owned === null) return;');
    expect(save).toContain('legs: owned,');
    expect(source).toContain('localStorage.setItem(portfolioKey(symbol), JSON.stringify(dataToSave));');
    // The dependency list carries the owner tag and the committed ticker: a leg added
    // on a ticker whose record the position belongs to now saves, and one moved off
    // it does not.
    expect(source).toContain(
      '}, [legs, positionOwner, pricingModel, priceSlices, symbol]);',
    );
    // The file a user downloads is the same question asked the same way: an export
    // taken while the ticker is moving would put the position being left into a file
    // named for the one being entered. Two doors to a portfolio, and no third.
    expect((source.match(/saveableLegs\(/g) ?? []).length).toBe(2);
    const exported = sliceBetween(source, 'const data = {', 'a.click()');
    expect(exported).toContain('legs: owned');
  });

  it('gives the analytics windows the same rule, through the same door', () => {
    const tools = toolsStorage();
    const shell = readFileSync(TOOL_SHELL_PATH, 'utf8');
    // One key, spelled by `portfolioKey`, for the workspace's record and the tools'.
    expect(tools).toContain('localStorage.getItem(portfolioKey(symbol))');
    expect(tools).toContain('localStorage.setItem(portfolioKey(portfolio.symbol)');
    expect(tools).not.toContain('om_portfolio_');
    // A tool window keeps its typing in its own box, and reaches the ticker the same
    // way the header does. A window that moved on every keystroke would be reading
    // and saving portfolios of half-typed tickers, exactly as the workspace did.
    expect(shell).toContain('const next = commitTicker(draft);');
    expect(shell).toContain('<input value={draft} onChange={event => setDraft(event.target.value.toUpperCase())}');
    expect(shell).toContain('<SymbolBox committed={symbol} onCommit={onSymbolCommit} />');
    expect(shell).not.toMatch(/onSymbolCommit\(event\.target\.value\)/);
  });

  it('has no timer left to time the transition', () => {
    const source = code();
    // `isRestoring` plus two `setTimeout(0)` calls is what F1 replaces with
    // ownership: a fact about the data cannot go stale half a render late.
    expect(source).not.toContain('isRestoring');
    expect(source).not.toContain('hasHydratedPortfolio');
    expect(source).not.toMatch(/setTimeout\(\(\) => setTickerLock\(/);
  });

  it('stamps the position that arrives from storage with the ticker it was read under', () => {
    const load = sliceBetween(code(), 'const next = normalizeSymbol(symbol);', '}, [symbol]);');
    expect(load).toContain('if (!ownsPortfolio({ value: legs, owner: positionOwner }, next)) {');
    expect(load).toContain('showPosition(UNOWNED);');
    expect(load).toContain('localStorage.getItem(portfolioKey(next))');
    expect(load).toContain('showPosition(ownPortfolio(Array.isArray(parsed.legs) ? parsed.legs : [], next));');
    // A ticker with no record is still owned by that ticker: an empty board is a
    // portfolio's first state, not an unowned one.
    expect(load).toContain('showPosition(ownPortfolio([], next));');
    // A record that will not parse is not a position.
    expect(load).toContain('console.error("Failed to load portfolio", e);');
    expect(load.match(/showPosition\(ownPortfolio\(\[\], next\)\);/g)!.length).toBe(2);
  });
});
