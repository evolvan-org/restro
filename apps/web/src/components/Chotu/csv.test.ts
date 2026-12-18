import { toCsv } from './csv';

describe('Chotu CSV', () => {
  it('starts with a UTF-8 BOM and keeps Hindi and rupee text', () => {
    const csv = toCsv([['Label'], ['हिंदी थाली'], ['₹1,23,456']]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"हिंदी थाली"');
    expect(csv).toContain('"₹1,23,456"');
  });

  it('quotes commas, quotes and newlines', () => {
    const csv = toCsv([['Tikka, "Spicy"\nSpecial', 5]]);
    expect(csv).toBe('﻿"Tikka, ""Spicy""\nSpecial","5"');
  });

  it('keeps spreadsheet formulas from running', () => {
    for (const name of ["=cmd|'/c calc'!A1", '+SUM(A1)', '-2+3', '@SUM(A1)', '\t=1+1']) {
      expect(toCsv([[name]])).toContain(`"'${name}"`);
    }
  });

  it('leaves numbers, including negative ones, and normal text alone', () => {
    expect(toCsv([[-12.5, 0, 'Butter Naan', null]])).toBe('﻿"-12.5","0","Butter Naan",""');
  });
});
