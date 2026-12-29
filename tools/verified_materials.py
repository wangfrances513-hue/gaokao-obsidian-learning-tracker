"""Read-only checks for a manually reviewed A4 selection. No catalog or vault discovery."""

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
import { GAOKAO_SUBJECTS } from './src/gaokao/schema.ts';
const { subject, names, labels, prompt, visual } = JSON.parse(readFileSync(0, 'utf8'));
if (!GAOKAO_SUBJECTS.includes(subject) ||
    names.some(name => discloses(name) || (GAOKAO_SUBJECTS.includes(name) && name !== subject)) ||
    labels.some(label => discloses(label) || unsafePractice(label, 'A4', visual)) ||
    discloses(prompt) || unsafePractice(prompt, 'A4', visual)) process.exitCode = 3;
"""


def _pdf_page(path, page):
    """Ask the local macOS PDF reader for the actual page, including on encrypted input."""
    import ctypes as c
    cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    def call(fn, result, *types):
        fn.restype, fn.argtypes = result, types
        return fn
    ptr = c.c_void_p
    provider = call(cg.CGDataProviderCreateWithFilename, ptr, c.c_char_p)(os.fsencode(path))
    if not provider:
        return False
    try:
        doc = call(cg.CGPDFDocumentCreateWithProvider, ptr, ptr)(provider)
        if not doc:
            return False
        try:
            return (call(cg.CGPDFDocumentIsUnlocked, c.c_bool, ptr)(doc)
                    and 0 < page <= call(cg.CGPDFDocumentGetNumberOfPages, c.c_size_t, ptr)(doc)
                    and bool(call(cg.CGPDFDocumentGetPage, ptr, ptr, c.c_size_t)(doc, page)))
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


def _decoded_medium(path, listening):
    """Require a local decode. Neither a successful decode nor a stat proves relevance."""
    import wave
    suffix = path.suffix.lower()
    with tempfile.TemporaryDirectory() as tmp:
        try:
            if suffix in (".mp3", ".wav", ".m4a", ".aac", ".aif", ".aiff"):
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
                    frames = stream.getnframes()
                    if (frames > 0 and (not listening or
                            0 <= listening["start"] < listening["end"] <= frames / stream.getframerate())):
                        stream.setpos(frames - 1)
                        if stream.readframes(1):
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


def _visible(prompt, pages, media, labels):
    """Keep only the labels of exact, already verified local references."""
    numbers = {}
    for page in pages:
        book, n = page.rsplit("#page=", 1)
        numbers.setdefault(book, []).append(n)

    def label(match):
        text, target = match.groups()
        _require(text == text.strip())
        if target in numbers:
            # A bare book is ambiguous unless the exact ordered page list follows.
            explicit = re.match(r"[，,](?:本题在)?电子第([1-9]\d*(?:、[1-9]\d*)*)页",
                                prompt[match.end():])
            _require(explicit and explicit[1].split("、") == numbers[target])
        else:
            _require(target in pages or target in media)
        comparison = unicodedata.normalize("NFKC", text)
        _require(not any(unicodedata.category(ch) in ("Cf", "Cc") for ch in comparison))
        for cn, en in re.findall(r"(?:第|电子)\s*(\d+)\s*页|\b(?:page|p\.)\s*(\d+)\b",
                                 comparison, re.IGNORECASE):
            number = cn or en
            _require(target.endswith("#page=" + number))
        labels.append(text)
        return text

    return re.sub(r"(?<![!\\\[])\[([^<>[\]\n\r$\\*!{}]+)\]\(<([^<>\n\r]+)>\)", label, prompt)


def project(root, positions, *, subject, path, version, question, part):
    """Check one exact, reviewed position. Any failure withholds the entire selection.

    The caller supplies trusted, pre-reviewed SHA-256 pins. A digest proves file
    equality only. Inspect all pages, illustrations and recordings separately.
    """
    key = dict(subject=subject, path=path, version=version, question=question, part=part)
    _require(all(isinstance(x, str) and x.strip() == x and x for x in key.values()))
    matches = [p for p in positions if all(p.get(k) == v for k, v in key.items())]
    _require(len(matches) == 1 and matches[0]["limits"]["independent"] == "yes")
    row = matches[0]
    pins, names, labels = row["files"], [], []
    root = Path(root).resolve(strict=True)
    _require(root.is_dir())
    pages, media = row.get("clean_pages", []), row.get("media", [])
    _require(isinstance(pages, list) and isinstance(media, list))
    _require(isinstance(pins, dict) and path in pins)
    for group in (row["source"], row["evidence"], pages, media):
        _require(isinstance(group, list) and all(isinstance(s, str) for s in group))
    _require(len(set(pages)) == len(pages) and len(set(media)) == len(media))

    def registered(anchor):
        _require(anchor in row["source"] and anchor not in row["evidence"]
                 and anchor.split("#")[0] not in row["evidence"])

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

    selected = []
    for anchor in pages:
        registered(anchor)
        match = re.fullmatch(re.escape(path) + r"#page=([1-9][0-9]*)", anchor)
        _require(match and target.lower().endswith(".pdf"))
        page = target + "#page=" + match[1]
        registered(page)
        _require(_pdf_page(files[target], int(match[1])))
        selected.append(page)

    kinds = set()
    listening = row.get("listening")
    if listening is not None:
        _require(isinstance(listening, dict) and media == [listening["track"]])
        _require(all(type(listening[k]) in (int, float) for k in ("start", "end")))
    for name in media:
        registered(name)
        kinds.add(_decoded_medium(files[name], listening))
    prompt = _visible(row["clean"], selected, media, labels)
    if listening is not None or re.search(r"听(?:下[面列])?(?:的)?(?:录音|音频)|\blisten to the (?:audio|recording)\b", prompt, re.I):
        _require("audio" in kinds and listening is not None)
    check = dict(subject=subject, names=names, labels=labels, prompt=prompt,
                 visual=bool(selected) or "image" in kinds)
    result = subprocess.run(["node", "--input-type=module", "-e", _CHECK],
                            cwd=Path(__file__).resolve().parents[1],
                            input=json.dumps(check).encode(), capture_output=True, timeout=10)
    if result.returncode not in (0, 3):
        raise RuntimeError("Cannot run the practice checks. Verify Node.js and the source checkout.")
    _require(result.returncode == 0)
    verify_files()
    projection = {"prompt": prompt, "clean_pages": selected, "media": list(media)}
    if listening is not None:
        projection["listening"] = {k: listening[k] for k in ("start", "end")}
    return projection
