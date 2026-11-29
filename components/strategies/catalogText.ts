import EN from '../../strategies/catalog.en.json';
import { isRu } from '../../i18n';
import type { CatalogStrategy, VariantTemplate } from '../../domain/strategyCatalog';

/**
 * English text of the strategy catalog. The catalog data stays Russian (the legs are
 * parsed from it); on screen each Russian string is looked up in catalog.en.json,
 * a map from the Russian text to its translation. A string with no entry is shown as is.
 */
const MAP: Record<string, string> = {
  ...(EN as Record<string, string>),
  // Sub-tabs of the general sheets (personal edition).
  'Стратегия': 'Strategy', 'Хедж': 'Hedge', 'Мысли': 'Thoughts', 'Логика': 'Logic',
};

/** The catalog text in the interface language. */
export const tx = (text: string | undefined): string => {
  if (!text || isRu) return text ?? '';
  return MAP[text] ?? MAP[text.trim()] ?? text;
};

/** Labels of the hand-written variants (domain/strategyCatalog MANUAL_VARIANTS). */
const MANUAL_EN: Record<string, string> = {
  'Лонг базовый актив, лонг пут А (около денег)': 'Long underlying, long put A (near the money)',
  'Эквивалентная позиция: покупка опциона колл': 'Equivalent position: long call',
  'Шорт колл А (ближняя), лонг колл А (дальняя)': 'Short call A (near), long call A (far)',
  'Шорт пут А (ближняя), лонг пут А (дальняя)': 'Short put A (near), long put A (far)',
  'Шорт 2 колл А (ближняя), лонг колл А (дальняя)': 'Short 2 calls A (near), long call A (far)',
  'Шорт 3 колл А (ближняя), лонг 2 колл А (дальняя)': 'Short 3 calls A (near), long 2 calls A (far)',
  'Шорт 2 пут А (ближняя), лонг пут А (дальняя)': 'Short 2 puts A (near), long put A (far)',
  'Шорт 3 пут А (ближняя), лонг 2 пут А (дальняя)': 'Short 3 puts A (near), long 2 puts A (far)',
  'Шорт колл А + шорт пут А (ближняя), лонг колл А + лонг пут А (дальняя)': 'Short call A + short put A (near), long call A + long put A (far)',
  'Шорт 2 пут А + шорт 2 колл В (ближняя), лонг пут А + лонг колл В (дальняя)': 'Short 2 puts A + short 2 calls B (near), long put A + long call B (far)',
  'Лонг колл А, шорт 2 колл В, лонг 3 колл С': 'Long call A, short 2 calls B, long 3 calls C',
  'Лонг колл А, шорт акции на дельту (итоговая дельта 0)': 'Long call A, short stock for the delta (net delta 0)',
  'Лонг пут А, лонг акции на дельту (итоговая дельта 0)': 'Long put A, long stock for the delta (net delta 0)',
  'Шорт колл А, лонг акции на дельту (итоговая дельта 0)': 'Short call A, long stock for the delta (net delta 0)',
  'Шорт пут А, шорт акции на дельту (итоговая дельта 0)': 'Short put A, short stock for the delta (net delta 0)',
  'Лонг колл А, шорт колл В, лонг пут В, шорт пут А (бычий колл спред + медвежий пут спред)': 'Long call A, short call B, long put B, short put A (bull call spread + bear put spread)',
  'Шорт колл А (дальняя), лонг колл А (ближняя)': 'Short call A (far), long call A (near)',
  'Шорт пут А (дальняя), лонг пут А (ближняя)': 'Short put A (far), long put A (near)',
  'Синтетический стрэддл: лонг 2 колл А, шорт базовый актив': 'Synthetic straddle: long 2 calls A, short underlying',
  'Этап 1: шорт пут А (обеспеченный деньгами)': 'Stage 1: short put A (cash-secured)',
  'Этап 3: лонг базовый актив, шорт колл В (покрытый колл)': 'Stage 3: long underlying, short call B (covered call)',
  'Шорт колл А (ATM), лонг колл В = А + ширина (кредитный спред, 0DTE)': 'Short call A (ATM), long call B = A + width (credit spread, 0DTE)',
};

const NOTE_EN: Record<string, string> = {
  'Эквивалентная позиция': 'Equivalent position',
  'Описание без однозначного набора ног': 'Described without a definite set of legs',
};

/** The parser's cleanup of a «Создание» line: no number, no parenthesised remark. */
const cleanLine = (text: string) => text.replace(/^\s*\d+\.\s*/, '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+([.,])/g, '$1').trim();

export function variantLabel(v: VariantTemplate): string {
  if (isRu) return v.label;
  if (v.raw) {
    const en = tx(v.raw);
    return en === v.raw ? v.label : cleanLine(en);
  }
  return MANUAL_EN[v.label] ?? v.label;
}

export function variantNote(v: VariantTemplate): string | undefined {
  if (isRu || !v.note) return v.note;
  if (NOTE_EN[v.note]) return NOTE_EN[v.note];
  if (v.raw) {
    const m = /\(([^)]*)\)/.exec(tx(v.raw));
    if (m) return m[1].trim();
  }
  return v.note;
}

/** Build warnings of domain/strategyCatalog, in English when the interface is. */
export function warningText(w: string): string {
  if (isRu) return w;
  const rules: Array<[RegExp, (...m: string[]) => string]> = [
    [/^Страйк (\S+): нет (\S+), взят ближайший (\S+)$/, (_, s, t, n) => `Strike ${s}: no ${t}, the nearest ${n} is used`],
    [/^Страйк (\S+) вышел за край доски — взят крайний (\S+)$/, (_, s, n) => `Strike ${s} is beyond the board — the outermost ${n} is used`],
    [/^Нет дальней экспирации для календарной ноги$/, () => 'No far expiration for the calendar leg'],
    [/^Для страйка (\S+) нет положения в шаблоне$/, (_, s) => `No position in the template for strike ${s}`],
    [/^На доске (.+) нет (коллов|путов)$/, (_, e, k) => `No ${k === 'коллов' ? 'calls' : 'puts'} on the ${e} board`],
    [/^(.+): страйка (\S+) нет, взят (\S+)$/, (_, e, w, s) => `${e}: no strike ${w}, ${s} is used`],
    [/^(.+): нет (bid|ask), цена по модели$/, (_, l, f) => `${l}: no ${f}, model price`],
    [/^Знак дельты не совпал с описанием — хедж взят по фактической дельте$/, () => 'The delta sign did not match the description — the hedge follows the actual delta'],
  ];
  for (const [re, fn] of rules) {
    const m = re.exec(w);
    if (m) return fn(...m);
  }
  return w;
}

/** English text of a strategy to search in (name, title, used-when). */
export const englishHaystack = (s: CatalogStrategy) =>
  `${s.no} ${tx(s.overview.name)} ${tx(s.title)} ${tx(s.overview.usedWhen)}`.toLowerCase();
