# Externa lagkalendrar i Hockeykollen

Öppna ett lag eller en spelarfavorit, öppna matchkalendern och välj **Kalenderinställningar**. Där går det att lägga till flera prenumerationslänkar eller importera ICS-filer per lag, uppdatera en källa och filtrera aktiviteter. För en ICS-fil använder du **Ersätt ICS-fil** för att läsa in en ny version. En leverantör som blockerar hämtning i webbläsaren kan ändå användas via en nedladdad fil. Prenumerationslänkar för Heja och 360Player kopieras från respektive app.

## Arkitektur

Klienten byggs med React, TypeScript och Vite. `src/main.tsx` innehåller sökpanelen och inställningarna. `src/Results.tsx` visar sökträffar och favoriter. `dist/` är Vites publika källkatalog. Där finns CSS, data och de befintliga JavaScript-modulerna för bland annat matchvyer och kalender. `dist/search.js` kopplar söklogiken till React och fyller de expanderade detaljvyerna.

 `dist/calendar/providers.js` känner igen leverantörer och tar fram en ICS-adress. Lägg till en adapter i listan `providers` för en ny tjänst. Adaptern kan åsidosätta `canHandle`, `discover`, `resolveCalendarUrl` och `fetchEvents`. Ange dynamiska länkar direkt om leverantören ger dig en prenumerationsadress som saknar filändelse. För kalendersidor som kan hämtas i webbläsaren kan adaptern hitta länkar i sidans HTML. CORS och inloggning hos leverantören styr vilka sidor och adresser som kan läsas.

Parsern använder den lokalt medföljande versionen av ical.js. Vid en uppgradering, installera det låsta paketet och kopiera `node_modules/ical.js/dist/ical.min.js` till `dist/calendar/vendor/ical.js`, tillsammans med paketets LICENSE. Aktivitetskategorierna styrs i `categories.js`. Matchkalendern använder Swehockeys tider, resultat och matchdetaljer när en extern match kan kopplas entydigt till ett lag och en officiell match.

Kalenderkopplingar med adresser, lokala filer och senaste lyckade import sparas på enheten i IndexedDB. Filinnehållet och de egna adresserna används bara i webbläsaren. Klienten frågar den angivna leverantören direkt. Aktivitetsfilter sparas i localStorage. Tider visas i Europe/Stockholm. En fil kan vara högst 4 MiB och återkommande händelser expanderas i ett rullande intervall från 370 dagar bakåt till 550 dagar framåt, upp till 10 000 iterationer per kalender.

## Pågående matcher

Matchkortet visar period och matchtid enligt Swehockeys livesida, även i helskärm. Synliga livekort kontrolleras högst ungefär en gång per minut per serie när sidan är öppen. Hockeykollen räknar inte upp klockan, gissar inte från nedsläpp eller använder senaste mål som matchtid. Vid tillfälligt nätfel markeras senaste rapporterade uppgift; saknas klockan på livesidan visas den inte.

## Publika kalenderkopplingar

`dist/data/team-calendars.json` kopplar ett stabilt lag-ID och födelseår till en förening och de verifierade Swehockey-truppvägar som tillhör laget. Lägg till nya truppvägar efter granskning när laget byter säsong eller serie. Registrera endast offentliga, granskade källor. Kontrollera födelseår på lagsidan och jämför kalenderns matcher med Swehockey. Lägg aldrig länkar till personliga eller medlemsbundna kalendrar i registret.

`node scripts/discover-calendars.mjs` härleder och kontrollerar kalenderadresser för Laget.se från kända lagsidor och skriver matchningsunderlag för granskning. För en ny förening behöver lagsidan först identifieras. `node scripts/sync-calendars.mjs` hämtar granskade publika källor och sparar ett begränsat urval med standardiserad aktivitetstyp och tider. Swehockey förser kalendern med de officiella matcherna även när en extern källa endast kan visas från den statiska kopian. Synken accepterar uttryckligen tillåtna HTTPS-värdar och sökvägar, avvisar omdirigeringar och behåller den befintliga filen vid fel. Utöka den granskade listan i `scripts/public-calendars.mjs` när en ny publicerbar leverantör kräver det.

Kalendern hämtar ICS direkt från leverantören när matchkalendern öppnas. En öppen kalender kontrolleras på nytt var 30:e minut och kan uppdateras manuellt. Vid nätverksfel visas senaste lyckade import från IndexedDB. Den statiska kopian är reserv för verifierade publika källor och kan uppdateras lokalt med `node scripts/sync-calendars.mjs` före en vanlig statisk publicering. Från källor som blockerar CORS kan du importera en ICS-fil.

## Verifiering

Kör `npm ci`, `npm test` och `node scripts/validate-calendars.mjs`. Webbläsartesterna körs separat med `npm run test:browser` efter installation av Playwrights Chromium och WebKit. `HK_BROWSER_CHANNEL=msedge` väljer installerad Edge för Chromium-testerna.


Vid kalendersynk körs även `node scripts/sync-match-links.mjs`. Det skapar `dist/data/calendars/match-links.json` med offentliga matchlänkar för verifierade lag och entydiga träffar i Swehockeys spelschema. Matchkort kan därför visa kalenderknappen även utan direktkontakt med laget.se. Anteckningar och personuppgifter från kalendern ingår inte i länkfilen.

## Kör lokalt

Det här repot innehåller källkoden, inte den publicerade sajtens genererade spelardata, matchstatistik eller kalendersnapshots. De filerna lagras inte i Git.

1. Kör `npm ci` och `npm test`.
2. Vid första start med `npm run dev` eller `npm run build` hämtas sökregistret automatiskt från Swehockey om `dist/index-data.json` saknas. Det kräver Node 24 och nätverk och kan ta flera minuter. Kör `npm run refresh` för full uppdatering inklusive matchdata.
3. Kör `npm run dev` och öppna adressen som Vite skriver ut.

Kör `npm run build` efter datagenerering och publicera innehållet i `build/`. Bygget typkontrollerar TypeScript och kopierar aktuella data från `dist/`. Testa produktionsbygget med `npm run preview`, även för offlineanvändning. Webbläsartesterna bygger klienten och använder ett separat testregister.

När sökregistret finns kan du köra `npm run refresh:history -- 2024 2025` för säsongerna 2024/25 och 2025/26. Ange första året för varje säsong. Se även `npm run refresh:history -- --help`. Publika kalendersnapshots kan genereras separat med `node scripts/sync-calendars.mjs` enligt avsnittet ovan.

Sökningen filtrerar registret lokalt. Vid en entydig spelar- eller klubbträff i aktuell säsong kontrollerar en skickad sökning även trupper direkt hos Swehockey. Bara sidornas sökvägar används, söktexten skickas inte. Vid nätfel finns de lokala träffarna kvar. På statisk hosting måste indexet ingå i publiceringen av `build/`.

## Swehockey-klient

Använd Node 24. Registerimporten och historiken anropar den genererade TypeScript-klienten direkt. Webbläsaren använder samma klient i JavaScript-format.

Ändra kontrakten i `openapi/swehockey.yaml` och `openapi/logos.yaml`. Kör `npm run generate:client` och checka in både `src/swehockey.generated.ts` och den körbara `dist/swehockey.generated.js`. Kör `npm run check:client` för att upptäcka avvikelser. Generatorn är avsedd för dessa GET-anrop med obligatoriska sökvägsparametrar. Metoderna returnerar `Promise<Response>` så att anroparen kan välja teckenkodning och kontrollera HTTP-status. Exempelvis hämtar `client.getSchedule('21603')` ett spelschema.
Sök efter en klubb, välj säsong och öppna klubbkortet. Välj lag och serie och sedan en spelare ur Swehockeys trupp. Statistik och spelschema gäller den valda truppen. Spelade matcher kontrolleras mot laguppställningar. Spelare med samma namn i samma trupp kan inte väljas när de saknar en entydig identifierare.
