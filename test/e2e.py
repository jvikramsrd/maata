"""Drives the real pages in Chrome with a fake microphone, against the mock API.
Run: node test/serve-mock.js &  then  python3 test/e2e.py [screenshot folder]
"""
import sys, re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = "http://localhost:4000"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else None
errors = []

def shot(page, name, full=False):
    if OUT:
        OUT.mkdir(parents=True, exist_ok=True)
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(350)
        page.screenshot(path=OUT / f"{name}.png", full_page=full)

def watch(page):
    page.on("pageerror", lambda e: errors.append(f"{page.url}: {e}"))
    page.on("console", lambda m: errors.append(f"{page.url}: {m.text}") if m.type == "error" else None)
    return page

def no_sideways(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"scrolls sideways: {page.url}"

def set_up(page, mode):
    page.goto(BASE)
    page.fill("#elder", "Ammamma"); page.fill("#young", "Vikram")
    page.check(f"input[name=mode][value={mode}]")
    page.click("text=Set up the call >> nth=-1")
    page.wait_for_url("**/call?id=*")
    expect(page.locator("#who")).to_have_text("Call with Ammamma")

def speak(page, label):
    page.get_by_role("button", name=label, exact=True).click()
    page.wait_for_timeout(1500)
    page.get_by_role("button", name="Done", exact=True).click()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=[
        "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"])
    phone = dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, permissions=["microphone"])

    # Front page
    for name, opts in {"desktop": dict(viewport={"width": 1280, "height": 900}), "phone": phone}.items():
        page = watch(b.new_context(**opts).new_page())
        page.goto(BASE); no_sideways(page); shot(page, f"home-{name}-1", True)
        page.evaluate("w=>{week.value=w;week.dispatchEvent(new Event('input'))}", 7); shot(page, f"home-{name}-7")
        page.evaluate("w=>{week.value=w;week.dispatchEvent(new Event('input'))}", 12); shot(page, f"home-{name}-12")
        end = page.locator(".meter-face").get_attribute("aria-label")
        page.click("#gap"); shot(page, f"home-{name}-gap")
        back = page.locator(".meter-face").get_attribute("aria-label")
        assert int(back.split()[0]) > int(end.split()[0]), "the translator should come back"

    # Sample call, start to finish
    page = watch(b.new_context(**phone).new_page())
    page.goto(f"{BASE}/call?sample=1")
    expect(page.locator(".word").first).to_be_visible(); no_sideways(page); shot(page, "sample-1")
    page.locator(".word.faded, .word.owned").first.click()
    expect(page.locator("dialog h2")).to_be_visible(); shot(page, "sample-card")
    page.click("dialog >> text=Close")
    for i in range(4):
        page.locator("#keys button").first.click()
        page.wait_for_timeout(500)
    expect(page.locator("text=What this call changed")).to_be_visible(); shot(page, "sample-end")

    # One phone between two people
    page = watch(b.new_context(**phone).new_page())
    set_up(page, "together"); shot(page, "together-start")
    speak(page, "Ammamma speaks")
    expect(page.locator(".word")).to_have_count(5); no_sideways(page); shot(page, "together-hers")
    assert page.locator(".word.paired").count() == 5
    page.locator(".word.paired").nth(1).click()
    expect(page.locator("text=Hear Ammamma say it")).to_be_visible(); shot(page, "together-card")
    page.click("text=I know this word")
    expect(page.locator(".word.faded, .word.owned")).to_have_count(1)
    speak(page, "You speak")
    expect(page.locator(".turn.mine .orig")).to_have_text("తిన్నాను అమ్మమ్మా. జనవరిలో వస్తాను.")
    expect(page.locator("text=You said annam yourself")).to_be_visible(); shot(page, "together-mine")
    for _ in range(4):
        expect(page.get_by_role("button", name="Ammamma speaks", exact=True)).to_be_enabled(timeout=15000)
        speak(page, "Ammamma speaks"); page.wait_for_timeout(700)
        expect(page.locator("#typed")).to_be_visible()
        expect(page.locator("#type button")).to_be_enabled(timeout=15000)
        page.fill("#typed", "I had annam. eppudu is the pandaga, and how is the ooru, says kanna"); page.click("text=Send")
        page.wait_for_timeout(900)
    expect(page.locator("text=No translation. You know the words in this one.").first).to_be_visible(); shot(page, "together-silent")
    face = page.locator(".meter-face").get_attribute("aria-label"); print("meter after five exchanges:", face)
    page.goto(BASE); shot(page, "home-returning", True)
    page.click(".person .plain"); expect(page.locator(".words li")).to_have_count(5)
    expect(page.locator("text=Hear Ammamma").first).to_be_visible(); no_sideways(page); shot(page, "words")

    # Two phones
    young = watch(b.new_context(**phone).new_page()); set_up(young, "apart")
    link = young.locator("#invite code").inner_text(); shot(young, "apart-invite")
    elder = watch(b.new_context(**phone).new_page()); elder.goto(link)
    expect(elder.locator("#big")).to_be_visible(); no_sideways(elder); shot(elder, "elder-consent")
    elder.click("#big")
    expect(young.locator("#presence")).to_have_text("Ammamma is on the line"); shot(elder, "elder-idle")
    elder.click("#big"); elder.wait_for_timeout(1500); shot(elder, "elder-talking"); elder.click("#big")
    expect(young.locator(".word")).to_have_count(5, timeout=15000)
    expect(young.locator("#type button")).to_be_enabled(timeout=15000)
    young.fill("#typed", "I will come in January"); young.click("text=Send")
    expect(elder.locator(".words-now")).to_have_text("తిన్నాను అమ్మమ్మా. జనవరిలో వస్తాను."); shot(elder, "elder-heard"); shot(young, "apart-young")

    # Reopening the call keeps her link
    young.reload(); expect(young.locator("#presence")).to_have_text("Ammamma is on the line")
    assert elder.url == link
    b.close()

assert not errors, "\n".join(errors)
print("every flow passed, no page errors")
