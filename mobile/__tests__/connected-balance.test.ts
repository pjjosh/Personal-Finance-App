import { formatBalance } from '../src/repositories/connected-accounts';

jest.mock('../src/lib/supabase', () => ({ supabase: null }));

test('formats exact account balances with the Intl methods available in iOS Hermes', () => {
  const NativeNumberFormat = Intl.NumberFormat;
  const formatter = jest.spyOn(Intl, 'NumberFormat').mockImplementation((locale, options) => {
    const native = new NativeNumberFormat(locale, options);
    const nativeFormat = native.format;
    return Object.defineProperties(native, {
      formatToParts: { value: undefined },
      format: {
        value: (value: number | bigint) => {
          if (typeof value === 'bigint') throw new TypeError('Cannot convert BigInt to number');
          return nativeFormat(value);
        },
      },
    });
  });
  try {
    expect(formatBalance('9007199254740993', 'USD')).toBe('$90,071,992,547,409.93');
    expect(formatBalance('-1', 'USD')).toBe('-$0.01');
    expect(formatBalance('12345', 'JPY')).toBe('¥12,345');
    expect(formatBalance('12345', 'KWD')).toMatch(/12\.345$/);
    expect(formatBalance(null, 'USD')).toBe('Balance unavailable');
  } finally {
    formatter.mockRestore();
  }
});
