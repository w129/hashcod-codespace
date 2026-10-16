#!/usr/bin/env python3
"""Admin voice gate: Whisper (what was said) + ECAPA-TDNN speaker embedding (who said it).

Whisper (https://github.com/openai/whisper, MIT) only transcribes. It cannot tell speakers apart, so
identity comes from a SpeechBrain ECAPA-TDNN embedding (Apache-2.0) compared with the enrolled voiceprint.

Commands (audio must be a 16 kHz mono WAV, already converted and length-capped by PHP):
  enroll <wav> [<wav> ...]           -> {"ok":true,"voiceprint":"<base64 float32[192]>"}
  check  <wav>   (JSON on stdin: {"voiceprint": "...", "phrase": "..."})
                                     -> {"ok":true,"speaker":0.71,"speakerOk":true,"phraseOk":true,"transcript":"..."}

Models are cached under HASHCOD_VOICE_MODELS (default data_storage/voice-models). Nothing here talks to the network
except the first model download.
"""
import base64
import difflib
import json
import os
import re
import struct
import sys
import unicodedata

MODELS = os.environ.get('HASHCOD_VOICE_MODELS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data_storage', 'voice-models')
WHISPER_MODEL = os.environ.get('HASHCOD_VOICE_WHISPER_MODEL', 'base')
THRESHOLD = float(os.environ.get('HASHCOD_VOICE_THRESHOLD', '0.45'))
DIM = 192
MAX_SECONDS = 12


def fail(message, code=1):
    print(json.dumps({'ok': False, 'error': message}))
    sys.exit(code)


def load_wav(path):
    import soundfile as sf
    import torch
    data, rate = sf.read(path, dtype='float32', always_2d=False)
    if rate != 16000:
        fail('audio must be 16 kHz')
    if getattr(data, 'ndim', 1) != 1:
        data = data.mean(axis=1)
    if len(data) < 16000 * 1.0 or len(data) > 16000 * MAX_SECONDS:
        fail('audio length not allowed')
    return torch.from_numpy(data).unsqueeze(0), data


def embedder():
    import torch
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    from speechbrain.inference.speaker import EncoderClassifier
    src = os.path.join(MODELS, 'ecapa')
    return EncoderClassifier.from_hparams(source='speechbrain/spkrec-ecapa-voxceleb', savedir=src, run_opts={'device': 'cpu'})


def embed(model, tensor):
    import torch
    with torch.no_grad():
        vec = model.encode_batch(tensor).squeeze().cpu()
    vec = vec / vec.norm()
    return vec


def pack(vec):
    return base64.b64encode(struct.pack('<%df' % DIM, *vec.tolist())).decode()


def unpack(text):
    import torch
    raw = base64.b64decode(text, validate=True)
    if len(raw) != DIM * 4:
        fail('invalid voiceprint')
    vec = torch.tensor(struct.unpack('<%df' % DIM, raw))
    return vec / vec.norm()


def normalize(text):
    text = unicodedata.normalize('NFD', text.lower())
    text = ''.join(c for c in text if unicodedata.category(c) != 'Mn')
    return re.findall(r'[a-z0-9]+', text)


def phrase_matches(expected, heard):
    """Every challenge word must be heard, in order, with small spelling slack (Whisper may mis-spell a rare word)."""
    want, got, at = normalize(expected), normalize(heard), 0
    if not want:
        return False
    for word in want:
        hit = None
        for i in range(at, len(got)):
            if difflib.SequenceMatcher(None, word, got[i]).ratio() >= 0.75:
                hit = i
                break
        if hit is None:
            return False
        at = hit + 1
    return True


def main():
    if len(sys.argv) < 3:
        fail('usage')
    command, paths = sys.argv[1], sys.argv[2:]
    if command == 'enroll':
        model = embedder()
        vectors = [embed(model, load_wav(p)[0]) for p in paths]
        mean = sum(vectors) / len(vectors)
        print(json.dumps({'ok': True, 'voiceprint': pack(mean / mean.norm())}))
        return
    if command == 'check':
        payload = json.loads(sys.stdin.read() or '{}')
        phrase, template = str(payload.get('phrase', '')), unpack(str(payload.get('voiceprint', '')))
        tensor, samples = load_wav(paths[0])
        score = float((embed(embedder(), tensor) * template).sum())
        import whisper
        asr = whisper.load_model(WHISPER_MODEL, download_root=os.path.join(MODELS, 'whisper'), device='cpu')
        text = asr.transcribe(samples, language='es', fp16=False, temperature=0.0, condition_on_previous_text=False)['text']
        print(json.dumps({'ok': True, 'speaker': round(score, 4), 'speakerOk': score >= THRESHOLD,
                          'phraseOk': phrase_matches(phrase, text), 'transcript': text.strip()[:200]}))
        return
    fail('unknown command')


if __name__ == '__main__':
    main()
