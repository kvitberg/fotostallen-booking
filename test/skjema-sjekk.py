"""Nettlesersjekk av forespørselsskjemaet. Sender ingenting ekte: alle kall til script.google.com fanges.
Kjør: ~/.local/share/uv/tools/scrapling/bin/python test/skjema-sjekk.py"""
import functools, http.server, json, pathlib, sys, threading
from playwright.sync_api import sync_playwright

ROT = str(pathlib.Path(__file__).resolve().parent.parent)

class Stille(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Stille, directory=ROT))
srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
U = f"http://127.0.0.1:{srv.server_address[1]}/index.html"

sendt, tilstand, feilet = [], {"avbryt": False}, []

def fang(route):
    if route.request.method != "POST":
        return route.fulfill(status=200, content_type="application/json", body='{"ok":false}')
    sendt.append(json.loads(route.request.post_data))
    if tilstand["avbryt"]:
        return route.abort()
    route.fulfill(status=200, content_type="application/json", body='{"ok":true}')

def sjekk(nr, navn, ok, info=""):
    print(f"  {'ok  ' if ok else 'FEIL'} {nr:>2} {navn}" + (f" | {info}" if info and not ok else ""))
    if not ok:
        feilet.append(nr)

with sync_playwright() as p:
    b = p.chromium.launch()
    for w in (1360, 390):
        print(f"bredde {w}")
        pg = b.new_page(viewport={"width": w, "height": 900})
        sidefeil = []
        pg.on("pageerror", lambda e: sidefeil.append(str(e)[:160]))
        pg.route("**/script.google.com/**", fang)
        pg.route("**/docs.google.com/**", lambda r: r.abort())
        syn = lambda s: pg.locator(s).is_visible()
        velg = lambda felt, tekst: pg.locator(f"#q_{felt} label", has_text=tekst).first.click()
        valgt = lambda felt: pg.evaluate(f"[...document.querySelectorAll('#q_{felt} input:checked')].map(i => i.value)")
        def apne(type_):
            pg.goto(f"{U}?type={type_}"); pg.wait_for_timeout(900)
        def kontakt():
            pg.fill("#k_navn", "Test Testesen"); pg.fill("#k_epost", "test@example.com")
        def send():
            n = len(sendt); pg.click("#sporSend"); pg.wait_for_timeout(700); return sendt[n:]

        apne("interior")
        sjekk(1, "interiør viser egne felt, «Hvem?» skjult", all(syn(f"#q_{f}") for f in ("prosjekt", "antall", "bruk", "flere")) and not syn("#q_hvem"))
        velg("flere", "Ja"); a = syn("#q_hvem"); pg.locator("#q_flere label", has_text="Nei, bare oss").click(); c = not syn("#q_hvem")
        sjekk(1, "«Hvem?» følger svaret på flere aktører", a and c, f"{a} {c}")

        velg("prosjekt", "Hjem"); velg("bruk", "Presse"); velg("bruk", "Annonsering"); velg("flere", "Ja"); velg("hvem", "Arkitekt"); kontakt()
        ny = send()
        fasit = "Type prosjekt: Hjem\nHva skal bildene brukes til?: Presse, Annonsering\nEr det flere aktører som ønsker lisens til bildene?: Ja\nHvem?: Arkitekt"
        sjekk(2, "e-postteksten lister svarene", len(ny) == 1 and ny[0]["melding"] == fasit and ny[0]["type"] == "interior", repr(ny[0]["melding"]) if ny else "ingenting sendt")

        apne("interior"); velg("prosjekt", "Hjem"); velg("prosjekt", "Hjem")
        sjekk(3, "et valgt svar kan velges bort", valgt("prosjekt") == [], str(valgt("prosjekt")))

        apne("bryllup"); kontakt(); ny = send()
        sjekk(4, "bryllup krever dato", ny == [] and pg.inner_text("#q_dato_feil") == "Skriv bryllupsdatoen." and pg.evaluate("document.activeElement.id") == "q_dato" and pg.inner_text('label[for="q_dato"]').strip().lower() == "bryllupsdato", f"{ny} {pg.inner_text('#q_dato_feil')!r} {pg.evaluate('document.activeElement.id')}")

        apne("portrett"); kontakt(); pg.fill("#q_personer", "tolv"); ny = send()
        sjekk(5, "tallfelt avviser bokstaver", ny == [] and pg.inner_text("#q_personer_feil") == "Skriv et tall mellom 1 og 9999.", f"{ny} {pg.inner_text('#q_personer_feil')!r}")

        apne("portrett"); kontakt(); ny = send()
        sjekk(6, "tomt skjema sendes likevel", len(ny) == 1 and ny[0]["melding"] == "Ingen detaljer oppgitt.", str(ny))

        apne("film"); kontakt(); velg("statister", "Ja, vi stiller selv"); pg.fill("#k_melding", "Lansering i mars.")
        tilstand["avbryt"] = True; send(); tilstand["avbryt"] = False
        tekst = pg.input_value("#sporTekst") if syn("#sporReserve") else ""
        sjekk(7, "reserven viser samme tekst", tekst == "Type oppdrag: Film\nNavn: Test Testesen\nE-post: test@example.com\n\nTrenger filmen statister eller skuespillere?: Ja, vi stiller selv\n\nLansering i mars.", repr(tekst))

        apne("portrett"); kontakt(); pg.fill("#q_dato", "uke 12"); pg.fill("#k_melding", "Ti ansatte."); velg("hvor", "I studio")
        pg.click("#tilMeny"); pg.wait_for_timeout(300); pg.click('#meny a[data-type="film"]'); pg.wait_for_timeout(400)
        sjekk(8, "bytte av type beholder kontakt og tømmer resten", pg.input_value("#k_navn") == "Test Testesen" and pg.input_value("#k_epost") == "test@example.com" and pg.input_value("#k_melding") == "" and pg.input_value("#q_dato") == "" and syn("#q_statister"))

        apne("annet"); kontakt(); ny = send()
        sjekk(9, "«Noe annet» krever fritekst", ny == [] and pg.inner_text("#k_melding_feil") == "Skriv litt om hva du trenger.", f"{ny} {pg.inner_text('#k_melding_feil')!r}")

        apne("bolig")
        sjekk(10, "boligløpet er urørt", syn(".layout") and syn('.step[data-step="1"]') and not syn("#spor"))

        apne("portrett"); kontakt(); pg.fill("#q_dato", "uke 12"); pg.fill("#k_melding", "Ti ansatte."); velg("hvor", "I studio")
        pg.click("#tilMeny"); pg.wait_for_timeout(300); pg.click('#meny a[data-type="portrett"]'); pg.wait_for_timeout(400)
        sjekk(12, "samme type igjen beholder alt kunden har skrevet", pg.input_value("#q_dato") == "uke 12" and pg.input_value("#k_melding") == "Ti ansatte." and valgt("hvor") == ["I studio"], f"{pg.input_value('#q_dato')!r} {pg.input_value('#k_melding')!r} {valgt('hvor')}")

        apne("interior"); velg("flere", "Ja"); pg.locator('#q_flere input[value="Ja"]').focus(); pg.keyboard.press("Space"); pg.wait_for_timeout(200)
        sjekk(13, "mellomrom velger bort et enkeltvalg", valgt("flere") == [] and not syn("#q_hvem"), f"{valgt('flere')} hvem synlig {syn('#q_hvem')}")
        pg.keyboard.press("Space"); pg.wait_for_timeout(200)
        sjekk(13, "mellomrom velger det igjen", valgt("flere") == ["Ja"] and syn("#q_hvem"), str(valgt("flere")))

        apne("interior"); velg("flere", "Ja"); velg("hvem", "Arkitekt")
        pg.goto(U.replace("index.html", "embed-kode.html")); pg.wait_for_timeout(300); pg.go_back(); pg.wait_for_timeout(900)
        sjekk(14, "etter tilbake i nettleseren vises det som er valgt", not (valgt("hvem") and not syn("#q_hvem")) and (valgt("flere") != ["Ja"] or syn("#q_hvem")), f"flere {valgt('flere')} hvem {valgt('hvem')} synlig {syn('#q_hvem')}")
        if valgt("flere") == ["Ja"]:
            velg("flere", "Ja")
            sjekk(14, "første klikk etter tilbake velger bort", valgt("flere") == [], str(valgt("flere")))

        apne("interior")
        sjekk(11, "ingen sideveis rulling eller sidefeil", not pg.evaluate("document.documentElement.scrollWidth > innerWidth") and not sidefeil, str(sidefeil[:2]))
        pg.close()
    b.close()

print("ALT OK" if not feilet else f"FEILET: {sorted(set(feilet))}")
sys.exit(1 if feilet else 0)
