"""Builds demo-video/familyguard-parent-child-demo.mp4 from real screenshots in src/.
Run: python build_video.py   (needs Pillow and imageio-ffmpeg)"""
import os, subprocess
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import imageio_ffmpeg

HERE = os.path.dirname(os.path.abspath(__file__))
SRC, OUT = os.path.join(HERE, 'src'), os.path.join(HERE, 'scenes')
W, H = 1920, 1080
FF = imageio_ffmpeg.get_ffmpeg_exe()
FONT = lambda sz, bold=False: ImageFont.truetype('C:/Windows/Fonts/' + ('segoeuib.ttf' if bold else 'segoeui.ttf'), sz)

NAVY, NAVY2 = (11, 31, 58), (22, 52, 95)
ACCENT, MUTED, WHITE = (91, 140, 255), (165, 180, 205), (255, 255, 255)


def background():
    img = Image.new('RGB', (W, H), NAVY)
    top, bot = NAVY, (14, 38, 78)
    px = ImageDraw.Draw(img)
    for y in range(H):
        t = y / H
        px.line([(0, y), (W, y)], fill=tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)))
    return img


def rounded(img, r):
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, img.size[0], img.size[1]], r, fill=255)
    out = img.convert('RGBA'); out.putalpha(mask); return out


def place(canvas, path, x, y, height, label, radius=22):
    im = Image.open(os.path.join(SRC, path)).convert('RGB')
    w = int(im.size[0] * height / im.size[1])
    im = im.resize((w, height), Image.LANCZOS)
    shadow = Image.new('RGBA', (w + 80, height + 80), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([40, 52, w + 40, height + 52], radius, fill=(0, 0, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    canvas.paste(shadow, (x - 40, y - 40), shadow)
    canvas.paste(rounded(im, radius), (x, y), rounded(im, radius))
    d = ImageDraw.Draw(canvas)
    f = FONT(22, True)
    tw = d.textlength(label, font=f)
    d.rounded_rectangle([x, y - 46, x + tw + 36, y - 8], 19, fill=ACCENT)
    d.text((x + 18, y - 44), label, font=f, fill=WHITE)
    return w


def header(canvas, step, title, sub):
    d = ImageDraw.Draw(canvas)
    if step:
        d.ellipse([70, 50, 134, 114], fill=ACCENT)
        f = FONT(34, True); tw = d.textlength(str(step), font=f)
        d.text((102 - tw / 2, 58), str(step), font=f, fill=WHITE)
    d.text((156 if step else 80, 38), title, font=FONT(50, True), fill=WHITE)
    d.text((156 if step else 80, 100), sub, font=FONT(28), fill=MUTED)


def wrap(d, text, font, maxw):
    words, lines, cur = text.split(), [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if d.textlength(t, font=font) <= maxw: cur = t
        else: lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines


def bullets(canvas, x, y, w, items, title=None):
    d = ImageDraw.Draw(canvas)
    pad = 36
    f, ft = FONT(30), FONT(32, True)
    lines_all = [wrap(d, it, f, w - 2 * pad - 36) for it in items]
    h = pad * 2 + (60 if title else 0) + sum(len(l) * 42 + 18 for l in lines_all)
    d.rounded_rectangle([x, y, x + w, y + h], 26, fill=(24, 48, 92), outline=(52, 84, 140), width=2)
    cy = y + pad
    if title:
        d.text((x + pad, cy), title, font=ft, fill=WHITE); cy += 60
    for lines in lines_all:
        d.ellipse([x + pad, cy + 14, x + pad + 14, cy + 28], fill=ACCENT)
        for ln in lines:
            d.text((x + pad + 36, cy), ln, font=f, fill=(222, 231, 246)); cy += 42
        cy += 18


def save(name, canvas): canvas.convert('RGB').save(os.path.join(OUT, name + '.png')); return name


scenes = []  # (name, seconds)


def S(name, secs, canvas): save(name, canvas); scenes.append((name, secs))


# 0 title
c = background(); d = ImageDraw.Draw(c)
d.text((W / 2, 300), 'FamilyGuard', font=FONT(120, True), fill=WHITE, anchor='mm')
d.text((W / 2, 410), 'How the parent app and the child\'s phone work together', font=FONT(44), fill=MUTED, anchor='mm')
for i, (t, sub) in enumerate([('Parent app', 'sets limits, sees reports'), ('Server', 'carries signed commands'), ('Child phone', 'reports usage, applies rules')]):
    x = 250 + i * 520
    d.rounded_rectangle([x, 560, x + 440, 760], 30, fill=(24, 48, 92), outline=(52, 84, 140), width=2)
    d.text((x + 220, 625), t, font=FONT(44, True), fill=WHITE, anchor='mm')
    d.text((x + 220, 700), sub, font=FONT(26), fill=MUTED, anchor='mm')
    if i < 2: d.text((x + 480, 660), '\u2192', font=FONT(70, True), fill=ACCENT, anchor='mm')
d.text((W / 2, 900), 'Real screens from a local test run: a parent account, one child (Sara) and one paired Android phone', font=FONT(28), fill=MUTED, anchor='mm')
S('00_title', 6, c)

# 1 welcome
c = background(); header(c, 1, 'The parent creates an account', 'Everything the parent does happens in the FamilyGuard parent app (web or phone).')
w = place(c, 'p_welcome.jpg', 120, 220, 780, 'PARENT\'S APP')
bullets(c, 120 + w + 70, 260, W - (120 + w + 70) - 100, ['Clear usage reports and fair limits', 'The parent confirms they are the guardian when registering', 'Nothing is hidden from the child'], 'Welcome')
S('01_welcome', 8, c)

# 2 pairing consent
c = background(); header(c, 2, 'The parent asks to pair the child\'s phone', 'Devices \u2192 Pair a new device. The parent must confirm they are authorised and have told the child.')
w = place(c, 'p_pairdlg.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('02_pair_consent', 8, c)

# 3 code
c = background(); header(c, 3, 'FamilyGuard creates a one-time 6-digit code', 'It works once and expires after 10 minutes.')
place(c, 'p_code.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('03_code', 8, c)

# 4 child consent
c = background(); header(c, 4, 'On the child\'s phone: the child sees what is shared', 'The Android app opens on a plain-language notice before anything connects.')
pw = place(c, 'c_consent.png', 240, 215, 800, 'CHILD\'S PHONE')
bullets(c, 240 + pw + 90, 250, W - (240 + pw + 90) - 120, ['Shared: which apps are installed and how long each is used per day', 'Never collected: messages, calls, passwords, photos, what is on screen', 'The phone always shows a notification while FamilyGuard is active: there is no hidden mode'], 'What the child reads')
S('04_child_consent', 10, c)

# 5 child enters code (phone + parent code)
c = background(); header(c, 5, 'The child agrees and enters the code', 'The code ties the phone to Sara\'s profile in the parent\'s account.')
pw = place(c, 'c_code.png', 240, 215, 800, 'CHILD\'S PHONE')
bullets(c, 240 + pw + 90, 250, W - (240 + pw + 90) - 120, ['The child ticks \u201cI have read this and I agree\u201d', 'Types the 6-digit code the parent was shown', 'Taps Connect: the phone and Sara\'s profile are now linked'], 'On the phone')
S('05_enter_code', 9, c)

# 6 connected
c = background(); header(c, 6, 'The phone connects', 'It shows the child exactly what is set up and which protection level applies.')
pw = place(c, 'c_connected.png', 240, 215, 800, 'CHILD\'S PHONE')
bullets(c, 240 + pw + 90, 250, W - (240 + pw + 90) - 120, ['\u201cConnected as Sara\u2019s phone\u201d', 'Enforcement: basic. Blocked apps are covered by a screen; a determined child could get around it', 'Strong enforcement needs the phone set up in managed mode'], 'What the child sees')
S('06_connected', 9, c)

# 7 permissions
c = background(); header(c, 7, 'The child phone is given its permissions', 'Usage access (measure app time) and display over other apps (show the block screen) are now on.')
pw = place(c, 'c_perms.png', 240, 215, 800, 'CHILD\'S PHONE')
bullets(c, 240 + pw + 90, 250, W - (240 + pw + 90) - 120, ['Usage access \u2713 and Display over other apps \u2713', 'Removal protection (device admin) is switched on separately', '\u201cYour parent can see this (today)\u201d: the child sees the same usage numbers the parent sees'], 'Permissions')
S('07_permissions', 9, c)

# 8 devices
c = background(); header(c, 8, 'The parent sees the phone is connected', 'Active, last seen just now, battery level and how hard the app is to remove.')
place(c, 'p_devices.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('08_devices', 8, c)

# 9 home
c = background(); header(c, 9, 'Usage flows to the parent', 'Today\'s screen time, the week at a glance and a protection health check.')
place(c, 'p_home.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('09_home', 8, c)

# 10 reports
c = background(); header(c, 10, 'Reports show where the time went', 'Screen time by app and by category, with limit violations. Day, week and month views.')
place(c, 'p_reports.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('10_reports', 7, c)

# 11 alerts
c = background(); header(c, 11, 'The phone tells the parent when something is wrong', 'These alerts came from the phone: required permissions were off before they were granted.')
place(c, 'p_alerts.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('11_alerts', 8, c)

# 12 limits
c = background(); header(c, 12, 'The parent sets limits and bedtime', 'Daily screen time, category limits, bedtime, study time and entertainment hours.')
place(c, 'p_limits.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('12_limits', 7, c)

# 13 block
c = background(); header(c, 13, 'The parent blocks an app', 'Chrome shows \u201cWaiting for a device\u201d until the phone confirms. It never claims a block that has not happened.')
place(c, 'p_blocked.jpg', (W - 1040) // 2, 220, 780, 'PARENT\'S APP')
S('13_block', 9, c)

# 14 close
c = background(); d = ImageDraw.Draw(c)
d.text((W / 2, 250), 'Parent and child, in the open', font=FONT(80, True), fill=WHITE, anchor='mm')
rows = ['The parent sets limits and sees reports in the parent app', 'The child\'s phone reports usage and applies the rules', 'The child sees what is shared and what the parent can do', 'Basic enforcement can be bypassed; strong enforcement needs managed mode']
for i, t in enumerate(rows):
    y = 400 + i * 100
    d.ellipse([430, y + 12, 452, y + 34], fill=ACCENT)
    d.text((480, y), t, font=FONT(40), fill=(222, 231, 246))
d.text((W / 2, 920), 'Demo built from screenshots of a local test run. Not a live recording.', font=FONT(26), fill=MUTED, anchor='mm')
S('14_close', 7, c)

# ---- render ----
os.makedirs(os.path.join(HERE, 'clips'), exist_ok=True)
lst = []
for name, secs in scenes:
    clip = os.path.join(HERE, 'clips', name + '.mp4')
    subprocess.run([FF, '-y', '-loglevel', 'error', '-loop', '1', '-i', os.path.join(OUT, name + '.png'), '-t', str(secs),
                    '-vf', f'fade=t=in:st=0:d=0.5,fade=t=out:st={secs - 0.5}:d=0.5,format=yuv420p', '-r', '30',
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', clip], check=True)
    lst.append("file '" + clip.replace('\\', '/') + "'")
open(os.path.join(HERE, 'clips', 'list.txt'), 'w').write('\n'.join(lst))
final = os.path.join(HERE, 'familyguard-parent-child-demo.mp4')
subprocess.run([FF, '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', os.path.join(HERE, 'clips', 'list.txt'), '-c', 'copy', final], check=True)
print('total seconds', sum(s for _, s in scenes)); print(final)
