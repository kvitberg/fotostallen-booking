/**
 * Forespørsler om andre oppdrag enn bolig: hvilke felt hver type har, validering og teksten vi får på e-post.
 * Ren JavaScript uten DOM. Lastes av index.html (globale funksjoner) og av node-testene (module.exports).
 *
 * Felt: { id, navn, slag: "tekst" | "tall" | "valg" | "flervalg", valg?, pakrevd?, visHvis?: { id, verdi } }
 * Svar: { [felt-id]: tekst eller liste med valg }. Friteksten nederst i skjemaet har id "mer".
 */
const ANTALL_BILDER = ["Opptil 10", "10–20", "Over 20", "Vet ikke"];

const FORESPORSEL_FELT = {
  interior: [
    { id: "prosjekt", navn: "Type prosjekt", slag: "valg", valg: ["Hjem", "Hotell eller restaurant", "Kontor eller næring", "Annet"] },
    { id: "antall", navn: "Omtrent antall bilder", slag: "valg", valg: ANTALL_BILDER },
    { id: "bruk", navn: "Hva skal bildene brukes til?", slag: "flervalg", valg: ["Portefølje og nettside", "Presse", "Annonsering"] },
    { id: "flere", navn: "Er det flere aktører som ønsker lisens til bildene?", slag: "valg", valg: ["Nei, bare oss", "Ja", "Vet ikke"] },
    { id: "hvem", navn: "Hvem?", slag: "flervalg", visHvis: { id: "flere", verdi: "Ja" },
      valg: ["Arkitekt", "Interiørarkitekt", "Byggherre eller eier", "Entreprenør", "Leverandører og produsenter"] },
  ],
  portrett: [
    { id: "personer", navn: "Antall personer", slag: "tall" },
    { id: "hvor", navn: "Hvor?", slag: "valg", valg: ["I studio", "Hos oss", "Ute", "Vet ikke"] },
    { id: "bruk", navn: "Hva skal bildene brukes til?", slag: "flervalg", valg: ["Nettside og LinkedIn", "Presse", "Annonsering"] },
    { id: "frist", navn: "Når trenger du bildene?", slag: "valg", valg: ["Innen 1 uke", "Innen 2 uker", "Innen en måned", "Ingen fast dato"] },
  ],
  film: [
    { id: "filmtype", navn: "Type film", slag: "valg", valg: ["Sosiale medier", "Nettside", "Reklame", "Annet"] },
    { id: "lengde", navn: "Omtrent lengde", slag: "valg", valg: ["Under 30 sek", "30–60 sek", "Over 1 min", "Vet ikke"] },
    { id: "format", navn: "Format", slag: "valg", valg: ["Stående", "Liggende", "Begge"] },
    { id: "statister", navn: "Trenger filmen statister eller skuespillere?", slag: "valg", valg: ["Nei", "Ja, vi stiller selv", "Ja, vi trenger hjelp til å finne"] },
  ],
  reklame: [
    { id: "motiv", navn: "Hva skal fotograferes?", slag: "valg", valg: ["Produkter", "Kampanje med folk", "Reportasje"] },
    { id: "antall", navn: "Omtrent antall bilder", slag: "valg", valg: ANTALL_BILDER },
    { id: "bruk", navn: "Hvor skal bildene brukes?", slag: "flervalg", valg: ["Nettside og sosiale medier", "Annonser", "Trykk"] },
  ],
  bryllup: [
    { id: "omfang", navn: "Hvor mye av dagen?", slag: "valg", valg: ["Vielse og portretter", "Til og med middag", "Hele dagen"] },
    { id: "gjester", navn: "Omtrent antall gjester", slag: "tall" },
    { id: "leveranse", navn: "Foto, film eller begge?", slag: "valg", valg: ["Foto", "Film", "Begge"] },
    { id: "kilde", navn: "Hvordan fant du oss?", slag: "valg", valg: ["Instagram", "Google", "Anbefalt av noen", "Annet"] },
  ],
  annet: [],
};

/** Feltene for en type: dato og sted først, så typens egne. Bolig og ukjente typer har ingen. */
function feltFor(type) {
  if (!Object.prototype.hasOwnProperty.call(FORESPORSEL_FELT, type)) return [];
  const bryllup = type === "bryllup";
  return [
    bryllup ? { id: "dato", navn: "Bryllupsdato", slag: "tekst", pakrevd: true } : { id: "dato", navn: "Ønsket dato eller periode", slag: "tekst" },
    { id: "sted", navn: "Sted", slag: "tekst" },
  ].concat(FORESPORSEL_FELT[type]);
}

/** Svaret på et felt som tekst: trimmet, flervalg med komma mellom. Tom tekst betyr ikke besvart. */
function svarTekst(svar, id) {
  const v = svar ? svar[id] : null;
  if (Array.isArray(v)) return v.map(x => String(x).trim()).filter(Boolean).join(", ");
  return v == null ? "" : String(v).trim();
}

/** Om feltet gjelder: felt med visHvis teller bare når feltet det henger på har riktig svar. */
function feltVises(felt, svar) {
  return !felt.visHvis || svarTekst(svar, felt.visHvis.id) === felt.visHvis.verdi;
}

/** Feilmeldinger per felt-id. Tomt objekt betyr at forespørselen kan sendes. */
function foresporselFeil(type, svar) {
  const feil = {};
  feltFor(type).forEach(f => {
    if (!feltVises(f, svar)) return;
    const v = svarTekst(svar, f.id);
    if (f.pakrevd && !v) feil[f.id] = f.id === "dato" ? "Skriv bryllupsdatoen." : "Fyll ut dette feltet.";
    else if (f.slag === "tall" && v && !(/^\d{1,4}$/.test(v) && +v >= 1)) feil[f.id] = "Skriv et tall mellom 1 og 9999.";
  });
  if (type === "annet" && !svarTekst(svar, "mer")) feil.mer = "Skriv litt om hva du trenger.";
  return feil;
}

/** Meldingen vi får på e-post: besvarte felt som «Felt: svar», en blank linje, så friteksten. Aldri tom. */
function foresporselTekst(type, svar) {
  const linjer = feltFor(type)
    .filter(f => feltVises(f, svar) && svarTekst(svar, f.id))
    .map(f => `${f.navn}: ${svarTekst(svar, f.id)}`);
  const mer = svarTekst(svar, "mer");
  if (!linjer.length && !mer) return "Ingen detaljer oppgitt.";
  return linjer.concat(linjer.length && mer ? [""] : [], mer ? [mer] : []).join("\n");
}

if (typeof module !== "undefined") module.exports = { feltFor, foresporselFeil, foresporselTekst };
