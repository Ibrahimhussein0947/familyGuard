"""Reads a video or recording for the server.

  transcribe.py speech FILE LANGUAGE MODEL   one JSON line {"start", "end", "text"} for each stretch of speech
  transcribe.py frames FILE FOLDER SECOND... saves the picture at each of those seconds as FOLDER/0.jpg, 1.jpg ...

Needs `pip install faster-whisper "av<17" pillow` (newer av releases break it). The speech model is
downloaded the first time unless MODEL is a folder. Nothing is sent anywhere.
"""
import json
import os
import sys


def speech(path: str, language: str, name: str) -> None:
    from faster_whisper import WhisperModel

    model = WhisperModel(name, device="cpu", compute_type="int8")
    # silence is skipped, so that the model does not invent words for it
    segments, _ = model.transcribe(path, language=language, vad_filter=True, condition_on_previous_text=False)
    for segment in segments:
        print(json.dumps({"start": segment.start, "end": segment.end, "text": segment.text.strip()}, ensure_ascii=False), flush=True)


def frames(path: str, folder: str, seconds: list) -> None:
    import av

    with av.open(path) as container:
        if not container.streams.video:
            return
        stream = container.streams.video[0]
        for number, second in enumerate(seconds):
            container.seek(int(float(second) / stream.time_base), stream=stream)
            for frame in container.decode(stream):
                if frame.time is not None and frame.time >= float(second):
                    image = frame.to_image()
                    image.thumbnail((1280, 1280))
                    image.save(os.path.join(folder, f"{number}.jpg"), quality=80)
                    break


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1] == "speech":
        speech(*sys.argv[2:5])
    else:
        frames(sys.argv[2], sys.argv[3], sys.argv[4:])
