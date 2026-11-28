import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural regression coverage for selection identity in the main workspace.
 *
 * The audit finding: the workspace decided "is this price, snapshot or board
 * anchor still ours?" by comparing tickers (at best, ticker plus source). That
 * notices AAPL becoming MSFT. It cannot notice the user leaving
 * AAPL-on-IBKR, browsing elsewhere, and coming back to
 * AAPL-on-IBKR: the pair matches again, so everything cached from before
 * the trip — the snapshot, the price the option board was centred on — was
 * handed back as the answer to what the user had just asked for, with no request
 * behind it.
 *
 * The rule that replaces it lives in `domain/selectionIdentity`: a selection is
 * a normalised ticker plus a source plus a generation that only moves forward,
 * and every transition to a different pair takes the next one. Leave-and-return
 * is therefore a new selection, and nothing tagged with the departed generation
 * survives it. The rule itself is exercised behaviourally by
 * `selectionIdentity.test.ts`; what is pinned here is the part only `App.tsx`
 * can be checked on — that the identity is applied where the workspace is
 * entered, that a transition retires every cached answer, and that no reader
 * reaches around the gate.
 *
 * This is component code this project's node-environment vitest cannot mount, so
 * — like the neighbouring `chainIdentityF1`, `workspaceGenerationF1` and
 * `expirationBoardRace` suites — the guards are read out
 * of the source. Move, loosen or drop one and an assertion below fails.
 */
const APP_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'App.tsx');

/** Drop leading `//` prose lines so assertions read the code, not the comments. */
const code = readFileSync(APP_PATH, 'utf8')
  .split('\n')
  .map(line => (/^\s*\/\//.test(line) ? '' : line))
  .join('\n');

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`App.tsx no longer contains "${needle}". The selection-identity code moved; this test has to be re-read against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

/** The one place a transition is applied. */
const apply = () => sliceBetween(code, 'const applySelection = useCallback(', 'const hasLiveSpotRef = useRef(');
/** The whole data request, which is the only route into a selection. */
const sync = () => sliceBetween(code, 'const syncMarketData = useCallback(', 'const handleExpirationChange = async');
/** Manual expiration pick. */
const pick = () => sliceBetween(code, 'const handleExpirationChange = async (', 'const handleDataSourceChange = (');

/** Writes that hand a selection an answer to look at. */
const ANSWER_WRITES = /set(?:QuotedSpot|QuoteTime)\s*\(|committedSpotRef\.current\s*=/;

describe('selection identity: the transition is applied where the workspace is entered', () => {
  it('applies it in exactly one place, inside the data request every entry point runs through', () => {
    // One choke point: whatever moved the selection (search box, history,
    // portfolio import, source switch, mount, poll, Refresh), the identity is
    // applied there — so no entry point can forget it, and no entry point can
    // apply it twice with two different answers.
    expect((code.match(/applySelection\s*\(/g) ?? []).length).toBe(1);
    expect((code.match(/const applySelection = useCallback\(/g) ?? []).length).toBe(1);
    expect(sync()).toContain('const selectionAtRequest = applySelection(symKey, source);');
    // The request depends on the callback, so it never applies a stale one.
    expect(code).toContain('quotedSpot, applySelection]);');
  });

  it('keys the request on the normalised ticker, once, before anything is committed', () => {
    const region = sync();
    expect(region).toContain('const symKey = normalizeSymbol(sym);');
    // Decided before the first write, so the ticker on screen, the record the
    // request carries and every tag it commits name one spelling of one ticker.
    expect(anchor(region, 'const symKey = normalizeSymbol(sym);')).toBeLessThan(anchor(region, 'setRequestedSymbol(symKey);'));
    expect(anchor(region, 'setRequestedSymbol(symKey);')).toBeLessThan(anchor(region, 'applySelection(symKey, source)'));
    expect(anchor(region, 'applySelection(symKey, source)')).toBeLessThan(anchor(region, 'marketRouter.setSource(source);'));
    // And nothing re-derives the key off a raw input afterwards.
    expect(region).not.toMatch(/sym\.toUpperCase\(\)/);
  });

  it('carries the record of the request into every commit it makes', () => {
    const region = sync();
    // Quote and price are both tagged with the generation this request ran
    // under, so neither can pose as a later selection's answer.
    expect(region).toContain('setQuotedSpot(quoteIdentityFor(selectionAtRequest));');
    expect(region).toContain('committedSpotRef.current = spotFor(selectionAtRequest, quote.spot);');
    expect(region).toContain('setMarket(prev => ({');
    expect(region).toContain('symbol: symKey,');
  });

  it('routes every symbol entry point through that request', () => {
    // Search box, search history, portfolio import, source switch, the Refresh
    // button, the mount effect and the poll timer: all of them enter a selection
    // by asking for its data, which is where the identity is applied.
    for (const call of [
      'syncMarketData(upSymbol);',
      'syncMarketData(importedSymbol);',
      'void syncMarketData(undefined, source);',
      'onClick={() => syncMarketData()}',
      'useEffect(() => { syncMarketData(); }, []);',
      'if (prev <= 1) { syncMarketData(); return pollInterval; }',
    ]) {
      expect(code, `${call} no longer routes through the request`).toContain(call);
    }
  });

  it('normalises the ticker at the entry points that set it themselves', () => {
    // Otherwise the box, the history and the request can name three spellings of
    // one ticker, and the identity the request tags is not the one on screen.
    //
    // Every one of them goes through `commitTicker`, which is also the only door
    // from the text being typed to the ticker the workspace is on: an entry point
    // that normalised on its own, or that wrote the raw text into `symbol`, would
    // put a spelling no portfolio record or data request answers to into the
    // identity everything downstream is tagged with.
    const search = sliceBetween(code, 'const handleSearch = (e: React.FormEvent) => {', 'const selectFromHistory = (');
    expect(search).toContain('const upSymbol = commitTicker(tickerDraft);');
    expect(search).toContain('setTickerDraft(upSymbol);');
    expect(search).toContain('setSymbol(upSymbol);');
    expect(search).toContain('setSymbolHistory([upSymbol, ...symbolHistory])');
    const history = sliceBetween(code, 'const selectFromHistory = (s: string) => {', 'const removeLeg = ');
    expect(history).toContain('const upSymbol = commitTicker(s);');
    expect(history).toContain('setTickerDraft(upSymbol);');
    expect(history).toContain('setSymbol(upSymbol);');
    const imported = sliceBetween(code, 'const json = JSON.parse(event.target?.result as string);', 'reader.readAsText(file);');
    expect(imported).toContain('const importedSymbol = commitTicker(json.symbol);');
    expect(imported).toContain('setTickerDraft(importedSymbol);');
    expect(imported).toContain('setSymbol(importedSymbol);');
    expect(imported).toContain('syncMarketData(importedSymbol);');
  });
});

describe('selection identity: a real transition retires every cached answer', () => {
  it('clears the quote, its time and the board anchor together, behind the change guard', () => {
    const region = apply();
    const guard = anchor(region, 'if (entered.changed) {');
    const clears = region.slice(guard);
    for (const clear of ['setQuoteTime(null);', 'setQuotedSpot(null);', 'committedSpotRef.current = null;']) {
      expect(clears, `${clear} no longer retired on a transition`).toContain(clear);
    }
    // Nothing before the guard writes an answer: entering the same pair a request
    // is already running for must not blank what is on screen.
    expect(region.slice(0, guard)).not.toMatch(ANSWER_WRITES);
    // And these are the only places the quote identity and its time are ever
    // cleared, so no cached answer outlives the transition that retired it.
    expect((code.match(/setQuoteTime\(null\);/g) ?? []).length).toBe(1);
    expect((code.match(/setQuotedSpot\(null\);/g) ?? []).length).toBe(1);
  });

  it('records the transition in state as well as in the ref', () => {
    const region = apply();
    // The ref is what async paths compare against; the state is what makes the
    // render observe the invalidation — without it a retired snapshot would stay
    // on screen until something else happened to re-render.
    expect(region).toContain('selectionRef.current = entered.selection;');
    expect(region).toContain('setSelection(entered.selection);');
    expect(code).toContain('const [selection, setSelection] = useState<SelectionRecord | null>(null);');
    expect(code).toContain('const selectionRef = useRef<SelectionRecord | null>(null);');
    // The record the request runs under is the one this call returned, so a
    // transition mid-request cannot hand the continuation the older generation.
    expect(region).toContain('return entered.selection;');
  });

  it('leaves the new selection with no current price at all', () => {
    // Both halves of the price are gated, so between two selections the workspace
    // says "no current price" instead of showing the price it arrived with.
    expect(code).toContain('const liveSpot = isCachedForSelection(quotedSpot, selection) ? market.spot : null;');
    expect(code).toContain('const hasLiveSpot = liveSpot !== null && Number.isFinite(liveSpot) && liveSpot > 0;');
    // With no quote committed for this selection there is no price, and the
    // leftover `market.spot` is used by nothing.
    expect(code).not.toMatch(/const liveSpot[\s\S]{0,200}market\.spot[\s\S]{0,40}\?\?/);
  });
});

describe('selection identity: no reader reaches around the gate', () => {
  it('reuses a cached price for a board only through the identity test', () => {
    const cachedSpot = sliceBetween(sync(), 'const cachedSpot = spotForSelection(', 'const spotForChain =');
    // The committed price must still belong to this generation...
    expect(cachedSpot).toContain('spotForSelection(committedSpotRef.current, selectionAtRequest)');
    // ...and there is no other fallback.
    expect(cachedSpot).not.toContain('??');
    expect(sync()).toContain('const spotForChain = quote?.spot ?? cachedSpot ?? undefined;');
  });

  it('gives a manual expiration pick the price the current selection stands behind', () => {
    const region = pick();
    // A pick is not a request for a new quote, and it is never centred on a price
    // a different provider or a different visit left behind: it takes `liveSpot`,
    // which is already the gated one, and no price at all when there is none.
    expect(region).toContain('const spotForChain = liveSpot ?? undefined;');
    expect(region).toContain('marketRouter.getOptionChain(sym, exp, spotForChain)');
    expect(region).not.toContain('market.spot');
    expect(region).not.toContain('committedSpotRef');
    // And the board it commits is tagged with the selection it was asked for, not
    // with `market.symbol`, which only moves on a quote.
    expect(region).toContain('setCommittedChain({ symbol: sym, source: dataSource, expiration: exp });');
    expect(region).not.toContain('market.symbol');
  });

  it('reads the quote cache only through the gate', () => {
    // The cache is typed as belonging to a selection, so a quote cannot be
    // stored without saying which generation it answers for.
    expect(code).toContain('[quotedSpot, setQuotedSpot] = useState<CachedQuoteIdentity | null>(null)');
    // Every read of the raw cache is on a line the gate authorised.
    const rawReads = code.split('\n').filter(line => /\bquotedSpot\b/.test(line) && !/useState|setQuotedSpot|\]\);|^\s*(\/\/|\*)/.test(line));
    expect(rawReads.length).toBeGreaterThan(0);
    for (const line of rawReads) expect(line).toContain('isCachedForSelection(');
  });
});
