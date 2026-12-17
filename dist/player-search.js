export const normalize = text => text.toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function playerSearchLink(name, label = name) {
  const link = document.createElement('span');
  link.className = 'player-search-link';
  link.textContent = label;
  return link;
}
