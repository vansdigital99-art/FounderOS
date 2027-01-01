import type { Plugin } from 'vite';

const OWN = /\b(this|your|your own|owner's|owner’s) Mac(?![A-Za-z])/gi;
const ADD = /\b(add|register) a Mac(?![A-Za-z])/gi;

/** "this Mac" becomes "this PC"; "another Mac" and Apple's model names stay. */
export function pcWording(code: string): string {
  return code.replace(OWN, '$1 PC').replace(ADD, '$1 a PC');
}

/**
 * The app built on Windows is the Windows app: where its copy names the
 * computer it runs on, it says PC. Source and every other build keep "Mac".
 */
export function wording(platform: NodeJS.Platform = process.platform): Plugin {
  return {
    name: 'fos-wording',
    enforce: 'pre',
    transform(code, id) {
      if (platform !== 'win32' || /[\\/]node_modules[\\/]/.test(id) || !/\.(tsx?|mjs|js)(\?|$)/.test(id)) return null;
      const out = pcWording(code);
      return out === code ? null : { code: out, map: null };
    },
  };
}
