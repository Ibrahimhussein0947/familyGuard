# Camera bridge

Home security cameras are a family's own hardware (RTSP/ONVIF IP cameras, a baby monitor, an old phone
running an IP-camera app). FamilyGuard's server never holds a camera's stream address or login - a small
program ("the bridge") runs on the family's own network, next to the camera, and only ever sends the server
a JPEG snapshot, authenticated with that camera's own credential. This is unrelated to a child's phone.

## Setting it up

1. In the parent app, go to **Cameras > Add a camera** and give it a name and location. The app shows a
   **setup key** once - a long random token. Copy it; it will not be shown again (a parent can issue a new
   one from the camera's card if it is lost).
2. Run the bridge below on any always-on computer on the same network as the camera (a Raspberry Pi, an old
   laptop, a NAS). It needs the camera's own stream URL and the setup key.
3. The camera's card in the parent app shows **Online** once the bridge's first heartbeat arrives.

## API the bridge speaks

All requests are plain HTTPS to the FamilyGuard server (`FAMILYGUARD_API`, e.g. `https://api.example.com/v1`).

- `POST /camera/auth/refresh` `{ "refreshToken": "<setup key, then the previous refreshToken>" }` once at
  startup and again whenever `accessToken` expires. Returns `{ accessToken, refreshToken, expiresIn }`. Each
  `refreshToken` works once; keep the new one for the next refresh, every time. Using an old one is treated
  as the key being stolen and revokes the whole chain - re-pair from the app if that happens.
- `POST /camera/heartbeat` with `Authorization: Bearer <accessToken>` whenever the bridge checks in.
- `POST /camera/snapshot` with `Authorization: Bearer <accessToken>`, multipart form field `image` (JPEG or
  PNG, under 3 MB). Send one only when something is worth a look - a cheap local motion check is enough - not
  a frame on a timer; the server classifies it with AI (if configured) and alerts the family on a detected
  person, at most once every 10 minutes.

## Reference bridge (Python + OpenCV)

```python
#!/usr/bin/env python3
"""Minimal FamilyGuard camera bridge: watches an RTSP stream, sends a snapshot on motion."""
import io
import time

import cv2
import requests

API = "https://api.example.com/v1"          # FamilyGuard server
STREAM_URL = "rtsp://user:pass@192.168.1.50:554/stream1"  # stays on this machine, never sent to the server
REFRESH_TOKEN_FILE = "refresh_token.txt"     # starts with the setup key shown once in the app

access_token = None


def load_refresh_token():
    with open(REFRESH_TOKEN_FILE) as f:
        return f.read().strip()


def save_refresh_token(token):
    with open(REFRESH_TOKEN_FILE, "w") as f:
        f.write(token)


def refresh():
    global access_token
    r = requests.post(f"{API}/camera/auth/refresh", json={"refreshToken": load_refresh_token()}, timeout=10)
    r.raise_for_status()
    body = r.json()
    access_token = body["accessToken"]
    save_refresh_token(body["refreshToken"])  # the old one stops working the moment this call succeeds


def send_snapshot(jpeg_bytes):
    requests.post(
        f"{API}/camera/snapshot",
        headers={"Authorization": f"Bearer {access_token}"},
        files={"image": ("snapshot.jpg", io.BytesIO(jpeg_bytes), "image/jpeg")},
        timeout=15,
    )


def main():
    refresh()
    cap = cv2.VideoCapture(STREAM_URL)
    last_heartbeat = last_refresh = 0
    prev_gray = None
    while True:
        ok, frame = cap.read()
        if not ok:
            time.sleep(2)
            cap = cv2.VideoCapture(STREAM_URL)
            continue

        now = time.time()
        if now - last_heartbeat > 60:
            requests.post(f"{API}/camera/heartbeat", headers={"Authorization": f"Bearer {access_token}"}, timeout=10)
            last_heartbeat = now
        if now - last_refresh > 2700:  # access tokens last an hour; refresh with margin
            refresh()
            last_refresh = now

        gray = cv2.cvtColor(cv2.resize(frame, (320, 240)), cv2.COLOR_BGR2GRAY)
        gray = cv2.GaussianBlur(gray, (21, 21), 0)
        if prev_gray is not None:
            diff = cv2.absdiff(prev_gray, gray)
            moved = (diff > 25).sum() > 400  # a crude threshold; tune per camera
            if moved:
                ok, buf = cv2.imencode(".jpg", frame)
                if ok:
                    send_snapshot(buf.tobytes())
                time.sleep(10)  # avoid flooding while someone lingers in frame
        prev_gray = gray
        time.sleep(1)


if __name__ == "__main__":
    main()
```

Run it with `pip install opencv-python requests`, put the setup key in `refresh_token.txt`, and keep it
running (a systemd service or a Task Scheduler entry). The motion check above is intentionally simple -
any detector that decides when a frame is worth sending works, including the camera's own motion alarm if
it can call a webhook or write a file the bridge watches.
