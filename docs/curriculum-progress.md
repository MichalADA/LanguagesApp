# Postęp kursu na koncie

Gość: wszystko w localStorage. Konto: źródłem prawdy jest backend (`/me/curriculum`), a localStorage
to kopia na brak sieci i kolejka wysyłki.

## Ukończone lekcje (`frontend/src/curriculum/repository.ts`)

- Tabela `LessonCompletion`: `firstCompletedAt`, `bestScore`, `attempts`. Klucze `eventId` leżą w
  `LessonCompletionEvent`, więc nawet spóźnione ponowienie nie policzy podejścia drugi raz.
- Ukończenie trafia najpierw do kolejki, potem do backendu; ponowienie niesie ten sam `eventId`.
  Kolejkę dosyłamy przy wczytaniu aplikacji, po powrocie sieci i przy następnym ukończeniu.
- `POST /me/curriculum/merge` dodaje tylko brakujące lekcje (istniejących nie zmienia). Używa go
  jednorazowa migracja lokalnej listy zalogowanego profilu oraz test poziomujący. Takie wiersze mają
  `attempts = 0` i `bestScore = null` — nie wiemy o żadnym podejściu.
- XP przyznaje wyłącznie `/me/xp`; scalanie go nie dotyka.
- Postęp gościa nie przechodzi na konto (tak samo jak XP i Stories gościa).

## Wznawianie lekcji (`session.ts`, `sessionSync.ts`)

- Tabela `LessonResume`: krok, wyniki i `savedAt` — czas ostatniej czynności ucznia (samo otwarcie
  lekcji go nie zmienia). Backend odrzuca zapis starszy od swojego.
- Zaliczenie i „Zacznij od początku” zapisują `state = null` zamiast usuwać wiersz: spóźniony stan
  z innego urządzenia nie wskrzesi lekcji.
- Lekcja otwarta bez sieci nie zastąpi stanu konta, w którym jest więcej rozwiązanych ćwiczeń.
