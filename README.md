# Externa lagkalendrar i Hockeykollen

Öppna ett lag eller en spelarfavorit, öppna matchkalendern och välj **Kalenderinställningar**. Där går det att lägga till flera prenumerationslänkar eller importera ICS-filer per lag, uppdatera en källa och filtrera aktiviteter. För en ICS-fil använder du **Ersätt ICS-fil** för att läsa in en ny version. En leverantör som blockerar hämtning i webbläsaren kan ändå användas via en nedladdad fil. Prenumerationslänkar för Heja och 360Player kopieras från respektive app.

## Arkitektur

Klienten byggs med React, TypeScript och Vite. `src/main.tsx` innehåller sökpanelen och inställningarna. `src/Results.tsx` visar sökträffar och favoriter. `dist/` är Vites publika källkatalog. Där finns CSS, data och de befintliga JavaScript-modulerna för bland annat matchvyer och kalender. `dist/search.js` kopplar söklogiken till React och fyller de expanderade detaljvyerna.

 `dist/calendar/providers.js` känner igen leverantörer och tar fram en ICS-adress. Lägg till en adapter i listan `providers` för en ny tjänst. Adaptern kan åsidosätta `canHandle`, `discover`, `resolveCalendarUrl` och `fetchEvents`. Ange dynamiska länkar direkt om leverantören ger dig en prenumerationsadress som saknar filändelse. För kalendersidor som kan hämtas i webbläsaren kan adaptern hitta länkar i sidans HTML. CORS och inloggning hos leverantören styr vilka sidor och adresser som kan läsas.

Parsern använder den lokalt medföljande versionen av ical.js. Vid en uppgradering, installera det låsta paketet och kopiera `node_modules/ical.js/dist/ical.min.js` till `dist/calendar/vendor/ical.js`, tillsammans med paketets LICENSE. Aktivitetskategorierna styrs i `categories.js`. Matchkalendern använder Swehockeys tider, resultat och matchdetaljer när en extern match kan kopplas entydigt till ett lag och en officiell match.

Kalenderkopplingar med adresser, lokala filer och senaste lyckade import sparas på enheten i IndexedDB. Inga klubbar eller kalenderlänkar är förvalda. Filinnehållet och de egna adresserna används bara i webbläsaren. Klienten frågar den angivna leverantören direkt. Aktivitetsfilter sparas i localStorage. Tider visas i Europe/Stockholm. En fil kan vara högst 4 MiB och återkommande händelser expanderas i ett rullande intervall från 370 dagar bakåt till 550 dagar framåt, upp till 10 000 iterationer per kalender.

## Pågående matcher

Matchkortet visar period och matchtid enligt Swehockeys livesida, även i helskärm. Synliga livekort kontrolleras högst ungefär en gång per minut per serie när sidan är öppen. Hockeykollen räknar inte upp klockan, gissar inte från nedsläpp eller använder senaste mål som matchtid. Vid tillfälligt nätfel markeras senaste rapporterade uppgift; saknas klockan på livesidan visas den inte.

## Publika kalenderkopplingar

`dist/data/team-calendars.json` är tomt som standard; appen skapar kalenderinställningar dynamiskt för vald klubb och trupp. Användaren kan lägga till sin egen prenumerationslänk eller ICS-fil. En separat installationskonfiguration kan vid behov koppla ett stabilt lag-ID och födelseår till verifierade publika Swehockey-truppvägar. Lägg till nya truppvägar efter granskning när laget byter säsong eller serie. Registrera endast offentliga, granskade källor. Kontrollera födelseår på lagsidan och jämför kalenderns matcher med Swehockey. Lägg aldrig länkar till personliga eller medlemsbundna kalendrar i registret.

`node scripts/discover-calendars.mjs` härleder och kontrollerar kalenderadresser för Laget.se från kända lagsidor och skriver matchningsunderlag för granskning. För en ny förening behöver lagsidan först identifieras. `node scripts/sync-calendars.mjs` hämtar granskade publika källor och sparar ett begränsat urval med standardiserad aktivitetstyp och tider. Swehockey förser kalendern med de officiella matcherna även när en extern källa endast kan visas från den statiska kopian. Synken accepterar uttryckligen tillåtna HTTPS-värdar och sökvägar, avvisar omdirigeringar och behåller den befintliga filen vid fel. Utöka den granskade listan i `scripts/public-calendars.mjs` när en ny publicerbar leverantör kräver det.

Kalendern hämtar ICS direkt från leverantören när matchkalendern öppnas. En öppen kalender kontrolleras på nytt var 30:e minut och kan uppdateras manuellt. Vid nätverksfel visas senaste lyckade import från IndexedDB. Den statiska kopian är reserv för verifierade publika källor och kan uppdateras lokalt med `node scripts/sync-calendars.mjs` före en vanlig statisk publicering. Från källor som blockerar CORS kan du importera en ICS-fil.

## Verifiering

Kör `npm ci`, `npm test` och `node scripts/validate-calendars.mjs`. Webbläsartesterna körs separat med `npm run test:browser` efter installation av Playwrights Chromium och WebKit. `HK_BROWSER_CHANNEL=msedge` väljer installerad Edge för Chromium-testerna.


Vid kalendersynk körs även `node scripts/sync-match-links.mjs`. Det skapar `dist/data/calendars/match-links.json` med offentliga matchlänkar för verifierade lag och entydiga träffar i Swehockeys spelschema. Matchkort kan därför visa kalenderknappen även utan direktkontakt med laget.se. Anteckningar och personuppgifter från kalendern ingår inte i länkfilen.

## Kör lokalt

Det här repot innehåller källkoden, inte den publicerade sajtens genererade spelardata, matchstatistik eller kalendersnapshots. De filerna lagras inte i Git.

1. Kör `npm ci` och `npm test`.
2. Kör vid behov `python3 refresh.py` för lokala matchdata och stöd för befintliga spelarfavoriter. Klubbval och trupper fungerar utan en lokal import.
3. Kör `npm run dev` och öppna adressen som Vite skriver ut.

Kör `npm run build` efter datagenerering och publicera innehållet i `build/`. Bygget typkontrollerar TypeScript och kopierar aktuella data från `dist/`. Testa produktionsbygget med `npm run preview`, även för offlineanvändning. Webbläsartesterna bygger klienten och använder ett separat testregister.

`python3 refresh_history.py --help` visar hur säsongsdata kan genereras lokalt. Publika kalendersnapshots kan genereras separat med `node scripts/sync-calendars.mjs` enligt avsnittet ovan.

Sök efter en klubb, välj säsong och öppna klubbkortet. Välj lag och serie och sedan en spelare ur Swehockeys trupp. Statistik och spelschema gäller den valda truppen. Spelade matcher kontrolleras mot laguppställningar. Spelare med samma namn i samma trupp kan inte väljas när de saknar en entydig identifierare.

Logotyper hämtas från det genererade förbundsregistret (`dist/club-logos.json`). Vid osäker eller tvetydig matchning visas initialer. Inga klubbnamn används som specialfall i programlogiken.
Vid Sites-publicering kan versionsnumret visas i appen genom att bygga med `VITE_APP_VERSION=<nästa Sites-version> npm run build` (standard för denna källversion är 82).


## Automatisk publicering till GitHub Pages

Efter att publicering aktiverats körs `Publish HockeyKollen to GitHub Pages` vid uppdateringar av `main` och kan även startas manuellt. Flödet måste först klara samma Chromium- och WebKit-tester som en pull request, enhetstester och kalenderkontroll. Det återanvänder ett högst 24 timmar gammalt offentligt sökregister från en lyckad körning på `main` i samma workflow. Saknas en kompatibel, färsk artefakt genereras indexet med `python3 ensure_index.py` (utan match-, historik- eller kalendersnapshots). Originalets generationstid och säsong behålls vid återanvändning; `public-search-index` laddas upp som separat artefakt med 30 dagars lagring. Flödet bygger till `build/` och laddar upp den statiska katalogen för Pages-publicering. Om testerna, datahämtningen eller bygget misslyckas avbryts publiceringen. Genererade data lagras inte i Git.

Gör detta en gång i GitHub:

1. Öppna repots [Settings → Pages](https://github.com/Robert-LTH/HockeyKollen/settings/pages). Välj **GitHub Actions** som Source under Build and deployment.
2. Begränsa miljön `github-pages` i Settings → Environments så att endast `main` får publicera. Miljön skapas automatiskt när en första publicering behöver den.
3. När arbetsflödet ligger på `main`: öppna Actions → Publish HockeyKollen to GitHub Pages → Run workflow → main om du behöver starta publiceringen manuellt, exempelvis om Pages aktiverades efter merge.

Standardadressen är [robert-lth.github.io/HockeyKollen/](https://robert-lth.github.io/HockeyKollen/). Versionsmärkningen i Pages är `pages-<körningsnummer>` och är oberoende av Sites versionsnummer. Klientens relativa länkar, manifest och service worker testas även under repots undermapp. Favoriter, lokala kalenderkopplingar och offlinecache är knutna till webbplatsens ursprung; data från den befintliga Sites-adressen överförs inte automatiskt.


## Automatisk identifiering av lagkalender

När en spelare väljs, eller när en sparad aktuell spelarfavorit öppnas igen, försöker appen hitta lagets publika kalenderadress i bakgrunden. Den använder lagets aktuella Swehockey-trupp, exakt lagkontakt och klubbens egen webbplats. För Laget.se identifieras klubbens offentliga lagmeny och en entydigt matchande åldersgrupp. Kalenderadressen kontrolleras med HEAD, sparas lokalt för truppen och aktiviteter hämtas först när kalendern behöver visas. Inga förhandssynkade kalendrar eller förvalda klubbnamn behövs.

När flera lag matchar, eller när klubbens webbplats/leverantör inte kan läsas i webbläsaren, visas kalenderinställningarna så att användaren kan välja ur tillgängliga publika lag, ange lagets kalenderadress eller importera ICS. Manuellt valda och avstängda kalendrar behålls. Laget.se:s publika menydatastruktur är inte ett dokumenterat stabilt API; om leverantören ändrar formatet faller appen tillbaka på manuellt val. Befintliga kalenderkällor och offlinefunktioner fungerar som tidigare.


Svenskalag.se:s manuella kalenderadapter finns kvar. Publika klubbsidor, lagkalendrar och ICS-svar kan sakna CORS-behörighet för Hockeykollen i webbläsaren; detta konstaterades för bland annat Luleå Hockey. En direkt länk som publicerats i förbundets lagkontakt eller på klubbens egen läsbara webbplats visas som hjälp för manuellt val. Om hämtningen blockeras öppnar användaren lagets kalender, väljer Prenumerera, hämtar ICS-filen och importerar den. En automatisk livekalender från en sådan källa kräver att leverantören tillåter det eller att en separat godkänd serverlösning används; ingen proxy införs här.


### Kalenderadressregister vid GitHub Pages-bygge

Efter generering av det offentliga sökregistret kör Pages arbetsflöde `python3 -m swehockey.calendar_index`. Det går igenom alla identifierbara aktuella trupper, grupperar dem per klubb och återanvänder klubbens officiella kontakt- och leverantörsinformation. Laget.se:s publicerade lagmeny och Svenskalag.se-klubbens publicerade laglänkar stöds för kalenderadressidentifiering. Andra igenkända leverantörer visas som länkhjälp när de uttryckligen kan beläggas. Kalenderadresser bekräftas via HEAD; inga kalenderaktiviteter hämtas till registret.

Resultatet `dist/data/calendar-discovery.json` innehåller enbart offentliga tjänst-, lag- och kalenderadressuppgifter, verifieringsstatus och täckning (hittad, tvetydig, otillgänglig eller uppskjuten). Det ingår i bygget men lagras inte i Git. Högst sex klubbar behandlas parallellt och arbetet har en tidsbudget på åtta minuter. En cache med sju dagars giltighet (ett dygn när inga kandidater hittats) gör arbetet stegvis över byggena; ej kontrollerade klubbar prioriteras nästa gång. Misslyckad eller osäker identifiering ersätter inte manuella kopplingar. Om registret saknas, används den dynamiska upptäckten och manuellt val som tidigare. Svenskalag.se:s CORS-begränsning påverkar fortfarande livehämtning i klienten, även när adressen identifierats under bygget.


Pages-bygget laddar först ned den senaste kompatibla, lyckade kalenderadressartefakten från detta repos eget workflow på `main`. Om registret är högst sju dagar gammalt återanvänds filen oförändrad, inklusive originaltidsstämpel och säsong. Saknad, skadad, för gammal eller inkompatibel fil medför ny metadataidentifiering med den befintliga klubb-cachen. Varje lyckat bygge laddar upp `public-calendar-address-index` som en separat GitHub Actions-artefakt (30 dagars lagring); endast publika kalenderadresser, inte aktiviteter. Täckningen kan vara partiell när arbetsbudgeten tog slut vid senaste synkning och uppdateras nästa gång registret behöver förnyas.
