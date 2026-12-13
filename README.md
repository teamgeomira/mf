# MF Underlag – Team Geomira AB

Ladda upp, organisera och dela underlag per **Företag → Projekt → Leverantör → Del → Kod**.

- **Admin:** https://teamgeomira.github.io/mf/
- **Visare (delningslänk):** `viewer.html?company=…&project=…&supplier=…&part=…&code=…` (samma format som tidigare – gamla länkar fungerar)

## Version 2.0
Helt ombyggd. Datamodellen i Firebase (`underlag01`) är **oförändrad**, så alla befintliga filer, mappar och länkar fungerar.

**Nytt**
- Snabb väljare med sökning och tangentbordsstyrning; nya värden läggs till direkt med **+**.
- Uppladdning med förloppsindikator per fil, dra-och-släpp (även direkt på en mapp), uppladdning av hel mapp.
- Storleksgränser kontrolleras före uppladdning (Cloudinary gratisplan).
- Lista/rutnät med miniatyrer, sökning, fäll ut/ihop mappar.
- Förhandsvisning av PDF, bilder, video, ljud, Office-filer, text/koordinatfiler (GEO, CSV, TXT …); bläddra med ← →.
- Visaren: modern design, sök, ”Ladda ner alla” som ZIP, dela-knapp, fungerar i mobil.
- **Alla underlag:** visar varje kod som har filer – även äldre underlag (3 nivåer) och koder som tagits bort ur strukturen.
- **Hantera struktur:** namnbyte flyttar även filerna (atomiskt). Att ta bort en nivå raderar inga filer.

**Rättade fel**
- `foretag-projekt-leverantor-del.js` laddades två gånger → JavaScript-fel.
- Visarens knappar ”Visa”/”Ladda ner” i mappträdet var inte kopplade och gjorde ingenting.
- Mappträdet uppdaterades inte vid byte av kod.
- Byte av företag/projekt behöll gamla underval → fel kod och fel filer kunde visas.
- Namnbyte i strukturen tappade kopplingen till filerna.
- Filnamn med citattecken bröt knapparna (HTML-injektion).
- Uppladdningsdelen var dold.

## Filer
| Fil | Innehåll |
|---|---|
| `index.html`, `js/mf-admin.js` | Administration |
| `viewer.html`, `js/mf-viewer.js` | Publik visare |
| `js/mf-core.js` | Delad kärna: Firebase, sökvägar, uppladdning, förhandsvisning |
| `css/mf.css` | Design (Geomira) |
| `firebase/database.rules.json` | Säkerhetsregler för `underlag01` |

## Datamodell (oförändrad)
```
foretag/{F}/projekt/{P}/leverantörer/{L}/delar/{D}/koder/{K} = { namn }
underlag/{F}/{P}[/{L}/{D}]/{K} = { beskrivning, …, filer/{id}: { filnamn, storlek, datum, visningsUrl, nedladdningsUrl } }
folder_structure/{F}/{P}/{L}/{D}/{K}/{mapp} = { name, createdAt, files/{id}: { filename, size, date, previewUrl, downloadUrl } }
```
Noderna `mangder` och `companies` används av andra verktyg och lämnas orörda.

## Säkerhet
Admin loggar in anonymt i Firebase. När anonym inloggning är aktiverad i `underlag01` (Authentication → Sign-in method → Anonymous) kan reglerna i `firebase/database.rules.json` publiceras: alla kan läsa (visaren), men bara appen kan skriva, och ingen kan radera hela databasen.

---
© 2026 Team Geomira AB
