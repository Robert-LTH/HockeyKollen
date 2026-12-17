export const normalize = text => text.toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function playerSearchLink(name, label = name) {
  const link = document.createElement('a');
  link.className = 'player-search-link';
  link.href = `./?${new URLSearchParams({ player: name })}#search-output`;
  link.textContent = label;
  return link;
}
