import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Results, type Card, type List } from './Results'
import { createRoot } from 'react-dom/client'
import { palette, palettes, mode, setTheme } from './theme'

const filters = [['all', 'Alla'], ['players', 'Spelare'], ['clubs', 'Klubbar']] as const
type Filter = typeof filters[number][0]
type LiveTeam = { team: string, league: string, path: string }
interface SearchActions {
  connect(callbacks: {
    favorites(cards: Card[]): void
    results(cards: Card[], message: string, more?: boolean): void
    live(label: string, teams: LiveTeam[]): void
    error(message: string): void
    saved(id: string, saved: boolean): void
  }): Filter
  showMore(): void
  search(submit: boolean): void
  changeSeason(): void
  selectFilter(filter: Filter): void
}

function SearchPanel() {
  const [live, setLive] = useState<{ label: string, teams: LiveTeam[] }>({ label: '', teams: [] })
  const [message, setMessage] = useState('')
  const [more, setMore] = useState(false)
  const [results, setResults] = useState<List>({ revision: 0, cards: [] })
  const [favorites, setFavorites] = useState<List>({ revision: 0, cards: [] })
  const [actions, setActions] = useState<SearchActions>()
  const [filter, setFilter] = useState<Filter>('all')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    // The existing feature modules initialize once the controls are mounted.
    const url = new URL('search.js', document.baseURI).href
    import(/* @vite-ignore */ url).then((api: SearchActions) => {
      setFilter(api.connect({
        favorites: cards => setFavorites(list => ({ revision: list.revision + 1, cards })),
        results: (cards, message, more = false) => {
          setResults(list => ({ revision: list.revision + 1, cards }))
          setMessage(message)
          setMore(more)
        },
        live: (label, teams) => setLive({ label, teams }),
        error: setMessage,
        saved: (id, saved) => setResults(list => ({
          ...list, cards: list.cards.map(card => card.id === id ? { ...card, saved } : card)
        }))
      }))
      setActions(api)
    }).catch(() => setFailed(true))
  }, [])
  return (
    <>
      <section className="search-panel" aria-label="Sök">
        {failed && <p role="alert">Sökningen kunde inte starta. <a href="./">Ladda om</a></p>}
        <form id="search-form" role="search" onSubmit={event => {
          event.preventDefault()
          actions?.search(true)
        }}>
          <label htmlFor="query">Spelare, klubb, lag eller serie</label>
          <div className="field">
            <input id="query" disabled={!actions} onInput={() => actions?.search(false)} type="search" autoComplete="off" spellCheck={false} placeholder="Skriv ett namn" />
            <button className="submit" type="submit">Sök</button>
          </div>
          <div className="search-season">
            <label htmlFor="match-season">Säsong</label>
            <select id="match-season" name="season" disabled={!actions} onChange={() => actions?.changeSeason()}></select>
          </div>
        </form>
        <div className="filters" role="group" aria-label="Visa resultat för">
          {filters.map(([id, label]) => (
            <button key={id} type="button" data-filter={id} aria-pressed={filter === id}
              disabled={!actions} onClick={() => {
                setFilter(id)
                actions?.selectFilter(id)
              }}>{label}</button>
          ))}
        </div>
      </section>
      <section className="output" id="favorites" aria-labelledby="favorites-heading" hidden={!favorites.cards.length}>
        <h2 id="favorites-heading">Favoriter</h2>
        <Results list={favorites} favorite />
      </section>
      <section className="output" id="search-output" aria-labelledby="heading" hidden={!message}>
        <h2 id="heading">Sökresultat</h2>
        <p id="status" role="status">{message}</p>
        {live.label && <p role="status">{live.label}</p>}
        {live.teams.length > 0 && <ul>
          {live.teams.map(({ team, league, path }) => (
            <li key={path}>
              <a href={'https://stats.swehockey.se' + path}>{team} · {league}</a>
            </li>
          ))}
        </ul>}
        <Results list={results} />
        <button id="more" type="button" hidden={!more} onClick={() => {
          flushSync(() => actions?.showMore())
          const firstNew = document.getElementById('results')?.children[results.cards.length]
          firstNew?.querySelector('summary')?.focus()
        }}>Visa fler</button>
      </section>
    </>
  )
}

function Settings() {
  const menu = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) menu.current.open = false
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])
  return <>
    <details ref={menu} onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault()
          event.currentTarget.open = false
          summary.current?.focus()
        }
      }} className="settings-menu" id="settings-menu">
      <summary ref={summary} aria-label="Inställningar" title="Inställningar"><span className="settings-icon" aria-hidden="true"></span></summary>
      <div className="settings-panel">
        <div><button className="submit app-refresh" id="app-refresh" type="button">Ladda om appen</button> <small>Version 79</small></div>
        <div><button className="submit" id="open-changelog" onClick={() => {
          menu.current!.open = false
          dialog.current?.showModal()
        }} type="button" aria-haspopup="dialog">Ändringslogg</button></div>
        <section className="theme-controls" aria-label="Tema">
          <label className="theme-label"><span id="theme-palette-label">Palett</span>
            <select id="theme-palette" aria-labelledby="theme-palette-label"
              defaultValue={palette} onChange={event => setTheme(event.target.value, mode)}>
              {Object.entries(palettes).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="theme-label"><span id="theme-mode-label">Läge</span>
            <select id="theme-mode" defaultValue={mode} onChange={event => setTheme(palette, event.target.value)} aria-labelledby="theme-mode-label">
              <option value="dark">Mörkt</option>
              <option value="light">Ljust</option>
            </select>
          </label>
        </section>
        <aside id="data-cache-notice">
          <button className="submit" id="data-cache-refresh" type="button">Uppdatera uppgifter</button>
          <span id="data-cache-checked"></span>
          <p id="data-cache-status" role="status" hidden></p>
        </aside>
        <section className="notification-settings">
          <h2>Matchnotiser och appikon</h2>
          <p id="notification-status" role="status"></p>
          <p id="notification-count"></p>
          <div className="filters">
            <button type="button" id="notification-toggle" hidden>Aktivera matchnotiser</button>
            <button type="button" id="notification-clear" hidden>Nollställ ikonsiffran</button>
          </div>
        </section>
      </div>
    </details>
    <dialog ref={dialog} onClose={() => summary.current?.focus()} id="changelog" className="changelog" aria-labelledby="changelog-title">
      <header>
        <h2 id="changelog-title">Ändringslogg</h2>
        <form method="dialog"><button className="submit" autoFocus>Stäng</button></form>
      </header>
      <div className="changelog-releases">
        <section>
          <h3><time dateTime="2026-12-06">6 december 2026</time></h3>
          <ul>
            <li>Skånes U16-DM har rätt namn och slutspelslänkarna kontrolleras när Serier öppnas.</li>
            <li>Favoriternas matcher och lagfilter finns samlade i matchkalendern. Spelarens matchlista heter nu Spelade matcher.</li>
          </ul>
        </section>
        <section>
          <h3><time dateTime="2026-12-05">5 december 2026</time></h3>
          <ul>
            <li>Ändringsloggen finns nu i inställningsmenyn.</li>
            <li>Laguppställningen kan visas som en lista med spelarnas positioner.</li>
            <li>Kalenderaktiviteter och perioder i händelselistan kan fällas ihop.</li>
            <li>De senaste matchhändelserna visas först. Pågående utvisningar visas i matchöversikten när matchprotokollet har uppgifterna.</li>
            <li>Bekräftade gruppspel visas under Serier med lag och poäng från Swehockeys tabeller.</li>
            <li>Matchkalendern kan visa externa lagkalendrar och spara senast hämtade uppgifter för offlinevisning.</li>
          </ul>
        </section>
        <section>
          <h3><time dateTime="2026-11-29">29 november 2026</time></h3>
          <ul>
            <li>Välj säsong för sökningar och favoriter och öppna säsongskalendern för att se matcherna.</li>
            <li>Historiska spelartrupper kan visas för säsongerna 2024/25 och 2025/26 där Swehockey har underlag.</li>
          </ul>
        </section>
      </div>
    </dialog>
  </>
}

function App() {
  return <>
    <header className="top"><div className="wrap top-inner">
      <a className="brand" href="./"><span className="mark" aria-hidden="true">HK</span> Hockeykollen</a>
      <button className="submit" id="selected-match" type="button" aria-haspopup="dialog" hidden>Vald match</button>
    </div></header>
    <main>
      <section className="hero">
        <div className="wrap intro">
          <div>
            <h1>Hitta spelare, klubbar<br />och matcher<span>.</span></h1>
            <p className="subtitle">Spelartrupper, matcher och tabeller i svensk ishockey.</p>
          </div>
          <div className="rink-art" aria-hidden="true">
            <div className="rink"><i></i><i></i><i></i><i></i></div>
            <div className="puck"></div>
          </div>
        </div>
      </section>
      <div className="wrap content">
        <SearchPanel />
        <section className="output" id="match-results" aria-labelledby="match-results-heading" hidden>
          <h2 id="match-results-heading">Matchresultat</h2>
          <p role="status"></p>
        </section>
        <footer><span>Källa: Swehockey</span><span id="updated"></span></footer>
      </div>
    </main>
    <Settings />
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
