# Research agent (osobna usługa Railway)

Ten proces jest niezależny od `index.js` bota bundlowego. Pobiera świeże wpisy RSS, otwiera strony kandydatów, grupuje podobne nagłówki, prosi model o ocenę i publikuje wybrane materiały przez Discord REST API. Kończy działanie po każdym przebiegu, więc można go uruchamiać jako Railway Cron Job co 15 minut.

## Konfiguracja Railway

Dodaj osobną usługę do repozytorium i ustaw:

- Start Command: `node research-agent/index.js`
- Cron Schedule: `*/15 * * * *`
- Volume mount path: `/research-data`
- `RESEARCH_DATA_DIR=/research-data`
- Pierwsze uruchomienie po włączeniu mechanizmu startowego przegląda ostatnie 24 godziny. Zaległe artykuły są oceniane partiami do 14 tematów na skan i do 4 wiadomości na skan; potem wraca zwykłe okno skanu.

Zmienne środowiskowe:

| Zmienna | Wartość |
|---|---|
| `DISCORD_BOT_TOKEN` | token bota z Discord Developer Portal; dodaj go tylko w Railway Variables |
| `DISCORD_CHANNEL_MUST_HAVE` | `1577663795076005889` |
| `DISCORD_CHANNEL_LEAKS` | `1577661227952377896` |
| `DISCORD_CHANNEL_CHECK` | `1577663881822863482` |
| `DISCORD_CHANNEL_BORDERLINE` | `1577693018549391451` (`ciekawe-ale-odrzucone`) |
| `OPENAI_API_KEY` | klucz API OpenAI, dodany tylko w Railway Variables |
| `OPENAI_MODEL` | opcjonalnie; domyślnie `gpt-6-luna` |

Nie wkładaj tokenu bota ani klucza API do repozytorium, wiadomości Discorda ani czatu.

## Działanie filtra

- `must-have`: próg 8/10, wymaga też co najmniej 6/10 pewności i statusu „potwierdzone” lub „doniesienie”.
- `leaks-i-plotki`: tylko leak/plotka, od 5/10; zawsze opisany jako niepotwierdzony.
- `do-sprawdzenia`: ciekawy temat lub trop od 5/10.
- `ciekawy-odrzucony`: bardzo luźny kanał dla mniejszych lub niszowych tematów z możliwym kątem na shorta, zwykle 2-4/10; bot wysyła sam nagłówek z linkiem.
- Reszta jest pomijana. Drobne patche, rutynowe aktualizacje i newsy celebryckie bez związku z grami mają być zwykle odrzucane.

Filtr jest dopasowany do tematów z przykładów twórcy: duże gry i marki, sprzęt, ceny, decyzje platform, problemy graczy, AI w grach, kontrowersje, opóźnienia, przecieki i ruchy branżowe.

## Źródła

Aktywne feedy są w `sources.json`. Reddit i konto X są tam celowo wyłączone. Reddit wyłączył publiczne RSS dla subredditów 13 listopada 2026 r., a aktualny dostęp do danych przez API wymaga rejestracji/aprobaty Reddita. Po uzyskaniu oficjalnego dostępu można dodać do niego osobny konektor. Nie używamy scraperów ani nieoficjalnych proxy.

Aktywne źródła redakcyjne obejmują także IGN, Rock Paper Shotgun, The Verge Games, Engadget Gaming, Insider Gaming, TechPowerUp i ITHardware. ITHardware udostępnia oficjalny feed RSS pod adresem `https://ithardware.pl/feed`, przeznaczony dla agregatorów treści. Agent pobiera z niego wpisy i przegląda je wstecz o 24 godziny. Dodane jest też oficjalne RSS Steamworks Development. Po aktualizacji lista jest jednorazowo przeglądana wstecz o 24 godziny, nawet gdy agent ma już zapisany wcześniejszy stan.

VideoCardz jest dobrym tropem dla wczesnych przecieków sprzętowych, ale jego historyczny FeedBurner bywał blokowany lub zgłaszany jako przejęty; nie używamy go dopóki dostępny nie będzie stabilny, oficjalny feed.

Konto X `@Pirat_Nation` również nie jest jeszcze podłączone. Automatyczny dostęp do postów zależy od aktualnie dostępnej metody/API; można dodać je jako źródło po ustaleniu autoryzowanego dostępu.

## Uruchomienie lokalne

Wymagane są zmienne środowiskowe z tabeli powyżej. Stan deduplikacji domyślnie zapisuje się do `research-agent/state/state.json`; na Railway podłącz Volume do `/research-data`, aby zapamiętane linki przetrwały kolejne uruchomienia.

Bot może pokazywać status offline między skanami, bo nie utrzymuje połączenia Gateway 24/7. Wiadomości publikuje jako bot przez API Discorda. Musi mieć dostęp do wskazanych kanałów oraz uprawnienia `View Channels`, `Send Messages` i `Embed Links` (dla kanału z samymi nagłówkami wystarczą `View Channels` i `Send Messages`).
