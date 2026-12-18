import { categories } from './categories.js';
import { addCalendar, calendarTeams, chooseDiscoveredCalendar, importCalendar, prepareTeamCalendar, removeCalendar, syncCalendar, teamCalendars } from './manager.js';
import { localStart } from './parser.js';
import { providers } from './providers.js';

const filterKey = 'hockeykollen.activity-filters.v1';
const providerName = id => providers.find(provider => provider.id === id)?.name ?? 'ICS-fil';

function node(tag, value = '') {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

function control(text, callback) {
  const item = node('button', text);
  item.type = 'button';
  item.addEventListener('click', callback);
  return item;
}

function labeledInput(type, text) {
  const input = node('input');
  input.type = type;
  if (type === 'file') input.accept = '.ics,text/calendar';
  const label = node('label');
  label.append(input, ' ' + text);
  return [label, input];
}

function filters() {
  try {
    const saved = JSON.parse(localStorage.getItem(filterKey));
    if (Array.isArray(saved)) return new Set(saved);
  } catch { /* Use defaults if settings are unavailable. */ }
  return new Set(Object.keys(categories));
}

export function calendarSettings(entries, onChange, discover = false) {
  const panel = node('details');
  panel.className = 'external-calendar-settings';
  const content = node('div');
  const status = node('p');
  status.setAttribute('role', 'status');
  panel.append(node('summary', 'Kalenderinställningar'), status, content);
  const selected = filters();
  const fieldset = node('fieldset');
  fieldset.append(node('legend', 'Visa i kalendern'));
  for (const [type, name] of Object.entries(categories)) {
    const [label, input] = labeledInput('checkbox', name);
    input.checked = selected.has(type);
    input.onchange = () => {
      if (input.checked) selected.add(type);
      else selected.delete(type);
      try { localStorage.setItem(filterKey, JSON.stringify([...selected])); } catch { /* Session setting. */ }
      publish();
    };
    fieldset.append(label);
  }

  let teams = [];
  let data = [];
  let active;
  const choices = new Map();
  function publish() {
    const items = new Map();
    for (const { team, records } of data) for (const record of records) {
      if (record.disabled) continue;
      for (const event of record.events) {
        const id = JSON.stringify([record.url ?? record.id, event.start, event.title, event.location, event.status, event.type]);
        const prior = items.get(id);
        const entries = [...new Map([...(prior?.team.entries ?? []), ...team.entries].map(entry => [entry.path, entry])).values()];
        items.set(id, { event, team: { ...team, entries }, provider: providerName(record.provider) });
      }
    }
    onChange([...items.values()], selected);
  }

  function render() {
    content.replaceChildren(fieldset);
    for (const { team, records } of data) {
      const section = node('fieldset');
      section.append(node('legend', team.name));
      const list = node('ul');
      for (const record of records) {
        const item = node('li');
        const timestamp = record.syncedAt ? (record.fallback ? ' · Publicerad ' : ' · Senast synkad ') + localStart(record.syncedAt) : ' · Inte synkad';
        const message = record.failed ? (record.provider === 'svenskalag'
          ? ' · Svenskalag.se kan blockera direkt hämtning från webbläsaren. Öppna kalendern och importera en ICS-fil.'
          : ' · Hämtningen misslyckades. Prova att importera en ICS-fil.')
          : record.fallback ? ' · Visar senast publicerade kalender' : '';
        item.append(node('span', (record.name ?? providerName(record.provider)) +
          (record.disabled ? ' · Avstängd' : timestamp + message)));
        if (record.disabled) {
          item.append(control('Aktivera', () => perform(() => addCalendar(team, record.url))));
        } else {
          if (record.url) item.append(control('Uppdatera', () => perform(() => syncCalendar(record, true))));
          else {
            const [label, file] = labeledInput('file', 'Ersätt ICS-fil');
            file.onchange = () => file.files[0] && perform(() => importCalendar(team, file.files[0], record));
            item.append(label);
          }
          item.append(control(record.builtIn ? 'Stäng av' : 'Ta bort', () => perform(() => removeCalendar(record))));
        }
        list.append(item);
      }
      if (discover && !records.length) {
        const { candidates = [], manual = [], hint } = choices.get(team.id) ?? {};
        section.append(node('p', candidates.length ? 'Välj kalender för lagets aktiviteter:' : 'Ingen säker kalender hittades. Lägg till lagets kalenderadress eller importera en ICS-fil.'));
        if (hint?.website) {
          const link = node('a', hint.provider === 'svenskalag' ? 'Öppna lagets eller klubbens sida på Svenskalag.se' : 'Öppna klubbens kontaktwebbplats');
          link.href = hint.website;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          section.append(link);
        }
        if (manual.length) {
          const links = node('ul');
          for (const candidate of manual) {
            let url;
            try { url = new URL(candidate.website); } catch { continue; }
            if (url.protocol !== 'https:' || url.username || url.password) continue;
            const item = node('li');
            const link = node('a', candidate.name + ' · ' + providerName(candidate.provider));
            link.href = url.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            item.append(link);
            links.append(item);
          }
          section.append(links);
        }
        if (hint?.provider === 'svenskalag') {
          section.append(node('p', 'Svenskalag.se tillåter inte alltid hämtning från andra webbplatser. Öppna lagets kalender, välj Prenumerera, ladda ned ICS-filen och importera den här.'));
        } else if (!candidates.length) {
          section.append(node('p', 'Om laget använder Svenskalag.se kan direkt hämtning vara blockerad. Öppna lagets kalender och importera ICS-filen.'));
        }
        if (candidates.length) {
          const select = node('select');
          select.setAttribute('aria-label', 'Välj lagkalender');
          select.add(new Option('Välj lag…', ''));
          for (const [index, candidate] of candidates.entries()) select.add(new Option(candidate.name + ' · ' + providerName(candidate.provider), String(index)));
          const choose = control('Använd vald kalender', () => {
            const candidate = candidates[Number(select.value)];
            if (select.value !== '' && candidate) void perform(async () => {
              const record = await chooseDiscoveredCalendar(team, candidate);
              await syncCalendar(record, true);
            });
          });
          section.append(select, choose);
        }
      }
      const form = node('form');
      const address = node('input');
      address.type = 'text';
      address.inputMode = 'url';
      address.autocomplete = 'off';
      address.required = true;
      const label = node('label', 'Kalenderadress');
      label.append(address);
      const [websiteLabel, website] = labeledInput('checkbox', 'Adressen är lagets kalendersida');
      const add = node('button', 'Lägg till');
      add.type = 'submit';
      form.append(label, websiteLabel, add);
      form.onsubmit = event => {
        event.preventDefault();
        void perform(() => addCalendar(team, address.value, website.checked));
      };
      const [fileLabel, file] = labeledInput('file', 'Importera ICS-fil');
      file.onchange = () => file.files[0] && perform(() => importCalendar(team, file.files[0]));
      section.append(list, form, fileLabel);
      content.append(section);
    }
  }

  async function read() {
    data = await Promise.all(teams.map(async team => ({ team, records: await teamCalendars(team) })));
    publish();
    render();
  }

  function perform(task) {
    if (active) return active;
    content.inert = true;
    status.textContent = 'Uppdaterar kalenderuppgifter…';
    active = Promise.resolve().then(task).then(read).then(() => { status.textContent = ''; })
      .catch(() => { status.textContent = 'Kalenderåtgärden misslyckades. Kontrollera adressen eller ICS-filen och försök igen.'; })
      .finally(() => { active = undefined; content.inert = false; });
    return active;
  }

  return {
    panel,
    prepare() {
      if (!discover) return Promise.resolve();
      return calendarTeams(entries).then(teams => Promise.all(teams.map(prepareTeamCalendar)));
    },
    refresh(force = false) {
      return perform(async () => {
        teams = await calendarTeams(entries);
        if (discover) await Promise.all(teams.map(async team => choices.set(team.id, await prepareTeamCalendar(team))));
        await read();
        if (discover && data.some(({ records }) => !records.length)) panel.open = true;
        for (const { records } of data) {
          for (const record of records) await syncCalendar(record, force);
        }
      });
    }
  };
}

