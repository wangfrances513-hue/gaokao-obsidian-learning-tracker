"""Synthetic fixtures for the optional, offline material checks on macOS."""
import hashlib
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest
import wave
import zlib

from verified_materials import project


def pdf():
    data = b"%PDF-1.4\n"
    offsets = []
    for obj in (b"<</Type/Catalog/Pages 2 0 R>>",
                b"<</Type/Pages/Count 1/Kids[3 0 R]>>",
                b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Resources<<>>>>"):
        offsets.append(len(data))
        data += b"%d 0 obj\n" % len(offsets) + obj + b"\nendobj\n"
    start = len(data)
    data += b"xref\n0 4\n0000000000 65535 f \n"
    data += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    return data + b"trailer\n<</Root 1 0 R/Size 4>>\nstartxref\n%d\n%%%%EOF\n" % start


def image():
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    header = struct.pack(">IIBBBBB", 625, 12, 8, 2, 0, 0, 0)
    pixels = (b"\0" + bytes((42, 75, 185)) * 625) * 12
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))


class Selection(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.key = dict(subject="英语", path="英语/Practice.md",
                        version="sample", question="4", part="b")
        self.row = dict(self.key, limits={"independent": "yes"}, source=[], evidence=[],
                        files={}, clean="Choose the correct answer. A. runs B. run",
                        hint="HIDDEN", solution="HIDDEN")
        self.add(self.key["path"], b"Exercise 4")

    def add(self, name, data):
        path = self.root / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(data)
        self.row["files"][name] = hashlib.sha256(data).hexdigest()
        return path

    def check(self, **changes):
        return project(self.root, [dict(self.row, **changes)], **self.key)

    def hold(self, **changes):
        with self.assertRaises(ValueError):
            self.check(**changes)

    def test_one_position_per_edition_question_and_part(self):
        for subject in ("数学", "生物", "物理", "英语", "化学", "语文"):
            key = dict(self.key, subject=subject, path=subject + "/Exercise.md", version="sample")
            self.add(key["path"], b"Exercise 4")
            row = dict(self.row, **key)
            with self.subTest(subject=subject):
                result = project(self.root, [dict(row, part="c"), row], **key)
                self.assertEqual(result, {"prompt": row["clean"], "media": [], "clean_pages": []})
                with self.assertRaises(ValueError):
                    project(self.root, [row, row], **key)
                for field in key:
                    with self.assertRaises(ValueError):
                        project(self.root, [dict(row, **{field: "other"})], **key)
        self.hold(limits={"independent": "no"})
        for text in ("Answer: B", "如图求斜率。", "听下面的录音。", "Choose.\n2. Hint: look at the verb.",
                     "已知 $x^2=9$，求 $x$。\n重点任务：只求正根。"):
            with self.subTest(text=text):
                self.hold(clean=text)

    def test_source_and_related_files_must_stay_current(self):
        self.hold(files={})
        piece = self.add("notes/background.md", b"An additional source")
        self.check()
        piece.write_bytes(b"changed")
        self.hold()
        piece.write_bytes(b"An additional source")
        (self.root / self.key["path"]).unlink()
        self.hold()

    def test_ordinary_page_reference(self):
        name = "Books/Practice.pdf"
        self.key.update(path=name)
        self.add(name, pdf())
        page = name + "#page=1"
        self.row.update(path=name, source=[page], clean_pages=[page],
                        clean="Read [page 1](<" + page + ">).")
        self.assertEqual(self.check()["clean_pages"], [page])
        self.hold(evidence=[name])
        self.hold(clean_pages=[page, page])
        self.hold(clean="Read [page 1](<" + name + ">).")
        self.hold(clean="Read [page 2](<" + page + ">).")
        book = "阅读[本卷](<" + name + ">)，电子第"
        self.assertEqual(self.check(clean=book + "1页。")["prompt"], "阅读本卷，电子第1页。")
        self.hold(clean=book + "1、2页。")
        for extra in (" [[Other]]", " 答案：B", " ![Image](<" + page + ">)"):
            self.hold(clean=self.row["clean"] + extra)

    def booklet(self):
        self.key.update(path="Books/英语｜Practice.pdf", version="英语｜Practice")
        self.row.update(self.key)
        data = pdf()
        old = self.key["path"]
        new = "Clean/英语/" + hashlib.sha256(data).hexdigest() + ".pdf"
        a, b = old + "#page=1", new + "#page=1"
        self.add(old, data)
        self.add(new, data)
        self.row.update(source=[a, b], clean_pages=[a], delivery_pdf=new,
                        clean="Read [电子第1页](<" + b + ">) and choose a heading.")
        return a, b

    def test_booklet_and_explicit_labels(self):
        a, b = self.booklet()
        self.assertEqual(self.check(), {"prompt": "Read 电子第1页 and choose a heading.",
                                        "clean_pages": [b], "media": []})
        self.assertEqual(self.row["clean_pages"], [a])
        for page in (a, b):
            self.hold(source=[page])
            self.hold(evidence=[page])
        self.hold(delivery_pdf=self.key["path"])
        self.hold(clean_pages=[a + "0"])
        self.hold(clean_pages=[a[:-1] + "2"], source=[a[:-1] + "2", b[:-1] + "2"])
        self.hold(delivery_pdf=b.replace("英语", "物理").split("#")[0])
        for text in ("电子第2页", "page 2", "p. ２", "提示：先代入", "正确选项（Ｂ）", "图\u202e", "图\n解析"):
            self.hold(clean="Read [" + text + "](<" + b + ">).")
        for bad in (a, b[:-1] + "2", "../" + b, b + "#x", "https://example.invalid/x"):
            self.hold(clean="Read [page](<" + bad + ">).")
        self.hold(clean=self.row["clean"] + " Answer: B")
        del self.row["delivery_pdf"]
        self.hold()

    def test_content_change_or_symlink(self):
        a, b = self.booklet()
        for anchor in (a, b):
            path = self.root / anchor.split("#")[0]
            stamp = path.stat().st_mtime_ns
            path.write_bytes(pdf().replace(b"100", b"120"))
            os.utime(path, ns=(stamp, stamp))
            self.hold()
            path.write_bytes(pdf())
        path.unlink()
        path.symlink_to(self.root / self.key["path"])
        self.hold()

    def test_diagram_must_decode_and_belong_to_this_subject(self):
        origin = dict(self.row["files"])
        for name, data, allowed in (("英语/chart.png", image(), True),
                                    ("物理/chart.png", image(), False),
                                    ("英语/答案.png", image(), False),
                                    ("英语/chart%20key.png", image(), False),
                                    ("英语/chart\u200d.png", image(), False),
                                    ("英语/图｜一.png", image(), False),
                                    ("英语/chart.jpg", image(), False),
                                    ("英语/broken.png", image()[:19] + image()[-12:], False)):
            self.row["files"] = dict(origin)
            self.add(name, data)
            self.row.update(clean="Read the following diagram.", media=[name], source=[name])
            if allowed:
                self.assertEqual(self.check()["media"], [name])
                self.hold(source=[])
                self.hold(evidence=[name])
                self.hold(media=[name, name])
            else:
                self.hold()

    def test_audio_interval_and_mislabeled_container(self):
        track = "英语/listen.wav"
        wav = self.root / "sample.wav"
        with wave.open(str(wav), "wb") as stream:
            stream.setparams((1, 2, 44100, 0, "NONE", ""))
            stream.writeframes(bytes(44100 * 2))
        self.add(track, wav.read_bytes())
        self.row.update(clean="Listen to the recording and choose a heading.",
                        media=[track], source=[track])
        self.hold()
        approved = self.check(listening=dict(track=track, start=0, end=1, transcript="HIDDEN"))
        self.assertEqual(approved, {"media": [track], "listening": {"start": 0, "end": 1},
                                    "prompt": self.row["clean"], "clean_pages": []})
        self.add(track, wav.read_bytes()[:-40])
        self.hold(listening=dict(track=track, start=0, end=0.5))
        m4a = self.root / "sample.m4a"
        subprocess.run(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", wav, m4a], check=True)
        name = "英语/clip.mp3"
        original = self.add(name, m4a.read_bytes())
        self.row.update(media=[name], source=[name])
        self.assertEqual(self.check(listening=dict(track=name, start=0, end=0.5))["media"], [name])
        self.assertEqual(original.read_bytes(), m4a.read_bytes())
        for start, end in ((-1, 0.1), (1, 1), (0, 2)):
            self.hold(listening=dict(track=name, start=start, end=end))
        self.hold(listening=dict(track=track, start=0, end=0.5))


if __name__ == "__main__":
    unittest.main()
