import { expect, test } from 'vitest';
import { pcWording } from '../../vite-wording';

test('the Windows build calls its own computer a PC and leaves other Macs alone', () => {
  expect(pcWording("This Mac's setup. Add a Mac. Your Mac, or another Mac.")).toBe("This PC's setup. Add a PC. Your PC, or another Mac.");
  expect(pcWording("{ macbook: 'MacBook', id: thisMac, to: '/compute/this-mac' }")).toBe("{ macbook: 'MacBook', id: thisMac, to: '/compute/this-mac' }");
});
