import { describe, expect, it } from 'vitest';
import { expandThousands } from '../src/web/format';

describe('expandThousands', () => {
  it('turns a number followed by k into thousands', () => {
    expect(expandThousands('30k')).toBe('30000');
    expect(expandThousands('1,5K')).toBe('1500');
    expect(expandThousands('1.5 k')).toBe('1500');
    expect(expandThousands('-2k')).toBe('-2000');
  });

  it('leaves any other text as it is', () => {
    expect(expandThousands('30')).toBe('30');
    expect(expandThousands('k')).toBe('k');
    expect(expandThousands('3k4')).toBe('3k4');
  });
});
