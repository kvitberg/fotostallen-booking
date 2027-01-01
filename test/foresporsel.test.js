// Tester feltlisten, valideringen og e-postteksten for forespørsler. Kjør: node --test test/
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const mod = { exports: {} };
new Function("module", fs.readFileSync(path.join(__dirname, "..", "foresporsel.js"), "utf8"))(mod);
const { feltFor, foresporselFeil, foresporselTekst } = mod.exports;

test("interiør har felles felt først og egne felt etter, med «Hvem?» bundet til ja", () => {
  const f = feltFor("interior");
  assert.deepStrictEqual(f.map(x => x.id), ["dato", "sted", "prosjekt", "antall", "bruk", "flere", "hvem"]);
  assert.deepStrictEqual(f[2].valg, ["Hjem", "Hotell eller restaurant", "Kontor eller næring", "Annet"]);
  assert.deepStrictEqual(f[3].valg, ["Opptil 10", "10–20", "Over 20", "Vet ikke"]);
  assert.strictEqual(f[4].slag, "flervalg");
  assert.strictEqual(f[5].navn, "Er det flere aktører som ønsker lisens til bildene?");
  assert.deepStrictEqual(f[5].valg, ["Nei, bare oss", "Ja", "Vet ikke"]);
  assert.deepStrictEqual(f[6].visHvis, { id: "flere", verdi: "Ja" });
  assert.deepStrictEqual(f[6].valg, ["Arkitekt", "Interiørarkitekt", "Byggherre eller eier", "Entreprenør", "Leverandører og produsenter"]);
});

test("film spør om statister, bryllup kaller datoen bryllupsdato og krever den", () => {
  const film = feltFor("film");
  assert.deepStrictEqual(film.map(x => x.id), ["dato", "sted", "filmtype", "lengde", "format", "statister"]);
  assert.strictEqual(film[5].navn, "Trenger filmen statister eller skuespillere?");
  assert.deepStrictEqual(film[5].valg, ["Nei", "Ja, vi stiller selv", "Ja, vi trenger hjelp til å finne"]);
  const b = feltFor("bryllup");
  assert.strictEqual(b[0].navn, "Bryllupsdato");
  assert.strictEqual(b[0].pakrevd, true);
  assert.strictEqual(feltFor("portrett")[0].navn, "Ønsket dato eller periode");
  assert.ok(!feltFor("portrett")[0].pakrevd);
  assert.deepStrictEqual(feltFor("annet").map(x => x.id), ["dato", "sted"]);
  assert.deepStrictEqual(feltFor("bolig"), []);
  assert.deepStrictEqual(feltFor("tull"), []);
});

test("portrett, reklame og bryllup har feltene fra spesifikasjonen", () => {
  assert.deepStrictEqual(feltFor("portrett").map(x => [x.id, x.slag]), [["dato", "tekst"], ["sted", "tekst"], ["personer", "tall"], ["hvor", "valg"], ["bruk", "flervalg"], ["frist", "valg"]]);
  assert.strictEqual(feltFor("portrett")[5].navn, "Når trenger du bildene?");
  assert.deepStrictEqual(feltFor("portrett")[5].valg, ["Innen 1 uke", "Innen 2 uker", "Innen en måned", "Ingen fast dato"]);
  assert.deepStrictEqual(feltFor("portrett")[3].valg, ["I studio", "Hos oss", "Ute", "Vet ikke"]);
  assert.deepStrictEqual(feltFor("portrett")[4].valg, ["Nettside og LinkedIn", "Presse", "Annonsering"]);
  assert.deepStrictEqual(feltFor("reklame").map(x => x.id), ["dato", "sted", "motiv", "antall", "bruk"]);
  assert.deepStrictEqual(feltFor("reklame")[2].valg, ["Produkter", "Kampanje med folk", "Reportasje"]);
  assert.deepStrictEqual(feltFor("reklame")[4].valg, ["Nettside og sosiale medier", "Annonser", "Trykk"]);
  assert.deepStrictEqual(feltFor("bryllup").map(x => x.id), ["dato", "sted", "omfang", "gjester", "leveranse", "kilde"]);
  assert.strictEqual(feltFor("bryllup")[5].navn, "Hvordan fant du oss?");
  assert.deepStrictEqual(feltFor("bryllup")[5].valg, ["Instagram", "Google", "Anbefalt av noen", "Annet"]);
  assert.strictEqual(feltFor("bryllup")[5].slag, "valg");
  assert.deepStrictEqual(feltFor("bryllup")[2].valg, ["Vielse og portretter", "Til og med middag", "Hele dagen"]);
  assert.deepStrictEqual(feltFor("bryllup")[4].valg, ["Foto", "Film", "Begge"]);
  assert.deepStrictEqual(feltFor("film")[2].valg, ["Sosiale medier", "Nettside", "Reklame", "Annet"]);
  assert.deepStrictEqual(feltFor("film")[3].valg, ["Under 30 sek", "30–60 sek", "Over 1 min", "Vet ikke"]);
  assert.deepStrictEqual(feltFor("film")[4].valg, ["Stående", "Liggende", "Begge"]);
});

test("teksten lister besvarte felt linje for linje, så friteksten", () => {
  const t = foresporselTekst("interior", { dato: "uke 12", prosjekt: "Hjem", bruk: ["Presse", "Annonsering"], flere: "Ja", hvem: ["Arkitekt", "Entreprenør"], mer: "Ny villa på Nesøya." });
  assert.strictEqual(t, [
    "Ønsket dato eller periode: uke 12",
    "Type prosjekt: Hjem",
    "Hva skal bildene brukes til?: Presse, Annonsering",
    "Er det flere aktører som ønsker lisens til bildene?: Ja",
    "Hvem?: Arkitekt, Entreprenør",
    "",
    "Ny villa på Nesøya.",
  ].join("\n"));
});

test("skjulte aktører tas ikke med, og et tomt skjema gir likevel en melding", () => {
  const t = foresporselTekst("interior", { flere: "Nei, bare oss", hvem: ["Arkitekt"] });
  assert.ok(!t.includes("Hvem?"));
  assert.strictEqual(foresporselTekst("portrett", {}), "Ingen detaljer oppgitt.");
  assert.strictEqual(foresporselTekst("portrett", { mer: "  ", bruk: [] }), "Ingen detaljer oppgitt.");
  assert.strictEqual(foresporselTekst("annet", { mer: " Bare fritekst. " }), "Bare fritekst.");
});

test("feltlinjene står før en lang fritekst", () => {
  const t = foresporselTekst("bryllup", { dato: "14.08.2027", gjester: "80", mer: "x".repeat(3000) });
  assert.ok(t.startsWith("Bryllupsdato: 14.08.2027\nOmtrent antall gjester: 80\n\n"));
});

test("påkrevde felt og tall valideres", () => {
  assert.deepStrictEqual(foresporselFeil("portrett", {}), {});
  assert.deepStrictEqual(foresporselFeil("bryllup", {}), { dato: "Skriv bryllupsdatoen." });
  assert.deepStrictEqual(foresporselFeil("annet", { mer: " " }), { mer: "Skriv litt om hva du trenger." });
  assert.deepStrictEqual(foresporselFeil("annet", { mer: "Hei" }), {});
  for (const v of ["0", "-3", "tolv", "10000", "2.5"])
    assert.deepStrictEqual(foresporselFeil("portrett", { personer: v }), { personer: "Skriv et tall mellom 1 og 9999." }, v);
  assert.deepStrictEqual(foresporselFeil("portrett", { personer: " 12 " }), {});
  assert.deepStrictEqual(foresporselFeil("portrett", { personer: "" }), {});
});

test("tidshorisont og kilde kommer med i teksten når de er besvart", () => {
  assert.strictEqual(foresporselTekst("portrett", { personer: "12", frist: "Innen 2 uker" }), "Antall personer: 12\nNår trenger du bildene?: Innen 2 uker");
  assert.strictEqual(foresporselTekst("bryllup", { dato: "14.08.2027", kilde: "Instagram" }), "Bryllupsdato: 14.08.2027\nHvordan fant du oss?: Instagram");
});
