# Swehockey i Hockeykollen

[swehockey.yaml](swehockey.yaml) beskriver de 14 publika GET-anrop på [stats.swehockey.se](https://stats.swehockey.se/) som används av importen och klienten. Kontraktet är inofficiellt. Sajten kan ändra HTML och tillgängliga rapporter. Kalenderleverantörer, TV-tjänsten och Hockeykollens egna JSON-filer ligger utanför kontraktet.

Utgå från startsidans distriktslänkar och använd klubbens URL i distriktets lista. Exempelvis använder Testköpings HF (fiktiv klubb) distriktet `Skane`, klubben `TestkopingsHF` och serie-id `90014` i klubböversikten. Använd sedan seriernas egna id:n för trupper och spelprogram. Match-id kommer från länken till matchhändelser. Läs rapporttyp från den aktuella matchens rapportlista.

För fritextsökning behövs ett eget register. Någon generell publik sökoperation har inte verifierats. Återanvänd HTML-tolkningen i `dist/calendar-refresh.js`, `dist/swehockey-matches.js` och `dist/match-details.js`. Undvik att logga eller publicera råa truppsidor som kan innehålla födelsedatum.

## Generera en typad klient

Kör i en separat testkatalog med Node 24 och en kopia av `swehockey.yaml`.

```sh
npm init -y
npm install openapi-fetch@0.17.0
npm install -D openapi-typescript@7.13.0 typescript@5.9.3
npx openapi-typescript swehockey.yaml -o schema.d.ts
```

Spara exemplet som `example.mts`. Välj svarstyp explicit eftersom klienten annars försöker läsa JSON.

```ts
import createClient from 'openapi-fetch'
import type { paths } from './schema.js'

const client = createClient<paths>({
  baseUrl: 'https://stats.swehockey.se',
  credentials: 'omit',
})

const roster = await client.GET('/Teams/Info/TeamRoster/{seriesId}', {
  params: { path: { seriesId: '90003' } },
  parseAs: 'text',
})
if (!roster.response.ok || !roster.data?.includes('tblBorderNoPad')) {
  throw new Error('Truppen kunde inte läsas')
}

const report = await client.GET('/Game/Reports/{reportType}/{gameId}', {
  params: { path: { reportType: 'OfficialGameReport', gameId: '1194470' } },
  parseAs: 'blob',
})
if (!report.response.ok || report.data?.type !== 'application/pdf') {
  throw new Error('Rapporten är inte en PDF')
}
console.log(roster.response.status, report.data.type, report.data.size)
```

```sh
npx tsc --strict --noEmit --target es2022 --module nodenext example.mts
node --use-system-ca example.mts
```
