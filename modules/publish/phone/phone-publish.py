#!/usr/bin/env python3
"""phone-publish.py: post a reel that is already saved as an Instagram DRAFT on a spare iPhone, by driving
the phone through macOS iPhone Mirroring with the mirroir MCP server (npx -y mirroir-mcp).

Why a phone: some reels need something only the Instagram app can add (a trending song). The owner (or
Claude, with the owner watching) makes the draft on the phone with the song and the approved caption, named
"MMDD name". This job opens that draft at its time, checks the caption matches, taps Next and Share, and
confirms the draft left the Drafts list. Afterwards it re-saves the next draft due so it sits near the top
(the Drafts list cannot be scrolled through mirroring).

Do not run this directly: phone.mjs starts it, after checking the review page approved the reel. It also
checks again here, right before Share, by calling approval.mjs.

  phone-publish.py --sched <file> --approval-cmd "<node> <approval.mjs>" [--dry [MMDD]] [--probe]
                   [--tz America/Chicago] [--earliest 09:00] [--give-up 13:00] [--notify-cmd "<node> <notify.mjs>"]

  --dry     open the draft, check the caption, Cancel. Never shares.
  --probe   only read the screen (proves a background job can reach the phone)

The tap positions below fit a 6.1 inch iPhone in portrait. Another size may need them moved: run --dry and
watch, then change TAP_* below.
"""
import json, os, re, select, subprocess, sys, time, difflib, shlex
from datetime import datetime
from zoneinfo import ZoneInfo

ARGS = sys.argv[1:]


def opt(name, default=None):
    if name in ARGS:
        i = ARGS.index(name)
        if i + 1 < len(ARGS) and not ARGS[i + 1].startswith('--'):
            return ARGS[i + 1]
    return default


DRY = '--dry' in ARGS
PROBE = '--probe' in ARGS
SCHED = opt('--sched')
TZ = ZoneInfo(opt('--tz', 'UTC'))
EARLIEST = opt('--earliest', '09:00')
GIVE_UP = opt('--give-up', '13:00')
APPROVAL = shlex.split(opt('--approval-cmd', ''))
NOTIFY = shlex.split(opt('--notify-cmd', ''))

TAP_BACK = (40, 102)          # the back chevron on an open draft
TAP_PLUS = (29, 103)          # + on the home feed opens New reel
TAP_HOME_TAB = (35, 733)
TAP_SEARCH_FALLBACK = (174, 634)
TAP_NEXT_FALLBACK = (253, 705)


def hm(s):
    h, m = s.split(':')
    return int(h) * 60 + int(m)


def log(*a):
    print(f"[phone-publish {datetime.now(TZ):%Y-%m-%d %H:%M:%S}]", *a, flush=True)


def alert(msg):
    log('ALERT:', msg)
    if DRY or not NOTIFY:
        return
    try:
        subprocess.run(NOTIFY + ["Phone reel didn't post", msg], timeout=60)
    except Exception as e:
        log('alert error', e)


def approved(entry):
    """The review page's signed approval for this exact item. No approval command, no post."""
    if not APPROVAL:
        return False, 'no approval check was given (run this through phone.mjs)'
    r = subprocess.run(APPROVAL + ['check', entry['gateDir'], entry['id']], capture_output=True, text=True, timeout=60)
    return r.returncode == 0, (r.stderr or r.stdout).strip()[:300]


class Phone:
    """A tiny MCP client for mirroir-mcp over stdio."""

    def __init__(self):
        env = dict(os.environ)
        env['PATH'] = '/opt/homebrew/bin:/usr/local/bin:' + env.get('PATH', '/usr/bin:/bin')
        self.p = subprocess.Popen(['npx', '-y', 'mirroir-mcp'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, cwd=os.path.expanduser('~'), text=True, bufsize=1, env=env)
        self.n = 0
        self.rpc('initialize', {'protocolVersion': '2024-11-05', 'capabilities': {},
                                'clientInfo': {'name': 'social-machine-phone', 'version': '1'}}, timeout=180)
        self.rpc('notifications/initialized', {}, notify=True)

    def rpc(self, method, params=None, notify=False, timeout=120):
        msg = {'jsonrpc': '2.0', 'method': method}
        if params is not None:
            msg['params'] = params
        if not notify:
            self.n += 1
            msg['id'] = self.n
        self.p.stdin.write(json.dumps(msg) + '\n')
        self.p.stdin.flush()
        if notify:
            return None
        end = time.time() + timeout
        while time.time() < end:
            r, _, _ = select.select([self.p.stdout], [], [], 1)
            if not r:
                continue
            line = self.p.stdout.readline()
            if not line:
                break
            try:
                j = json.loads(line)
            except Exception:
                continue
            if j.get('id') == self.n:
                return j
        raise RuntimeError(f'mirroir {method} timed out')

    def call(self, tool, args=None, timeout=120):
        res = self.rpc('tools/call', {'name': tool, 'arguments': args or {}}, timeout=timeout)
        if 'error' in res:
            raise RuntimeError(f'{tool}: {res["error"]}')
        return '\n'.join(c.get('text', '') for c in res.get('result', {}).get('content', []) if c.get('type') == 'text')

    def steps(self, steps):
        out = self.call('run_steps', {'steps': steps}, timeout=180)
        return ('FAIL' not in out), out

    def tap(self, x, y):
        return self.steps([f'tap: @{x},{y}'])

    def screen(self):
        out = self.call('describe_screen', {'omit_screenshot': True})
        return [(m.group(1), int(m.group(2)), int(m.group(3))) for m in re.finditer(r'- "(.*)" at \((\d+), (\d+)\)', out)]

    def close(self):
        try:
            self.p.stdin.close()
            self.p.terminate()
        except Exception:
            pass


def norm(s):
    # letters and digits only; OCR reads "AI" as "Al", so l and i count as the same letter
    return re.sub(r'[^a-z0-9]', '', s.lower()).replace('l', 'i')


def texts(els):
    return [t for t, _, _ in els]


def has(els, word):
    return any(t.strip() == word for t in texts(els))


def find(els, word, exact=True):
    for t, x, y in els:
        if (t.strip() == word) if exact else (word.lower() in t.lower()):
            return x, y
    return None


def ensure_mirroring(ph):
    for attempt in range(3):
        els = ph.screen()
        joined = ' '.join(texts(els))
        if len(els) >= 3 and 'iPhone in Use' not in joined and 'Connect' not in joined:
            return True
        log('mirroring not ready:', joined[:160], '-> restart_mirroring')
        try:
            ph.call('restart_mirroring', {'timeout': 60}, timeout=120)
        except Exception as e:
            log('restart_mirroring error', e)
        time.sleep(10 * (attempt + 1))
    return False


IG_MARKS = ('Reels drafts', 'New reel', 'Your story', 'Save draft', 'For you', 'Following', 'Drafts')


def in_instagram(els):
    t = ' '.join(texts(els))
    return any(m in t for m in IG_MARKS)


def open_instagram(ph):
    """Home, the search pill, "Instagram", its top hit, checking the screen between steps."""
    for _ in range(3):
        ph.call('press_home')
        time.sleep(2.5)
        els = ph.screen()
        if in_instagram(els):
            return True
        pills = [(x, y) for t, x, y in els if 'search' in t.lower() and y > 500]
        ph.tap(*(pills[-1] if pills else TAP_SEARCH_FALLBACK))
        for _ in range(6):
            time.sleep(1)
            els = ph.screen()
            if find(els, 'Cancel') or any('search' in t.lower() and y < 500 for t, _, y in els):
                break
        else:
            continue
        ph.call('type_text', {'text': 'Instagram'})
        time.sleep(2)
        hits = [(x, y) for t, x, y in ph.screen() if t.strip() == 'Instagram' and y < 420]
        if not hits:
            continue
        ph.tap(*hits[0])
        for _ in range(6):
            time.sleep(1.5)
            if in_instagram(ph.screen()):
                return True
    return False


def goto_drafts(ph):
    for _ in range(8):
        els = ph.screen()
        if has(els, 'Reels drafts'):
            return els
        t = ' '.join(texts(els))
        if 'New reel' in t and 'Save draft' in t:
            ph.tap(*TAP_BACK)
        elif 'New reel' in t and find(els, 'Drafts', exact=False):
            ph.tap(*find(els, 'Drafts', exact=False))
        elif find(els, 'Not now'):
            ph.tap(*find(els, 'Not now'))
        elif find(els, 'Start new'):
            ph.tap(*find(els, 'Start new'))
        elif 'Choose the part' in t or 'Overlay' in t:
            ph.tap(*(find(els, 'Cancel') or TAP_BACK))
        elif not in_instagram(els):
            log('not in Instagram:', t[:120])
            return None
        else:
            ph.tap(*TAP_PLUS)
            time.sleep(2)
            if 'New reel' not in ' '.join(texts(ph.screen())):
                ph.tap(*TAP_HOME_TAB)
        time.sleep(2)
    return None


def find_draft(els, entry):
    want = norm(entry['draftName'].split(' ', 1)[-1])
    for t, x, y in els:
        if want and want in norm(t):
            return x, y
    return None


def caption_ok(els, entry):
    screen = norm(' '.join(texts(els)))
    want = norm(entry['captionStart'])
    if want[:20] in screen:
        return True
    best = max((difflib.SequenceMatcher(None, want, screen[i:i + len(want)]).ratio()
                for i in range(0, max(1, len(screen) - len(want) + 1))), default=0)
    return best > 0.85


def open_draft(ph, entry):
    els = goto_drafts(ph)
    if not els:
        return None, "couldn't reach Instagram's Reels drafts screen"
    pos = find_draft(els, entry)
    if not pos:
        return None, f"draft \"{entry['draftName']}\" isn't visible in Drafts (only the top rows can be reached)"
    ph.tap(*pos)
    for _ in range(6):
        time.sleep(1.5)
        els = ph.screen()
        if has(els, 'Save draft'):
            if not caption_ok(els, entry):
                ph.tap(*TAP_BACK)
                return None, f"draft \"{entry['draftName']}\" opened but its caption didn't match the approved one, so it was left alone"
            return els, None
    return None, f"draft \"{entry['draftName']}\" didn't open"


def publish(ph, entry):
    els, err = open_draft(ph, entry)
    if err:
        return err
    if DRY:
        log('dry run: the caption matched; cancelling without sharing')
        ph.tap(*TAP_BACK)
        return None
    ok, why = approved(entry)                                  # once more, right before Share
    if not ok:
        ph.tap(*TAP_BACK)
        return f'not approved on the review page ({why}); nothing was shared'
    nxt = next(((x, y) for t, x, y in els if t.strip() in ('Next', 'Share') and y > 640), TAP_NEXT_FALLBACK)
    ph.tap(*nxt)
    for _ in range(20):
        time.sleep(2)
        els = ph.screen()
        t = ' '.join(texts(els))
        share = find(els, 'Share')
        if share and share[1] > 400 and re.search(r'About Reels|New reel|Save draft|Share to', t):
            ph.tap(*share)
        elif find(els, 'Not now'):
            ph.tap(*find(els, 'Not now'))
        elif 'Save draft' in t and 'New reel' in t:
            continue
        else:
            break
    time.sleep(90)                                             # let the upload finish
    t = ' '.join(texts(ph.screen()))
    if re.search(r"couldn.t|try again|failed", t, re.I):
        return f'Instagram showed an error after Share: {t[:160]}'
    els = goto_drafts(ph)
    if els and find_draft(els, entry):
        return f"tapped Share but \"{entry['draftName']}\" is still in Drafts"
    if not els:
        return "shared, but couldn't reopen Drafts to confirm it left"
    return None


def bump_next(ph, sched, today):
    nxt = next((e for e in sched if e['date'] > today and e.get('status') == 'drafted'), None)
    if not nxt:
        return
    els = goto_drafts(ph)
    pos = els and find_draft(els, nxt)
    if not pos:
        return
    ph.tap(*pos)
    time.sleep(2)
    if has(ph.screen(), 'Save draft'):
        ok, _ = ph.steps(['tap: Save draft', 'wait_for: Reels drafts'])
        log('moved the next draft to the top:', nxt['draftName'], ok)


def main():
    if not SCHED:
        print('usage: run this through phone.mjs', file=sys.stderr)
        sys.exit(1)
    now = datetime.now(TZ)
    today = now.strftime('%Y-%m-%d')
    minutes = now.hour * 60 + now.minute
    sched = json.load(open(SCHED)) if os.path.exists(SCHED) else []
    want = next((a for a in ARGS if re.fullmatch(r'\d{4}', a)), None)
    if not PROBE and not DRY:
        for e in sched:
            if e['date'] < today and e.get('status') == 'drafted' and not e.get('missedAlerted'):
                e['missedAlerted'] = now.isoformat()
                alert(f"{e['date']} reel \"{e['draftName']}\" never posted. It is still in Drafts on the phone.")
        json.dump(sched, open(SCHED, 'w'), indent=1)
    entry = next((e for e in sched if e['draft'] == want), None) if want else \
        next((e for e in sched if e['date'] == today and e.get('status') == 'drafted'), None)
    if not PROBE and not entry:
        log('nothing due today')
        return
    if not PROBE and not DRY and minutes < hm(EARLIEST):
        log(f'before {EARLIEST}, waiting')
        return
    if entry and not PROBE and not DRY:
        ok, why = approved(entry)
        if not ok:
            log('NOT APPROVED:', why)
            alert(f"{entry['draftName']}: not approved on the review page, so it was not posted ({why}).")
            return
    ph = Phone()
    try:
        if PROBE:
            els = ph.screen()
            log('probe read', len(els), 'elements:', ' | '.join(texts(els))[:300])
            return
        if not ensure_mirroring(ph):
            err = 'iPhone Mirroring would not connect (is the phone locked or in use?)'
        else:
            err = None if open_instagram(ph) else "couldn't open Instagram on the phone"
            err = err or publish(ph, entry)
        if err:
            entry['attempts'] = entry.get('attempts', 0) + 1
            entry['lastError'] = err
            log('FAILED:', err)
            if not DRY and (entry['attempts'] >= 2 or minutes >= hm(GIVE_UP)):
                alert(f"{entry['draftName']}: {err}. The reel is still in Drafts on the phone.")
        elif not DRY:
            entry['status'] = 'posted'
            entry['postedAt'] = datetime.now(TZ).isoformat()
            log('POSTED', entry['draftName'])
            try:
                bump_next(ph, sched, today)
            except Exception as e:
                log('bump error', e)
        else:
            log('dry run OK', entry['draftName'])
        try:
            ph.call('press_home')
        except Exception:
            pass
    except Exception as e:
        log('ERROR', e)
        if not DRY and entry:
            entry['attempts'] = entry.get('attempts', 0) + 1
            if entry['attempts'] >= 2 or minutes >= hm(GIVE_UP):
                alert(f"{entry['draftName']}: the phone job crashed ({e}). The reel is still in Drafts.")
    finally:
        ph.close()
        if not PROBE and not DRY:
            json.dump(sched, open(SCHED, 'w'), indent=1)


if __name__ == '__main__':
    main()
