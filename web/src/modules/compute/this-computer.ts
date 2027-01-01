/**
 * The preload bridge the desktop app exposes for "This Mac" (M06 §6.4 step
 * 2). In a plain browser it's absent and the tab is hidden.
 */
type FosBridge = { worker?: { installLocal?: (a: { token: string; apiUrl: string }) => Promise<void> } };
/** "PC" in the Windows app, where this computer is the one being added; "Mac" everywhere else. */
export function localComputer(): { noun: 'Mac' | 'PC'; platform: 'macos' | 'windows' } {
  const win = !!bridge()?.installLocal && /Windows/.test(navigator.userAgent);
  return win ? { noun: 'PC', platform: 'windows' } : { noun: 'Mac', platform: 'macos' };
}
export function bridge(): FosBridge['worker'] | undefined {
  return (globalThis as { fos?: FosBridge }).fos?.worker;
}
