export const palettes: Record<string, string[]> = {
  glacier: ['Glacier', '#cbf3e9', '#38b6e1', '#7871cf'],
  liquid: ['Liquid Blue', '#d8f3ff', '#0a84ff', '#bf5af2'],
  spectrum: ['Spectrum', '#ebda32', '#ff5e4d', '#526af3'],
  aurora: ['Aurora', '#b3ee54', '#2dc9a8', '#ac60ed'],
  lagoon: ['Lagoon', '#a5e38c', '#23b9bb', '#4560b5'],
  bloom: ['Bloom', '#ffa6a9', '#d95ec8', '#7c9de7'],
  dusk: ['Dusk', '#ed977f', '#b868a9', '#485da6'],
  ember: ['Ember', '#edbf88', '#e46c5c', '#743e91'],
  ultraviolet: ['Ultraviolet', '#eb87d9', '#9247e5', '#548ddf'],
  infrared: ['Infrared', '#fa9a85', '#e2448c', '#704dd6']
};
const storageKey = 'hockeykollen.theme';
export let palette = 'glacier';
export let mode = 'dark';
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
  if (saved && Object.hasOwn(palettes, saved.palette)) palette = saved.palette;
  if (saved?.mode === 'light') mode = 'light';
} catch {}

function canvasColor(secondary: string) {
  const base = mode === 'light' ? '#f2f6fc' : '#0b101a';
  const tint = mode === 'light' ? 0.06 : 0.09;
  const channels = [1, 3, 5].map(offset => {
    const neutral = parseInt(base.slice(offset, offset + 2), 16);
    const color = parseInt(secondary.slice(offset, offset + 2), 16);
    return Math.round(neutral * (1 - tint) + color * tint).toString(16).padStart(2, '0');
  });
  return '#' + channels.join('');
}

function apply() {
  const [, highlight, primary, secondary] = palettes[palette];
  const root = document.documentElement;
  root.dataset.mode = mode;
  root.style.setProperty('--highlight', highlight);
  root.style.setProperty('--primary', primary);
  root.style.setProperty('--secondary', secondary);
  const canvas = canvasColor(secondary);
  root.style.setProperty('--canvas', canvas);
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content = canvas;
}

apply();

export function setTheme(nextPalette: string, nextMode: string) {
  palette = nextPalette
  mode = nextMode
  apply()
  try {
    localStorage.setItem(storageKey, JSON.stringify({ palette, mode }))
  } catch {}
}
