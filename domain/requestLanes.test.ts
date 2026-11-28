import { describe, expect, it } from 'vitest';
import { RequestLanes } from './requestLanes';

/**
 * Behavioral coverage for the workspace request lanes — who may still write
 * what, while several requests are in flight at once.
 *
 * The audit finding this covers: the analytics workspace ran its full data load
 * and its manual expiration pick through ONE counter, so the pick did something
 * it was never entitled to do. Claiming the board was right; taking the quote
 * and the expiration list down with it was not — the selection the user was on
 * lost the price and the list of options it was still waiting for, and the board
 * they had just picked ended up with no current price under it. Two lanes, so
 * the pick wins exactly the board and nothing else.
 *
 * The lane semantics below are the ones `useMarketWorkspace` routes through;
 * this suite runs them for real, including the interleavings that only happen
 * while awaits are outstanding.
 */

/** A full load in flight, quote still away: the state the interesting races start from. */
const loadInFlight = () => {
  const lanes = new RequestLanes();
  const load = lanes.startLoad();
  expect(load.ownsData()).toBe(true);
  expect(load.ownsChain()).toBe(true);
  return { lanes, load };
};

describe('lanes: a full load holds both halves of its work', () => {
  it('holds the quote/list lane and the board lane it claimed with them', () => {
    const { load } = loadInFlight();
    expect(load.ownsData()).toBe(true);
    expect(load.ownsChain()).toBe(true);
  });

  it('loses both to a newer load, so nothing of the older answer commits', () => {
    const lanes = new RequestLanes();
    const first = lanes.startLoad();
    const second = lanes.startLoad();
    expect(second.ownsData()).toBe(true);
    expect(second.ownsChain()).toBe(true);
    expect(first.ownsData()).toBe(false);
    expect(first.ownsChain()).toBe(false);
  });
});

describe('lanes: a manual expiration pick takes the board and only the board', () => {
  it('takes the board off the load that is still fetching the quote and the list', () => {
    const { lanes, load } = loadInFlight();
    const pick = lanes.startBoardRequest();
    // The board is the pick's: the load must not land its own board over it.
    expect(load.ownsChain()).toBe(false);
    expect(pick.ownsChain()).toBe(true);
    // And that is all it took. The load keeps the quote and the expiration list
    // it is still fetching for this same ticker, so the selection the user is on
    // gets its price and its options instead of being stranded without them.
    expect(load.ownsData()).toBe(true);
  });

  it('cannot be asked whether it owns the quote, because it does not', () => {
    const { lanes } = loadInFlight();
    const pick = lanes.startBoardRequest();
    // The board-only owner type has no data claim to make, so a pick cannot be
    // written to void a quote even by accident.
    expect('ownsData' in pick).toBe(false);
  });

  it('leaves the load able to commit its data, and unable to commit a board', () => {
    const { lanes, load } = loadInFlight();
    lanes.startBoardRequest();
    const commits: string[] = [];
    if (load.ownsData()) commits.push('quote', 'expirations');
    if (load.ownsChain()) commits.push('expiration', 'chain', 'chainIdentity');
    expect(commits).toEqual(['quote', 'expirations']);
  });
});

describe('lanes: the newest board request is the only one that lands', () => {
  it('lets a newer load take the board off a pick in flight', () => {
    const lanes = new RequestLanes();
    const pick = lanes.startBoardRequest();
    const reload = lanes.startLoad();
    expect(pick.ownsChain()).toBe(false);
    expect(reload.ownsChain()).toBe(true);
    expect(reload.ownsData()).toBe(true);
  });

  it('lets the last of two quick picks win, and the first commit nothing', () => {
    const lanes = new RequestLanes();
    const first = lanes.startBoardRequest();
    const second = lanes.startBoardRequest();
    expect(first.ownsChain()).toBe(false);
    expect(second.ownsChain()).toBe(true);
  });

  it('keeps a superseded pick dead for good — coming back does not revive it', () => {
    const lanes = new RequestLanes();
    const nearExpiry = lanes.startBoardRequest();
    const farExpiry = lanes.startBoardRequest();
    // The user clicks back to the first expiration: that is a NEW request, and
    // the abandoned one is still dead. Lane ownership is a counter, never a key
    // built from the current expiration, so no later selection matches it again.
    const backToNear = lanes.startBoardRequest();
    expect(nearExpiry.ownsChain()).toBe(false);
    expect(farExpiry.ownsChain()).toBe(false);
    expect(backToNear.ownsChain()).toBe(true);
  });

  it('keeps a superseded load dead for good, including over the ticker it was asked for', () => {
    const lanes = new RequestLanes();
    const first = lanes.startLoad();
    const otherTicker = lanes.startLoad();
    const backToFirst = lanes.startLoad();
    expect(otherTicker.ownsData()).toBe(false);
    expect(backToFirst.ownsData()).toBe(true);
    expect(first.ownsData()).toBe(false);
    expect(first.ownsChain()).toBe(false);
  });
});

describe('lanes: the audit interleaving, end to end', () => {
  it('a pick during the quote phase leaves the ticker with its data and the pick with its board', () => {
    const lanes = new RequestLanes();
    const committed: string[] = [];

    // 1. The user types a new ticker: a full load takes the data lane and
    //    claims a board it has not asked for yet.
    const load = lanes.startLoad();
    // 2. The quote is away. The user picks an expiration from the header.
    const pick = lanes.startBoardRequest();
    // 3. The load's quote and list arrive. It may still write them.
    if (load.ownsData()) committed.push('quote', 'expirations');
    // 4. It may not move the expiration back, nor fetch or commit a board:
    //    the pick holds it, and the pick ends the spinner for its own work.
    if (load.ownsChain()) committed.push('expiration', 'chain');
    // 5. The pick's board lands.
    if (pick.ownsChain()) committed.push('expiration-kept', 'chain', 'chainIdentity', 'loading-off');
    expect(committed).toEqual(['quote', 'expirations', 'expiration-kept', 'chain', 'chainIdentity', 'loading-off']);
  });

  it('a load that a newer load overtook writes nothing at all, not even the failure', () => {
    const lanes = new RequestLanes();
    const superseded = lanes.startLoad();
    const current = lanes.startLoad();
    const committed: string[] = [];
    if (superseded.ownsData()) committed.push('quote');
    if (superseded.ownsData()) committed.push('error');
    if (superseded.ownsData() && superseded.ownsChain()) committed.push('loading-off');
    expect(committed).toEqual([]);
    expect(current.ownsData() && current.ownsChain()).toBe(true);
  });
});
