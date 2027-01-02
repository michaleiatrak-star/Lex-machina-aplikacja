# SPDX-FileCopyrightText: 2026 michaleiatrak-star
# SPDX-License-Identifier: AGPL-3.0-only
"""An edited document written into the original DOCX, not into a new simplified file.

Only the words that changed are rewritten in word/document.xml; every other byte of
the package stays: styles, headers and footers, footnotes, comments, pictures, fields,
content controls and earlier tracked changes. With an author the changes are Word
tracked changes; without one they are plain text.

What the editor does not show is never removed with the text beside it (a picture in a
deleted paragraph stays). The result is read back and compared with the edited text and,
for tracked changes, with the original after rejecting them. Anything that cannot be
done exactly raises CannotPatch and the caller writes the simplified file instead.
"""

from __future__ import annotations

import difflib
import io
import re
import xml.etree.ElementTree as ET
import zipfile
from html import unescape
from xml.sax.saxutils import escape

WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W = "{%s}" % WORD
DOCUMENT = "word/document.xml"
TOKEN = re.compile(r"""<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>|<(/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(/?)>""", re.S)
RAISED = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")
TEXT_TAGS = {"w:t": None, "w:tab": "\t", "w:br": "\n", "w:cr": "\n"}
# Seen by the reader only as a picture or a field: stays when the words of its paragraph go.
KEPT = {"w:drawing", "w:pict", "w:object", "mc:AlternateContent"}
MARKERS = {"w:bookmarkStart", "w:bookmarkEnd", "w:commentRangeStart", "w:commentRangeEnd"}
RPR_ORDER = {name: at for at, name in enumerate(
    "w:ins w:del w:moveFrom w:moveTo w:rStyle w:rFonts w:b w:bCs w:i w:iCs w:caps w:smallCaps w:strike w:dstrike w:outline w:shadow w:emboss "
    "w:imprint w:noProof w:snapToGrid w:vanish w:webHidden w:color w:spacing w:w w:kern w:position w:sz w:szCs w:highlight w:u w:effect w:bdr "
    "w:shd w:fitText w:vertAlign w:rtl w:cs w:em w:lang w:eastAsianLayout w:specVanish w:oMath".split())}


class CannotPatch(Exception):
    """The edit cannot be put into the original exactly; the message is a code for the user's notice."""


class Node:
    __slots__ = ("name", "start", "inner", "inner_end", "end", "children", "parent")

    def __init__(self, name, start, inner, parent):
        self.name, self.start, self.inner, self.parent = name, start, inner, parent
        self.inner_end = self.end = inner
        self.children: list[Node] = []

    def child(self, name):
        return next((item for item in self.children if item.name == name), None)

    def walk(self):
        for item in self.children:
            yield item
            yield from item.walk()

    def inside(self, names, until=None):
        at = self.parent
        while at is not None and at is not until:
            if at.name in names:
                return at
            at = at.parent
        return None


def tree(xml: str) -> Node:
    root = at = Node("", 0, 0, None)
    for match in TOKEN.finditer(xml):
        name = match.group(2)
        if not name:
            continue
        if match.group(1):
            if at.name != name:
                raise CannotPatch("XML")
            at.inner_end, at.end = match.start(), match.end()
            at = at.parent
            continue
        node = Node(name, match.start(), match.end(), at)
        at.children.append(node)
        if match.group(4):
            node.inner = node.inner_end = node.end = match.end()
        else:
            at = node
    if at is not root:
        raise CannotPatch("XML")
    return root


def on(raw: str | None) -> bool:
    if raw is None:
        return False
    value = re.search(r'\bw:val="([^"]*)"', raw)
    return (value.group(1) if value else "true").lower() not in ("0", "false", "none")


class Run:
    """One w:r of a paragraph: its text in pieces, each tied to the child it came from."""

    def __init__(self, xml: str, node: Node):
        self.node = node
        self.open = re.sub(r"/>$", ">", xml[node.start:node.inner])
        props = node.child("w:rPr")
        self.props = [(item.name, xml[item.start:item.end]) for item in props.children] if props else []
        self.raw_props = xml[props.start:props.end] if props else ""
        raw = dict(self.props)
        under = raw.get("w:u")
        under_value = re.search(r'\bw:val="([^"]*)"', under) if under else None
        self.fmt = (on(raw.get("w:b")), on(raw.get("w:i")), under is not None and (under_value.group(1) if under_value else "single") != "none")
        raised = 'w:val="superscript"' in raw.get("w:vertAlign", "")
        self.pieces = []  # (child, text); text None: not text
        for item in node.children:
            if item is props:
                continue
            if item.name == "w:t":
                text = unescape(re.sub(r"<!\[CDATA\[(.*?)\]\]>", lambda m: escape(m.group(1)), xml[item.inner:item.inner_end], flags=re.S))
                shown = text.translate(RAISED) if raised and re.fullmatch(r"\s*\d{1,3}[a-z]{0,2}\s*", text) else text
                self.pieces.append((item, text, shown))
            elif item.name in TEXT_TAGS:
                self.pieces.append((item, TEXT_TAGS[item.name], TEXT_TAGS[item.name]))
            else:
                self.pieces.append((item, None, ""))


class Paragraph:
    def __init__(self, xml: str, node: Node):
        self.node = node
        self.ppr = node.child("w:pPr")
        # As the reader: a run deleted or moved away in an earlier tracked change is not text.
        self.runs = [Run(xml, item) for item in node.walk() if item.name == "w:r" and not item.inside(("w:del", "w:moveFrom"), node)]
        self.text = "".join(shown for run in self.runs for _, _, shown in run.pieces)
        self.fmts = [run.fmt for run in self.runs for _, _, shown in run.pieces for _ in shown]


def props_xml(props, fmt=None, change="", drop=()) -> str:
    """The run's own properties with bold, italic and underline set to `fmt`."""
    items = [(name, raw) for name, raw in props if name not in drop and name != "w:rPrChange"]
    if fmt is not None:
        now = dict(items)
        under = now.get("w:u")
        has = (on(now.get("w:b")), on(now.get("w:i")), under is not None and 'w:val="none"' not in under)
        for name, raw, also, wanted, is_on in (("w:b", "<w:b/>", "w:bCs", fmt[0], has[0]), ("w:i", "<w:i/>", "w:iCs", fmt[1], has[1]), ("w:u", '<w:u w:val="single"/>', "", fmt[2], has[2])):
            if bool(wanted) != is_on:
                items = [item for item in items if item[0] not in (name, also)] + ([(name, raw)] if wanted else [])
        items.sort(key=lambda item: RPR_ORDER.get(item[0], 99))
    body = "".join(raw for _, raw in items) + change
    return "<w:rPr>%s</w:rPr>" % body if body else ""


def text_xml(text: str, deleted=False) -> str:
    tag = "w:delText" if deleted else "w:t"
    return "".join(
        "<w:br/>" if part == "\n" else "<w:tab/>" if part == "\t" else '<%s xml:space="preserve">%s</%s>' % (tag, escape(part), tag)
        for part in re.split(r"(\n|\t)", text) if part
    )


def words(text: str) -> list[str]:
    return re.findall(r"\s+|[^\s]+", text)


class Patch:
    def __init__(self, xml: str, tracker, merged_opcodes):
        self.xml, self.tracker, self.merged_opcodes = xml, tracker, merged_opcodes
        self.edits: dict[tuple[int, int], str] = {}
        self.notes: set[str] = set()

    def put(self, start: int, end: int, value: str) -> None:
        if start == end and (start, end) in self.edits:
            self.edits[(start, end)] += value
            return
        if (start, end) in self.edits:
            raise CannotPatch("NESTED")
        self.edits[(start, end)] = value

    def apply(self) -> str:
        out, at = [], 0
        for (start, end), value in sorted(self.edits.items()):
            if start < at:
                raise CannotPatch("NESTED")
            out += [self.xml[at:start], value]
            at = end
        return "".join(out) + self.xml[at:]

    def added(self, content: str) -> str:
        return "<w:ins%s>%s</w:ins>" % (self.tracker.mark(), content) if self.tracker else content

    def removed(self, content: str) -> str:
        return "<w:del%s>%s</w:del>" % (self.tracker.mark(), content)

    def new_run(self, run: Run | None, paragraph: Paragraph | None, text: str, fmt) -> str:
        props = run.props if run else []
        if run is None and paragraph is not None and paragraph.ppr is not None:
            mark = paragraph.ppr.child("w:rPr")
            props = [(item.name, self.xml[item.start:item.end]) for item in mark.children if item.name not in ("w:ins", "w:del", "w:moveFrom", "w:moveTo")] if mark else []
        drop = ("w:vertAlign",) + (("w:rStyle",) if re.search(r"Footnote|Endnote|Przypis|Comment|Annotation", dict(props).get("w:rStyle", ""), re.I) else ())
        return "<w:r>%s%s</w:r>" % (props_xml(props, fmt, drop=drop), text_xml(text))

    # --- one paragraph ---

    def paragraph(self, old: Paragraph, runs: list[dict]) -> None:
        """The paragraph's words changed into `runs`, word by word."""
        new_text = "".join(str(run.get("text", "")) for run in runs or [])
        new_fmts = [(bool(run.get("b")), bool(run.get("i")), bool(run.get("u"))) for run in runs or [] for _ in str(run.get("text", ""))]
        if new_text == old.text and new_fmts == old.fmts:
            return
        a, b = words(old.text), words(new_text)
        size = len(old.text)
        state: list = [None] * size  # None: kept; "del"; or the new format
        inserts: dict[int, list[tuple[str, tuple]]] = {}
        anchors: dict[int, int] = {}
        at_a = [0]
        for word in a:
            at_a.append(at_a[-1] + len(word))
        at_b = [0]
        for word in b:
            at_b.append(at_b[-1] + len(word))
        matcher = difflib.SequenceMatcher(None, a, b, autojunk=False)
        for op, i1, i2, j1, j2 in self.merged_opcodes(matcher.get_opcodes(), [(word, None) for word in a]):
            start, end, from_, to = at_a[i1], at_a[i2], at_b[j1], at_b[j2]
            if op == "equal":
                for offset in range(end - start):
                    if old.fmts[start + offset] != new_fmts[from_ + offset]:
                        state[start + offset] = new_fmts[from_ + offset]
                continue
            # "1000,00" -> "2000,00" stays a whole word; formats of the new words come from the editor.
            for offset in range(start, end):
                state[offset] = "del"
            if to > from_:
                parts = inserts.setdefault(end, [])
                for offset in range(from_, to):
                    if parts and parts[-1][1] == new_fmts[offset]:
                        parts[-1] = (parts[-1][0] + new_text[offset], new_fmts[offset])
                    else:
                        parts.append((new_text[offset], new_fmts[offset]))
                anchors[end] = start
        self.rewrite(old, state, inserts, anchors)

    def rewrite(self, old: Paragraph, state: list, inserts: dict, anchors: dict, whole=False) -> None:
        owner = [run for run in old.runs for _, _, shown in run.pieces for _ in shown]
        if not owner:
            if inserts:
                content = self.added("".join(self.new_run(None, old, text, fmt) for text, fmt in inserts[0]))
                self.into_paragraph(old, content)
            return
        # Where each insertion goes: after the last deleted or previous character, or before the first.
        after: dict[int, str] = {}
        before: dict[int, str] = {}
        for at, parts in inserts.items():
            start = anchors[at]
            base = owner[start] if at > start else owner[at - 1] if at > 0 else owner[0]
            content = "".join(self.new_run(base, None, text, fmt) for text, fmt in parts)
            if at == 0:
                before[0] = content
            elif at == start and at < len(owner) and owner[at].node.parent is old.node and owner[at - 1].node.parent is not old.node:
                before[at] = content
            else:
                after[at - 1] = content
        offset = 0
        for run in old.runs:
            length = sum(len(shown) for _, _, shown in run.pieces)
            span = range(offset, offset + length)
            touched = any(state[i] is not None for i in span) or any(i in after or i in before for i in span)
            if touched or (whole and self.goes(old, run)):
                self.run(old, run, offset, state, after, before, whole)
            offset += length

    def goes(self, old: Paragraph, run: Run) -> bool:
        """A note's mark or a field whole in the deleted paragraph goes with it; a picture stays."""
        return bool(run.pieces) and not any(item.name in KEPT for item, _, _ in run.pieces)

    def run(self, old: Paragraph, run: Run, offset: int, state, after, before, whole) -> None:
        inserted = run.node.inside(("w:ins", "w:moveTo"), old.node)
        if run.node.inside(("w:fldSimple",), old.node) or self.in_field(old, run):
            self.notes.add("FIELD")
        control = run.node.inside(("w:sdt",), old.node)
        bound = control.child("w:sdtPr") if control else None
        if bound and "w:dataBinding" in self.xml[bound.start:bound.end]:
            self.notes.add("BOUND")
        out: list[str] = []
        piece: list[str] = []
        kind = None

        def close():
            nonlocal piece
            if piece:
                if kind is None or kind == "keep":
                    out.append("%s%s%s</w:r>" % (run.open, run.raw_props, "".join(piece)))
                elif kind == "del":
                    out.append(self.removed("%s%s%s</w:r>" % (run.open, run.raw_props, "".join(piece))) if self.tracker else "")
                else:
                    change = "<w:rPrChange%s>%s</w:rPrChange>" % (self.tracker.mark(), props_xml(run.props) or "<w:rPr/>") if self.tracker else ""
                    out.append("%s%s%s</w:r>" % (run.open, props_xml(run.props, kind, change), "".join(piece)))
            piece = []

        def insertion(content):
            close()
            if not self.tracker:
                out.append(content)
            elif inserted is not None:
                # An insertion inside another author's insertion: theirs is closed around it.
                out.append("</%s>%s%s" % (inserted.name, self.added(content), self.xml[inserted.start:inserted.inner]))
            else:
                out.append(self.added(content))

        at = offset
        for item, text, shown in run.pieces:
            if text is None:
                gone = whole and item.name not in KEPT
                wanted = "del" if gone else kind if kind in (None, "keep") else "keep"
                if wanted != kind:
                    close()
                    kind = wanted
                raw = self.xml[item.start:item.end]
                if gone and self.tracker:
                    raw = re.sub(r"(</?)w:instrText\b", r"\1w:delInstrText", raw)
                if item.name != "w:lastRenderedPageBreak" or not gone:
                    piece.append(raw)
                continue
            start = 0
            while start < len(shown):
                if at + start in before:
                    insertion(before[at + start])
                wanted = state[at + start] or "keep"
                stop = start + 1
                while stop < len(shown) and (state[at + stop] or "keep") == wanted and at + stop not in before and at + stop - 1 not in after:
                    stop += 1
                if wanted != kind:
                    close()
                    kind = wanted
                if item.name == "w:t":
                    piece.append(self.xml[item.start:item.end] if stop - start == len(shown) and wanted != "del" else text_xml_plain(text[start:stop], wanted == "del"))
                else:
                    piece.append(self.xml[item.start:item.end])
                if at + stop - 1 in after:
                    insertion(after[at + stop - 1])
                start = stop
            at += len(shown)
        close()
        self.put(run.node.start, run.node.end, "".join(out))

    def in_field(self, old: Paragraph, run: Run) -> bool:
        depth = 0
        for item in old.runs:
            if item is run:
                return depth > 0
            for child, _, _ in item.pieces:
                if child.name == "w:fldChar":
                    raw = self.xml[child.start:child.inner]
                    depth += 1 if '"begin"' in raw else -1 if '"end"' in raw else 0
        return False

    def into_paragraph(self, old: Paragraph, content: str) -> None:
        if old.node.inner_end == old.node.end:  # <w:p/>
            self.put(old.node.start, old.node.end, re.sub(r"\s*/>$", ">", self.xml[old.node.start:old.node.end]) + content + "</w:p>")
        else:
            self.put(old.node.inner_end, old.node.inner_end, content)

    def mark_paragraph(self, old: Paragraph, mark: str) -> None:
        """w:ins / w:del of the paragraph's own mark."""
        node = old.node
        ppr = old.ppr
        if node.inner_end == node.end:
            self.put(node.start, node.end, re.sub(r"\s*/>$", ">", self.xml[node.start:node.end]) + "<w:pPr><w:rPr>%s</w:rPr></w:pPr></w:p>" % mark)
        elif ppr is None:
            self.put(node.inner, node.inner, "<w:pPr><w:rPr>%s</w:rPr></w:pPr>" % mark)
        elif ppr.inner_end == ppr.end:
            self.put(ppr.start, ppr.end, "<w:pPr><w:rPr>%s</w:rPr></w:pPr>" % mark)
        else:
            rpr = ppr.child("w:rPr")
            if rpr is None:
                last = next((item for item in ppr.children if item.name in ("w:sectPr", "w:pPrChange")), None)
                place = last.start if last else ppr.inner_end
                self.put(place, place, "<w:rPr>%s</w:rPr>" % mark)
            elif rpr.inner_end == rpr.end:
                self.put(rpr.start, rpr.end, "<w:rPr>%s</w:rPr>" % mark)
            else:
                if rpr.child("w:del"):
                    return
                first = next((item for item in rpr.children if item.name != "w:ins"), None)
                place = first.start if first else rpr.inner_end
                self.put(place, place, mark)

    def delete_paragraph(self, old: Paragraph, last_of_cell=False) -> None:
        depth = 0
        for run in old.runs:
            for child, _, _ in run.pieces:
                if child.name == "w:fldChar":
                    raw = self.xml[child.start:child.inner]
                    depth += 1 if '"begin"' in raw else -1 if '"end"' in raw else 0
                    if depth < 0:
                        raise CannotPatch("FIELD_ACROSS")
        if depth:
            raise CannotPatch("FIELD_ACROSS")
        node = old.node
        section = old.ppr is not None and old.ppr.child("w:sectPr") is not None
        kept = section or last_of_cell or any(item.name in KEPT or item.name in ("m:oMath", "m:oMathPara") for item in node.walk())
        if kept or self.tracker:
            self.rewrite(old, ["del"] * len(old.text), {}, {}, whole=True)
            if not kept:
                self.mark_paragraph(old, "<w:del%s/>" % self.tracker.mark())
            return
        self.put(node.start, node.end, "".join(self.xml[item.start:item.end] for item in node.walk() if item.name in MARKERS))

    def paragraph_like(self, sample: Paragraph | None, ppr: str | None, runs: list[dict]) -> str:
        """A new paragraph with the look of `sample` (its paragraph properties and first run)."""
        inner = ppr or ""
        if sample is not None and ppr is None and sample.ppr is not None:
            inner = "".join(self.xml[item.start:item.end] for item in sample.ppr.children if item.name not in ("w:rPr", "w:sectPr", "w:pPrChange"))
        mark = "<w:rPr><w:ins%s/></w:rPr>" % self.tracker.mark() if self.tracker else ""
        base = next((run for run in sample.runs if any(shown for _, _, shown in run.pieces)), None) if sample is not None else None
        content = "".join(
            self.new_run(base, sample, str(run.get("text", "")), (bool(run.get("b")), bool(run.get("i")), bool(run.get("u"))))
            for run in runs or [] if run.get("text")
        )
        props = "<w:pPr>%s%s</w:pPr>" % (inner, mark) if inner or mark else ""
        return "<w:p>%s%s</w:p>" % (props, self.added(content) if content else "")

    # --- tables ---

    def cell(self, cell: Node, new: str) -> None:
        paragraphs = [Paragraph(self.xml, item) for item in cell.walk() if item.name == "w:p"]
        joined = "\n".join(item.text for item in paragraphs)
        if joined.strip() == new:
            return
        if not paragraphs:
            raise CannotPatch("TABLE")
        lead = joined[:len(joined) - len(joined.lstrip())] if joined.strip() else ""
        tail = joined[len(joined.rstrip()):] if joined.strip() else ""
        if not joined.strip():
            lead, tail = "", "\n" * (len(paragraphs) - 1)
        lines = (lead + new + tail).split("\n")
        counts = [item.text.count("\n") + 1 for item in paragraphs]

        def edit(paragraph: Paragraph, text: str) -> None:
            # A cell comes from the editor as plain text: kept words keep their format, new ones take their neighbour's.
            self.paragraph(paragraph, spread(paragraph, text))

        if sum(counts) == len(lines):
            at = 0
            for paragraph, count in zip(paragraphs, counts):
                edit(paragraph, "\n".join(lines[at:at + count]))
                at += count
            return
        if max(counts) > 1:
            raise CannotPatch("TABLE")
        previous = None
        left, right = list(paragraphs), list(lines)
        matcher = difflib.SequenceMatcher(None, [item.text for item in left], right, autojunk=False)
        kept = 0
        for op, i1, i2, j1, j2 in matcher.get_opcodes():
            pairs = min(i2 - i1, j2 - j1)
            for a, b in zip(left[i1:i1 + pairs], right[j1:j1 + pairs]):
                if op != "equal":
                    edit(a, b)
                previous = a
                kept += 1
            for line in right[j1 + pairs:j2]:
                sample = previous or left[0]
                place = previous.node.end if previous else left[0].node.start
                fmt = sample.fmts[-1] if sample.fmts else (False, False, False)
                self.put(place, place, self.paragraph_like(sample, None, [{"text": line, "b": fmt[0], "i": fmt[1], "u": fmt[2]}]))
                kept += 1
            for gone in left[i1 + pairs:i2]:
                self.delete_paragraph(gone, last_of_cell=gone is left[-1])

    def delete_row(self, row: Node) -> None:
        if not self.tracker:
            self.put(row.start, row.end, "")
            return
        props = row.child("w:trPr")
        mark = "<w:del%s/>" % self.tracker.mark()
        if props is None:
            first = row.child("w:tblPrEx")
            place = first.end if first else row.inner
            self.put(place, place, "<w:trPr>%s</w:trPr>" % mark)
        elif props.inner_end == props.end:
            self.put(props.start, props.end, "<w:trPr>%s</w:trPr>" % mark)
        else:
            change = props.child("w:trPrChange")
            place = change.start if change else props.inner_end
            self.put(place, place, mark)
        for cell in row.children:
            if cell.name == "w:tc":
                for item in cell.walk():
                    if item.name == "w:p":
                        paragraph = Paragraph(self.xml, item)
                        self.rewrite(paragraph, ["del"] * len(paragraph.text), {}, {}, whole=True)

    def row_like(self, sample: Node, cells: list[str]) -> str:
        source = [item for item in sample.children if item.name == "w:tc"]
        if len(source) != len(cells):
            raise CannotPatch("TABLE")
        props = sample.child("w:trPr")
        inner = "".join(self.xml[item.start:item.end] for item in props.children if item.name not in ("w:tblHeader", "w:ins", "w:del", "w:trPrChange")) if props else ""
        mark = "<w:ins%s/>" % self.tracker.mark() if self.tracker else ""
        out = []
        for cell, text in zip(source, cells):
            tcpr = cell.child("w:tcPr")
            look = "".join(self.xml[item.start:item.end] for item in tcpr.children if item.name not in ("w:vMerge", "w:cellIns", "w:cellDel", "w:cellMerge", "w:tcPrChange")) if tcpr else ""
            first = next((Paragraph(self.xml, item) for item in cell.walk() if item.name == "w:p"), None)
            fmt = first.fmts[0] if first and first.fmts else (False, False, False)
            paragraphs = "".join(self.paragraph_like(first, None, [{"text": line, "b": fmt[0], "i": fmt[1], "u": fmt[2]}]) for line in text.split("\n"))
            out.append("<w:tc>%s%s</w:tc>" % ("<w:tcPr>%s</w:tcPr>" % look if look else "", paragraphs))
        return "<w:tr>%s%s</w:tr>" % ("<w:trPr>%s%s</w:trPr>" % (inner, mark) if inner or mark else "", "".join(out))

    def table(self, table: Node, old_rows: list[list[str]], new_rows: list[list[str]]) -> None:
        rows = [item for item in table.walk() if item.name == "w:tr"]
        if old_rows == new_rows:
            return
        if len(rows) != len(old_rows):
            raise CannotPatch("TABLE")

        def edit(row: Node, before: list[str], now: list[str]) -> None:
            for cell, was, text in zip([item for item in row.children if item.name == "w:tc"], before, now):
                if was != text:
                    self.cell(cell, text)

        if [len(row) for row in old_rows] == [len(row) for row in new_rows]:
            for row, was, now in zip(rows, old_rows, new_rows):
                edit(row, was, now)
            return
        if any(item.inside(("w:tc",), table) for item in rows):
            raise CannotPatch("TABLE")
        matcher = difflib.SequenceMatcher(None, [tuple(row) for row in old_rows], [tuple(row) for row in new_rows], autojunk=False)
        for op, i1, i2, j1, j2 in matcher.get_opcodes():
            if op == "equal":
                continue
            left, right = list(range(i1, i2)), list(range(j1, j2))
            place = rows[i1 - 1].end if i1 else rows[0].start
            sample = rows[i1 - 1] if i1 else rows[0]
            while left or right:
                if left and right and len(old_rows[left[0]]) == len(new_rows[right[0]]) and (len(left) <= len(right) or close_rows(old_rows[left[0]], new_rows[right[0]])):
                    at = left.pop(0)
                    edit(rows[at], old_rows[at], new_rows[right.pop(0)])
                    place, sample = rows[at].end, rows[at]
                elif left:
                    at = left.pop(0)
                    self.delete_row(rows[at])
                    place = rows[at].end
                else:
                    self.put(place, place, self.row_like(sample, new_rows[right.pop(0)]))


def text_xml_plain(text: str, deleted: bool) -> str:
    """A part of one w:t: line breaks inside it are only white space of the file."""
    tag = "w:delText" if deleted else "w:t"
    return '<%s xml:space="preserve">%s</%s>' % (tag, escape(text), tag)


def close_rows(a: list[str], b: list[str]) -> bool:
    return difflib.SequenceMatcher(None, " ".join(a).split(), " ".join(b).split(), autojunk=False).ratio() >= 0.5


def spread(paragraph: Paragraph, text: str) -> list[dict]:
    """Plain text with the formats of the paragraph's words: kept words their own, new ones the nearest."""
    a, b = words(paragraph.text), words(text)
    starts = [0]
    for word in a:
        starts.append(starts[-1] + len(word))
    fmts: list = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            fmts += paragraph.fmts[starts[i1]:starts[i2]]
        else:
            near = starts[i1] if i2 > i1 else starts[i1] - 1
            fmt = paragraph.fmts[max(0, min(near, len(paragraph.fmts) - 1))] if paragraph.fmts else (False, False, False)
            fmts += [fmt] * sum(len(word) for word in b[j1:j2])
    return [{"text": char, "b": fmt[0], "i": fmt[1], "u": fmt[2]} for char, fmt in zip(text, fmts)]


# --- the whole file ---

LIST_LEVEL = '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="%s"/><w:lvlText w:val="%s"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>'


class Lists:
    """Numbering of a new list in a document that has no such list to copy."""

    def __init__(self, parts: dict[str, bytes]):
        self.parts = parts
        self.made: dict[str, str] = {}

    def new_part(self) -> str:
        types = self.parts["[Content_Types].xml"].decode("utf-8")
        links = self.parts.get("word/_rels/document.xml.rels", b"").decode("utf-8")
        if "</Types>" not in types or "</Relationships>" not in links:
            raise CannotPatch("LIST")
        self.parts["[Content_Types].xml"] = types.replace("</Types>", '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>').encode("utf-8")
        self.parts["word/_rels/document.xml.rels"] = links.replace("</Relationships>", '<Relationship Id="rIdLexLists" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>').encode("utf-8")
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="%s"></w:numbering>' % WORD

    def props(self, key: str) -> str:
        if key not in self.made:
            raw = self.parts.get("word/numbering.xml")
            xml = self.new_part() if raw is None else raw.decode("utf-8")
            nums = [int(value) for value in re.findall(r'<w:num\b[^>]*\bw:numId="(\d+)"', xml)]
            abstract = [int(value) for value in re.findall(r'<w:abstractNum\b[^>]*\bw:abstractNumId="(\d+)"', xml)]
            number, kind = max(nums or [0]) + 1, max(abstract or [-1]) + 1
            level = LIST_LEVEL % (("decimal", "%1.") if key == "l2" else ("bullet", "•"))
            definition = '<w:abstractNum w:abstractNumId="%d">%s</w:abstractNum>' % (kind, level)
            use = '<w:num w:numId="%d"><w:abstractNumId w:val="%d"/></w:num>' % (number, kind)
            last = list(re.finditer(r"</w:abstractNum>", xml))
            close = xml.rfind("</w:numbering>")
            if close < 0:
                raise CannotPatch("LIST")
            first_num = re.search(r"<w:num\b", xml)
            at = last[-1].end() if last else first_num.start() if first_num else close
            ends = [item.end() for item in re.finditer(r"</w:num>", xml)]
            tail = ends[-1] if ends else max(at, 0)
            xml = xml[:at] + definition + xml[at:tail] + use + xml[tail:] if tail >= at else xml[:at] + definition + use + xml[at:]
            self.parts["word/numbering.xml"] = xml.encode("utf-8")
            self.made[key] = str(number)
        return '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="%s"/></w:numPr>' % self.made[key]


def body_texts(xml: bytes, ours: int | None, accept: bool) -> list[str]:
    """Texts of the paragraphs with the changes numbered from `ours` accepted or rejected; empty ones left out."""
    root = ET.fromstring(xml)
    out: list[str] = []

    def mine(node) -> bool:
        try:
            return ours is not None and int(node.attrib.get(W + "id", "-1")) >= ours
        except ValueError:
            return False

    def walk(node, into, gone):
        for item in node:
            hidden = gone
            if item.tag in (W + "ins", W + "del") and mine(item):
                hidden = gone or (item.tag == W + "ins") != accept
                walk(item, into, hidden)
                continue
            if item.tag in (W + "del", W + "moveFrom"):
                continue
            if item.tag == W + "p":
                into.append("\x00")
                walk(item, into, gone)
                into.append("\x00")
                continue
            if item.tag == W + "r":
                for part in item:
                    text = part.text or "" if part.tag == W + "t" or (part.tag == W + "delText" and not accept) else "\t" if part.tag == W + "tab" else "\n" if part.tag in (W + "br", W + "cr") else ""
                    if not hidden:
                        into.append(text)
            walk(item, into, hidden)

    body = root.find(W + "body")
    pieces: list[str] = []
    walk(body if body is not None else [], pieces, False)
    for paragraph in "".join(pieces).split("\x00"):
        for line in paragraph.split("\n"):
            if line.strip():
                out.append(" ".join(line.split()))
    return out


def patch_docx(data: bytes, baseline: dict, model: dict, tracker, tools) -> tuple[bytes, list[str]]:
    """`tools`: units, similar and merged_opcodes of the caller (one rule of pairing for both writers)."""
    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
        names = [info for info in zf.infolist()]
        parts = {info.filename: zf.read(info) for info in names}
    raw = parts.get(DOCUMENT)
    if raw is None:
        raise CannotPatch("DOCUMENT")
    try:
        xml = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise CannotPatch("ENCODING") from None
    if 'xmlns:w="%s"' % WORD not in xml[:20000]:
        raise CannotPatch("NAMESPACE")
    first_id = max([int(value) for value in re.findall(r'\bw:id="(\d{1,9})"', xml)] or [0]) + 1
    if tracker:
        tracker.next_id = first_id
    root = tree(xml)
    document = root.child("w:document")
    body = document.child("w:body") if document else None
    if body is None:
        raise CannotPatch("DOCUMENT")
    old, new = tools.units(baseline.get("blocks") or []), tools.units(model.get("blocks") or [])
    nodes = [item for item in body.children if item.name in ("w:p", "w:tbl")]
    if len(nodes) != len(old):
        raise CannotPatch("STRUCTURE")
    patch = Patch(xml, tracker, tools.merged_opcodes)
    paragraphs: list[Paragraph | None] = []
    for node, unit in zip(nodes, old):
        if (node.name == "w:tbl") != (unit["key"] == "t"):
            raise CannotPatch("STRUCTURE")
        paragraph = Paragraph(xml, node) if node.name == "w:p" else None
        if paragraph is not None and paragraph.text != tools.unit_text(unit):
            raise CannotPatch("STRUCTURE")
        paragraphs.append(paragraph)
    lists = Lists(parts)
    section = body.children[-1] if body.children and body.children[-1].name == "w:sectPr" else None
    place = {"at": nodes[0].start if nodes else (section.start if section else body.inner_end), "index": -1}

    def sample_for(key: str) -> Paragraph | None:
        at = place["index"]
        order = sorted((i for i, unit in enumerate(old) if unit["key"] == key), key=lambda i: (abs(i - at), i > at))
        return paragraphs[order[0]] if order else None

    def emit(i: int | None, unit: dict | None) -> None:
        if i is not None:
            if unit is None:
                if paragraphs[i] is not None:
                    patch.delete_paragraph(paragraphs[i])
                elif tracker:
                    for row in nodes[i].children:
                        if row.name == "w:tr":
                            patch.delete_row(row)
                else:
                    patch.put(nodes[i].start, nodes[i].end, "")
            elif paragraphs[i] is not None:
                patch.paragraph(paragraphs[i], unit["runs"])
            else:
                patch.table(nodes[i], old[i]["rows"], unit["rows"])
            place["at"], place["index"] = nodes[i].end, i
            return
        key = unit["key"]
        if key == "t":
            # A table cannot end the document or touch the next one: a paragraph closes it.
            patch.put(place["at"], place["at"], tools.tracked_table(None, unit, tracker) if tracker else tools.plain_table(unit["rows"]))
            patch.put(place["at"], place["at"], patch.paragraph_like(None, None, []))
            return
        sample = sample_for(key)
        ppr = None
        if sample is None and key != "p":
            # The document has no such heading or list: the look of its text, with the heading's level or a new list.
            styles = parts.get("word/styles.xml", b"").decode("utf-8", "replace")
            if key.startswith("h"):
                level = int(key[1:])
                style = re.search(r'w:styleId="((?:Heading|Nagwek)%d)"' % level, styles)
                ppr = '<w:pStyle w:val="%s"/>' % style.group(1) if style else '<w:keepNext/><w:outlineLvl w:val="%d"/>' % (level - 1)
            else:
                ppr = lists.props(key)
        if sample is None:
            sample = sample_for("p")
        patch.put(place["at"], place["at"], patch.paragraph_like(sample, ppr, unit["runs"]))

    matcher = difflib.SequenceMatcher(None, [u["key"] + "\x00" + tools.unit_text(u) for u in old], [u["key"] + "\x00" + tools.unit_text(u) for u in new], autojunk=False)
    for op, i1, i2, j1, j2 in matcher.get_opcodes():
        if op == "equal":
            for i, unit in zip(range(i1, i2), new[j1:j2]):
                emit(i, unit)
            continue
        left, right = list(range(i1, i2)), new[j1:j2]
        while left or right:
            if left and right and old[left[0]]["key"] == right[0]["key"] and tools.similar(old[left[0]], right[0]):
                emit(left.pop(0), right.pop(0))
            elif left and (not right or not any(u["key"] == old[left[0]]["key"] and tools.similar(old[left[0]], u) for u in right)):
                emit(left.pop(0), None)
            else:
                emit(None, right.pop(0))
    result = patch.apply().encode("utf-8")
    parts[DOCUMENT] = result
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        for info in names:
            zf.writestr(info, parts.pop(info.filename), compress_type=zipfile.ZIP_STORED if info.compress_type == zipfile.ZIP_STORED else zipfile.ZIP_DEFLATED)
        for name, content in parts.items():
            zf.writestr(name, content)
    check(raw, result, out.getvalue(), model, tools, first_id if tracker else None)
    return out.getvalue(), sorted(patch.notes)


def lines_of(blocks: list[dict], tools) -> list[str]:
    out = []
    for unit in tools.units(blocks):
        for text in ([cell for row in unit["rows"] for cell in row] if unit["key"] == "t" else [tools.unit_text(unit)]):
            out += [" ".join(line.split()) for line in text.split("\n") if line.strip()]
    # The index of a provision is raised by formatting in the file and by its sign in the edited text.
    return [re.sub(r"[⁰¹²³⁴⁵⁶⁷⁸⁹]", lambda m: str("⁰¹²³⁴⁵⁶⁷⁸⁹".index(m.group(0))), line) for line in out]


def check(before: bytes, after: bytes, package: bytes, model: dict, tools, ours: int | None) -> None:
    """The file says what the editor says; with our changes rejected, what it said before."""
    try:
        if ours is not None and body_texts(after, ours, False) != body_texts(before, None, False):
            raise CannotPatch("CHECK_ORIGINAL")
        ET.fromstring(after)
    except ET.ParseError:
        raise CannotPatch("CHECK_XML") from None
    if lines_of(tools.read(package).get("blocks") or [], tools) != lines_of(model.get("blocks") or [], tools):
        raise CannotPatch("CHECK_TEXT")
