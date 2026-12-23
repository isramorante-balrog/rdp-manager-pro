import { expect, test } from 'vitest';
import { decode, encode } from '../../src/shared/wire.ts';

test('structure, bytes and missing values survive the trip', () => {
  const v = { id: 3, args: ['ñ', undefined, null, new Uint8Array([1, 2, 3]), { a: [new Uint8Array(0), new Uint8Array([9])], n: 1 }] };
  expect(decode(encode(v))).toEqual(v);
});
test('a broken length is rejected', () => { expect(() => decode(new Uint8Array([255, 0, 0, 0, 1]))).toThrow(); });
