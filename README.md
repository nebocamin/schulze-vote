<p align="center">
  <img src="public/logo.svg" alt="Logo" width="96" height="96">
</p>

<h1 align="center">Schulze-Abstimmung</h1>

<p align="center">
  Gemeinsam per Handy entscheiden – fair ausgewertet nach der
  <a href="https://de.wikipedia.org/wiki/Schulze-Methode">Schulze-Methode</a>.
</p>

<p align="center">
  <img src="docs/lobby.png" alt="Warteraum mit QR-Code" width="260">
  <img src="docs/voting.png" alt="Optionen sortieren" width="260">
  <img src="docs/result.png" alt="Ergebnis" width="260">
</p>

## Ablauf

1. Jemand legt auf der Startseite eine Abstimmung an (Titel, Optionen, eigener Name) und ist damit die **Leitung**.
2. Die anderen treten per **QR-Code** oder Link bei und geben ihren Namen an.
3. Die Leitung **startet** die Abstimmung. Alle sortieren die Optionen nach Vorliebe (▲▼); zwei benachbarte Optionen
   lassen sich als „gleich gut“ markieren. Bis zum Ende kann man seine Stimme noch ändern. Wer später kommt,
   kann noch einsteigen.
4. Die Leitung sieht, wer schon abgestimmt hat, und **beendet** die Abstimmung, wenn genug dabei waren.
5. Alle sehen sofort dasselbe Ergebnis: Sieger, Gesamtreihenfolge, Matrix der direkten Vergleiche, stärkste Pfade
   und alle Stimmzettel (anonym, zusammengefasst).

Alle Ansichten aktualisieren sich live (Server-Sent Events), ohne Neuladen.

## Starten

Voraussetzung: Node.js 20 oder neuer.

```sh
git clone https://github.com/nebocamin/schulze-vote.git
cd schulze-vote
npm install
npm start          # http://localhost:3000
```

Der Server lauscht auf allen Netzwerkschnittstellen und gibt beim Start die WLAN-Adresse aus. Öffnest du die App
auf dem Rechner über `localhost`, zeigt der QR-Code automatisch auf die WLAN-Adresse, damit Handys im selben
Netz beitreten können.

### Auf YunoHost installieren

Es gibt ein fertiges [YunoHost-Paket](https://github.com/nebocamin/schulze-vote_ynh):

```sh
sudo yunohost app install https://github.com/nebocamin/schulze-vote_ynh
```

### Einstellungen (Umgebungsvariablen)

| Variable     | Standard              | Bedeutung                                                           |
| ------------ | --------------------- | ------------------------------------------------------------------- |
| `PORT`       | `3000`                | Port                                                                |
| `HOST`       | `0.0.0.0`             | Adresse, auf der gelauscht wird                                     |
| `PUBLIC_URL` | –                     | Öffentliche Basis-URL für QR-Code/Link, z. B. hinter einem Proxy. Darf einen Unterpfad enthalten (`https://example.org/abstimmung`); der Proxy reicht den Pfad dann unverändert durch. |
| `DATA_FILE`  | `data/sessions.json`  | Speicherort der Abstimmungen (übersteht Neustarts, 7 Tage Aufbewahrung) |

## Tests

```sh
npm test
```

## Hinweise

- Es gibt keine Benutzerkonten: Wer beitritt, bekommt ein Token im `localStorage` des Browsers. Die Leitungsrechte
  hängen am Gerät/Browser, mit dem die Abstimmung angelegt wurde.
- Wer wie abgestimmt hat, wird nicht veröffentlicht – sichtbar ist nur, *dass* jemand abgestimmt hat, und die
  anonymen Stimmzettel nach dem Ende.
- Für den Einsatz im Internet die App hinter einen HTTPS-Proxy stellen und `PUBLIC_URL` setzen.

## Lizenz

[GNU Affero General Public License v3.0](LICENSE). Wer eine veränderte Version als Web-Dienst betreibt, muss den
Nutzerinnen und Nutzern den Quellcode zugänglich machen – der Link „Quellcode“ in der Fußzeile der App dient dazu.
