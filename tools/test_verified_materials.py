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

from verified_materials import group_digest, project


def signal(frames):
    # A synthetic 16-bit test pulse, not a recording.
    return (struct.pack("<20h", *([4000] * 10 + [-4000] * 10)) * (frames // 20 + 1))[:frames * 2]


def pdf(count=1, *, drawing=False):
    data = b"%PDF-1.4\n"
    offsets = []
    kids = b" ".join(b"%d 0 R" % (3 + n) for n in range(count))
    objects = [b"<</Type/Catalog/Pages 2 0 R>>",
               b"<</Type/Pages/Count %d/Kids[%s]>>" % (count, kids)]
    objects += [b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Resources<<>>>>"] * count
    if drawing:
        assert count == 1
        objects[2] = objects[2][:-2] + b"/Contents 4 0 R>>"
        ink = b"0 g 10 20 60 40 re f\n"
        objects.append(b"<</Length %d>>\nstream\n" % len(ink) + ink + b"endstream")
    for obj in objects:
        offsets.append(len(data))
        data += b"%d 0 obj\n" % len(offsets) + obj + b"\nendobj\n"
    start = len(data)
    size = len(objects) + 1
    data += b"xref\n0 %d\n0000000000 65535 f \n" % size
    data += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    return data + b"trailer\n<</Root 1 0 R/Size %d>>\nstartxref\n%d\n%%%%EOF\n" % (size, start)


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
        self.hold(limits={})
        self.hold(listening=None)
        self.hold(clean=None)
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
        self.hold(clean="参阅第二页。")
        self.hold(clean="阅读[第二页](<" + page + ">)。")
        self.assertEqual(self.check(clean="阅读[第一页](<" + page + ">)。")["prompt"], "阅读第一页。")
        self.hold(clean="如图，求面积。")
        self.add(name, pdf(drawing=True))
        self.assertEqual(self.check(clean="如图，求面积。")["clean_pages"], [page])
        self.hold(clean_pages=[page, page])
        self.hold(clean="Read [page 1](<" + name + ">).")
        self.hold(clean="Read [page 2](<" + page + ">).")
        book = "阅读[本卷](<" + name + ">)，电子第"
        self.assertEqual(self.check(clean=book + "1页。")["prompt"], "阅读本卷，电子第1页。")
        self.hold(clean=book + "1、2页。")
        for extra in (" [[Other]]", " 答案：B", " ![Image](<" + page + ">)"):
            self.hold(clean=self.row["clean"] + extra)

    def test_page_claims_are_bound_to_the_link_and_actual_selection(self):
        name = "Books/Practice.pdf"
        self.key.update(path=name)
        self.add(name, pdf())
        pages = [name + "#page=" + str(n) for n in (1, 2, 3)]
        self.row.update(path=name, clean_pages=pages[:1], source=pages[:1])
        for label in ("第1、2页", "第 1 至 2 页", "pp. 2–3", "pages 2–3", "page 1–2", "pages 1 and 2",
                      "pages 1, and 2", "page 1 or 2", "第1或2页", "page 1, 2", "第1/2页", "page 1 + 2"):
            with self.subTest(label=label):
                self.hold(clean="Read [" + label + "](<" + pages[0] + ">).")
        self.hold(clean="阅读[材料](<" + pages[0] + ">)，电子第1、2页。")
        self.check(clean="阅读[第1页](<" + pages[0] + ">)，回答第2、3题。")
        self.check(clean="On page 1, 3 buses depart. Which is fastest?")
        self.add(name, pdf(3))
        self.row.update(clean_pages=pages, source=pages)
        self.hold(clean="Read [pages 1–3](<" + pages[0] + ">).")
        self.hold(clean="Read pages 1–3.", clean_pages=pages[::2])
        self.hold(clean="阅读第一至三页。", clean_pages=pages[::2])
        self.assertEqual(self.check(clean="请读第一、二、三页。")["clean_pages"], pages)
        self.assertEqual(self.check(clean="Read pages 1–3.")["clean_pages"], pages)
        self.assertEqual(self.check(clean="阅读[本卷](<" + name + ">)，电子第1、2、3页。")["clean_pages"], pages)

    def test_printed_content_does_not_require_playback_or_a_book(self):
        for clean in ("Translate “Listen to the clip.” into Chinese.", "把“请打开第3页”译成英文。",
                      "How many even page numbers are there from page 1 to page 20?"):
            with self.subTest(clean=clean):
                self.assertEqual(self.check(clean=clean)["prompt"], clean)

    def test_withheld_pages_follow_identical_files(self):
        book, copy = "book.pdf", "duplicate.pdf"
        self.key.update(path=book)
        for name in (book, copy):
            self.add(name, pdf(2))
        page = book + "#page=1"
        self.row.update(path=book, clean_pages=[page], source=[page])
        (self.root / "unlisted.pdf").write_bytes(pdf(2))
        for hidden in (copy, copy + "#page=1", book + "#page=01", book + "#page=1&zoom=100",
                       "BOOK.pdf#page=1", "./book.pdf#page=1", "unlisted.pdf#page=1",
                       book + "#page=2&page=1"):
            with self.subTest(hidden=hidden):
                self.hold(evidence=[hidden])
        self.assertEqual(self.check(evidence=[copy + "#page=2"])["clean_pages"], [page])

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

    def test_listening_task_needs_the_recording_not_an_image(self):
        audio = "Listen to the conversation and choose the correct response."
        for prompt in (audio, "听这段对话后，选择地点。", "听下面一段对话，回答第 1 至 3 题。", "听第6段材料，回答第6、7题。",
                       "You will hear a dialogue. Where are the speakers?"):
            with self.subTest(prompt=prompt):
                self.hold(clean=prompt)
        for text in ("Read the dialogue. Jo: Hello! Lee: Hi.", "Translate “Listen to the conversation”.",
                     "阅读下面的对话。甲：你好！乙：你好！", "听力损失与声强有什么关系？"):
            self.assertEqual(self.check(clean=text)["prompt"], text)
        name = "英语/picture.png"
        self.add(name, image())
        self.row.update(media=[name], source=[name], clean=audio)
        self.hold()
        self.hold(listening=dict(track=name, start=0, end=1))
        self.hold(clean="Read [第1、2页](<" + name + ">).")

    def test_listening_actions_evidence_and_quoted_language(self):
        for text in ("根据刚才听到的短文，选择说话人的目的地。", "根据录音中的信息，填写车站名称。",
                     "Play the audio clip twice, then select the speaker’s destination.",
                     "Based on what you just heard, which station is closed?",
                     "“请听录音”，完成下列各题。", "播放“车站广播”这段录音，再回答。",
                     "Translate “Listen to the recording”. Then play the audio and choose.",
                     "根据听到的内容，为“请听录音”标出重音。"):
            with self.subTest(text=text):
                self.hold(clean=text)
        for text in ("阅读句子“请听录音”，给其中的动词加下划线。",
                     "阅读对话并选出说话地点。\n甲：请到二号登机口。乙：好的。\nA. 车站 B. 机场",
                     "Translate “Listen to the recording.” into Chinese.",
                     "Read the dialogue. Jo: Hi! Lee: Hello! According to the dialogue, who spoke first?",
                     "Play a game of chess and count the moves."):
            with self.subTest(text=text):
                self.assertEqual(self.check(clean=text)["prompt"], text)

    def test_quoted_command_requires_a_textual_operation(self):
        self.hold(clean="Follow the instruction in the sentence “Listen to the recording”.")
        self.hold(clean="请执行句子“请听录音”中的指令。")
        self.hold(clean="把“请听录音”译成英文并照做。")
        self.hold(clean="阅读句子“请听录音”，并照做。")
        self.hold(clean="Read the sentence “Listen to the recording” and follow its instruction.")
        phrase = "Read the phrase “Listen to the recording”. Identify the verb."
        self.assertEqual(self.check(clean=phrase)["prompt"], phrase)

    def test_signal_must_be_in_the_selected_interval(self):
        track, wav = "recording.wav", self.root / "input.wav"
        clip = dict(track=track, start=0.25, end=0.75)
        self.row.update(clean="Listen to the recording.", media=[track], source=[track])

        def recording(samples, channels=1, rate=16000):
            with wave.open(str(wav), "wb") as stream:
                stream.setparams((channels, 2, rate, 0, "NONE", ""))
                stream.writeframes(samples)
            self.add(track, wav.read_bytes())

        recording(bytes(44100 * 2), rate=44100)
        self.hold(listening=dict(track=track, start=0, end=1))
        for middle in (bytes(16000), struct.pack("<h", 6000) * 8000, struct.pack("<hh", 0, 1) * 4000):
            recording(signal(4000) + middle + signal(4000))
            self.hold(listening=clip)
            self.check(listening=dict(clip, start=0))
            self.check(listening=dict(clip, end=1))
        recording(struct.pack("<hh", 2000, -2000) * 16000, 2)
        self.hold(listening=clip)
        recording(struct.pack("<4h", 0, -2000, 0, 2000) * 8000, 2)
        self.assertEqual(self.check(listening=clip)["media"], [track])
        self.hold(listening=dict(clip, end=0.25001))
        self.hold(listening=clip, evidence=["RECORDING.wav#t=0,0.5"])
        (self.root / "copy.wav").write_bytes(wav.read_bytes())
        self.hold(listening=clip, evidence=["copy.wav#t=0.5,1"])

    def test_audio_interval_and_mislabeled_container(self):
        track = "英语/listen.wav"
        wav = self.root / "sample.wav"
        with wave.open(str(wav), "wb") as stream:
            stream.setparams((1, 2, 44100, 0, "NONE", ""))
            stream.writeframes(signal(44100))
        self.add(track, wav.read_bytes())
        # An inventory pin alone does not select a track for this question.
        self.check()
        self.hold(source=[track])
        self.hold(source=[track + "#t=0,1"])
        self.row.update(clean="Listen to the recording and choose a heading.",
                        media=[track], source=[track])
        self.hold()
        approved = self.check(listening=dict(track=track, start=0, end=1, transcript="HIDDEN"))
        self.assertEqual(approved, {"media": [track], "listening": {"start": 0, "end": 1},
                                    "prompt": self.row["clean"], "clean_pages": []})
        self.hold(clean="What is the speaker’s destination?")
        self.hold(listening=dict(track=track, start=0))
        self.hold(listening=dict(start=0, end=1))
        for prompt in ("Listen to the conversation.", "听下面一段对话，回答第 1 至 3 题。"):
            self.hold(clean=prompt)
            self.assertEqual(self.check(clean=prompt, listening=dict(track=track, start=0, end=1))["prompt"],
                             prompt)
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


    def test_task_role_and_the_object_of_a_command(self):
        for text in ("现在请听一段对话，记录日期。", "接下来请听第3段独白，概括理由。",
                     "After listening to the announcement, pick a station.",
                     "You're going to hear a speech. Who will attend?",
                     "You are going to hear a short dialogue. What is the date?",
                     "Read the phrase “Play the recording” and do what it says.",
                     "Listen to the clip. Which is a command? A. Stand up. B. We are here.",
                     "Read the dialogue. Jo: “Go now.” Lee: “Sure.” Then play the track.",
                     "Read the dialogue. Next: “Play the audio.”",
                     "Read the conversation. Lou: Hi. Kim: Bye. Instruction: Play the clip.",
                     "稍后请听一段短文并记下地点。", "听完对话后请记录地点。",
                     "“Listen to the announcement.” Which gate will open?",
                     "在句子“请听录音”中找出动词，再播放对话回答问题。"):
            with self.subTest(text=text):
                self.hold(clean=text)
        for text in ("给句子“请听录音”中的动词画上横线。", "在句子“重播对话”中，哪个词是动词？",
                     "  给句子“请听录音”中的动词画上横线。  \n",
                     "Read the sentence “Listen to your teacher.”",
                     "Which is a command?\nA. Listen to your coach.\nB. The coach is here.",
                     "Which is a command? A. “Listen to the speaker.” B. “They leave.”",
                     "Read the conversation. Jo: Listen to your sister. Lee: Of course!",
                     "Read the dialogue. Jo: “Listen to your sister.” Lee: “Sure.”",
                     "Consider the phrase “Listen to the clip”. Which word is the verb?",
                     "Read “Play the track”. Underline the nouns.",
                     "After visiting the station, which train did Pam take?"):
            with self.subTest(text=text):
                self.assertEqual(self.check(clean=text)["prompt"], text)

    def test_group_pin_binds_the_complete_shared_passage(self):
        passage = "The train leaves at noon."
        update = "Departure is delayed by ten minutes."
        task = "When does it leave?"
        group = "reading"
        shared = self.add("part.txt", passage.encode())
        self.add("notice.txt", update.encode())
        clean = "\n".join([passage, update, task])
        approved = group_digest(**self.key, group=group, clean=clean, files=self.row["files"])
        request = dict(self.key, group=group, requirement=approved)
        original = dict(self.row, group=group, clean=clean)
        other = dict(original, group="spoken")
        self.assertEqual(project(self.root, [other, original], **request)["prompt"], clean)
        for change in (dict(clean=task), dict(clean=passage + "\n" + task),
                       dict(clean="\n".join([update, passage, task])),
                       dict(group="different"), dict(files={self.key["path"]: original["files"][self.key["path"]]}),
                       dict(limits={"independent": "no"})):
            with self.subTest(change=change), self.assertRaises(ValueError):
                project(self.root, [dict(original, **change)], **request)
        for fields in ({}, dict(group=group), dict(requirement=approved),
                       dict(group=None, requirement=None), dict(group=group, requirement="0" * 64)):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                project(self.root, [original], **self.key, **fields)
        with self.assertRaises(ValueError):
            project(self.root, [self.row], **request)
        with self.assertRaises(ValueError):
            project(self.root, [original, original], **request)
        with self.assertRaises(ValueError):
            project(self.root, [dict(original, part="c")], **dict(request, part="c"))
        shared.write_bytes(b"Revised material")
        with self.assertRaises(ValueError):
            project(self.root, [original], **request)

    def test_independent_group_pin_binds_track_interval_and_capability(self):
        wav = self.root / "generated.wav"
        with wave.open(str(wav), "wb") as stream:
            stream.setparams((1, 2, 16000, 0, "NONE", ""))
            stream.writeframes(signal(16000))
        group, track, other = "spoken", "first.wav", "second.wav"
        for name in (track, other):
            self.add(name, wav.read_bytes())
        clean = "When does the train leave?"
        clip = dict(track=track, start=0.25, end=0.75)
        approved = group_digest(**self.key, group=group, clean=clean, files=self.row["files"],
                                media=[track], listening=clip)
        request = dict(self.key, group=group, requirement=approved)
        row = dict(self.row, group=group, clean=clean, media=[track], source=[track, other],
                   listening=dict(clip, transcript="HIDDEN"))
        self.assertEqual(project(self.root, [row], **request),
                         dict(prompt=clean, media=[track], clean_pages=[],
                              listening=dict(start=0.25, end=0.75)))
        for edited in (dict(row, listening=dict(clip, start=0.5)),
                       dict(row, listening=dict(clip, track=other), media=[other]),
                       dict(row, listening=dict(clip, group="reading")),
                       dict(row, listening=dict(clip, digest="0" * 64)),
                       dict(self.row, group=group, clean=clean),
                       dict(row, evidence=[track]), dict(row, evidence=[other]),
                       dict(row, evidence=[track + "#t=0.1,0.3"]),
                       dict(row, evidence=[other + "#t=0.7,0.9"])):
            with self.assertRaises(ValueError):
                project(self.root, [edited], **request)
        adjacent = dict(row, evidence=[track + "#t=0,0.25", other + "#t=0.75,1"])
        self.assertEqual(project(self.root, [adjacent], **request)["media"], [track])


if __name__ == "__main__":
    unittest.main()
