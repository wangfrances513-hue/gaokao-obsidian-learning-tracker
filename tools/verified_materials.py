"""Read-only checks for a manually reviewed A4 selection. No catalog or vault discovery."""

from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unicodedata


def _require(condition):
    if not condition:
        raise ValueError("Check the selected position and its independent material")


# Pass data on stdin. Use the reader's comparisons without loading Obsidian or
# publishing the source path, book title, teaching fields or evidence.
_CHECK = """
import { readFileSync } from 'node:fs';
import { discloses, unsafePractice } from './src/gaokao/practice-material.ts';
import { taskRequirements } from './src/gaokao/listening.ts';
import { GAOKAO_SUBJECTS } from './src/gaokao/schema.ts';
const { subject, names, labels, prompt, visual, recording, diagnose } = JSON.parse(readFileSync(0, 'utf8'));
const { instructions, playback } = taskRequirements(prompt);
if (diagnose) process.stdout.write(JSON.stringify(playback));
else if ((playback && !recording) || !GAOKAO_SUBJECTS.includes(subject) ||
    names.some(name => discloses(name) || (GAOKAO_SUBJECTS.includes(name) && name !== subject)) ||
    labels.some(label => discloses(label) || unsafePractice(label, 'A4', visual)) ||
    discloses(prompt) || unsafePractice(prompt, 'A4', visual)) process.exitCode = 3;
else process.stdout.write(instructions);
"""


def _pdf_visual(path, page):
    """Validate a page and check whether it paints anything on a white background."""
    import ctypes as c
    cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    def call(fn, result, *types):
        fn.restype, fn.argtypes = result, types
        return fn
    ptr = c.c_void_p
    provider = call(cg.CGDataProviderCreateWithFilename, ptr, c.c_char_p)(os.fsencode(path))
    _require(provider)
    try:
        doc = call(cg.CGPDFDocumentCreateWithProvider, ptr, ptr)(provider)
        _require(doc)
        try:
            _require(call(cg.CGPDFDocumentIsUnlocked, c.c_bool, ptr)(doc)
                     and 0 < page <= call(cg.CGPDFDocumentGetNumberOfPages, c.c_size_t, ptr)(doc))
            selected = call(cg.CGPDFDocumentGetPage, ptr, ptr, c.c_size_t)(doc, page)
            _require(selected)
            # An empty page may be referenced by number, but cannot supply
            # a missing diagram. Do not persist a rendered copy of the page.
            class Rect(c.Structure):
                _fields_ = [(k, c.c_double) for k in ("x", "y", "w", "h")]
            class Transform(c.Structure):
                _fields_ = [(k, c.c_double) for k in ("a", "b", "c", "d", "tx", "ty")]
            size = 512
            pixels = c.create_string_buffer(b"\xff" * size ** 2, size ** 2)
            gray = call(cg.CGColorSpaceCreateDeviceGray, ptr)()
            _require(gray)
            try:
                ctx = call(cg.CGBitmapContextCreate, ptr, ptr, c.c_size_t, c.c_size_t, c.c_size_t,
                           c.c_size_t, ptr, c.c_uint)(pixels, size, size, 8, size, gray, 0)
                _require(ctx)
                try:
                    fit = call(cg.CGPDFPageGetDrawingTransform, Transform, ptr, c.c_int, Rect,
                               c.c_int, c.c_bool)(selected, 1, Rect(0, 0, size, size), 0, True)
                    call(cg.CGContextConcatCTM, None, ptr, Transform)(ctx, fit)
                    call(cg.CGContextDrawPDFPage, None, ptr, ptr)(ctx, selected)
                    return pixels.raw.count(b"\xff") != size ** 2
                finally:
                    call(cg.CGContextRelease, None, ptr)(ctx)
            finally:
                call(cg.CGColorSpaceRelease, None, ptr)(gray)
        finally:
            call(cg.CGPDFDocumentRelease, None, ptr)(doc)
    finally:
        call(cg.CGDataProviderRelease, None, ptr)(provider)


def _complete_wave(path):
    # Core Audio tolerates truncated samples. Check declared RIFF and chunk
    # extents first, independent of the decoded duration or requested segment.
    with path.open("rb") as source:
        header = source.read(12)
        end = 8 + int.from_bytes(header[4:8], "little")
        if header[:4] != b"RIFF" or header[8:] != b"WAVE" or end > path.stat().st_size:
            return False
        data = False
        while source.tell() < end:
            chunk = source.read(8)
            size = int.from_bytes(chunk[4:], "little")
            if len(chunk) != 8 or source.tell() + size > end:
                return False
            if chunk[:4] == b"data" and size:
                data = True
            source.seek(size + (size % 2), 1)
        return data


_AUDIO = (".mp3", ".wav", ".m4a", ".aac", ".aif", ".aiff")


def _has_signal(stream, listening):
    """Require variation in one channel inside the reviewed interval only.

    The decoder produces signed 16-bit PCM. Ignore the one-bit noise floor
    of converted silence. Audibility and meaning still need human review.
    """
    from array import array
    from math import ceil
    rate, channels = stream.getframerate(), stream.getnchannels()
    frames = stream.getnframes()
    if not listening or not 0 <= listening["start"] < listening["end"] <= frames / rate:
        return False
    first, stop = ceil(listening["start"] * rate), int(listening["end"] * rate)
    stream.setpos(frames - 1)
    if len(stream.readframes(1)) != channels * 2 or first >= stop:
        return False
    stream.setpos(first)
    low, high = [32767] * channels, [-32768] * channels
    while first < stop:
        count = min(4096, stop - first)
        block = array("h", stream.readframes(count))
        if len(block) != channels * count:
            return False
        for i in range(channels):
            samples = block[i::channels]
            low[i] = min(low[i], min(samples))
            high[i] = max(high[i], max(samples))
        first += count
    return any(hi - lo > 2 for lo, hi in zip(low, high))


def _decoded_medium(path, listening):
    """Require a local decode. Neither a successful decode nor a stat proves relevance."""
    import wave
    suffix = path.suffix.lower()
    with tempfile.TemporaryDirectory() as tmp:
        try:
            if suffix in _AUDIO:
                if suffix == ".wav" and not _complete_wave(path):
                    raise ValueError("Incomplete recording")
                out = Path(tmp) / "decoded.wav"
                source = path
                if suffix == ".mp3":
                    with path.open("rb") as stream:
                        header = stream.read(32)
                    if header[4:8] == b"ftyp" and b"M4A " in header[8:]:
                        # Core Audio selects the file reader from its extension.
                        # Decode a temporary typed view of the very same bytes.
                        import shutil
                        source = Path(tmp) / "track.m4a"
                        shutil.copyfile(path, source)
                subprocess.run(["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16", source, out],
                               capture_output=True, check=True, timeout=30)
                with wave.open(str(out), "rb") as stream:
                    if _has_signal(stream, listening):
                        return "audio"
            else:
                with path.open("rb") as f:
                    header = f.read(16)
                    f.seek(-12, 2)
                    tail = f.read()
                matches = {
                    ".png": header.startswith(b"\x89PNG\r\n\x1a\n") and tail[4:8] == b"IEND",
                    ".jpg": header.startswith(b"\xff\xd8\xff") and tail.endswith(b"\xff\xd9"),
                    ".gif": header.startswith((b"GIF87a", b"GIF89a")) and tail.endswith(b";"),
                    ".webp": header.startswith(b"RIFF") and header[8:12] == b"WEBP",
                }
                if matches.get(".jpg" if suffix == ".jpeg" else suffix):
                    out = Path(tmp) / "decoded.png"
                    # Decode into a disposable square. A long-edge cap can round the short side to zero.
                    subprocess.run(["/usr/bin/sips", "-z", "4", "4", "-s", "format", "png", path, "--out", out],
                                   capture_output=True, check=True, timeout=15)
                    if out.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"):
                        return "image"
        except (subprocess.SubprocessError, EOFError, wave.Error):
            pass
    raise ValueError("Unreadable attachment")


def _file(root, name, expected, *, original=False):
    """An exceptional origin is never an eligible attachment name."""
    _require(isinstance(name, str) and all(p not in ("", ".", "..") for p in name.split("/")))
    normalized = unicodedata.normalize("NFKC", name)
    if original:
        _require(name.count("｜") == 1 and "|" not in name)
        normalized = unicodedata.normalize("NFKC", name.replace("｜", "-"))
    _require(not re.search(r"[:<>|#%`?\\\[\]]", normalized))
    _require(not any(unicodedata.category(ch) in ("Cf", "Cc") for ch in normalized))
    _require(not any(part in ("", ".", "..") for part in normalized.split("/")))
    _require(normalized.count("/") == name.count("/"))
    path = root / name
    _require(path.resolve() == path and path.is_file() and path.stat().st_size)
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    _require(digest.hexdigest() == expected)
    if re.fullmatch("[0-9a-fA-F]{64}", path.stem):
        _require(path.stem.lower() == digest.hexdigest())
    return path


# Parse an entire list or range before testing a reference. A link to a
# single page may only describe that page, even in a multi-page selection.
_RANGE = r"[-–—~至到]|to|through"
_LIST = r"[,、](?:\s*(?:and|or))?|[及与和或&+/]|and|or"
_NUMBER = r"(?:\d+|[零〇一二三四五六七八九十百千]+)"
_NUMBERS = rf"{_NUMBER}(?:\s*(?:页\s*)?(?:{_RANGE}|{_LIST})\s*(?:第\s*)?{_NUMBER})*"
_PAGES = re.compile(rf"(?:第|电子)\s*({_NUMBERS})\s*页|\b(?:pages?|pp?\.)\s*({_NUMBERS})\b", re.I)
_PAGE_COUNT = re.compile(
    r"\b(?:how many|count)(?:\s+[a-z]+)*?\s+page numbers?\b(?:\s+[a-z]+)*?"
    r"\s+(?:from|between)\s+pages?\s+\d+\s+(?:to|and)\s+(?:page\s+)?\d+\b", re.I)


def _page_labels(allowed):
    """Recognize only canonical labels generated from actually selected pages."""
    labels = {n: n for n in allowed}
    digits = "零一二三四五六七八九"
    for n in allowed:
        spelling = "".join(digits[int(d)] for d in n)
        labels[spelling] = labels[spelling.replace("零", "〇")] = n
        if len(n) <= 4:
            units = "千百十 "[-len(n):]
            words = "".join(d + u if d != "零" else d for d, u in zip(spelling, units))
            words = re.sub("零+", "零", words.rstrip(" 零"))
            labels[re.sub("^一十", "十", words)] = n
    return labels


def _check_pages(text, allowed, *, prose=False):
    # Keep link labels strict. In prose, a count of page numbers can itself
    # be the problem, and a singular reference can precede a new quantity.
    if prose:
        text = _PAGE_COUNT.sub("", text)
    labels = _page_labels(allowed)
    for claim in _PAGES.finditer(text):
        group = claim[1] or claim[2]
        if (prose and re.fullmatch(r"(?:page|p\.)\s*\d+\s*,\s*\d+", claim[0], re.I)
                and re.match(r"[ \t]+[a-z]+\b", text[claim.end():], re.I)):
            group = group.split(",", 1)[0]
        previous = None
        for token in re.finditer(_NUMBER, group):
            _require(token[0] in labels)
            number = labels[token[0]]
            if previous is not None:
                first, last = allowed.index(labels[previous[0]]), allowed.index(number)
                _require(first < last)
                if re.search(_RANGE, group[previous.end():token.start()], re.I):
                    # Bound expansion by the actual selection, not a printed endpoint.
                    span = allowed[first:last + 1]
                    _require(all(int(n) == int(span[0]) + i for i, n in enumerate(span)))
            previous = token


def _practice_check(**check):
    result = subprocess.run(["node", "--input-type=module", "-e", _CHECK],
                            cwd=Path(__file__).resolve().parents[1],
                            input=json.dumps(check).encode(), capture_output=True, timeout=10)
    if result.returncode not in (0, 3):
        raise RuntimeError("Cannot run the practice checks. Verify Node.js and the source checkout.")
    return result


def _listening_task(prompt):
    """Diagnose playback requirements without asserting material approval."""
    return json.loads(_practice_check(prompt=prompt, diagnose=True).stdout)


def _visible(prompt, pages, media, labels):
    """Keep only the labels of exact, already verified local references."""
    # project() has already bound every anchor to the same edition and file.
    book = pages[0].rsplit("#page=", 1)[0] if pages else None
    numbers = [page.rsplit("#page=", 1)[1] for page in pages]

    def label(match):
        text, target = match.groups()
        _require(text == text.strip())
        if target == book:
            # A bare book is ambiguous unless the exact ordered page list follows.
            explicit = re.match(r"[，,](?:本题在)?电子第([1-9]\d*(?:、[1-9]\d*)*)页",
                                prompt[match.end():])
            _require(explicit and explicit[1].split("、") == numbers)
        else:
            _require(target in pages or target in media)
        comparison = unicodedata.normalize("NFKC", text)
        _require(not any(unicodedata.category(ch) in ("Cf", "Cc") for ch in comparison))
        _check_pages(comparison, [target.rsplit("#page=", 1)[1]] if target in pages else [])
        labels.append(text)
        return text

    return re.sub(r"(?<![!\\\[])\[([^<>[\]\n\r$\\*!{}]+)\]\(<([^<>\n\r]+)>\)", label, prompt)


def group_digest(*, subject, path, version, group, question, part, clean, files,
                 clean_pages=(), media=(), delivery_pdf=None, listening=None):
    """Pin the complete A4 exercise assembled from a separately reviewed group.

    The reviewer includes all shared text in clean, and all dependency hashes
    in files. Retain the resulting pin outside the editable positions.
    """
    clip = None
    if listening is not None:
        clip = {k: listening[k] for k in ("track", "start", "end")}
    selection = dict(scope="A4", subject=subject, path=path, version=version, group=group,
                     question=question, part=part, clean=clean, files=files, clean_pages=clean_pages,
                     media=media, delivery_pdf=delivery_pdf, listening=clip)
    body = json.dumps(selection, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(body.encode()).hexdigest()


_UNSET = object()


def project(root, positions, *, subject, path, version, question, part,
            group=_UNSET, requirement=_UNSET):
    """Check one exact, reviewed position. Any failure withholds the entire selection.

    The caller supplies trusted, pre-reviewed SHA-256 pins. A digest proves file
    equality only. Inspect all pages, illustrations and recordings separately.
    For a grouped occurrence, pass both its group and the independent reviewer's
    group_digest as requirement. Never derive the pin from the submitted row.
    """
    key = dict(subject=subject, path=path, version=version, question=question, part=part)
    grouped = group is not _UNSET or requirement is not _UNSET
    if grouped:
        _require(isinstance(requirement, str) and re.fullmatch("[0-9a-f]{64}", requirement))
        key["group"] = group
    _require(all(isinstance(x, str) and x.strip() == x and x for x in key.values()))
    matches = [p for p in positions if all(p.get(k) == v for k, v in key.items())]
    _require(len(matches) == 1)
    row = deepcopy(matches[0])
    # An incomplete group request must never fall back to legacy checks.
    _require(grouped == ("group" in row) and "requirement" not in row)
    limits = row.get("limits")
    _require(isinstance(limits, dict) and limits.get("independent") == "yes")
    _require(isinstance(row.get("clean"), str) and row["clean"].strip())
    pins, names, labels = row["files"], [], []
    root = Path(root).resolve(strict=True)
    _require(root.is_dir())
    pages, media = row.get("clean_pages", []), row.get("media", [])
    _require(isinstance(pages, list) and isinstance(media, list))
    _require(isinstance(pins, dict) and path in pins)
    for refs in (row["source"], row["evidence"], pages, media):
        _require(isinstance(refs, list) and all(isinstance(s, str) for s in refs))
    _require(len(set(pages)) == len(pages) and len(set(media)) == len(media))

    listening = row.get("listening")
    # Only this reviewed occurrence can declare a recording. The file
    # inventory also pins unrelated dependencies and is not a selection.
    audio_source = any(Path(ref.split("#", 1)[0]).suffix.lower() in _AUDIO
                       for ref in (path, *row["source"]))
    if "listening" in row or audio_source:
        _require(isinstance(listening, dict) and media == [listening.get("track")])
        _require(all(type(listening.get(k)) in (int, float) for k in ("start", "end")))
        if "group" in listening:
            _require(grouped and listening["group"] == group)
        if "digest" in listening:
            _require(listening["digest"] == pins.get(listening["track"]))
    if grouped:
        _require(requirement == group_digest(**key, clean=row["clean"], files=pins,
                                             clean_pages=pages, media=media, listening=listening,
                                             delivery_pdf=row.get("delivery_pdf")))

    def registered(anchor):
        _require(anchor in row["source"])
        name, _, fragment = anchor.partition("#")
        _require(name in pins)
        # A second pinned name for the same bytes cannot unhide an answer.
        # A different page or a disjoint half-open interval remains eligible.
        for hidden in row["evidence"]:
            other, _, withheld = hidden.partition("#")
            # With no verified identity an alias or unlisted duplicate
            # cannot be distinguished from an unrelated attachment.
            _require(other in pins)
            if pins[other] != pins[name]:
                continue
            if fragment:
                page = re.fullmatch(r"page=([0-9]+)(?:&zoom=\d+(?:\.\d+)?(?:,\d+,\d+)?)?", withheld)
                _require(page and int(page[1]) > 0 and "page=" + str(int(page[1])) != fragment)
            elif listening:
                clip = re.fullmatch(r"t=(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)", withheld)
                _require(clip and float(clip[1]) < float(clip[2]) and
                         (float(clip[2]) <= listening["start"] or float(clip[1]) >= listening["end"]))
            else:
                _require(False)

    target = row.get("delivery_pdf", path)
    if "delivery_pdf" in row:
        # Never normalize a reserved separator into an attachment path.
        # Keep the edition and page numbers even when the displayed file differs.
        _require(pages and Path(path).stem == version)
        _require(re.fullmatch(re.escape(subject) + r"｜[\w –—-]+\.pdf", Path(path).name))
        _require(not re.search("答案|解析|详解|讲评|提示", path))
        _require(Path(target).parent.name == subject and target in pins)
        _require(Path(target).name == pins[path] + ".pdf")
        _require(pins[target] == pins[path])

    def verify_files():
        return {name: _file(root, name, digest, original=name == path and target != path)
                for name, digest in pins.items()}

    # Bind the source even for a text-only question. Include the other reviewed
    # dependencies in the freshness check, but never send their names to Node.
    files = verify_files()
    for name in {path, target, *media}:
        _require(name in files)
        label = unicodedata.normalize("NFKC", str(Path(name).with_suffix("")))
        _require(not re.search(r"答案|解析|详解|讲评|提示|\b(?:answers?|solutions?|hints?)\b",
                               label, re.IGNORECASE))
        names.extend(label.split("/"))

    selected, visual = [], False
    for anchor in pages:
        registered(anchor)
        match = re.fullmatch(re.escape(path) + r"#page=([1-9][0-9]*)", anchor)
        _require(match and target.lower().endswith(".pdf"))
        page = target + "#page=" + match[1]
        registered(page)
        visual |= _pdf_visual(files[target], int(match[1]))
        selected.append(page)

    kinds = set()
    for name in media:
        registered(name)
        kinds.add(_decoded_medium(files[name], listening))
    prompt = _visible(row["clean"], selected, media, labels)
    # Neither an image nor a bare audio file supplies a reviewed listening interval.
    _require(("audio" in kinds) == (listening is not None))
    checked = _practice_check(subject=subject, names=names, labels=labels, prompt=prompt,
                              visual=visual or "image" in kinds, recording="audio" in kinds)
    _require(checked.returncode == 0)
    _check_pages(checked.stdout.decode(), [page.rsplit("#page=", 1)[1] for page in selected], prose=True)
    verify_files()
    projection = {"prompt": prompt, "clean_pages": selected, "media": list(media)}
    if listening is not None:
        projection["listening"] = {k: listening[k] for k in ("start", "end")}
    return projection
