import { describe, expect, it } from 'vitest';
import { buildCsv, buildXlsx, crc32 } from './xlsx';

describe('xlsx / csv export', () => {
  it('crc32 of a known string', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('builds a zip with the workbook parts', () => {
    const data = buildXlsx([{ name: 'Trades', rows: [['A', 'B'], ['x & <y>', 1.5]] }]);
    expect(data[0]).toBe(0x50);
    expect(data[1]).toBe(0x4b);
    const text = new TextDecoder().decode(data);
    expect(text).toContain('xl/worksheets/sheet1.xml');
    expect(text).toContain('x &amp; &lt;y&gt;');
    expect(text).toContain('<v>1.5</v>');
  });

  it('quotes CSV cells that need it', () => {
    expect(buildCsv([['a;b', 'say "hi"', 2]])).toBe('﻿"a;b";"say ""hi""";2');
  });
});
