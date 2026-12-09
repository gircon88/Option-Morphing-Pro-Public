# Option Morphing Pro Desktop

Portable Windows options analytics workspace built with React, Electron and TypeScript.

![Risk profile: option board, P/L chart and portfolio composition](docs/screenshots/risk-profile.png)

| Strategy catalog | Volatility Lab |
|---|---|
| ![Strategy catalog with one-click building](docs/screenshots/strategies.png) | ![Volatility Lab: smile, skew, IV vs HV](docs/screenshots/volatility.png) |

## Included tools

- Strategy Workspace (the original calculator)
- Smart Filter with technical and option-liquidity scoring
- Option Board
- Liquidity Ladder (read-only)
- Advanced Option Calculator with implied-volatility inversion and higher-order Greeks
- Scenario & Greeks Explorer
- Portfolio Risk
- Volatility Lab and calendar term structure
- Strategy Journal
- Market Data Inspector
- optional IBKR Client Portal Gateway integration

Option math (pricing models, greeks, P/L across expirations, probabilities) and its deliberate simplifications: [OPTION-MATH.md](OPTION-MATH.md).

Strategy catalog: the **Strategies** tab — 47 option strategies with descriptions, filters and one-click building of the position.

## Development

Requirements: Node.js 20+.

```powershell
npm install
npm run dev:desktop
```

`npm run dev:desktop` starts Vite on `127.0.0.1:5173` and Electron with its local server pinned to `127.0.0.1:47830`; Vite forwards `/proxy`, `/ibkr` and `/v1/api` there, so the public feeds, IBKR and the Tools windows work the same as in the packaged app.

Web-only development remains available with `npm run dev` (it expects `server.js` on port 3000 for the public feeds).

## Verification

```powershell
npm ci
npm run test
npm run build:web
```

`npm ci` is the clean offline install from `package-lock.json`; run it first to confirm every declared dependency resolves at the lockfile root. Dependencies verified this way are intact — do not remove one on the assumption that it is missing from the lock.

## Portable build

```powershell
npm run dist:zip
```

The desktop build requires `build/icon.ico`: the in-app OM badge (amber `#f59e0b` OM on a dark rounded square) with 16, 24, 32, 48, 64, 128 and 256 px images, so the taskbar, title bar and Explorer use a crisp size instead of a downscaled 256 px one. Per owner instruction the binary icon file is intentionally excluded from this project's cloud audit packets — its absence there is not a missing file. Keep it at `build/icon.ico` and keep the packaging paths in `package.json` (`build.files` and `build.win.icon`) pointing there.

The ZIP contains an unpacked Windows application. Extract the full archive to a writable directory and start `Option Morphing Pro.exe` there. Do not run it from inside the ZIP. Runtime settings, Chromium data and user state are kept under the adjacent `data/` directory. No installer or administrator privileges are required.

Since 3.1.2 the release uses ZIP instead of an unsigned self-extracting portable EXE, which McAfee quarantined on one machine. The application EXE inside the archive is also unsigned; this packaging change is not a guarantee against antivirus detection. Check the McAfee detection details before restoring any quarantined file. Build a signed release with a trusted Authenticode certificate for distribution.

Version 3.1 uses enlarged desktop typography. Keep the 3.0 artifacts in `release/` as the rollback version; both versions use the same portable data format.

## Strategy workspace

The symbol box in the header is a box, not the selection. Typing changes only what you see in it; the workspace moves to a symbol when you submit it — **Enter**, the search button, a saved search, a portfolio-board row or an imported file — and it is the submitted symbol whose quote, option chain, slice targets, saved portfolio and analytics windows are read and written. A half-typed symbol therefore never loads a portfolio, never saves one, and never prices a board: before this, typing `A` on the way to `AAPL` could read `om_portfolio_A` and file the position on screen under a symbol nobody had asked for, and an import could be overwritten by the record that was there before the file. The symbol box in an analytics window works the same way, and it reads and writes the same saved portfolio as the workspace.

## Portfolios 1–4

Every leg in Portfolio Composition belongs to a portfolio (the **Pf** column, P1–P4; new legs go to P1). Put strategies into different portfolios to compare them: the table then shows a group per portfolio with a coloured separator, its own subtotal row and its own on/off checkbox, and the Risk Profile draws each portfolio's Exp P/L (solid), Now P/L (dashed) and greek curves in that portfolio's colour instead of the curves of the sum. The P1–P4 buttons (a 2×2 block at the top left of the chart header) pick the active portfolio: Days to Expiration, Scenario IV, Prob range, Curves, Expiration and Model then act on it, and each portfolio keeps its own values (the model also prices that portfolio's Theo and greeks in the table). The active portfolio's curves are drawn thicker. A portfolio not opened yet follows the active one, at its own nearest expiration. The active portfolio and every portfolio's settings are saved per ticker (localStorage `om_portfolio_views_v1`, on every change and when the window closes) and restored when the ticker opens. Strategy Slices has a **Pf** column: automatic slices (strikes and break-evens) are computed per portfolio and name the portfolio(s) they come from; a slice set by hand shows —. The TOTAL row, the footer greeks and Strategy Slices stay the sum of all active legs.

## Analysis tabs

- **Volatility Lab** — the real smile of an expiration (OTM, calls, puts; by strike or by delta), a second expiration to compare, ATM IV, expected move (1σ) and ATM straddle, 25Δ / 10Δ risk reversal and 25Δ butterfly, HV 20 / 60 / 1y (daily closes), IV/HV, IV30 with IV Rank / Percentile, and a strike table with IV, delta and OI.
- **Calendar IV** — ATM IV across expirations (all, or monthly + quarterly), forward volatility between consecutive dates, contango / backwardation, events (a forward vol 25 % above the median, with the move it implies), calendar ideas (a nearer expiration richer than a later one) and a term-structure table with expected moves and straddles.
- **Calculator** — a contract from the board (expiration, strike: spot, DTE, IV, bid/ask filled in) or entered by hand; theoretical price vs mid, IV from bid / mid / ask, greeks per share and per contract, P(ITM), P(touch), break-even and its probability, expected move, a what-if table of the price by spot (±10 %) and time, IV shifts, and higher-order greeks.
- **Journal** — the **JOURNAL** button in Portfolio Composition (or the book icon in a portfolio's row) records a portfolio's active legs as an open trade. Open trades show marks (longs at the bid, shorts at the ask) and unrealized P/L; Close uses the Exit prices (prefilled with the marks); closed trades keep realized P/L after commission; statistics: win rate, average win / loss, profit factor, days held, and totals by trade name.
- **Liquidity Ladder** — calls and puts side by side per strike (OI, volume, bid / ask, spread %) with heat shading, a green dot on tradeable strikes (spread and OI thresholds you set), the OI profile chart, Put/Call OI and volume, max pain, call and put walls, median ATM spread.
- **Smart Filter** — an options scanner over a ticker list (presets or your own): ATM IV of the nearest monthly, HV20, IV/HV, IV Rank, expected move, ATM straddle, 25Δ RR, ATM spread and OI; a Sell / Buy premium signal with strategy ideas from the catalog. A ticker opens in the workspace, an idea opens it in Strategies with that strategy selected. Results are kept until the next scan.
- **Settings** now contains the data diagnostics that used to be the Data Inspector tab.

IV Rank / Percentile need a history of IV30, which free sources do not provide: the app records each ticker's IV30 once a day (localStorage `om_iv_history_v1`, 400 days) whenever a quote carries it, so the rank becomes meaningful after a few weeks of use.

## Prices and data time

TradingView was removed in 3.2: its option quotes were delayed 15 minutes, no better than the public feed. Quotes and option boards come from CBOE / Yahoo (delayed about 15 minutes) or, when connected, IBKR.

The header shows the data time **ЧЧ:ММ:СС** in the computer's local time (hover it for «Данные актуальны на …» and the source): the time the source says its data is from (CBOE's own ET timestamp, Yahoo's market time) — not the moment the app fetched it. It follows the option board on screen, or the quote while no board is loaded; when the source reports no time it shows `—:—:—`.

A quote belongs to the selection it was fetched for — one symbol on one data source — and is shown only while that selection is still the one you are on. Leaving the symbol or the source retires it, and so does coming back to a symbol and source you had already left. Until the first quote for the selection arrives, nothing is priced: the header, the option board, the current marker on the graph and the strategy numbers say there is no current price, and inputs that need a spot (percentage slice targets, adding a stock leg) stay disabled.


A delayed feed can keep being served after its producer stopped updating it (on 9 Dec 2026 CBOE's file stayed at its 07:33 New York state all session, with quotes on 2 % of the contracts). During the US regular session (Mon–Fri 9:30–16:00 New York) a CBOE file older than 30 minutes, or with quotes on fewer than 10 % of the contracts, is set aside and Yahoo answers instead; the board's source then reads «Yahoo · CBOE: data from 13:33». Yahoo is asked on both of its API hosts (query1, query2): when one answers 429/5xx or times out the other is tried, and the one that answered is asked first next time; the session crumb is fetched from either host as well. If Yahoo does not answer on either host, the app shows whichever is newer — Yahoo's last good answer (up to 8 hours old, labelled «… · last answer») or the stale CBOE data, labelled «CBOE · data from …». CBOE's timestamp is UTC (it matches the file's Last-Modified).

## Language

The interface is in Russian or English: **RU / EN** in the header. On the first start the app follows the system language (Russian for ru/be/uk/kk, English otherwise); the choice is remembered, and switching reloads every open window (the workspace state is kept). Trading terms (P/L, IV, HV, DTE, OI, Theo, greeks, Call/Put, Bid/Ask) stay as they are in both languages.

Texts use `L('English', 'Русский')` from `i18n.ts`. The strategy catalog data stays Russian (the legs are parsed from it); its English text is `strategies/catalog.en.json`, a map from each Russian string to its translation, looked up on screen. The AI ANALYSIS prompt defaults to the interface language and can be switched in its window.

## AI ANALYSIS

The **AI ANALYSIS** button (Portfolio Composition header) opens a ready prompt for a chat with an AI — no API key and nothing is sent by the app. Copy it (or use the ChatGPT / Claude / Gemini buttons, which copy it and open that chat in the browser) and paste it into the chat.

The prompt is Markdown and contains: the context (ticker, price, data time and its ~15 min delay, model, rate, dividend); for each portfolio its legs with entry and Theo, opening debit/credit, greeks, break-evens, max profit/loss within ±3σ, tails, IV ±5 sensitivity, short options in the money, and a P/L scenario table at ±1σ/±2σ and the Strategy Slices prices (today and at expiration); the market (IV30, HV20/HV60, IV/HV, IV Rank, ATM IV, 25Δ risk reversal and butterfly, expected move, ATM straddle, put/call OI, max pain, call/put walls, ATM spread for the position's expirations, and the IV term structure with likely events); and the task.

Templates: **Критический разбор риска** (default), **Сравнение портфелей**, **Корректировки и выход**, **Объяснить простым языком**. Scope: all portfolios or the active one; language RU (default) or EN. The text can be edited before copying (**Сбросить правки** restores it). The choices are remembered.

## IBKR

No TWS is needed: the app works with IBKR's **Client Portal Gateway**, a small Java program. Download it from the official [Web API Quick Start](https://www.interactivebrokers.com/docs/web-api/api/web-api/quick-start) page (step 3, “Download the Client Portal Gateway”), extract `clientportal.gw.zip` to a permanent folder and select that folder in **Settings → IBKR** (the same steps and link are shown there). Java must be installed (Java 8 works). Its path can be set in Settings (java.exe, its `bin` folder or the JDK/JRE folder); otherwise the app looks at `JAVA_HOME`, the `PATH`, the `PATH` Windows has now (an app started before Java was installed keeps the old one) and the usual install folders (Oracle `javapath`, `Program Files\Java`, Adoptium, Microsoft, Zulu, Corretto…). The gateway is started with the Java found first on its `PATH`.

Choosing **IBKR** as the data source opens a dialog with the gateway's readiness (folder, Java, port); **Launch** is available only when both are found. The app starts the gateway, waits until it answers on the port from its `root/conf.yaml` (up to 90 s) and only then opens the official sign-in page; if the gateway stops while starting, its last output is shown. **Configure Gateway** switches to the Settings tab of the main window. Closing the dialog or going to Settings without a connected session returns the source to the public feed, and a saved IBKR choice is kept at start only if the gateway session is connected, so the header never names IBKR while CBOE/Yahoo serve the data. The browser warns about the gateway's self-signed certificate for `localhost`: this is expected (see IBKR's Client Portal Gateway FAQ) — only the hop inside your computer uses it, the gateway's connection to IBKR is encrypted normally. Credentials and 2FA are never collected or stored by this application. The Web API works with IBKR Pro accounts only; US option quotes need an OPRA market data subscription.

With IBKR chosen and signed in, quotes, expirations and boards come from the gateway in IBKR's documented order: `/iserver/accounts` once, `/iserver/secdef/search` (the underlying and its option months), `/iserver/secdef/strikes` per month, `/iserver/secdef/info` per strike and right (all maturities of the month, cached), then `/iserver/marketdata/snapshot`, whose first request for a contract only subscribes it (contracts without prices are asked again, 0.7 s apart). Requests are paced under IBKR's 10 per second. A board loads the 40 strikes nearest the spot; the first board of a month takes several seconds, later ones only the snapshot. The source reads `IBKR`, or `IBKR · delayed` / `· not subscribed` from field 6509. The app keeps the session alive (`/tickle` every minute, `/iserver/auth/ssodh/init` if the brokerage session is not up after sign-in).

Whenever IBKR is chosen but cannot answer, the public feed stands in and says so: the board and quote read e.g. «CBOE вместо IBKR · IBKR: нет подписки на данные опционов (OPRA)», and the header shows «Шлюз подключён · доска не из IBKR» (or «Ожидание входа в IBKR» before sign-in).

## Security boundaries

- Electron renderers have no Node.js integration and run with context isolation and sandboxing.
- The local application server binds only to `127.0.0.1`, on the fixed port 47831 (47832–47835 if it is taken), so the app's saved state stays with one origin.
- The public market proxy accepts only HTTPS requests to allowlisted CBOE/Yahoo hosts.
- No AI provider is called: AI ANALYSIS only builds a prompt, and the desktop app opens only the three allowlisted chat addresses.

## Data limitations

CBOE and Yahoo feeds may be delayed or incomplete. Provider name and timestamps are displayed in analytical tools. No tool automatically submits trades.

## License

[PolyForm Noncommercial License 1.0.0](LICENSE.md): free for personal, research, educational and other noncommercial use; any commercial use requires separate permission from the author.
