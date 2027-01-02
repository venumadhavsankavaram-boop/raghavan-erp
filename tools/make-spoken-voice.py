#!/usr/bin/env python3
"""Records the Spoken English lessons in one clear voice, once. The ERP then only plays the recordings: no internet voice
service, no cost per listen, and the same voice on every phone.

    python tools/make-spoken-voice.py MODELS [--shard 0/1]   make the recordings that are still missing (kept in tools/.voice-cache)
    python tools/make-spoken-voice.py --pack                 put them into addons/spoken-english-voice/ (only what the lessons use now)

Run it again after lessons change: only new sentences are recorded.
Needs Python 3.12, ffmpeg, node, and:  pip install kokoro-onnx "misaki[en]" soundfile  + the spaCy model en_core_web_sm.
MODELS = a folder with kokoro-v1.0.onnx and voices-v1.0.bin (github.com/thewh1teagle/kokoro-onnx, release model-files-v1.0).
The voice is Kokoro-82M (Apache 2.0 licence), British English, which is the English of Indian school books.
"""
import hashlib, json, os, re, subprocess, sys
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CACHE = os.path.join(ROOT, 'tools', '.voice-cache')
OUT = os.path.join(ROOT, 'addons', 'spoken-english-voice')
# Chosen by test (Jan 2027): 12 voices read the same sentences and words, and a speech recogniser wrote down what it heard. These were the
# clearest. The two British women's voices add a small breath after words ("book-uh"), which is bad for learners, so they are not used.
# Every voice is given British pronunciation (class, can't, water) by the sounds we write for it.
VOICES = {'n': 'af_heart', 'f2': 'af_bella', 'm1': 'bm_fable', 'm2': 'am_michael'}
CARRIER = 'ðə wˈɜːd ɪz: '   # a word on its own comes out clearer when it is said in a sentence; the sentence is then cut away
PACK_MB = 8
# words whose sound changes with the stress: {1} noun, {2} verb
STRESS = {
    'record': ('ɹˈɛkɔːd', 'ɹɪkˈɔːd'), 'present': ('pɹˈɛzᵊnt', 'pɹɪzˈɛnt'), 'conduct': ('kˈɒndʌkt', 'kəndˈʌkt'),
    'object': ('ˈɒbʤɛkt', 'əbʤˈɛkt'), 'objected': ('ˈɒbʤɛktɪd', 'əbʤˈɛktɪd'), 'project': ('pɹˈɒʤɛkt', 'pɹəʤˈɛkt'),
    'permit': ('pˈɜːmɪt', 'pəmˈɪt'), 'export': ('ˈɛkspɔːt', 'ɪkspˈɔːt'), 'exports': ('ˈɛkspɔːts', 'ɪkspˈɔːts'),
    'import': ('ˈɪmpɔːt', 'ɪmpˈɔːt'), 'increase': ('ˈɪnkɹiːs', 'ɪnkɹˈiːs'), 'progress': ('pɹˈQɡɹɛs', 'pɹəɡɹˈɛs'),
    'produce': ('pɹˈɒdjuːs', 'pɹədjˈuːs'), 'contract': ('kˈɒntɹakt', 'kəntɹˈakt'),
}
# Indian names, places and foods as they are said here (the English rules get these wrong)
SAY = {
    'Ajay': 'ˈʌʤA', 'Akhil': 'ˈʌkɪl', 'Anil': 'ˈʌnɪl', 'Anjali': 'ˈʌnʤəli', 'Anu': 'ˈʌnuː', 'Appa': 'ˈʌpə', 'Amma': 'ˈʌmə', 'Arif': 'ˈɑːɹɪf', 'Arjun': 'ˈɑːʤʊn', 'Arun': 'ˈʌɹʊn',
    'Asha': 'ˈɑːʃə', 'Amaravati': 'ˌʌməɹˈɑːvəti', 'Anantapur': 'ənˈʌntəpˌʊə', 'Andhra': 'ˈɑːndɹə', 'Afreen': 'ˈafɹiːn', 'Anand': 'ˈɑːnənd', 'Anitha': 'ənˈiːtə', 'Bhavani': 'bəvˈɑːni', 'Bhavya': 'bˈʌvjə', 'Bhanu': 'bˈɑːnuː',
    'Charan': 'ʧˈʌɹən', 'Chennai': 'ʧˈɛnI', 'Chilakaluripet': 'ʧˌɪləkəlˈʊəɹɪpˌAt', 'Deepak': 'dˈiːpək', 'Divya': 'dˈɪvjə', 'Diwali': 'dɪwˈɑːli', 'Eluru': 'ɛlˈuːɹuː', 'Farhan': 'fˈɑːhɑːn', 'Farida': 'fəɹˈiːdə', 'Ganesh': 'ɡənˈAʃ',
    'Geetha': 'ɡˈiːtə', 'Gowtham': 'ɡˈWtəm', 'Guntur': 'ɡˈʊntuːə', 'Hampi': 'hˈʌmpi', 'Harika': 'hˈʌɹɪkə', 'Hari': 'hˈʌɹi', 'Hema': 'hˈAmə', 'Imran': 'ˈɪmɹɑːn', 'Jaya': 'ʤˈʌjə', 'Jayanti': 'ʤəjˈʌnti', 'Kakinada': 'kˌɑːkɪnˈɑːdə', 'Kalam': 'kəlˈɑːm',
    'Kavya': 'kˈɑːvjə', 'Keerthi': 'kˈiːəti', 'Kiran': 'kˈɪɹən', 'Kondapalli': 'kˌɒndəpˈʌli', 'Kondapur': 'kˈɒndəpˌʊə', 'Kovur': 'kˈQvʊə', 'Kumar': 'kʊmˈɑː', 'Kumari': 'kʊmˈɑːɹi', 'Kurnool': 'kəːnˈuːl', 'Lakshmi': 'lˈʌkʃmi', 'Lalitha': 'lˈʌlɪtə',
    'Latha': 'lˈʌtə', 'Lavanya': 'ləvˈɑːnjə', 'Madhavi': 'mˈɑːdəvi', 'Mahesh': 'məhˈAʃ', 'Mangalagiri': 'mˌʌŋɡələɡˈɪɹi', 'Manoj': 'mənˈQʤ', 'Meena': 'mˈiːnə', 'Mohan': 'mˈQhən', 'Mubarak': 'mʊbˈɑːɹək', 'Nagarjuna': 'nˌɑːɡˈɑːʤʊnə', 'Nalgonda': 'nˌʌlɡˈɒndə',
    'Narayana': 'nɑːɹˈɑːjənə', 'Naveen': 'nəvˈiːn', 'Neha': 'nˈAhɑː', 'Nellore': 'nɛlˈɔː', 'Nikhil': 'nˈɪkɪl', 'Ongole': 'ˈɒŋɡQl', 'Pavan': 'pˈʌvən', 'Pedapadu': 'pˌɛdəpˈɑːduː', 'Peddapuram': 'pˌɛdˈɑːpʊɹəm', 'Pradesh': 'pɹədˈAʃ', 'Pranav': 'pɹˈʌnəv', 'Priya': 'pɹˈiːjə',
    'Raghavan': 'ɹˈɑːɡəvən', 'Rahul': 'ɹˈɑːhʊl', 'Rajahmundry': 'ɹˌɑːʤəmˈʌndɹi', 'Rajesh': 'ɹɑːʤˈAʃ', 'Ramapuram': 'ɹˌɑːmˈɑːpʊɹəm', 'Ramesh': 'ɹəmˈAʃ', 'Rameswaram': 'ɹɑːmˈAʃwəɹəm', 'Ravi': 'ɹˈʌvi', 'Rekha': 'ɹˈAkə', 'Salma': 'sˈʌlmə', 'Sameer': 'səmˈɪə', 'Sandeep': 'sʌndˈiːp',
    'Sanjay': 'sˈʌnʤA', 'Sankranti': 'sˌʌŋkɹˈɑːnti', 'Sharma': 'ʃˈɑːmə', 'Siri': 'sˈɪɹi', 'Sneha': 'snˈAhɑː', 'Sonu': 'sˈQnuː', 'Sravan': 'ʃɹˈʌvən', 'Srisailam': 'ʃɹiːsˈIləm', 'Sujatha': 'sʊʤˈɑːtə', 'Sunil': 'sˈʊnɪl', 'Sunitha': 'sʊnˈiːtə', 'Suresh': 'sʊɹˈAʃ', 'Sushma': 'sˈʊʃmə',
    'Swapna': 'swˈʌpnə', 'Swathi': 'swˈɑːti', 'Sita': 'sˈiːtə', 'Teja': 'tˈAʤə', 'Telugu': 'tˈɛlʊɡuː', 'Tenali': 'tɛnˈɑːli', 'Thatha': 'tˈɑːtə', 'Tirupati': 'tˌɪɹʊpˈʌti', 'Ugadi': 'ʊɡˈɑːdi', 'Uma': 'ˈʊmɑː', 'Upma': 'ˈʊpmə', 'Usha': 'ˈʊʃə', 'Vamsi': 'vˈʌmsi', 'Varun': 'vˈʌɹʊn', 'Vasu': 'vˈɑːsuː',
    'Vidya': 'vˈɪdjə', 'Vijay': 'vˈɪʤA', 'Vijayawada': 'vˌɪʤəjəwˈɑːdə', 'Vinay': 'vˈɪnA', 'Vinod': 'vɪnˈQd', 'bajji': 'bˈʌʤi', 'chapati': 'ʧəpˈɑːti', 'korra': 'kˈɒɹə', 'kurma': 'kˈʊəmə', 'pachadi': 'pˈʌʧədi', 'panipuri': 'pˌɑːniːpˈʊəɹi', 'payasam': 'pˈɑːjəsəm', 'pulihora': 'pˌʊlɪhˈQɹə', 'roti': 'ɹˈQti', 'sankati': 'sˈʌŋkəti', 'sarees': 'sˈɑːɹiz',
    'ZP': 'zˌɛdpˈiː', 'Ms': 'mˈɪz', 'aunty': 'ˈɑːnti', 'dunno': 'dənˈQ', 'busier': 'bˈɪzɪə',
}
READ_PAST = re.compile(r"homework and read|You read(?= that with)|\b(?:have|has|had) read|I read(?= with them)")
SAY = {k.lower(): v for k, v in SAY.items()}


def listed():
    out = subprocess.run(['node', os.path.join(ROOT, 'tools', 'list-spoken-voice.mjs')], capture_output=True, text=True, check=True).stdout
    return [json.loads(x) for x in out.splitlines()]


def markup(text):
    """The list's text -> misaki text, with the sounds we want to fix written in."""
    alone = {'close': 'klˈQz', 'use': 'jˈuːz', 'separate': 'sˈɛpəɹət'}.get(text.lower())
    if alone: return '[%s](/%s/)' % (text, alone)
    text = re.sub(r'\b(close)(?=\s+(?:the|your|every|it)\b)', r'[\1](/klˈQz/)', text, flags=re.I)
    # "read" is the present (reed) in the lessons, except in these sentences about the past (red)
    text = re.sub(READ_PAST, lambda m: m.group(0)[:-4] + '[read](/ɹˈɛd/)', text)
    text = re.sub(r'(?<!\[)\b(read)\b', r'[\1](/ɹˈiːd/)', text, flags=re.I)
    def one(m):
        w, mark = m.group(2), m.group(3); low = w.lower(); tail = ''
        if mark in ('{1}', '{2}') and low in STRESS: return '[%s](/%s/)' % (w, STRESS[low][int(mark[1]) - 1])
        if low.endswith("'s") and low[:-2] in SAY: low = low[:-2]; tail = 's' if SAY[low][-1] in 'ptkfθ' else 'ɪz' if SAY[low][-1] in 'szʃʤʧ' else 'z'
        if low in SAY: return '[%s](/%s/)' % (w, SAY[low] + tail)
        return '[%s](+2)' % w if mark == '{!}' else w
    return re.sub(r"(\[[^\]]*\]\(/[^/]*/\))|([A-Za-z][A-Za-z']*)(\{[12!]\})?", lambda m: m.group(1) or one(m), text)


def after_carrier(a, sr):
    """The sound after "The word is:", found by the first pause."""
    import numpy as np
    w = sr // 100; e = np.array([np.sqrt((a[i:i + w] ** 2).mean()) for i in range(0, len(a) - w, w)]); quiet = e < 0.006; run = 0
    for i in range(35, len(e)):
        if quiet[i]: run += 1; continue
        if run >= 6: return a[max(0, i - 3) * w:]
        run = 0
    return None


def record(models, shard):
    import numpy as np, soundfile as sf, onnxruntime as rt
    from kokoro_onnx import Kokoro
    from misaki import en, espeak
    k, n = map(int, shard.split('/'))
    o = rt.SessionOptions(); o.intra_op_num_threads = max(1, (os.cpu_count() or 1) // n)
    tts = Kokoro.from_session(rt.InferenceSession(os.path.join(models, 'kokoro-v1.0.onnx'), o, providers=['CPUExecutionProvider']), os.path.join(models, 'voices-v1.0.bin'))
    g2p = en.G2P(trf=False, british=True, fallback=espeak.EspeakFallback(british=True))
    os.makedirs(CACHE, exist_ok=True)
    todo = [x for x in listed() if not os.path.exists(os.path.join(CACHE, x['key'] + '.mp3'))][k::n]
    print(len(todo), 'to record', flush=True)
    for i, x in enumerate(todo):
        text = x['text'] if re.search(r'[.!?]$', x['text']) else x['text'] + '.'
        short = len(text.split()) <= 2
        ph = g2p(markup(text))[0].replace('❓', '')
        say = lambda p, **kw: np.asarray(tts.create(p, voice=VOICES[x['voice']], speed=speed, is_phonemes=True, **kw)[0], dtype=np.float32).reshape(-1)
        sr = 24000; a = None; speed = 0.85 if short else 0.92
        if ' ' not in text and len(ph) > 1: a = after_carrier(say(CARRIER + ph, trim=False), sr)
        if a is None:
            a = say(ph); pace = len(a) / sr / (len(text) / 14 + 0.45)          # short questions come out too fast for learners: say those again, slower
            if not short and pace < 0.75: speed = max(0.7, speed * pace / 0.8); a = say(ph)
        loudest = np.abs(a).max(); on = np.nonzero(np.abs(a) > 0.01 * loudest)[0]; a = a[max(0, on[0] - 480):on[-1] + 1200]
        loud = np.sqrt(np.mean(a[np.abs(a) > 0.01] ** 2)) if (np.abs(a) > 0.01).any() else 1
        a = a * min(0.11 / loud, 0.95 / max(1e-6, np.abs(a).max()))                       # every clip equally loud
        a = np.concatenate([np.zeros(int(sr * 0.12), np.float32), a, np.zeros(int(sr * 0.15), np.float32)])   # so a phone does not cut the first sound
        tmp = os.path.join(CACHE, x['key'] + '.part')
        sf.write(tmp + '.wav', a, sr)
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', tmp + '.wav', '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '32k', '-map_metadata', '-1', '-f', 'mp3', tmp], check=True)
        os.remove(tmp + '.wav'); os.replace(tmp, os.path.join(CACHE, x['key'] + '.mp3'))
        if i % 100 == 0: print(i, flush=True)


def unpack():
    """Recordings already in the ERP go back into the cache, so they are not made again."""
    f = os.path.join(OUT, 'index.json')
    if not os.path.exists(f): return
    os.makedirs(CACHE, exist_ok=True); ix = json.load(open(f)); data = {}
    for key, (p, at, size) in ix['sounds'].items():
        to = os.path.join(CACHE, key + '.mp3')
        if os.path.exists(to): continue
        if p not in data: data[p] = open(os.path.join(OUT, ix['packs'][p]), 'rb').read()
        with open(to, 'wb') as h: h.write(data[p][at:at + size])


def pack():
    os.makedirs(OUT, exist_ok=True); packs, sounds, buf, missing = [], {}, bytearray(), []
    for f in os.listdir(OUT):
        if re.match(r'voice-\d+\.pack$', f): os.remove(os.path.join(OUT, f))
    def flush():
        nonlocal buf
        if buf: open(os.path.join(OUT, packs[-1]), 'wb').write(buf); buf = bytearray()
    whole = hashlib.sha1()
    for x in listed():
        p = os.path.join(CACHE, x['key'] + '.mp3')
        if not os.path.exists(p): missing.append(x['text']); continue
        b = open(p, 'rb').read()
        if not packs or len(buf) + len(b) > PACK_MB * 1e6: flush(); packs.append('voice-%d.pack' % (len(packs) + 1))
        sounds[x['key']] = [len(packs) - 1, len(buf), len(b)]; buf += b; whole.update(b)
    flush()
    json.dump({'version': whole.hexdigest()[:10], 'voice': 'Kokoro-82M (Apache 2.0), British English', 'packs': packs, 'sounds': sounds}, open(os.path.join(OUT, 'index.json'), 'w'), separators=(',', ':'))
    print(len(sounds), 'sounds in', len(packs), 'packs;', len(missing), 'missing', missing[:5])


if __name__ == '__main__':
    unpack()
    if '--pack' in sys.argv: pack()
    else: record(sys.argv[1], sys.argv[sys.argv.index('--shard') + 1] if '--shard' in sys.argv else '0/1')
