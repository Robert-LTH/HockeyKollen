import { useLayoutEffect, useRef } from 'react'

export interface Card {
  id: string
  name: string
  details: string
  club: boolean
  fixedSeason?: boolean
  reloadable?: boolean
  saved: boolean
  toggle: () => void
  mount: (details: HTMLDetailsElement, season: HTMLSelectElement | null) => void | (() => void)
}

function ResultCard({ card, favorite }: { card: Card, favorite: boolean }) {
  const panel = useRef<HTMLDetailsElement>(null)
  const season = useRef<HTMLSelectElement>(null)
  useLayoutEffect(() => {
    return card.mount(panel.current!, season.current)
  }, [card.mount])

  return (
    <li className={['search-hit', favorite && !card.fixedSeason && 'has-favorite-season', card.reloadable && 'has-player-refresh'].filter(Boolean).join(' ')}>
      <details className="player-details" ref={panel} data-result-identity={card.id}>
        <summary className={card.club ? 'result club' : 'result'}>
          <span><strong>{card.name}</strong><small>{card.details}</small></span>
          {(!favorite || card.club) && <span className="kind">{card.club ? 'Klubb' : 'Spelare'}</span>}
        </summary>
      </details>
      {favorite && !card.fixedSeason && (
        <label className="search-season favorite-season">Vald säsong
          <select ref={season} aria-label="Vald säsong" />
        </label>
      )}
      {card.reloadable && (
        <button type="button" className="favorite-toggle player-data-refresh"
          onClick={() => panel.current?.dispatchEvent(new Event('reload-player-data'))}
          aria-label="Ladda om spelarens uppgifter" title="Ladda om spelarens uppgifter">
          <span aria-hidden="true">↻</span>
        </button>
      )}
      <button type="button" className="favorite-toggle" onClick={card.toggle}
        aria-pressed={card.saved} aria-label={`Favorit · ${card.name}`}
        title={card.saved ? 'Ta bort favorit' : 'Spara favorit'}>
        {card.saved ? '★' : '☆'}
      </button>
    </li>
  )
}

export interface List {
  revision: number
  cards: Card[]
}

export function Results({ list, favorite = false }: { list: List, favorite?: boolean }) {
  return (
    <ul className="result-list" id={favorite ? 'favorite-results' : 'results'}>
      {list.cards.map((card, index) => (
        <ResultCard key={favorite ? card.id : `${list.revision}:${index}:${card.id}`} card={card} favorite={favorite} />
      ))}
    </ul>
  )
}
