// Tester ICS-tolkingen og lukeberegningen i Code.gs. Kjør: node --test apps-script/test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const mod = { exports: {} };
new Function("module", fs.readFileSync(path.join(__dirname, "Code.gs"), "utf8"))(mod);
const { busyFromIcs, parseIcs, computeSlots, buildMasks, bookingIcs, bookingTitle, pickFree, slotsOfDay, eveningKey, sunsetUtc, bookingRef, ymd, zonedToUtc } = mod.exports;

const oslo = (date, h, mi = 0) => zonedToUtc({ y: +date.slice(0, 4), m: +date.slice(5, 7), d: +date.slice(8, 10) }, h, mi, "Europe/Oslo");
const FROM = oslo("2026-10-01", 0), TO = oslo("2026-12-01", 0);
const NOW = Date.UTC(2026, 9, 16, 12, 0); // fredag 16. okt kl. 14 i Oslo

const ics = body => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body.trim().split("\n").map(l => l.trim()).join("\r\n")}\r\nEND:VCALENDAR\r\n`;
// Samme vei som i drift: opptatte perioder → masker (synkjobben) → ledige luker (webappen).
const storeFrom = busyById => ({ v: 2, updated: NOW, start: "2026-10-01", free: buildMasks(busyById, "2026-10-01", 61) });
// Alle starttider en dag (dagluker + kveldsluken), og kveldsluken alene.
const all = date => slotsOfDay(ymd(date));
const eve = date => eveningKey(ymd(date));
const without = (date, ...keys) => all(date).filter(k => !keys.includes(k));
const slotsFor = (text, from, to) => computeSlots("glenn", from, to, storeFrom({ glenn: busyFromIcs(text, FROM, TO) }), [], NOW);

test("enkel avtale med TZID blokkerer bare overlappende luker", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:a
    DTSTART;TZID=Europe/Oslo:20261019T100000
    DTEND;TZID=Europe/Oslo:20261019T113000
    END:VEVENT`);
  // 10:00–11:30 overlapper lukene 09:30–11:00 og 11:00–12:30
  assert.deepStrictEqual(slotsFor(cal, "2026-10-19", "2026-10-19"), { "2026-10-19": without("2026-10-19", "09:30", "11:00") });
});

test("UTC-tid (Z) og brettede linjer", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:b
    SUMMARY:En veldig lang tittel som
     fortsetter på neste linje
    DTSTART:20261020T120000Z
    DTEND:20261020T130000Z
    END:VEVENT`);
  // 12–13Z = 14–15 i Oslo: bare luken 14:00–15:30 overlapper (12:30–14:00 slutter idet avtalen starter)
  assert.deepStrictEqual(slotsFor(cal, "2026-10-20", "2026-10-20")["2026-10-20"], without("2026-10-20", "14:00"));
});

test("ukentlig gjentakelse med BYDAY og EXDATE", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:c
    DTSTART;TZID=Europe/Oslo:20260907T080000
    DTEND;TZID=Europe/Oslo:20260907T090000
    RRULE:FREQ=WEEKLY;BYDAY=MO,WE
    EXDATE;TZID=Europe/Oslo:20261021T080000
    END:VEVENT`);
  const s = slotsFor(cal, "2026-10-19", "2026-10-23");
  assert.ok(!s["2026-10-19"].includes("08:00"), "mandag opptatt");
  assert.ok(s["2026-10-21"].includes("08:00"), "onsdag unntatt (EXDATE)");
  assert.ok(s["2026-10-20"].includes("08:00"), "tirsdag ledig");
});

test("flyttet enkeltforekomst (RECURRENCE-ID)", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:d
    DTSTART;TZID=Europe/Oslo:20261005T100000
    DTEND;TZID=Europe/Oslo:20261005T110000
    RRULE:FREQ=WEEKLY
    END:VEVENT
    BEGIN:VEVENT
    UID:d
    RECURRENCE-ID;TZID=Europe/Oslo:20261026T100000
    DTSTART;TZID=Europe/Oslo:20261027T140000
    DTEND;TZID=Europe/Oslo:20261027T150000
    END:VEVENT`);
  const s = slotsFor(cal, "2026-10-26", "2026-10-27");
  assert.ok(s["2026-10-26"].includes("09:30"), "opprinnelig forekomst er flyttet bort");
  assert.ok(!s["2026-10-27"].includes("14:00"), "ny tid er opptatt");
  assert.ok(!slotsFor(cal, "2026-11-02", "2026-11-02")["2026-11-02"].includes("09:30"), "serien fortsetter");
});

test("heldagsavtale blokkerer hele dagen, men ikke hvis den er markert ledig", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:e
    DTSTART;VALUE=DATE:20261022
    DTEND;VALUE=DATE:20261023
    END:VEVENT
    BEGIN:VEVENT
    UID:f
    DTSTART;VALUE=DATE:20261023
    DTEND;VALUE=DATE:20261024
    TRANSP:TRANSPARENT
    END:VEVENT`);
  const s = slotsFor(cal, "2026-10-22", "2026-10-23");
  assert.strictEqual(s["2026-10-22"], undefined);
  assert.deepStrictEqual(s["2026-10-23"], all("2026-10-23"));
});

test("avlyste avtaler ignoreres", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:g
    STATUS:CANCELLED
    DTSTART;TZID=Europe/Oslo:20261019T080000
    DTEND;TZID=Europe/Oslo:20261019T170000
    END:VEVENT`);
  assert.deepStrictEqual(slotsFor(cal, "2026-10-19", "2026-10-19")["2026-10-19"], all("2026-10-19"));
});

test("sommertid: luken kl. 08 er 06:00Z før og 07:00Z etter 25. oktober", () => {
  assert.strictEqual(new Date(oslo("2026-10-23", 8)).toISOString(), "2026-10-23T06:00:00.000Z");
  assert.strictEqual(new Date(oslo("2026-10-26", 8)).toISOString(), "2026-10-26T07:00:00.000Z");
});

test("serie med COUNT og dato-UNTIL stopper riktig", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:h
    DTSTART;TZID=Europe/Oslo:20261019T120000
    DTEND;TZID=Europe/Oslo:20261019T130000
    RRULE:FREQ=DAILY;COUNT=2
    END:VEVENT
    BEGIN:VEVENT
    UID:i
    DTSTART;TZID=Europe/Oslo:20261019T160000
    DTEND;TZID=Europe/Oslo:20261019T170000
    RRULE:FREQ=DAILY;UNTIL=20261020
    END:VEVENT`);
  const s = slotsFor(cal, "2026-10-19", "2026-10-21");
  assert.ok(!s["2026-10-20"].includes("12:30") && !s["2026-10-20"].includes("15:30"), "andre dag fortsatt med");
  assert.ok(s["2026-10-21"].includes("12:30") && s["2026-10-21"].includes("15:30"), "tredje dag ikke med");
});

test("månedlig siste fredag (BYDAY=-1FR)", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:j
    DTSTART;TZID=Europe/Oslo:20260925T080000
    DTEND;TZID=Europe/Oslo:20260925T170000
    RRULE:FREQ=MONTHLY;BYDAY=-1FR
    END:VEVENT`);
  assert.strictEqual(slotsFor(cal, "2026-10-30", "2026-10-30")["2026-10-30"], undefined);
  assert.deepStrictEqual(slotsFor(cal, "2026-10-23", "2026-10-23")["2026-10-23"], all("2026-10-23"));
});

test("helg, dagens passerte luker og første ledige", () => {
  const empty = slotsFor(ics(""), "2026-10-16", "2026-10-19");
  assert.deepStrictEqual(empty["2026-10-16"], [eve("2026-10-16")], "fredag 14:00 + 3 t: bare kveldsluken igjen");
  assert.deepStrictEqual(empty["2026-10-17"], all("2026-10-17"), "lørdag kan bestilles (helgetillegg)");
  assert.deepStrictEqual(empty["2026-10-19"], all("2026-10-19"));
  const allDay = [{ start: oslo("2026-10-19", 7), end: oslo("2026-10-19", 22) }];
  const store = storeFrom({ glenn: allDay, lars: [], kevin: allDay, scott: allDay, kristine: allDay, henrik: allDay, forste: [] });
  assert.deepStrictEqual(computeSlots("forste", "2026-10-19", "2026-10-19", store, [], NOW)["2026-10-19"], all("2026-10-19"), "én ledig fotograf holder");
  assert.strictEqual(computeSlots("glenn", "2026-10-19", "2026-10-19", store, [], NOW)["2026-10-19"], undefined, "Glenn er opptatt");
  const taken = storeFrom({ forste: [{ start: oslo("2026-10-19", 10), end: oslo("2026-10-19", 12) }] });
  const t = computeSlots("forste", "2026-10-19", "2026-10-19", taken, [], NOW)["2026-10-19"];
  assert.ok(!t.includes("09:30") && !t.includes("11:00") && t.includes("12:30"), "tatt av annen første ledige-booking");
});

test("bookinger i køen blokkerer luken med en gang", () => {
  const queue = [{ photographer: "kevin", date: "2026-10-20", time: "09:30" }, { photographer: "forste", date: "2026-10-20", time: "14:00" }];
  const kevin = computeSlots("kevin", "2026-10-20", "2026-10-20", null, queue, NOW)["2026-10-20"];
  assert.deepStrictEqual(kevin, without("2026-10-20", "09:30"), "Kevins kø blokkerer bare Kevin, ikke første ledige-luken");
  const any = computeSlots("forste", "2026-10-20", "2026-10-20", null, queue, NOW)["2026-10-20"];
  assert.ok(any.includes("09:30") && !any.includes("14:00"));
});

test("uten synkdata, eller med gammelt format, er alle luker på hverdager ledige", () => {
  assert.deepStrictEqual(computeSlots("scott", "2026-10-19", "2026-10-23", null, [], NOW)["2026-10-21"], all("2026-10-21"));
  const old = { updated: NOW, start: "2026-10-01", free: { scott: "0".repeat(61) } }; // v1 (base-32), alt opptatt
  assert.deepStrictEqual(computeSlots("scott", "2026-10-21", "2026-10-21", old, [], NOW)["2026-10-21"], all("2026-10-21"), "v1-data brukes ikke");
});

test("kveldsluken starter ved solnedgang, rundet opp til kvarter", () => {
  const min = k => Number(k.slice(0, 2)) * 60 + Number(k.slice(3));
  const ssMin = date => { const t = new Date(sunsetUtc(ymd(date))).toLocaleTimeString("nb-NO", { timeZone: "Europe/Oslo", hour: "2-digit", minute: "2-digit" }).split(/[:.]/).map(Number); return t[0] * 60 + t[1]; };
  assert.strictEqual(eve("2027-05-05"), "21:30", "Scotts eksempel: solnedgang 21:23");
  for (const d of ["2026-10-19", "2026-12-21", "2027-03-20", "2027-06-21", "2027-05-05"]) {
    assert.ok(min(eve(d)) >= ssMin(d), `${d}: aldri før solnedgang (${eve(d)})`);
    assert.ok(min(eve(d)) - ssMin(d) <= 15, `${d}: høyst et kvarter etter`);
    assert.strictEqual(min(eve(d)) % 15, 0, `${d}: kvarter`);
  }
  assert.ok(min(eve("2026-10-26")) < min(eve("2026-10-23")) - 50, "sommertid slutter 25. okt: klokka hopper en time");
});

test("masker i nytt format: én dag, sju luker", () => {
  const m = buildMasks({ scott: [{ start: oslo("2026-10-19", 8), end: oslo("2026-10-19", 9) }] }, "2026-10-19", 2);
  assert.strictEqual(m.scott.length, 4, "to heks-tegn per dag");
  assert.strictEqual(parseInt(m.scott.slice(0, 2), 16) & 1, 0, "08:00 opptatt");
  assert.strictEqual(parseInt(m.scott.slice(2, 4), 16), (1 << all("2026-10-20").length) - 1, "neste dag helt ledig");
});

test("bookingfilen til iCloud kan leses tilbake og merkes med fotograf", () => {
  const q = { id: "abc-123", photographer: "glenn", date: "2026-10-26", time: "08:00", duration: 90, services: "Dagfotografering, hel bolig + drone", address: "Torggata 1, 0181 Oslo; 3. etg",
    navn: "Kari Nordmann", telefon: "99999999", epost: "kari@example.com", oppdrag: "1234", faktura: "Krogsveen AS, faktura@example.com",
    kvm: "80", ankomst: "Kode 1234",
    products: ["Dagbilder helbolig", "Drone"], note: "Ring på\nfør du går opp" };
  const text = bookingIcs(q, NOW, "glenn");
  assert.ok(text.split("\r\n").every(l => l.length <= 75), "linjer er brettet");
  const [ev] = parseIcs(text);
  assert.strictEqual(ev.fotograf, "glenn");
  assert.strictEqual(ev.uid, "abc-123@booking.fotostallen.no");
  assert.deepStrictEqual(busyFromIcs(text, FROM, TO), [{ start: oslo("2026-10-26", 8), end: oslo("2026-10-26", 9, 30) }], "riktig tid og varighet etter sommertid");
  const flat = text.replace(/\r\n /g, "");
  assert.ok(flat.includes("SUMMARY:Forespørsel om nettbooking av fotografering – Kari Nordmann – Torggata 1\\, 0181 Oslo\\; 3. etg"), "tittel med escaping");
  assert.ok(flat.includes("Megler: Kari Nordmann") && flat.includes("Oppdragsnr.: 1234") && flat.includes("Faktura til: Krogsveen AS"), "kundefelt i beskrivelsen");
  assert.ok(flat.includes("Tjenester: Dagfotografering\\, hel bolig + drone"), "tjenester i beskrivelsen");
  assert.ok(!/STATUS:TENTATIVE|FORELØPIG/.test(flat), "vanlig avtale, ikke foreløpig");
});

test("tittelen tolkes av fakturaroboten som oppdrag med ukjent format (havner i Sjekk)", () => {
  // Samme mønster som fakturaroboten/src/lib/parse/tittel.ts (KONTOR_MOENSTER) – må ikke treffe.
  const KONTOR = /([A-Za-zÆØÅæøå]{2,})\s*:\s*([A-Za-zÆØÅæøå.]+(?:\s+[A-Za-zÆØÅæøå.]+)*?)\s*(?:[-–]\s*(.*))?$/;
  const t = bookingTitle({ navn: "Per: Hansen [privat]", address: "Fakturaveien 2 utsatt" });
  assert.ok(!KONTOR.test(t), "ingen «Kode:Navn»");
  assert.ok(!/fakt|utsatt|\[/i.test(t), "ingen ord som endrer behandlingen");
  assert.ok(/\bfotografering\b/.test(t), "sterkt jobbord");
});

test("første ledige i synkjobben: første ledige fotograf, men aldri Glenn", () => {
  const q = { date: "2026-10-20", time: "09:30" };
  const opptatt = [{ start: oslo("2026-10-20", 10), end: oslo("2026-10-20", 11) }];
  assert.strictEqual(pickFree({ glenn: [], lars: opptatt, kevin: [] }, q), "kevin", "Glenn hoppes over, Lars er opptatt");
  assert.strictEqual(pickFree({ glenn: [], lars: opptatt }, q), null, "bare Glenn ledig: ingen automatisk tildeling");
});

test("referansenummer", () => {
  assert.strictEqual(bookingRef("9225d5a2-84cd-4809-8603-257551e80d39"), "FS-9225D5A2");
});

const { summarizeForecast } = mod.exports;
// Oslo-tid for tester (UTC+2 i oktober): «yyyy-MM-dd HH:mm».
const osloLocal = t => new Date(Date.parse(t) + 2 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
const entry = (time, temp, n1, n6) => ({ time, data: { instant: { details: { air_temperature: temp } },
  ...(n1 && { next_1_hours: { summary: { symbol_code: n1[0] }, details: { precipitation_amount: n1[1] } } }),
  ...(n6 && { next_6_hours: { summary: { symbol_code: n6[0] }, details: { precipitation_amount: n6[1] } } }) } });

test("værvarsel: bare valgt dato i Oslo-tid, timesnedbør summeres", () => {
  const ts = [
    entry("2026-10-19T21:00:00Z", 6, ["cloudy", 0.5]),            // 23:00 den 19. – annen dato
    entry("2026-10-19T22:00:00Z", 5, ["rain", 0.4]),              // 00:00 den 20.
    entry("2026-10-20T10:00:00Z", 11, ["partlycloudy_day", 0.1], ["rain", 3]),
    entry("2026-10-20T21:00:00Z", 7, ["clearsky_night", 0]),      // 23:00 den 20.
  ];
  const s = summarizeForecast(ts, "2026-10-20", osloLocal);
  assert.deepStrictEqual(s.points.map(p => p.t), ["00:00", "12:00", "23:00"]);
  assert.strictEqual(s.points[1].symbol, "partlycloudy_day", "timessymbol foran seks-timers");
  assert.strictEqual(s.precip, 0.5);
});

test("værvarsel: seks-timersverdier lenger fram telles uten overlapp", () => {
  const ts = ["T04:00", "T10:00", "T16:00", "T22:00"].map((h, i) => entry(`2026-10-25${h}:00Z`, 8, null, ["lightrain", [1, 2, 0, 4][i]]));
  const s = summarizeForecast(ts, "2026-10-25", osloLocal);   // 06, 12, 18 lokal (00:00 den 26. faller utenfor)
  assert.strictEqual(s.points.length, 3);
  assert.strictEqual(s.precip, 3);
  assert.deepStrictEqual(summarizeForecast(ts, "2026-11-30", osloLocal), { points: [], precip: 0 });
});

test("kalendernotatet tar med selger, nøkkel og usikker kvm", () => {
  const q = { id: "abc", date: "2026-10-20", time: "09:30", duration: 90, photographer: "scott", navn: "Kari", telefon: "1", epost: "k@x.no",
    faktura: "Kari", address: "Gata 1", kvm: "", kvmUsikker: true, nokkel: true, etasje: "3", leilighet: "H0301",
    selgerKontakt: true, selgerNavn: "Ola", selgerTlf: "91234567", selgerEpost: "", selgerBekreftelse: "sms" };
  const text = bookingIcs(q, NOW, "scott").replace(/\r\n /g, "").replace(/\\n/g, "\n").replace(/\\,/g, ",");
  for (const s of ["Størrelse: usikker", "Nøkkeloppdrag, etasje 3, leil. H0301", "Kontakt selger for å avtale tidspunkt.", "Selger: Ola, 91234567", "Beskjed til selger: SMS"])
    assert.ok(text.includes(s), s);
});

const { outsideOslo, windowKeys } = mod.exports;
test("utenfor Oslo avgjøres av postnummeret i adressen", () => {
  assert.strictEqual(outsideOslo("Karl Johans gate 1, 0154 Oslo"), false);
  assert.strictEqual(outsideOslo("Strandveien 12, 1440 Drøbak"), true);
  assert.strictEqual(outsideOslo("Skårersletta 1, 1473 Lørenskog"), true);
  assert.strictEqual(outsideOslo("Gata 1250, 1251 Oslo"), false, "husnummer med fire sifre forveksles ikke med postnummer");
  assert.strictEqual(outsideOslo(""), false);
});

test("tidsvindu: 2 timer tar med neste luke, reisevei tar med naboene, heldag tar hele dagen", () => {
  const d = ymd("2026-10-27"), all = slotsOfDay(d);
  assert.deepStrictEqual(windowKeys(d, "09:30", 90, 0), ["09:30"]);
  assert.deepStrictEqual(windowKeys(d, "09:30", 120, 0), ["09:30", "11:00"]);
  assert.deepStrictEqual(windowKeys(d, "09:30", 90, 40), ["08:00", "09:30", "11:00"]);
  assert.deepStrictEqual(windowKeys(d, "08:00", 540, 0), all.filter(k => k < "17:00"), "alle luker som starter før 17:00");
});

test("reisevei rundt avtaler utenfor Oslo blokkerer nabolukene", () => {
  const cal = ics(`
    BEGIN:VEVENT
    UID:reise
    DTSTART;TZID=Europe/Oslo:20261027T093000
    DTEND;TZID=Europe/Oslo:20261027T110000
    LOCATION:Strandveien 12\\, 1440 Drøbak
    END:VEVENT`);
  const free = slotsFor(cal, "2026-10-27", "2026-10-27")["2026-10-27"];
  for (const k of ["08:00", "09:30", "11:00"]) assert.ok(!free.includes(k), `${k} skal være opptatt`);
  assert.ok(free.includes("12:30"));
});

test("en booking i køen blokkerer hele vinduet sitt", () => {
  const q = [{ photographer: "glenn", date: "2026-10-27", time: "09:30", duration: 120, buffer: 40 }];
  const free = computeSlots("glenn", "2026-10-27", "2026-10-27", storeFrom({ glenn: [] }), q, NOW)["2026-10-27"];
  for (const k of ["08:00", "09:30", "11:00"]) assert.ok(!free.includes(k), `${k} skal være opptatt`);
  assert.ok(free.includes("12:30") && free.includes("14:00"));
});

// ---------- Opptatte tider til kræsj-sjekken i bekreftelsesappen ----------
const { packBusy, busyOfDay, doPost } = mod.exports;
const min = ms => ms / 60e3;
const FRA = min(oslo("2026-10-20", 0)), TIL = min(oslo("2026-12-01", 0));

test("tidene til kræsj-sjekken har ikke reisevei rundt seg, lukene har det", () => {
  const cal = ics(`BEGIN:VEVENT
    UID:a
    DTSTART;TZID=Europe/Oslo:20261027T100000
    DTEND;TZID=Europe/Oslo:20261027T110000
    LOCATION:Strandveien 12\\, 1440 Drøbak
    END:VEVENT`);
  assert.deepStrictEqual(busyFromIcs(cal, FROM, TO), [{ start: oslo("2026-10-27", 9, 20), end: oslo("2026-10-27", 11, 40) }], "med reisevei");
  assert.deepStrictEqual(busyFromIcs(cal, FROM, TO, null, true), [{ start: oslo("2026-10-27", 10), end: oslo("2026-10-27", 11) }], "de faktiske tidene");
});

test("opptatte tider pakkes og leses ut igjen som klokkeslett for én dag", () => {
  const p = [
    [min(oslo("2026-10-27", 13)), min(oslo("2026-10-27", 14, 30))],
    [min(oslo("2026-10-27", 9)), min(oslo("2026-10-27", 10))],
    [min(oslo("2026-10-28", 8)), min(oslo("2026-10-28", 9))],
    [min(oslo("2026-10-01", 8)), min(oslo("2026-10-01", 9))], // før vinduet: blir ikke med
    [5, 5], ["x", 2], null, // tull blir ikke med
  ];
  const pakke = JSON.parse(packBusy(p, FRA, TIL, 1234));
  assert.strictEqual(pakke.o, 1234);
  assert.strictEqual(pakke.p.length, 3);
  assert.deepStrictEqual(busyOfDay(pakke, "2026-10-27"), [["09:00", "10:00"], ["13:00", "14:30"]], "sortert, bare denne dagen");
  assert.deepStrictEqual(busyOfDay(pakke, "2026-10-29"), [], "en dag uten avtaler er en tom liste");
  assert.strictEqual(busyOfDay(pakke, "2026-10-19"), null, "før vinduet: ikke sjekket");
  assert.strictEqual(busyOfDay(pakke, "2026-12-01"), null, "etter vinduet: ikke sjekket");
  assert.strictEqual(busyOfDay(null, "2026-10-27"), null, "ingenting lagret: ikke sjekket");
});

test("avtaler over midnatt og heldagsavtaler kuttes til dagen, og klokka er riktig dagen sommertiden slutter", () => {
  const pakke = JSON.parse(packBusy([
    [min(oslo("2026-10-27", 22)), min(oslo("2026-10-28", 1))],   // over midnatt
    [min(oslo("2026-10-30", 0)), min(oslo("2026-10-31", 0))],    // hele dagen
    [min(oslo("2026-10-25", 10)), min(oslo("2026-10-25", 11))],  // søndagen klokka stilles tilbake
  ], FRA, TIL, 1));
  assert.deepStrictEqual(busyOfDay(pakke, "2026-10-27"), [["22:00", "24:00"]]);
  assert.deepStrictEqual(busyOfDay(pakke, "2026-10-28"), [["00:00", "01:00"]]);
  assert.deepStrictEqual(busyOfDay(pakke, "2026-10-30"), [["00:00", "24:00"]]);
  assert.deepStrictEqual(busyOfDay(pakke, "2026-10-25"), [["10:00", "11:00"]]);
});

test("for mange tider for én egenskap: de fjerneste kuttes, og dagene etter kuttet er ikke sjekket", () => {
  const p = [];
  for (let d = 0; d < 40; d++) for (const h of [8, 10, 12, 14]) p.push([FRA + d * 1440 + h * 60, FRA + d * 1440 + h * 60 + 60]);
  const tekst = packBusy(p, FRA, TIL, 1, 600);
  assert.ok(tekst.length <= 600, `${tekst.length} tegn`);
  const pakke = JSON.parse(tekst);
  assert.ok(pakke.p.length > 20 && pakke.p.length < p.length, "noe er kuttet, men ikke alt");
  assert.ok(pakke.t < TIL, "listen rekker kortere enn vinduet");
  assert.strictEqual(busyOfDay(pakke, "2026-10-20").length, 4, "de nærmeste dagene er hele");
  assert.strictEqual(busyOfDay(pakke, "2026-11-25"), null, "dager etter kuttet er ikke sjekket");
  // Dagen kuttet havner i er heller ikke sjekket, selv om noen av tidene den dagen ble med
  const kuttDag = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Oslo" }).format(new Date(pakke.t * 60e3));
  assert.strictEqual(busyOfDay(pakke, kuttDag), null);
  assert.strictEqual(JSON.parse(packBusy(p, FRA, TIL, 1)).p.length, p.length, "vanlig grense: alt får plass");
});

// Falske Google-tjenester rundt doPost, slik synkjobben og bekreftelsesappen bruker den
function webapp(egenskaper) {
  const lager = {
    getProperty: k => (k in egenskaper ? egenskaper[k] : null),
    setProperty: (k, v) => { if (String(v).length > 9 * 1024) throw new Error("Argument too large: value"); egenskaper[k] = String(v); },
    setProperties: o => Object.keys(o).forEach(k => lager.setProperty(k, o[k])),
  };
  global.PropertiesService = { getScriptProperties: () => lager };
  global.ContentService = { MimeType: { JSON: "json" }, createTextOutput: t => ({ setMimeType: () => t }) };
  return body => JSON.parse(doPost({ postData: { contents: JSON.stringify(body) } }));
}

test("synken lagrer tidene per fotograf, og bare den med riktig kode får dem ut", () => {
  const egenskaper = { SYNC_TOKEN: "synk-kode", BUSY_TOKEN: "lese-kode", QUEUE: "[]" };
  const post = webapp(egenskaper);
  const tid = [[min(oslo("2026-10-27", 9)), min(oslo("2026-10-27", 10))]];
  const data = { v: 2, start: "2026-10-20", free: { scott: "ff" }, busy: { from: FRA, to: TIL, periods: { scott: tid, kevin: [], ukjent: tid } } };
  assert.deepStrictEqual(post({ action: "sync", token: "feil", data }), { ok: false, error: "unauthorized" });
  assert.strictEqual(egenskaper.BUSY_scott, undefined, "ingenting lagres uten synkjobbens kode");
  assert.strictEqual(post({ action: "sync", token: "synk-kode", data }).ok, true);
  assert.deepStrictEqual(Object.keys(egenskaper).filter(k => k.startsWith("BUSY_") && k !== "BUSY_TOKEN").sort(), ["BUSY_kevin", "BUSY_scott"], "bare fotografer som finnes");
  assert.ok(JSON.parse(egenskaper.STORE).free.scott, "maskene lagres som før");

  const spor = { action: "busy", token: "lese-kode", calendar: "Scott foto", date: "2026-10-27" };
  const svar = post(spor);
  assert.strictEqual(svar.ok, true);
  assert.deepStrictEqual(svar.periods, [["09:00", "10:00"]]);
  assert.ok(svar.updated > 0);
  assert.deepStrictEqual(post({ ...spor, calendar: "Kevin Foto" }).periods, [], "fotograf uten avtaler");
  assert.strictEqual(post({ ...spor, calendar: "Henrik Foto" }).periods, null, "fotograf synken ikke har lest: ikke sjekket");
  assert.strictEqual(post({ ...spor, calendar: "Henrik Foto" }).updated, null);
  for (const token of ["feil", "", undefined, null, 5, "synk-kode"]) {
    assert.deepStrictEqual(post({ ...spor, token }), { ok: false, error: "unauthorized" }, `kode ${token}`);
  }
  assert.deepStrictEqual(post({ ...spor, calendar: "Finnes ikke" }), { ok: false, error: "unknown_calendar" });
  assert.deepStrictEqual(post({ ...spor, date: "27.10.2026" }), { ok: false, error: "bad_date" });
});

test("uten BUSY_TOKEN i egenskapene svarer appen ingen, og en gammel synkjobb uten tider virker som før", () => {
  const egenskaper = { SYNC_TOKEN: "synk-kode", QUEUE: "[]" };
  const post = webapp(egenskaper);
  assert.deepStrictEqual(post({ action: "busy", token: "", calendar: "Scott foto", date: "2026-10-27" }), { ok: false, error: "unauthorized" });
  assert.deepStrictEqual(post({ action: "busy", calendar: "Scott foto", date: "2026-10-27" }), { ok: false, error: "unauthorized" });
  assert.strictEqual(post({ action: "sync", token: "synk-kode", data: { v: 2, start: "2026-10-20", free: { scott: "ff" } } }).ok, true);
  assert.deepStrictEqual(Object.keys(egenskaper).sort(), ["QUEUE", "STORE", "SYNC_TOKEN"]);
});

// ---------- Koblingen: bekreftelsesappen gir koden hit én gang ----------
const { pairBusy, PAIR_UNTIL } = require("./Code.gs");
const KODE = "0f8fad5b-d9cb-469f-a165-70867728950e", ANNEN = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const FRIST = Date.parse(PAIR_UNTIL);
function kobling(egenskaper) {
  const post = webapp(egenskaper);
  const laas = { ventet: 0, sluppet: 0 };
  global.LockService = { getScriptLock: () => ({ waitLock: () => { laas.ventet++; }, releaseLock: () => { laas.sluppet++; } }) };
  return { post, laas, par: (token, naa) => JSON.parse(pairBusy({ token }, naa)) };
}

test("koblingen: fristen er et gyldig tidspunkt", () => {
  assert.match(PAIR_UNTIL, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(Number.isFinite(FRIST));
});

test("koblingen: første kode tas imot når appen ikke har noen, og etterpå svarer «busy» bare den koden", () => {
  const egenskaper = { SYNC_TOKEN: "synk-kode", QUEUE: "[]" };
  const { post, laas, par } = kobling(egenskaper);
  assert.deepStrictEqual(par(KODE, FRIST - 60e3), { ok: true });
  assert.strictEqual(egenskaper.BUSY_TOKEN, KODE);
  assert.deepStrictEqual([laas.ventet, laas.sluppet], [1, 1], "låsen tas og slippes");
  post({ action: "sync", token: "synk-kode", data: { v: 2, start: "2026-10-20", free: {}, busy: { from: 29355840, to: 29528640, periods: { scott: [] } } } });
  assert.strictEqual(post({ action: "busy", token: KODE, calendar: "Scott foto", date: "2026-10-27" }).ok, true);
  assert.deepStrictEqual(post({ action: "busy", token: ANNEN, calendar: "Scott foto", date: "2026-10-27" }), { ok: false, error: "unauthorized" });
});

test("koblingen: en annen kode slipper ikke inn når appen alt har en, heller ikke før fristen", () => {
  const egenskaper = { BUSY_TOKEN: KODE };
  const { par } = kobling(egenskaper);
  assert.deepStrictEqual(par(ANNEN, FRIST - 60e3), { ok: false, error: "already_paired" });
  assert.strictEqual(egenskaper.BUSY_TOKEN, KODE, "koden er ikke byttet");
  assert.deepStrictEqual(par(KODE, FRIST - 60e3), { ok: true }, "samme kode en gang til er greit");
  assert.deepStrictEqual(par(KODE, FRIST + 365 * 864e5), { ok: true }, "også etter fristen, for da endres ingenting");
});

test("koblingen: etter fristen tas ingen kode imot", () => {
  for (const naa of [FRIST, FRIST + 1, FRIST + 365 * 864e5, NaN, undefined]) {
    const egenskaper = {};
    assert.deepStrictEqual(kobling(egenskaper).par(KODE, naa), { ok: false, error: "closed" }, String(naa));
    assert.deepStrictEqual(egenskaper, {});
  }
});

test("koblingen: bare en kode i riktig form tas imot", () => {
  for (const token of ["", "kort", "x".repeat(36), KODE + "0", " " + KODE, KODE.replace(/-/g, ""), null, undefined, 5, {}, [KODE]]) {
    const egenskaper = {};
    const { par, laas } = kobling(egenskaper);
    assert.deepStrictEqual(par(token, FRIST - 60e3), { ok: false, error: "bad_token" }, JSON.stringify(token));
    assert.deepStrictEqual(egenskaper, {});
    assert.strictEqual(laas.ventet, 0, "låsen tas ikke for tull");
  }
  const store = {};
  assert.deepStrictEqual(kobling(store).par(KODE.toUpperCase(), FRIST - 60e3), { ok: true }, "store bokstaver er også en gyldig kode");
  assert.strictEqual(store.BUSY_TOKEN, KODE.toUpperCase(), "koden lagres slik den kom");
});

test("koblingen: går via doPost, og feil i lagringen gir «server» uten å røpe koden", () => {
  const egenskaper = {};
  const { post } = kobling(egenskaper);
  const foer = Date.now() < FRIST;
  assert.deepStrictEqual(post({ action: "pair", token: KODE }), foer ? { ok: true } : { ok: false, error: "closed" });
  const logg = [], gammel = console.error;
  console.error = (...a) => logg.push(a.join(" "));
  try {
    global.PropertiesService = { getScriptProperties: () => { throw new Error("Service unavailable " + KODE); } };
    assert.deepStrictEqual(JSON.parse(pairBusy({ token: KODE }, FRIST - 60e3)), { ok: false, error: "server" });
  } finally { console.error = gammel; }
  assert.ok(logg.length === 1 && logg[0].indexOf(KODE) < 0, "koden havnet i loggen");
});

// ---------- Avtaler bekreftelsesappen kan bytte ut ----------
const { eventFile, eventTitle, utf8Len, singleEvents, packEvents, eventsOfDay, zonedToUtc: tilUtc, ymd: somDag } = require("./Code.gs");
const VINDU = { fra: tilUtc(somDag("2026-10-20"), 0, 0, "Europe/Oslo"), til: tilUtc(somDag("2027-02-17"), 0, 0, "Europe/Oslo") };
const minutt = (dato, kl) => tilUtc(somDag(dato), +kl.slice(0, 2), +kl.slice(3), "Europe/Oslo") / 60e3;
const avtale = (linjer) => ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:x", ...linjer, "SUMMARY:PMR:HBT - Liten\\, kommer på Grefsen", "LOCATION:Hemmelig gate 1", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
const KL10 = ["DTSTART;TZID=Europe/Oslo:20261027T100000", "DTEND;TZID=Europe/Oslo:20261027T110000"];
const HREF = "/123/calendars/abc/";

test("filnavnet er siste ledd i adressen, og bare enkle navn slipper gjennom", () => {
  assert.strictEqual(eventFile(HREF + "E5F3A0C2-1234-5678-9ABC-DEF012345678.ics"), "E5F3A0C2-1234-5678-9ABC-DEF012345678.ics");
  assert.strictEqual(eventFile("https://eksempel.test" + HREF + "fs-abcdef1234567890.ics?x=1#y"), "fs-abcdef1234567890.ics");
  for (const url of ["", null, undefined, HREF, HREF + "uten-endelse", HREF + "navn%40google.com.ics", HREF + "med mellomrom.ics", HREF + "..ics", HREF + "a%2Fb.ics",
    HREF + "%E0%A4%A.ics", HREF + "x".repeat(81) + ".ics", HREF + "navn.ICS"]) {
    assert.strictEqual(eventFile(url), "", String(url));
  }
});

test("bare enkeltavtaler på høyst ett døgn kan byttes ut, og tidene, filnavnet og tittelen blir med", () => {
  const objekter = [
    { url: HREF + "enkel.ics", data: avtale(KL10) },
    { url: HREF + "gjentas.ics", data: avtale([...KL10, "RRULE:FREQ=WEEKLY"]) },
    { url: HREF + "flyttet.ics", data: avtale([...KL10, "RECURRENCE-ID;TZID=Europe/Oslo:20261027T100000"]) },
    { url: HREF + "heldags.ics", data: avtale(["DTSTART;VALUE=DATE:20261029", "DTEND;VALUE=DATE:20261030"]) },
    { url: HREF + "ferie.ics", data: avtale(["DTSTART;VALUE=DATE:20261101", "DTEND;VALUE=DATE:20261108"]) },
    { url: HREF + "to-dager.ics", data: avtale(["DTSTART:20261103T100000Z", "DTEND:20261104T110000Z"]) },
    { url: HREF + "avlyst.ics", data: avtale([...KL10, "STATUS:CANCELLED"]) },
    { url: HREF + "ledig.ics", data: avtale(["DTSTART;TZID=Europe/Oslo:20261028T090000", "DTEND;TZID=Europe/Oslo:20261028T093000", "TRANSP:TRANSPARENT"]) },
    { url: HREF + "to.ics", data: avtale(KL10).replace("END:VCALENDAR", "BEGIN:VEVENT\r\nUID:y\r\nDTSTART:20261028T090000Z\r\nDTEND:20261028T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR") },
    { url: HREF + "rart%40navn.ics", data: avtale(KL10) },
    { url: HREF + "utenfor.ics", data: avtale(["DTSTART:20250101T100000Z", "DTEND:20250101T110000Z"]) },
    { url: HREF + "tull.ics", data: avtale(["DTSTART:ikke-en-dato"]) },
    { url: HREF + "tom.ics", data: "" },
    { url: HREF + "utc.ics", data: avtale(["DTSTART:20261027T120000Z", "DTEND:20261027T133000Z"]) },
    null,
  ];
  const ut = singleEvents(objekter, VINDU.fra, VINDU.til);
  assert.deepStrictEqual(ut, [
    [minutt("2026-10-27", "10:00"), minutt("2026-10-27", "11:00"), "enkel.ics", "PMR:HBT - Liten, kommer på Grefsen"],
    [minutt("2026-10-29", "00:00"), minutt("2026-10-30", "00:00"), "heldags.ics", "PMR:HBT - Liten, kommer på Grefsen"],
    [minutt("2026-10-28", "09:00"), minutt("2026-10-28", "09:30"), "ledig.ics", "PMR:HBT - Liten, kommer på Grefsen"],
    [minutt("2026-10-27", "13:00"), minutt("2026-10-27", "14:30"), "utc.ics", "PMR:HBT - Liten, kommer på Grefsen"],
  ]);
  const pakket = JSON.parse(packEvents(ut, VINDU.fra / 60e3, VINDU.til / 60e3, 1));
  assert.deepStrictEqual(eventsOfDay(pakket, "2026-10-29"), [["00:00", "24:00", "heldags.ics", "PMR:HBT - Liten, kommer på Grefsen"]], "en heldagsavtale gjelder hele den dagen");
  assert.deepStrictEqual(eventsOfDay(pakket, "2026-10-30"), []);
  assert.ok(JSON.stringify(ut).indexOf("Hemmelig") < 0, "adressen ble med");
  assert.deepStrictEqual(singleEvents(null, VINDU.fra, VINDU.til), []);
});

test("avtalene pakkes sortert, og en dag gir samme klokkeslett som de opptatte tidene", () => {
  const fra = VINDU.fra / 60e3, til = VINDU.til / 60e3;
  const liste = [
    [minutt("2026-10-27", "13:00"), minutt("2026-10-27", "14:30"), "b.ics"],
    [minutt("2026-10-27", "10:00"), minutt("2026-10-27", "11:00"), "a.ics", "PMR:HBT - Liten"],
    [minutt("2026-10-27", "23:30"), minutt("2026-10-28", "00:30"), "natt.ics"],
    [minutt("2026-10-27", "08:00"), minutt("2026-10-27", "09:00"), "../ute.ics"],
    [minutt("2026-10-27", "08:00"), minutt("2026-10-27", "07:00"), "baklengs.ics"],
    [minutt("2026-10-27", "08:00"), minutt("2026-10-27", "09:00")],
    "tull", null,
  ];
  const pakket = JSON.parse(packEvents(liste, fra, til, 1234));
  assert.strictEqual(pakket.o, 1234);
  assert.deepStrictEqual(pakket.e.map(x => x[2]), ["a.ics", "b.ics", "natt.ics"]);
  assert.deepStrictEqual(eventsOfDay(pakket, "2026-10-27"), [["10:00", "11:00", "a.ics", "PMR:HBT - Liten"], ["13:00", "14:30", "b.ics", ""], ["23:30", "24:00", "natt.ics", ""]]);
  assert.deepStrictEqual(eventsOfDay(pakket, "2026-10-28"), [["00:00", "00:30", "natt.ics", ""]]);
  assert.deepStrictEqual(eventsOfDay(pakket, "2026-10-29"), []);
  assert.strictEqual(eventsOfDay(pakket, "2026-10-19"), null, "før vinduet");
  assert.strictEqual(eventsOfDay(pakket, "2027-02-17"), null, "etter vinduet");
  assert.strictEqual(eventsOfDay(null, "2026-10-27"), null);
  assert.strictEqual(eventsOfDay({ o: 1, f: fra, t: til }, "2026-10-27"), null);
  assert.deepStrictEqual(JSON.parse(packEvents(undefined, fra, til, 1)).e, []);
  // Et navn som har sneket seg inn i lageret, gis aldri ut
  assert.deepStrictEqual(eventsOfDay({ o: 1, f: fra, t: til, e: [[600, 60, "../x.ics"], [600, 60, 5], "x"] }, "2026-10-20"), []);
});

test("blir listen for lang, kuttes de fjerneste avtalene, og dager etter kuttet er ukjente", () => {
  const fra = VINDU.fra / 60e3, til = VINDU.til / 60e3, liste = [];
  for (let dag = 0; dag < 100; dag++) for (let i = 0; i < 4; i++) liste.push([fra + dag * 1440 + 480 + i * 120, fra + dag * 1440 + 540 + i * 120, `E5F3A0C2-1234-5678-9ABC-${String(dag * 4 + i).padStart(12, "0")}.ics`]);
  const tekst = packEvents(liste, fra, til, 1);
  assert.ok(tekst.length <= 8000, `${tekst.length} tegn`);
  const pakket = JSON.parse(tekst);
  assert.ok(pakket.e.length > 60 && pakket.e.length < 400, `${pakket.e.length} avtaler`);
  assert.ok(pakket.t < til);
  assert.strictEqual(eventsOfDay(pakket, "2026-10-20").length, 4);
  assert.strictEqual(eventsOfDay(pakket, "2027-01-20"), null, "etter kuttet");
  assert.strictEqual(JSON.parse(packEvents(liste, fra, til, 1, 200)).e.length < 4, true);
});

test("synken lagrer avtalene sammen med tidene, og «busy» gir dem bare med riktig kode", () => {
  const egenskaper = { SYNC_TOKEN: "synk-kode", BUSY_TOKEN: KODE, QUEUE: "[]" };
  const post = webapp(egenskaper);
  const fra = VINDU.fra / 60e3, til = VINDU.til / 60e3;
  const a = [minutt("2026-10-27", "10:00"), minutt("2026-10-27", "11:00")];
  const data = { v: 2, start: "2026-10-20", free: {}, busy: { from: fra, to: til, periods: { scott: [a], kevin: [] }, events: { scott: [[...a, "a.ics", "PMR:HBT - Liten"]], finnesikke: [[...a, "x.ics"]] } } };
  assert.strictEqual(post({ action: "sync", token: "synk-kode", data }).ok, true);
  assert.ok("EVENTS_scott" in egenskaper && "EVENTS_kevin" in egenskaper && !("EVENTS_finnesikke" in egenskaper));
  const spor = { action: "busy", token: KODE, calendar: "Scott foto", date: "2026-10-27" };
  const svar = post(spor);
  assert.deepStrictEqual(svar.periods, [["10:00", "11:00"]]);
  assert.deepStrictEqual(svar.events, [["10:00", "11:00", "a.ics", "PMR:HBT - Liten"]]);
  assert.deepStrictEqual(post({ ...spor, calendar: "Kevin Foto" }).events, [], "fotograf uten avtaler");
  assert.strictEqual(post({ ...spor, calendar: "Henrik Foto" }).events, null, "fotograf synken ikke har lest");
  assert.deepStrictEqual(post({ ...spor, token: "feil" }), { ok: false, error: "unauthorized" });
});

test("en eldre synkjobb uten avtaler tømmer listen, og avtaler fra en annen lesing gis ikke ut", () => {
  const egenskaper = { SYNC_TOKEN: "synk-kode", BUSY_TOKEN: KODE, QUEUE: "[]" };
  const post = webapp(egenskaper);
  const fra = VINDU.fra / 60e3, til = VINDU.til / 60e3;
  const a = [minutt("2026-10-27", "10:00"), minutt("2026-10-27", "11:00")];
  const spor = { action: "busy", token: KODE, calendar: "Scott foto", date: "2026-10-27" };
  post({ action: "sync", token: "synk-kode", data: { v: 2, start: "2026-10-20", free: {}, busy: { from: fra, to: til, periods: { scott: [a] }, events: { scott: [[...a, "a.ics"]] } } } });
  assert.strictEqual(post(spor).events.length, 1);
  // Listen er fra en annen lesing enn tidene
  const gammel = JSON.parse(egenskaper.EVENTS_scott);
  egenskaper.EVENTS_scott = JSON.stringify({ ...gammel, o: gammel.o - 1 });
  assert.strictEqual(post(spor).events, null);
  assert.deepStrictEqual(post(spor).periods, [["10:00", "11:00"]], "tidene gis som før");
  egenskaper.EVENTS_scott = "ikke json";
  assert.strictEqual(post(spor).events, null);
  // Synkjobben slik den var før: bare tider
  post({ action: "sync", token: "synk-kode", data: { v: 2, start: "2026-10-20", free: {}, busy: { from: fra, to: til, periods: { scott: [a] } } } });
  assert.deepStrictEqual(post(spor).events, []);
  assert.deepStrictEqual(post(spor).periods, [["10:00", "11:00"]]);
});

// ---------- Kommende avtaler, for «Oppdater kalenderhendelse» i bekreftelsesappen ----------
const { eventsAhead } = require("./Code.gs");

test("kommende avtaler listes med dato, klokkeslett, filnavn og tittel, uten dem som er over", () => {
  const fra = VINDU.fra / 60e3, til = VINDU.til / 60e3;
  const liste = [
    [minutt("2026-10-26", "09:00"), minutt("2026-10-26", "10:00"), "i-gaar.ics"],
    [minutt("2026-10-27", "08:00"), minutt("2026-10-27", "09:00"), "tidligere-i-dag.ics"],
    [minutt("2026-10-27", "10:00"), minutt("2026-10-27", "11:00"), "paagaar.ics", "PMR:HBT - Liten"],
    [minutt("2026-10-27", "23:30"), minutt("2026-10-28", "00:30"), "natt.ics"],
    [minutt("2026-10-29", "00:00"), minutt("2026-10-30", "00:00"), "heldags.ics"],
    [minutt("2026-12-01", "12:00"), minutt("2026-12-01", "13:30"), "vintertid.ics"],
    [minutt("2027-01-20", "12:00"), minutt("2027-01-20", "13:00"), "for-langt-fram.ics"],
  ];
  const pakket = JSON.parse(packEvents(liste, fra, til, 1));
  const naa = minutt("2026-10-27", "10:30") * 60e3;
  assert.deepStrictEqual(eventsAhead(pakket, naa, 45), [
    ["2026-10-27", "10:00", "11:00", "paagaar.ics", "PMR:HBT - Liten"],
    ["2026-10-27", "23:30", "24:00", "natt.ics", ""],
    ["2026-10-29", "00:00", "24:00", "heldags.ics", ""],
    ["2026-12-01", "12:00", "13:30", "vintertid.ics", ""],
  ]);
  assert.deepStrictEqual(eventsAhead(pakket, naa, 1).map(x => x[3]), ["paagaar.ics", "natt.ics"]);
  assert.strictEqual(eventsAhead(null, naa, 45), null);
  assert.strictEqual(eventsAhead({ o: 1, f: fra, t: til }, naa, 45), null);
  assert.strictEqual(eventsAhead(pakket, NaN, 45), null);
  assert.deepStrictEqual(eventsAhead({ o: 1, f: fra, t: til, e: [[20000, 60, "../x.ics"], [20000, 60, 5], "x", [20000, 0, "null.ics"]] }, naa, 45), [], "tull i lageret gis ikke ut");
  const mange = Array.from({ length: 120 }, (x, i) => [minutt("2026-10-28", "08:00") + i * 60, minutt("2026-10-28", "08:30") + i * 60, `a${i}.ics`]);
  assert.strictEqual(eventsAhead(JSON.parse(packEvents(mange, fra, til, 1, 60000)), naa, 45).length, 80, "listen har et tak");
});

test("«events» gir de kommende avtalene med tittel, og bare med riktig kode", () => {
  const egenskaper = { SYNC_TOKEN: "synk-kode", BUSY_TOKEN: KODE, QUEUE: "[]" };
  const post = webapp(egenskaper);
  const fra = Math.floor((Date.now() - 86400e3) / 60e3), til = fra + 120 * 1440;
  const start = Math.floor(Date.now() / 60e3) + 600;
  const data = { v: 2, start: "2026-10-20", free: {}, busy: { from: fra, to: til, periods: { scott: [[start, start + 60]], kevin: [] }, events: { scott: [[start, start + 60, "a.ics", "PMR:HBT - Liten kommer på Grefsen"], [fra + 10, fra + 70, "over.ics", "Ferdig"]] } } };
  assert.strictEqual(post({ action: "sync", token: "synk-kode", data }).ok, true);
  const spor = { action: "events", token: KODE, calendar: "Scott foto" };
  const svar = post(spor);
  assert.strictEqual(svar.ok, true);
  assert.ok(svar.updated > 0);
  assert.strictEqual(svar.events.length, 1);
  assert.match(svar.events[0][0], /^\d{4}-\d{2}-\d{2}$/);
  assert.match(svar.events[0][1] + svar.events[0][2], /^\d{2}:\d{2}\d{2}:\d{2}$/);
  assert.strictEqual(svar.events[0][3], "a.ics");
  assert.strictEqual(svar.events[0][4], "PMR:HBT - Liten kommer på Grefsen");
  assert.strictEqual(svar.events[0].length, 5);
  assert.deepStrictEqual(Object.keys(svar).sort(), ["events", "ok", "updated"]);
  assert.deepStrictEqual(post({ ...spor, calendar: "Kevin Foto" }).events, []);
  assert.strictEqual(post({ ...spor, calendar: "Henrik Foto" }).events, null, "fotograf synken ikke har lest");
  assert.deepStrictEqual(post({ ...spor, token: "feil" }), { ok: false, error: "unauthorized" });
  assert.deepStrictEqual(post({ action: "events", calendar: "Scott foto" }), { ok: false, error: "unauthorized" });
  assert.deepStrictEqual(post({ ...spor, calendar: "Finnes ikke" }), { ok: false, error: "unknown_calendar" });
});

test("tittelen blir én linje på høyst 60 tegn, og alt annet enn tekst blir tomt", () => {
  assert.strictEqual(eventTitle("  PMR:HBT -\tLiten\n kommer   på Grefsen "), "PMR:HBT - Liten kommer på Grefsen");
  const lang = eventTitle("æ".repeat(200));
  assert.strictEqual(Array.from(lang).length, 60);
  assert.ok(lang.endsWith("…"));
  assert.strictEqual(eventTitle("😀".repeat(70)).indexOf("\ufffd"), -1, "et tegn deles aldri i to");
  for (const tull of [undefined, null, 12, {}, ["a"], ""]) assert.strictEqual(eventTitle(tull), "");
  assert.strictEqual(utf8Len("abc"), 3);
  assert.strictEqual(utf8Len("æøå"), 6);
  assert.strictEqual(utf8Len("日本"), 6);
});

test("pakken med titler holder seg under grensen i byte, og de nærmeste avtalene beholdes", () => {
  const fra = 1000000, til = fra + 120 * 1440;
  const mange = Array.from({ length: 400 }, (_, i) => [fra + i * 300, fra + i * 300 + 60, `avtale-${i}.ics`, "日本語のタイトル ".repeat(8)]);
  const tekst = packEvents(mange, fra, til, 1);
  assert.ok(utf8Len(tekst) <= 8000, `ble ${utf8Len(tekst)} byte`);
  const pakke = JSON.parse(tekst);
  assert.ok(pakke.e.length > 20 && pakke.e.length < 400);
  assert.strictEqual(pakke.e[0][2], "avtale-0.ics");
  assert.ok(pakke.t < til, "vinduet kortes ned når ikke alt får plass");
  assert.ok(pakke.e.every((x) => fra + x[0] < pakke.t));
  const uten = JSON.parse(packEvents([[fra + 10, fra + 70, "a.ics"], [fra + 100, fra + 160, "b.ics", "  Med   tittel "], [fra + 200, fra + 260, "c.ics", 7]], fra, til, 1));
  assert.deepStrictEqual(uten.e, [[10, 60, "a.ics"], [100, 60, "b.ics", "Med tittel"], [200, 60, "c.ics"]], "uten tittel står bare tre ledd");
});

/* ---------- Forespørsler om andre oppdrag enn bolig ---------- */

const { contactMail } = mod.exports;

test("en forespørsel blir til én e-post til kontakt@ med svar rett til kunden", () => {
  const m = contactMail({ type: "bryllup", navn: "Kari Nordmann", epost: "kari@example.com", telefon: "900 00 000", melding: "Vi gifter oss 14. august.\nKan dere?" });
  assert.strictEqual(m.to, "kontakt@fotostallen.no");
  assert.strictEqual(m.replyTo, "kari@example.com");
  assert.strictEqual(m.subject, "Forespørsel: Bryllup – Kari Nordmann");
  assert.ok(m.body.includes("Telefon: 900 00 000") && m.body.includes("Vi gifter oss 14. august.\nKan dere?"));
});

test("forespørsler uten navn, melding, gyldig e-post eller kjent type avvises", () => {
  const ok = { type: "film", navn: "Ola", epost: "ola@example.com", melding: "Hei" };
  assert.strictEqual(contactMail(ok).error, undefined);
  assert.strictEqual(contactMail({ ...ok, type: "bolig" }).error, "unknown_type");
  assert.strictEqual(contactMail({ ...ok, navn: " " }).error, "missing_fields");
  assert.strictEqual(contactMail({ ...ok, melding: "" }).error, "missing_fields");
  assert.strictEqual(contactMail({ ...ok, epost: "ola@example" }).error, "missing_fields");
  assert.strictEqual(contactMail({ ...ok, epost: "ola@example.com, andre@example.com" }).error, "missing_fields");
  assert.strictEqual(contactMail(null).error, "unknown_type");
});

test("linjeskift i navn kan ikke lage egne e-posthoder, og lange meldinger kuttes", () => {
  const m = contactMail({ type: "portrett", navn: "Ola\r\nBcc: alle@example.com", epost: "ola@example.com", melding: "x".repeat(9000) });
  assert.ok(!/[\r\n]/.test(m.subject));
  assert.ok(m.body.length < 4400);
});

test("webappen sender forespørselen én gang, stopper roboter stille og begrenser antallet per time", () => {
  const sendt = [], mellomlager = {};
  global.GmailApp = { sendEmail: (to, subject, body, opt) => sendt.push({ to, subject, opt }) };
  global.CacheService = { getScriptCache: () => ({ get: k => mellomlager[k] || null, put: (k, v) => { mellomlager[k] = v; } }) };
  const post = webapp({});
  const b = { action: "contact", type: "reklame", navn: "Ola", epost: "ola@example.com", melding: "Produktbilder av 12 stoler." };
  assert.deepStrictEqual(post(b), { ok: true });
  assert.strictEqual(sendt.length, 1);
  assert.strictEqual(sendt[0].opt.replyTo, "ola@example.com");
  assert.deepStrictEqual(post({ ...b, web: "http://spam.example" }), { ok: true });
  assert.strictEqual(sendt.length, 1, "skjult felt utfylt: ingenting sendes");
  assert.deepStrictEqual(post({ ...b, epost: "feil" }), { ok: false, error: "missing_fields" });
  for (let i = 0; i < 19; i++) post(b);
  assert.strictEqual(sendt.length, 20);
  assert.deepStrictEqual(post(b), { ok: false, error: "rate_limited" });
  assert.strictEqual(sendt.length, 20);
});
