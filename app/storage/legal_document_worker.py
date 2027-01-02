#!/usr/bin/env python3
import base64
import datetime
import io
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

FIXED_DATE = (1980, 1, 1, 0, 0, 0)
MAX_PACKAGE_BYTES = 64 * 1024 * 1024
ALIAS_RE = re.compile(r"\[LMPII:D\d{2}:[A-Z_]+:\d{4}(?:\|(?:NOM|GEN|DAT|ACC|INS|LOC|VOC))?\]")
PERSON_CASES = {"NOM", "GEN", "DAT", "ACC", "INS", "LOC", "VOC"}


def pii_ref_text(node):
    """Alias placeholder; a person reference may carry its grammatical case."""
    alias = node.get("alias", "")
    case = node.get("case")
    if case is None:
        return alias
    if case not in PERSON_CASES or not alias.endswith("]"):
        raise ValueError("AST_PII_CASE_INVALID")
    return alias[:-1] + "|" + case + "]"

DOCX_CT = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>"""

DOCX_ROOT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>"""

# Without these relationships Word ignores styles.xml and numbering.xml:
# title, headings and quotes would render as plain paragraphs.
DOCX_DOC_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>
<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>"""

DOCX_CORE = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Lex Machina document</dc:title><dc:creator>Lex Machina</dc:creator></cp:coreProperties>"""

DOCX_APP = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Lex Machina</Application></Properties>"""

# Every style is based on Normal (one font in the whole document) and pPr precedes rPr
# (CT_Style order); docDefaults give the font also to parts Word styles itself.
DOCX_STYLES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="23"/><w:lang w:val="pl-PL"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:widowControl/><w:spacing w:after="120" w:line="300" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="23"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:jc w:val="left"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/><w:jc w:val="left"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="25"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="80"/><w:jc w:val="left"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120"/><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
</w:styles>"""

# Page number centred in the footer ("Strona 1 z 2"): fields, so text extraction of
# word/document.xml (the validator's comparison with the AST) is unchanged.
DOCX_FOOTER_SHELL = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">%s</w:ftr>"""

DOCX_SETTINGS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/><w:defaultTabStop w:val="708"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>"""
DOCX_FONT = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:font w:name="Arial"/><w:font w:name="Times New Roman"/><w:font w:name="Symbol"/></w:fonts>"""
DOCX_NUMBERING = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>"""

# Lists as Word lists (w:numPr), not typed numbers: a point inserted or removed in Word renumbers
# the rest (the chat's docx skill: "never insert the number or the bullet as text"). Each list of
# the letter is its own w:num with its first number (points running through a pleading: 23, 24;
# the attachments from 1), so several numbered lists never continue or reset one another wrongly.
# Levels: 1. / 1) -> a) -> dash.
# A letter of the office numbers its points "1)"; a contract its paragraphs' units "1." ("ust. 1"), under them "1)" or "a)".
CONTRACT_POINTS = [False]

def points_with_parenthesis(profile):
    return profile == "lex-office-tnr-v1" and not CONTRACT_POINTS[0]

def docx_numbering(lists, profile):
    if not lists:
        return DOCX_NUMBERING
    office = profile == "lex-office-tnr-v1"
    left0 = 357 if office else 720
    hang0 = 357 if office else 360
    def lvl(ilvl, fmt, text, left, hanging, start=1):
        font = '<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr>' if text == "\uf0b7" else ""
        return ('<w:lvl w:ilvl="%d"><w:start w:val="%d"/><w:numFmt w:val="%s"/><w:lvlText w:val="%s"/><w:lvlJc w:val="left"/>'
                '<w:pPr><w:ind w:left="%d" w:hanging="%d"/></w:pPr>%s</w:lvl>') % (ilvl, start, fmt, text, left, hanging, font)
    ordered = ('<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>%s%s%s</w:abstractNum>' % (
        lvl(0, "decimal", "%1)" if points_with_parenthesis(profile) else "%1.", left0, hang0),
        lvl(1, "lowerLetter", "%2)", left0 + 357, 357),
        lvl(2, "bullet", "\u2013", left0 + 714, 357)))
    ordered_numbers = ('<w:abstractNum w:abstractNumId="3"><w:multiLevelType w:val="multilevel"/>%s%s%s</w:abstractNum>' % (
        lvl(0, "decimal", "%1)" if points_with_parenthesis(profile) else "%1.", left0, hang0),
        lvl(1, "decimal", "%2)", left0 + 357, 357),
        lvl(2, "bullet", "\u2013", left0 + 714, 357)))
    bullets = ('<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="multilevel"/>%s%s%s</w:abstractNum>' % (
        lvl(0, "bullet", "\u2022", left0, hang0),
        lvl(1, "bullet", "\u2013", left0 + 357, 357),
        lvl(2, "bullet", "\u2013", left0 + 714, 357)))
    nums = "".join(
        '<w:num w:numId="%d"><w:abstractNumId w:val="%d"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="%d"/></w:lvlOverride>'
        '<w:lvlOverride w:ilvl="1"><w:startOverride w:val="1"/></w:lvlOverride></w:num>' % (index + 1, (3 if ordered_list == "number" else 1) if ordered_list else 2, start)
        for index, (ordered_list, start) in enumerate(lists))
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">%s%s%s%s</w:numbering>') % (ordered, bullets, ordered_numbers, nums)

ODT_MIMETYPE = b"application/vnd.oasis.opendocument.text"
ODT_MANIFEST = """<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">
<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>
<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="settings.xml" manifest:media-type="text/xml"/>
</manifest:manifest>"""

# The same layout as the DOCX: A4, 2.5 cm margins, justified body, centred page number,
# numbered lists, right-aligned signature. Before, the styles named in content.xml were not
# defined (signature not aligned, ordered lists as bullets, default margins and font).
ODT_STYLES = """<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3">
<office:font-face-decls><style:font-face style:name="Arial" svg:font-family="Arial"/></office:font-face-decls>
<office:styles>
<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.21cm" fo:line-height="125%" fo:text-align="justify"/><style:text-properties style:font-name="Arial" fo:font-size="11.5pt" fo:language="pl" fo:country="PL"/></style:default-style>
<style:style style:name="Standard" style:family="paragraph"/>
<style:style style:name="Title" style:family="paragraph"><style:paragraph-properties fo:text-align="center" fo:margin-bottom="0.42cm"/><style:text-properties fo:font-size="16pt" fo:font-weight="bold"/></style:style>
<style:style style:name="Heading_20_1" style:display-name="Heading 1" style:family="paragraph" style:default-outline-level="1"><style:paragraph-properties fo:margin-top="0.42cm" fo:margin-bottom="0.21cm" fo:keep-with-next="always" fo:text-align="start"/><style:text-properties fo:font-size="14pt" fo:font-weight="bold"/></style:style>
<style:style style:name="Heading_20_2" style:display-name="Heading 2" style:family="paragraph" style:default-outline-level="2"><style:paragraph-properties fo:margin-top="0.35cm" fo:margin-bottom="0.18cm" fo:keep-with-next="always" fo:text-align="start"/><style:text-properties fo:font-size="12.5pt" fo:font-weight="bold"/></style:style>
<style:style style:name="Heading_20_3" style:display-name="Heading 3" style:family="paragraph" style:default-outline-level="3"><style:paragraph-properties fo:margin-top="0.28cm" fo:margin-bottom="0.14cm" fo:keep-with-next="always" fo:text-align="start"/><style:text-properties fo:font-size="11.5pt" fo:font-weight="bold"/></style:style>
<style:style style:name="Quote" style:family="paragraph"><style:paragraph-properties fo:margin-left="1.27cm" fo:margin-right="1.27cm"/><style:text-properties fo:font-style="italic"/></style:style>
<style:style style:name="Contents_20_Heading" style:display-name="Contents Heading" style:family="paragraph"><style:paragraph-properties fo:margin-top="0.42cm" fo:margin-bottom="0.21cm"/><style:text-properties fo:font-weight="bold"/></style:style>
<style:style style:name="Contents_20_2" style:display-name="Contents 2" style:family="paragraph"><style:paragraph-properties fo:text-align="start" fo:margin-bottom="0.1cm"/></style:style>
<style:style style:name="Contents_20_3" style:display-name="Contents 3" style:family="paragraph"><style:paragraph-properties fo:text-align="start" fo:margin-left="0.78cm" fo:margin-bottom="0.1cm"/></style:style>
<style:style style:name="Footnote" style:family="paragraph"><style:paragraph-properties fo:text-align="justify" fo:margin-bottom="0cm"/><style:text-properties fo:font-size="10pt"/></style:style>
<style:style style:name="Signature" style:family="paragraph"><style:paragraph-properties fo:text-align="end" fo:margin-top="0.85cm"/></style:style>
<style:style style:name="PageBreak" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style>
<style:style style:name="Footer" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="9pt"/></style:style>
<text:list-style style:name="Numbered"><text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="1.27cm" fo:text-indent="-0.635cm" fo:margin-left="1.27cm"/></style:list-level-properties></text:list-level-style-number><text:list-level-style-number text:level="2" style:num-suffix=")" style:num-format="a"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="1.9cm" fo:text-indent="-0.635cm" fo:margin-left="1.9cm"/></style:list-level-properties></text:list-level-style-number><text:list-level-style-bullet text:level="3" text:bullet-char="–"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="2.54cm" fo:text-indent="-0.635cm" fo:margin-left="2.54cm"/></style:list-level-properties></text:list-level-style-bullet></text:list-style><text:list-style style:name="NumberedSub"><text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="1.27cm" fo:text-indent="-0.635cm" fo:margin-left="1.27cm"/></style:list-level-properties></text:list-level-style-number><text:list-level-style-number text:level="2" style:num-suffix=")" style:num-format="1"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="1.9cm" fo:text-indent="-0.635cm" fo:margin-left="1.9cm"/></style:list-level-properties></text:list-level-style-number><text:list-level-style-bullet text:level="3" text:bullet-char="–"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="2.54cm" fo:text-indent="-0.635cm" fo:margin-left="2.54cm"/></style:list-level-properties></text:list-level-style-bullet></text:list-style>
<text:list-style style:name="Bulleted"><text:list-level-style-bullet text:level="1" text:bullet-char="•"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="1.27cm" fo:text-indent="-0.635cm" fo:margin-left="1.27cm"/></style:list-level-properties></text:list-level-style-bullet></text:list-style>
</office:styles>
<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="2.5cm" fo:margin-bottom="2cm" fo:margin-left="2.5cm" fo:margin-right="2.5cm"/><style:footer-style><style:header-footer-properties fo:min-height="0.6cm" fo:margin-top="0.3cm"/></style:footer-style></style:page-layout></office:automatic-styles>
<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"><style:footer><text:p text:style-name="Footer"><text:page-number text:select-page="current">1</text:page-number></text:p></style:footer></style:master-page></office:master-styles>
</office:document-styles>"""
ODT_META = """<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.3"><office:meta/></office:document-meta>"""
ODT_SETTINGS = """<?xml version="1.0" encoding="UTF-8"?><office:document-settings xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.3"><office:settings/></office:document-settings>"""

DOCX_ALLOWED = {
    "[Content_Types].xml",
    "_rels/.rels",
    "docProps/core.xml",
    "docProps/app.xml",
    "word/document.xml",
    "word/styles.xml",
    "word/settings.xml",
    "word/fontTable.xml",
    "word/numbering.xml",
    "word/_rels/document.xml.rels",
}
# Documents rendered before the footer existed stay valid (deanonymized and checked later).
DOCX_REQUIRED = set(DOCX_ALLOWED)
DOCX_ALLOWED = DOCX_ALLOWED | {"word/footer1.xml", "word/header1.xml", "word/footnotes.xml", "word/comments.xml", "word/theme/theme1.xml"}
# The only picture an ODT of Lex carries: the letter's signature image.
ODT_PICTURE_RE = re.compile(r"^Pictures/lex_signature\.(png|jpeg)$")
ODT_ALLOWED = {
    "mimetype",
    "content.xml",
    "styles.xml",
    "meta.xml",
    "settings.xml",
    "META-INF/manifest.xml",
}

# Parts a firm's letterhead brings into a rendered document (render_docx with a template):
# its headers and footers, their relationships and the images they show. Nothing else of
# the template is copied; the body is always the generated one.
LETTERHEAD_PART_RE = re.compile(r"^word/(?:header|footer)\d{1,3}\.xml$")
LETTERHEAD_RELS_RE = re.compile(r"^word/_rels/(?:header|footer)\d{1,3}\.xml\.rels$")
LETTERHEAD_MEDIA_RE = re.compile(r"^word/media/lex_t\d{1,3}\.(png|jpeg|gif|bmp|emf|wmf)$")
MEDIA_CONTENT_TYPES = {"png": "image/png", "jpeg": "image/jpeg", "gif": "image/gif", "bmp": "image/bmp", "emf": "image/x-emf", "wmf": "image/x-wmf"}
MAX_LETTERHEAD_PARTS = 6
MAX_LETTERHEAD_MEDIA = 12
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
REL_TYPE_BASE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"

def docx_part_allowed(name):
    return (name in DOCX_ALLOWED or LETTERHEAD_PART_RE.match(name) is not None
            or LETTERHEAD_RELS_RE.match(name) is not None or LETTERHEAD_MEDIA_RE.match(name) is not None)

def zip_bytes(entries, stored_first=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in entries:
            info = zipfile.ZipInfo(name, FIXED_DATE)
            info.external_attr = 0o600 << 16
            compress = zipfile.ZIP_STORED if name == stored_first else zipfile.ZIP_DEFLATED
            zf.writestr(info, data, compress_type=compress, compresslevel=9 if compress == zipfile.ZIP_DEFLATED else None)
    result = buf.getvalue()
    if len(result) > MAX_PACKAGE_BYTES:
        raise ValueError("DOCUMENT_PACKAGE_TOO_LARGE")
    return result

def inline_text(nodes):
    parts = []
    for node in nodes or []:
        t = node.get("type")
        if t == "text":
            parts.append(node.get("text", ""))
        elif t == "pii_ref":
            parts.append(pii_ref_text(node))
        elif t == "xref":
            parts.append(node.get("label", ""))
        elif t == "footnote":
            pass
        elif t == "revision":
            # The text as it reads with the change accepted.
            if node.get("kind") == "insert":
                parts.append(inline_text(node.get("content")))
        elif t == "comment":
            parts.append(inline_text(node.get("content")))
        else:
            raise ValueError("AST_INLINE_TYPE_UNSUPPORTED")
    return "".join(parts)

# Polish typesetting (the office's convention, Wolański "Edycja tekstów"): no line ends after a
# one-letter word, between an abbreviation and its number ("art. 5", "§ 2", "ust. 1"), between a
# number and its unit ("2026 r.", "100 zł"), inside a number ("1 000"), after an initial and
# between a day and its month. Only the space becomes a non-breaking one: the words never change,
# and the text read back from the file has ordinary spaces (the checks compare it).
NBSP = "\u00a0"
_UP = "A-ZĄĆĘŁŃÓŚŹŻ"
_LO = "a-ząćęłńóśźż"
TYPO_RULES = [
    # a one-letter word: "w sprawie", "i art.", "z dnia", "o zapłatę"
    (re.compile(r"(?<![\w.\-])([aiouwzAIOUWZ]) (?=\S)"), r"\1" + NBSP),
    # an abbreviation before its number or letter: art. 5, ust. 2, pkt 3, lit. a, § 1, nr 4, poz. 7, s. 12
    (re.compile(r"(?<![\w])(art\.|ust\.|pkt|lit\.|poz\.|par\.|nr|Nr|str\.|s\.|t\.|godz\.|ul\.|al\.|pl\.|§|§§|sygn\.(?: akt)?|Dz\. ?U\.|M\.P\.|k\.[a-z]\.(?:[a-z]\.)?) (?=[\d\[IVXLC§(]|[a-z]\)?(?:\W|$))"), r"\1" + NBSP),
    # a number before its unit: 2026 r., 100 zł, 12 %, 30 dni, 5 tys.
    (re.compile(r"(\d) (?=(?:r\.|rok\w*|zł|złotych|gr|PLN|EUR|USD|%|tys\.|mln|mld|dni|lat|m-cy|godz\.|km|kg|m²|ha)(?![\w]))"), r"\1" + NBSP),
    # inside a number: 1 000 000,00
    (re.compile(r"(?<![\d,.])(\d{1,3}) (?=\d{3}(?:[ ,.]\d|\D|$))"), r"\1" + NBSP),
    # a day before its month: 13 października 2026
    (re.compile(r"(?<!\d)(\d{1,2}) (?=(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)\b)"), r"\1" + NBSP),
    # an initial before the name: J. Kowalski
    (re.compile(r"(?<![\w])([" + _UP + r"]\.) (?=[" + _UP + r"][" + _LO + r"])"), r"\1" + NBSP),
]

def typographic(text):
    if " " not in text:
        return text
    for pattern, replacement in TYPO_RULES:
        # Twice: "w i z" (one-letter words in a row) and "1 000 000" overlap.
        text = pattern.sub(replacement, pattern.sub(replacement, text))
    return text

# A field the author left to fill in ("[Miejscowość]", "[Kwota]", "[UZUPEŁNIJ: NIP]"): highlighted
# in yellow in the file, so it is not missed before signing. The same fields as the completeness
# warning (document-completeness.ts); aliases of the anonymizer and editorial marks ("[...]",
# "[sic]") and verification markers ("[VER: …]") are not fields. The text itself does not change.
FILL_RE = re.compile(
    r"\[(?!(?:LM)?PII:|LEXDOC(?:REF)?:|(?i:sic)\]|(?:\.\.\.|\u2026)\]"
    # a verification marker (verification-markers.ts), stripped from the file, never a field
    r"|(?:VER(?:-FRAGMENT|-TREŚĆ)?|KALIBRACJA|BLOKADA|KOTWICA-TEKSTOWA|KOTWICA-URZĘDOWA|TREŚĆ|NIEWERYFIKOWANE|CASE-QUOTE|CASE-SUPPORT)(?::[^\]\r\n]*)?\])"
    r"(?:(?i:UZUPEŁNIJ|Sąd do ustalenia|SĄD DO SPRAWDZENIA)\b[^\[\]\r\n]{0,240}|[^\[\]\r\n]{1,48})\]")
# Run properties after which w:highlight comes in CT_RPr's sequence.
RPR_AFTER_HIGHLIGHT_RE = re.compile(r"<w:(?:u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang|eastAsianLayout|specVanish|oMath)\b")

def with_highlight(rpr):
    mark = '<w:highlight w:val="yellow"/>'
    if not rpr:
        return "<w:rPr>%s</w:rPr>" % mark
    found = RPR_AFTER_HIGHLIGHT_RE.search(rpr)
    at = found.start() if found else rpr.rindex("</w:rPr>")
    return rpr[:at] + mark + rpr[at:]

def fill_pieces(text):
    """The text split into (piece, is_field)."""
    pieces, at = [], 0
    for match in FILL_RE.finditer(text):
        if match.start() > at:
            pieces.append((text[at:match.start()], False))
        pieces.append((match.group(0), True))
        at = match.end()
    if at < len(text) or not pieces:
        pieces.append((text[at:], False))
    return pieces

def docx_text_run(text, rpr=""):
    if "[" in text and FILL_RE.search(text):
        return "".join(docx_plain_run(piece, with_highlight(rpr) if field else rpr) for piece, field in fill_pieces(text))
    return docx_plain_run(text, rpr)

def docx_plain_run(text, rpr=""):
    # A tab in the text is a tab in the document (a literal tab in w:t is shown as a space).
    parts = []
    for index, piece in enumerate(text.split("\t")):
        if index:
            parts.append("<w:tab/>")
        if piece:
            piece = typographic(piece)
            xml_space = ' xml:space="preserve"' if piece[:1].isspace() or piece[-1:].isspace() else ""
            parts.append("<w:t%s>%s</w:t>" % (xml_space, escape(piece)))
    return "<w:r>%s%s</w:r>" % (rpr, "".join(parts) or "<w:t></w:t>")

RPR_LEAD_RE = re.compile(r"^<w:rPr>((?:<w:rStyle [^>]*/>)?(?:<w:rFonts [^>]*/>)?)")

def with_emphasis(rpr, bold=False, italic=False):
    """The run properties with bold and italic added, in the schema's order (rStyle, rFonts, b,
    i, then the rest): a party's name, a label such as "Dotyczy:", a quoted phrase."""
    marks = ("<w:b/>" if bold and "<w:b/>" not in rpr else "") + ("<w:i/>" if italic and "<w:i/>" not in rpr else "")
    if not marks:
        return rpr
    if not rpr:
        return "<w:rPr>%s</w:rPr>" % marks
    return RPR_LEAD_RE.sub(lambda m: "<w:rPr>" + m.group(1) + marks, rpr, count=1)

def with_bold(rpr):
    return with_emphasis(rpr, bold=True)

# The footnotes of the document being rendered (render_docx sets the list; ids from 1).
DOCX_FOOTNOTES = None
# Whether the letter's signature block shows the signature image: None (not this document),
# False (to show), True (shown: its media part goes into the package).
DOCX_SIGNATURE_USED = [None]
# Its margin comments (notes, ids from 0) and its tracked changes (ids from 1000).
DOCX_COMMENTS = None
DOCX_REVISIONS = [0]
# Author and date of the proposed changes and comments (the day of rendering, so two renderings
# of a day are the same file).
REVISION_AUTHOR = "Lex Machina"

def revision_date():
    return datetime.date.today().isoformat() + "T00:00:00Z"
# The table of contents of the document being rendered: (level, text) of its sections.
DOCX_TOC = None
ODT_AST = [None]

def toc_entries(ast):
    """Sections of the document (levels 2 and 3; level 1 is the title), as the TOC field lists them."""
    entries = []
    for block in (ast or {}).get("blocks") or []:
        if block.get("type") == "heading" and int(block.get("level", 1)) in (2, 3):
            text = inline_text(block.get("content")).strip()
            if text:
                entries.append((int(block.get("level")), text))
    return entries

def docx_toc(entries):
    """A Word TOC field (\\o "2-3") with the sections as its current result: Word fills in the
    page numbers when the field is updated (w:dirty asks it to on opening)."""
    head = '<w:p><w:pPr><w:pStyle w:val="TOCHeading"/></w:pPr><w:r><w:t>Spis treści</w:t></w:r></w:p>'
    begin = ('<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "2-3" \\h \\z \\u </w:instrText></w:r>'
             '<w:r><w:fldChar w:fldCharType="separate"/></w:r>')
    end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
    if not entries:
        return head + "<w:p>%s%s</w:p>" % (begin, end)
    out = []
    for index, (level, text) in enumerate(entries):
        runs = docx_text_run(text)
        if index == 0:
            runs = begin + runs
        if index == len(entries) - 1:
            runs += end
        out.append('<w:p><w:pPr><w:pStyle w:val="TOC%d"/></w:pPr>%s</w:p>' % (level, runs))
    return head + "".join(out)

TOC_STYLES = ('<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'
              '<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:jc w:val="left"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'
              '<w:pPr><w:spacing w:after="60"/><w:jc w:val="left"/></w:pPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="TOC3"><w:name w:val="toc 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'
              '<w:pPr><w:spacing w:after="60"/><w:ind w:left="440"/><w:jc w:val="left"/></w:pPr></w:style>')

FOOTNOTE_STYLES = ('<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/>'
                   '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>'
                   '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>')

COMMENT_STYLES = ('<w:style w:type="paragraph" w:styleId="CommentText"><w:name w:val="annotation text"/><w:basedOn w:val="Normal"/>'
                  '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>'
                  '<w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/><w:rPr><w:sz w:val="16"/><w:szCs w:val="16"/></w:rPr></w:style>')

def docx_comments_xml(notes):
    body = []
    for cid, note in enumerate(notes):
        body.append('<w:comment w:id="%d" w:author="%s" w:date="%s" w:initials="LM"><w:p><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>'
                    '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>%s</w:p></w:comment>'
                    % (cid, REVISION_AUTHOR, revision_date(), docx_runs(note)))
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">%s</w:comments>') % "".join(body)

def docx_footnotes_xml(notes):
    body = ['<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>',
            '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>']
    for index, content in enumerate(notes, start=1):
        body.append('<w:footnote w:id="%d"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>'
                    '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>'
                    '<w:r><w:t xml:space="preserve"> </w:t></w:r>%s</w:p></w:footnote>' % (index, docx_runs(content)))
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">%s</w:footnotes>') % "".join(body)

def docx_runs(nodes, rpr=""):
    runs = []
    for node in nodes or []:
        t = node.get("type")
        if t == "footnote":
            # The note's number in the text; its content goes to word/footnotes.xml.
            if DOCX_FOOTNOTES is None:
                raise ValueError("AST_FOOTNOTE_INVALID")
            DOCX_FOOTNOTES.append(node.get("content") or [])
            runs.append('<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="%d"/></w:r>' % len(DOCX_FOOTNOTES))
            continue
        if t == "revision":
            # A tracked change: inserted runs in w:ins, deleted ones in w:del with w:delText.
            DOCX_REVISIONS[0] += 1
            inner = docx_runs(node.get("content"), rpr)
            tag = "w:ins" if node.get("kind") == "insert" else "w:del"
            if tag == "w:del":
                inner = re.sub(r"<w:t(\s[^>]*)?>", lambda m: "<w:delText%s>" % (m.group(1) or ""), inner).replace("</w:t>", "</w:delText>")
            runs.append('<%s w:id="%d" w:author="%s" w:date="%s">%s</%s>' % (tag, 999 + DOCX_REVISIONS[0], REVISION_AUTHOR, revision_date(), inner, tag))
            continue
        if t == "comment":
            # A margin comment on the words of content (word/comments.xml holds its note).
            if DOCX_COMMENTS is None:
                raise ValueError("AST_COMMENT_INVALID")
            cid = len(DOCX_COMMENTS)
            DOCX_COMMENTS.append(node.get("note") or [])
            runs.append('<w:commentRangeStart w:id="%d"/>%s<w:commentRangeEnd w:id="%d"/>'
                        '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="%d"/></w:r>'
                        % (cid, docx_runs(node.get("content"), rpr), cid, cid))
            continue
        text = node.get("text", "") if t == "text" else pii_ref_text(node) if t == "pii_ref" else node.get("label", "")
        node_rpr = with_emphasis(rpr, node.get("bold") is True, node.get("italic") is True) if t in ("text", "pii_ref") else rpr
        # A line break inside a text node (court address, parties) is a line break in the
        # document, not a space; each line is its own w:t (text extraction joins them with "\n").
        lines = text.split("\n")
        for index, line in enumerate(lines):
            if index:
                runs.append("<w:r>%s<w:br/></w:r>" % node_rpr)
            if line or len(lines) == 1:
                runs.append(docx_text_run(line, node_rpr))
    return "".join(runs)

def paragraph_revision(nodes):
    """"insert" or "delete" when the whole paragraph is one kind of tracked change (a new clause,
    a struck one): its paragraph mark is tracked too, so rejecting or accepting leaves no empty
    line. None otherwise."""
    kinds = set()
    for node in nodes or []:
        if node.get("type") == "text" and not (node.get("text") or "").strip():
            continue
        if node.get("type") != "revision":
            return None
        kinds.add(node.get("kind"))
    return kinds.pop() if len(kinds) == 1 else None

def docx_paragraph(nodes, style=None, extra_ppr="", rpr=""):
    style_xml = '<w:pStyle w:val="%s"/>' % style if style else ""
    mark = ""
    whole = paragraph_revision(nodes) if DOCX_COMMENTS is not None else None
    if whole:
        DOCX_REVISIONS[0] += 1
        mark = '<w:rPr><w:%s w:id="%d" w:author="%s" w:date="%s"/></w:rPr>' % ("ins" if whole == "insert" else "del", 999 + DOCX_REVISIONS[0], REVISION_AUTHOR, revision_date())
    ppr = "<w:pPr>%s%s%s</w:pPr>" % (style_xml, extra_ppr, mark) if style_xml or extra_ppr or mark else ""
    return "<w:p>%s%s</w:p>" % (ppr, docx_runs(nodes, rpr))

AMOUNT_CELL_RE = re.compile(r"^\s*[-\u2212+]?\s*\d[\d\s\u00a0.]*(?:,\d{1,2})?\s*(?:z\u0142|PLN|EUR|USD|%)?\s*$")

def table_widths(rows, columns, total):
    """Column widths by the longest text in each column (the skill's rule: grid and cell widths in
    DXA, summing to the table's width), each between 8% and 75% of the width; equal when empty."""
    longest, word = [0] * columns, [0] * columns
    for row in rows:
        for index in range(min(columns, len(row))):
            text = " ".join(inline_plain(child.get("content")) or "" for child in (row[index].get("blocks") or []) if child.get("content"))
            longest[index] = max(longest[index], min(len(text), 60))
            word[index] = max([word[index]] + [min(len(part), 18) for part in text.split()])
    if not any(longest):
        return [total // columns] * columns
    high = total * 75 // 100
    # At least the column's longest word (about 125 DXA a letter in bold, with the cell's margins):
    # a header "Lokalizacja" broke into "Lokalizacj" and "a" (live pleading 2026-12-25).
    low = [max(total * 8 // 100, letters * 125 + 230) for letters in word]
    if sum(low) > total:
        low = [total * 8 // 100] * columns
    weights = [max(length, 4) for length in longest]
    # Clamp to the bounds, then share what is left among the columns not clamped, by weight.
    fixed = {}
    for _ in range(columns):
        free = [index for index in range(columns) if index not in fixed]
        room = total - sum(fixed.values())
        share = {index: room * weights[index] / sum(weights[i] for i in free) for index in free}
        clamped = {index: (low[index] if value < low[index] else high) for index, value in share.items() if value < low[index] or value > high}
        if not clamped:
            break
        fixed.update(clamped)
    widths = [int(fixed[index]) if index in fixed else int(share[index]) for index in range(columns)]
    widths[-1] += total - sum(widths)
    return widths

# Text width of an A4 page with 2.5 cm margins, in twentieths of a point.
DOCX_TEXT_WIDTH = 11906 - 2 * 1417

# Layout of a letter or pleading (pisma-proste-v2 M4-struktura): place and date on the right,
# the court or authority in the right half, the title centred in capitals, signature on the
# right. The AST has no alignment, so the header (blocks before the first level-1 heading)
# is recognised by its text; the text itself never changes (the validator compares it).
PLACE_DATE_RE = re.compile(r"^\s*(?:\[Miejscowo\w*,? data\]|[A-ZĄĆĘŁŃÓŚŹŻ][\w .ąćęłńóśźżĄĆĘŁŃÓŚŹŻ-]{1,40},?\s+(?:dnia\s+)?(?:\d{1,2}[ .]|\[))", re.UNICODE)
ADDRESSEE_RE = re.compile(
    r"^\s*(?:Do\s|Sąd|Wojewódzki Sąd|Naczelny Sąd|Trybunał|Prokurat|Komornik|Urząd|Naczelnik|Zakład Ubezpieczeń|"
    r"Kasa Rolniczego|Krajowa Izba|Samorządowe Kolegium|Dyrektor|Prezes|Rzecznik|Wójt|Burmistrz|Prezydent|Starosta|Wojewoda|"
    r"Inspektor|Państwowa Inspekcja|Krajowa Informacja|Izba Administracji|Komendant|Sz\.\s*P\.|Szanown)", re.UNICODE)
LETTER_TYPES = {"pleading", "letter"}
# A paragraph's role (letter-markup.ts) decides its layout, not its text.
ROLE_LAYOUT = {"place_date": "place_date", "basis": "center", "party": "party", "addressee": "addressee", "subject": "justify"}

def inline_plain(nodes):
    return "".join(node.get("text", "") if node.get("type") == "text"
                   else inline_plain(node.get("content")) if (node.get("type") == "revision" and node.get("kind") == "insert") or node.get("type") == "comment"
                   else "" if node.get("type") in ("revision", "footnote")
                   else node.get("label", "") for node in nodes or [])

def block_layout(ast):
    """Per block index: None, "right", "half" (right half of the page) or "center"."""
    layout = {}
    blocks = ast.get("blocks") or []
    kind = ast.get("documentType")
    if kind in LETTER_TYPES:
        title_seen = bool(ast.get("title"))
        for index, block in enumerate(blocks):
            t = block.get("type")
            if t == "heading" and int(block.get("level", 1)) == 1:
                layout[index] = "center"
                title_seen = True
                continue
            role = block.get("role") if t == "paragraph" else None
            if role:
                layout[index] = ROLE_LAYOUT.get(role)
                continue
            if title_seen or t != "paragraph":
                continue
            text = inline_plain(block.get("content"))
            if PLACE_DATE_RE.match(text) and len(text) < 90:
                layout[index] = "right"
            elif ADDRESSEE_RE.match(text):
                layout[index] = "half"
    elif kind == "contract":
        for index, block in enumerate(blocks):
            if block.get("type") != "heading":
                continue
            level = int(block.get("level", 1))
            text = inline_plain(block.get("content")).strip()
            if level == 1 or text.startswith("§"):
                layout[index] = "center"
    return layout

def closes_point(blocks):
    """Indexes of the paragraphs after a point's sub-points and before the next number of the same points: they
    end that point (a corrected contract, 2027-01-01) and stand under its text, not at the margin."""
    found = set()
    for index, block in enumerate(blocks):
        if block.get("type") != "list" or not block.get("ordered"):
            continue
        levels = block.get("levels") if isinstance(block.get("levels"), list) else []
        count = len(block.get("items") or [])
        if not count or len(levels) != count or levels[-1] not in (1, 2):
            continue
        after = index + 1
        while after < len(blocks) and blocks[after].get("type") == "paragraph" and not blocks[after].get("role"):
            after += 1
        following = blocks[after] if after < len(blocks) else {}
        if following.get("type") == "list" and following.get("ordered") and following.get("start") == (block.get("start") or 1) + levels.count(0):
            found.update(range(index + 1, after))
    return found

SIGN_LINE_RE = re.compile(r"(?:\u2026{2}|\.{5}|_{4})[\u2026._\s]*$")

def signs(block):
    """A signature block, or a short line to sign on ("Zamawiający: ………")."""
    if block.get("type") == "signature":
        return True
    if block.get("type") not in ("paragraph", "heading"):
        return False
    text = inline_plain(block.get("content")).strip()
    return len(text) <= 200 and bool(SIGN_LINE_RE.search(text))

def keep_with_next(xml):
    """The last paragraph of this block stays on the page of what follows it."""
    at = xml.rfind("<w:p>")
    if at < 0 or "<w:keepNext/>" in xml[at:]:
        return xml
    head, last = xml[:at], xml[at:]
    if last.startswith("<w:p><w:pPr>"):
        return head + re.sub(r'^<w:p><w:pPr>(<w:pStyle [^>]*/>)?', lambda m: m.group(0) + "<w:keepNext/>", last, count=1)
    return head + "<w:p><w:pPr><w:keepNext/></w:pPr>" + last[len("<w:p>"):]

def has_line_break(nodes):
    return any("\n" in (node.get("text", "") or "") for node in nodes or [] if node.get("type") == "text")

DOCX_ALIGN = {
    # The header of an office letter: a blank line's space after each block, the addressee
    # from 9 cm (the right half of the page), as in the office's templates.
    "place_date": '<w:spacing w:after="240"/><w:jc w:val="right"/>',
    "party": '<w:spacing w:after="240"/><w:jc w:val="left"/>',
    "addressee": '<w:spacing w:after="240"/><w:ind w:left="5103"/><w:jc w:val="left"/>',
    "left": '<w:jc w:val="left"/>',
    "justify": '<w:jc w:val="both"/>',
    "right": '<w:jc w:val="right"/>',
    "half": '<w:ind w:left="%d"/><w:jc w:val="left"/>' % ((11906 - 2 * 1417) // 2),
    "center": '<w:jc w:val="center"/>',
    # A table cell: no space after, never justified.
    "cell": '<w:spacing w:after="0"/><w:jc w:val="left"/>',
    "cell_right": '<w:spacing w:after="0"/><w:jc w:val="right"/>'
}

def docx_block(block, align=None, profile=None, lists=None, width=None):
    t = block.get("type")
    width = width or DOCX_TEXT_WIDTH
    # The right half of the page within this document's margins.
    extra = '<w:ind w:left="%d"/><w:jc w:val="left"/>' % (width // 2) if align == "half" else DOCX_ALIGN.get(align, "")
    if align == "point":
        extra = '<w:ind w:left="%d"/>' % (357 if profile == "lex-office-tnr-v1" else 720)
    if t == "heading":
        level = int(block.get("level", 1))
        # The title of a letter: centred, in capitals (formatting, the text is unchanged).
        return docx_paragraph(block.get("content"), "Heading%d" % level, extra, "<w:rPr><w:caps/></w:rPr>" if align == "center" and level == 1 else "")
    if t == "paragraph":
        # A justified line that ends with a manual break is stretched across the page.
        if not extra and has_line_break(block.get("content")):
            extra = '<w:jc w:val="left"/>'
        return docx_paragraph(block.get("content"), None, extra)
    if t == "quote":
        return docx_paragraph(block.get("content"), "Quote")
    if t == "signature":
        if DOCX_SIGNATURE_USED[0] is not None:
            picture = docx_signature_picture()
            if picture:
                DOCX_SIGNATURE_USED[0] = True
                return picture + docx_paragraph(block.get("content"), None, '<w:keepLines/><w:spacing w:before="0"/><w:jc w:val="right"/>')
        return docx_paragraph(block.get("content"), None, '<w:keepLines/><w:spacing w:before="480"/><w:jc w:val="right"/>')
    if t == "page_break":
        return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    if t == "toc":
        return docx_toc(DOCX_TOC or [])
    if t == "list":
        out = []
        ordered = bool(block.get("ordered"))
        # The first number of points running through the letter ("23." after a heading).
        start = block.get("start") if isinstance(block.get("start"), int) and block.get("start") >= 1 else 1
        if lists is not None:
            # "number": an ordered list whose sub-points are 1), 2) (not a), b)).
            lists.append(("number" if ordered and block.get("subStyle") == "number" else ordered, start))
            num_id = len(lists)
            levels = block.get("levels") if isinstance(block.get("levels"), list) else []
            for index, item in enumerate(block.get("items") or []):
                level = levels[index] if index < len(levels) and levels[index] in (0, 1, 2) else 0
                out.append(docx_paragraph(item, None, '<w:numPr><w:ilvl w:val="%d"/><w:numId w:val="%d"/></w:numPr>' % (level, num_id)))
            return "".join(out)
        # A table cell (no document numbering): the number as text.
        for index, item in enumerate(block.get("items") or [], start=start):
            # An office letter numbers its points "1)", as in the office's templates.
            prefix = (("%d) " if points_with_parenthesis(profile) else "%d. ") % index) if ordered else "• "
            nodes = [{"type": "text", "text": prefix}] + list(item)
            # Office letter: the number at the margin, the wrapped lines under the item's text.
            indent = '<w:ind w:left="357" w:hanging="357"/>' if profile == "lex-office-tnr-v1" else '<w:ind w:left="720" w:hanging="360"/>'
            out.append(docx_paragraph(nodes, None, indent))
        return "".join(out)
    if t == "table":
        # Declared columns of equal width within the margins: without w:tblGrid and cell
        # widths LibreOffice dropped all but the first column and the table left the page.
        source_rows = block.get("rows") or []
        columns = max([len(row) for row in source_rows] or [1]) or 1
        header_rows = block.get("headerRows") if isinstance(block.get("headerRows"), int) and 0 < block.get("headerRows") < len(source_rows) else 0
        widths = table_widths(source_rows, columns, width)
        rows = []
        for row_index, row in enumerate(source_rows):
            head = row_index < header_rows
            cells = []
            for index in range(columns):
                cell = row[index] if index < len(row) else {"blocks": []}
                children = cell.get("blocks") or []
                # An amount or a number alone in a cell lines up on the right (a calculation).
                right = not head and len(children) == 1 and children[0].get("type") == "paragraph" and AMOUNT_CELL_RE.match(inline_plain(children[0].get("content")) or "")
                # A cell's text left-aligned (justified it stretched across a narrow column), no space after.
                body = "".join(docx_block(child, "cell_right" if right else "cell") for child in children) or "<w:p/>"
                if head:
                    body = body.replace("<w:r><w:t", "<w:r><w:rPr><w:b/></w:rPr><w:t")
                shade = '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>' if head else ""
                cells.append('<w:tc><w:tcPr><w:tcW w:w="%d" w:type="dxa"/>%s</w:tcPr>%s</w:tc>' % (widths[index], shade, body))
            trpr = "<w:cantSplit/><w:tblHeader/>" if head else "<w:cantSplit/>"
            rows.append("<w:tr><w:trPr>%s</w:trPr>%s</w:tr>" % (trpr, "".join(cells)))
        grid = "".join('<w:gridCol w:w="%d"/>' % width for width in widths)
        # CT_TblPr order: tblW, tblBorders, tblLayout, tblCellMar (Word repairs a file out of order).
        return ('<w:tbl><w:tblPr><w:tblW w:w="%d" w:type="dxa"/>'
                '<w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders>'
                '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>'
                '<w:tblGrid>%s</w:tblGrid>%s</w:tbl><w:p/>') % (sum(widths), grid, "".join(rows))
    raise ValueError("AST_BLOCK_TYPE_UNSUPPORTED")

# A law office's letter (the office's templates): Times New Roman 12 throughout, single line
# spacing, 6 pt after a paragraph, title in capitals and sections in bold in the text size.
DOCX_OFFICE_STYLES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="pl-PL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:widowControl/><w:spacing w:after="120" w:line="276" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="160"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:caps/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="160"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="100"/><w:jc w:val="left"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="80"/><w:jc w:val="left"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:i/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120"/><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
</w:styles>"""

# Page margins (twentieths of a point): top, right, bottom, left.
PAGE_MARGINS = {"lex-office-tnr-v1": (1134, 1134, 1134, 1417)}

def docx_styles_for(profile):
    if profile == "lex-office-tnr-v1":
        return DOCX_OFFICE_STYLES
    if profile == "lex-classic-tnr-v1":
        return DOCX_STYLES.replace("Arial", "Times New Roman").replace('<w:sz w:val="23"/><w:lang', '<w:sz w:val="24"/><w:lang').replace('w:cs="Times New Roman"/><w:sz w:val="23"/>', 'w:cs="Times New Roman"/><w:sz w:val="24"/>')
    if profile == "lex-light-legal-design-v1":
        heading = '<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:jc w:val="left"/><w:outlineLvl w:val="0"/></w:pPr>'
        assert heading in DOCX_STYLES
        # analizator-umow-v1 legal design: section titles with a grey bottom rule.
        return DOCX_STYLES.replace(heading, '<w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="808080"/></w:pBdr><w:spacing w:before="240" w:after="120"/><w:jc w:val="left"/><w:outlineLvl w:val="0"/></w:pPr>', 1)
    return DOCX_STYLES

def odt_styles_for(profile):
    if profile == "lex-office-tnr-v1":
        tnr = ODT_STYLES.replace("Arial", "Times New Roman").replace('style:font-name="Times New Roman" fo:font-size="11.5pt"', 'style:font-name="Times New Roman" fo:font-size="12pt"')
        for size in ("16pt", "14pt", "12.5pt", "11.5pt"):
            tnr = tnr.replace('fo:font-size="%s"' % size, 'fo:font-size="12pt"')
        return (tnr.replace('fo:line-height="125%"', 'fo:line-height="115%"')
                .replace('fo:margin-top="2.5cm" fo:margin-bottom="2cm" fo:margin-left="2.5cm" fo:margin-right="2.5cm"',
                         'fo:margin-top="2cm" fo:margin-bottom="2cm" fo:margin-left="2.5cm" fo:margin-right="2cm"'))
    if profile == "lex-classic-tnr-v1":
        return ODT_STYLES.replace("Arial", "Times New Roman").replace('style:font-name="Times New Roman" fo:font-size="11.5pt"', 'style:font-name="Times New Roman" fo:font-size="12pt"')
    return ODT_STYLES

def read_template_entries(data):
    """The firm template's parts, with the size limits of read_zip and no part filter."""
    if len(data) > MAX_PACKAGE_BYTES:
        raise ValueError("DOCUMENT_PACKAGE_TOO_LARGE")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data), "r")
    except zipfile.BadZipFile:
        raise ValueError("TEMPLATE_PACKAGE_INVALID")
    with zf:
        entries = {}
        total = 0
        for info in zf.infolist():
            total += info.file_size
            if total > MAX_PACKAGE_BYTES * 4:
                raise ValueError("DOCUMENT_PACKAGE_EXPANSION_LIMIT")
            entries[info.filename] = zf.read(info.filename)
        return entries


# --- Fields of a firm's template ("papier firmowy z polami") -------------------------------
# {{data}}, {{miejscowość}}, {{adresat}}, {{sygnatura}}, {{tytuł}} in the template's headers,
# footers and body are filled; {{treść}} on its own line marks where the generated content
# goes. A field Word split over several runs (spell check, editing) is found across them.
FIELD_RE = re.compile(r"\{\{\s*([0-9A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż_ .-]{1,40}?)\s*\}\}", re.UNICODE)
FIELD_ALIASES = {
    "data": "data", "date": "data",
    "miejscowosc": "miejscowosc", "miejscowość": "miejscowosc", "miejsce": "miejscowosc",
    "adresat": "adresat", "odbiorca": "adresat",
    "sygnatura": "sygnatura", "sygn": "sygnatura", "sygnatura akt": "sygnatura",
    "tytul": "tytul", "tytuł": "tytul",
    "tresc": "tresc", "treść": "tresc", "content": "tresc",
    # The sender from Settings (Papier firmowy): a person's name or a firm's, and its address.
    "nadawca": "nadawca", "kancelaria": "nadawca", "uczestnik": "nadawca",
    "adres nadawcy": "adres_nadawcy", "adres_nadawcy": "adres_nadawcy", "adres kancelarii": "adres_nadawcy",
}
POLISH_MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia",
                 "września", "października", "listopada", "grudnia"]
SIGNATURE_RE = re.compile(r"Sygn(?:atura)?\.?\s*(?:akt)?\s*:?\s*([IVXLC]{1,6}\s+[A-Za-zĆŁŚŻŹćłśżź]{1,8}(?:\s+[A-Za-z]{1,4})?\s+\d{1,6}/\d{2,4})", re.UNICODE | re.IGNORECASE)
# The text of a run, a deleted run's text included (a tracked deletion keeps its words).
T_RE = re.compile(r"(<w:(?:t|delText)(?:\s[^>]*)?>)(.*?)(</w:(?:t|delText)>)", re.S)
P_RE = re.compile(r"<w:p[\s>].*?</w:p>", re.S)

def field_key(name):
    return FIELD_ALIASES.get(name.strip().lower())

def polish_date(day):
    return "%d %s %d r." % (day.day, POLISH_MONTHS[day.month - 1], day.year)

def unescape_xml(text):
    return text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'").replace("&amp;", "&")

def safe_inline_text(nodes):
    """Inline text for the fields only: a block of another shape gives no value, never an error."""
    try:
        return inline_text(nodes if isinstance(nodes, list) else [])
    except (ValueError, AttributeError, TypeError):
        return ""

def field_values(ast, today, extra=None):
    """Values of the fields from the document itself; what it does not say stays to fill in.
    extra: the sender from Settings and the case's signature (its card), used where the document
    does not say them."""
    blocks = ast.get("blocks") or []
    layout = block_layout(ast)
    values = {"data": polish_date(today)}
    extra = extra or {}
    sender = extra.get("sender") or {}
    if sender.get("name"):
        values["nadawca"] = sender["name"]
    if sender.get("address"):
        values["adres_nadawcy"] = sender["address"]
    title = safe_inline_text(ast.get("title")).strip()
    if not title:
        for block in blocks:
            if block.get("type") == "heading" and int(block.get("level", 1)) == 1:
                title = safe_inline_text(block.get("content")).strip()
                break
    if title:
        values["tytul"] = title
    for index, block in enumerate(blocks):
        if block.get("type") != "paragraph":
            continue
        text = safe_inline_text(block.get("content")).strip()
        where = layout.get(index)
        if "adresat" not in values and where in ("half", "addressee"):
            values["adresat"] = text
        if "miejscowosc" not in values and where in ("right", "place_date"):
            place = text.split(",", 1)[0].strip()
            if place and not place.startswith("["):
                values["miejscowosc"] = place
    whole = "\n".join(safe_inline_text(block.get("content")) for block in blocks if block.get("content"))
    match = SIGNATURE_RE.search(whole)
    if match:
        values["sygnatura"] = re.sub(r"\s+", " ", match.group(1))
    elif extra.get("caseSignature"):
        values["sygnatura"] = extra["caseSignature"]
    return values

def fill_fields(xml, values, used, allow_alias=True):
    """Fields in each paragraph of a WordprocessingML part, also when Word split one over
    several runs; everything else of the part stays byte for byte. A field the document does
    not answer becomes "[UZUPEŁNIJ: …]" (named to the user with the file)."""
    def value_for(name):
        key = field_key(name)
        value = values.get(key) if key else None
        if value and (allow_alias or not ALIAS_RE.search(value)):
            used.add(key)
            return value
        return "[UZUPEŁNIJ: %s]" % name.strip()
    def paragraph(match):
        part = match.group(0)
        nodes = list(T_RE.finditer(part))
        if not nodes:
            return part
        texts = [unescape_xml(node.group(2)) for node in nodes]
        whole = "".join(texts)
        if "{{" not in whole:
            return part
        found = list(FIELD_RE.finditer(whole))
        if not found:
            return part
        # Each field's replacement goes to the node where it starts; its other characters
        # are taken out of the nodes they stood in.
        bounds, start = [], 0
        for text in texts:
            bounds.append((start, start + len(text)))
            start += len(text)
        new = list(texts)
        offset_cut = [0] * len(texts)
        for field in reversed(found):
            replacement = value_for(field.group(1))
            f_start, f_end = field.span()
            for index, (b_start, b_end) in enumerate(bounds):
                if b_end <= f_start or b_start >= f_end:
                    continue
                cut_from = max(f_start, b_start) - b_start
                cut_to = min(f_end, b_end) - b_start
                text = new[index]
                insert = replacement if b_start <= f_start < b_end else ""
                new[index] = text[:cut_from] + insert + text[cut_to:]
        out, last = [], 0
        for node, text in zip(nodes, new):
            out.append(part[last:node.start()])
            tag = node.group(1)
            if "xml:space" not in tag:
                tag = tag[:-1] + ' xml:space="preserve">'
            out.append(tag + escape(text) + node.group(3))
            last = node.end()
        out.append(part[last:])
        return "".join(out)
    return P_RE.sub(paragraph, xml)

PPR_KEEP = {"jc": ("val",), "ind": ("left", "right", "start", "end", "firstLine", "hanging"),
            "spacing": ("before", "after", "line", "lineRule")}
RPR_KEEP = {"b": (), "i": (), "u": ("val",), "caps": (), "sz": ("val",), "szCs": ("val",),
            "color": ("val",), "rFonts": ("ascii", "hAnsi", "cs", "eastAsia")}

def safe_props(node, keep):
    out = []
    if node is None:
        return ""
    for child in node:
        name = child.tag.split("}")[-1]
        if name not in keep:
            continue
        attrs = "".join(' w:%s="%s"' % (attr, escape(child.attrib["{%s}%s" % (W_NS, attr)], {'"': "&quot;"}))
                        for attr in keep[name] if "{%s}%s" % (W_NS, attr) in child.attrib)
        if name in ("b", "i", "caps") and child.attrib.get("{%s}val" % W_NS) in ("0", "false"):
            continue
        out.append("<w:%s%s/>" % (name, attrs))
    return "".join(out)

def safe_paragraph(p, styles=None):
    """A paragraph of the template rebuilt from its text and plain formatting only: no
    pictures, fields, styles or namespaces of the template's package reach the document."""
    ppr = safe_props(p.find("{%s}pPr" % W_NS), PPR_KEEP)
    style = w_attr(p.find("{%s}pPr" % W_NS), "pStyle")
    if styles and style in styles.styles:
        ppr = '<w:pStyle w:val="%s"/>%s' % (style, ppr)
    runs = []
    for run in p.iter("{%s}r" % W_NS):
        rpr = safe_props(run.find("{%s}rPr" % W_NS), RPR_KEEP)
        pieces = []
        for child in run:
            name = child.tag.split("}")[-1]
            if name == "t" and child.text:
                pieces.append('<w:t xml:space="preserve">%s</w:t>' % escape(child.text))
            elif name == "tab":
                pieces.append("<w:tab/>")
            elif name in ("br", "cr"):
                pieces.append("<w:br/>")
        if pieces:
            runs.append("<w:r>%s%s</w:r>" % ("<w:rPr>%s</w:rPr>" % rpr if rpr else "", "".join(pieces)))
    return "<w:p>%s%s</w:p>" % ("<w:pPr>%s</w:pPr>" % ppr if ppr else "", "".join(runs))

def template_body(entries, styles=None):
    """The template's own paragraphs around the content marker {{treść}}: (before, after) as
    safe paragraphs, or None when the template has no marker (letterhead only)."""
    doc = ET.fromstring(entries["word/document.xml"])
    body = doc.find("{%s}body" % W_NS)
    paragraphs = [child for child in list(body) if child.tag == "{%s}p" % W_NS]
    texts = ["".join(t.text or "" for t in p.iter("{%s}t" % W_NS)) for p in paragraphs]
    marker = next((index for index, text in enumerate(texts)
                   if FIELD_RE.fullmatch(text.strip() or "x") and field_key(FIELD_RE.fullmatch(text.strip()).group(1)) == "tresc"), None)
    if marker is None:
        return None
    if len(paragraphs) > MAX_TEMPLATE_BODY_PARAGRAPHS:
        raise ValueError("TEMPLATE_BODY_TOO_LONG")
    return ([safe_paragraph(p, styles) for p in paragraphs[:marker]], [safe_paragraph(p, styles) for p in paragraphs[marker + 1:]])

MAX_TEMPLATE_BODY_PARAGRAPHS = 200

def template_letterhead(data, ast=None, today=None, extra=None, styles=None):
    """Headers, footers (with their images) and the page setup of the template's last
    section: what a firm's letterhead is. Fails closed (ValueError) on anything that would
    have to be copied blindly: an external link, a non-image relationship, a missing part."""
    ast = split_cover(ast)[1]
    entries = read_template_entries(data)
    if "word/document.xml" not in entries:
        raise ValueError("TEMPLATE_NOT_DOCX")
    doc = ET.fromstring(entries["word/document.xml"])
    body = doc.find("{%s}body" % W_NS)
    sect = body.find("{%s}sectPr" % W_NS) if body is not None else None
    if sect is None:
        raise ValueError("TEMPLATE_SECTION_MISSING")
    rels = {}
    if "word/_rels/document.xml.rels" in entries:
        for rel in ET.fromstring(entries["word/_rels/document.xml.rels"]).iter("{%s}Relationship" % PKG_REL_NS):
            rels[rel.attrib.get("Id")] = rel.attrib
    parts, media, references = [], [], []
    values = field_values(ast, today or datetime.date.today(), extra) if ast is not None else {}
    used = set()
    for ref in list(sect):
        kind = ref.tag.split("}")[1]
        if kind not in ("headerReference", "footerReference"):
            continue
        ref_type = ref.attrib.get("{%s}type" % W_NS, "default")
        if ref_type == "even":
            continue
        rel = rels.get(ref.attrib.get("{%s}id" % R_NS))
        if not rel or rel.get("TargetMode") == "External":
            raise ValueError("TEMPLATE_LETTERHEAD_RELATIONSHIP_INVALID")
        source = "word/" + rel.get("Target", "").lstrip("/").replace("word/", "", 1)
        if source not in entries or not re.match(r"^word/(?:header|footer)\d{1,3}\.xml$", source):
            raise ValueError("TEMPLATE_LETTERHEAD_PART_MISSING")
        if len(parts) >= MAX_LETTERHEAD_PARTS:
            raise ValueError("TEMPLATE_LETTERHEAD_TOO_MANY_PARTS")
        part_kind = "header" if kind == "headerReference" else "footer"
        name = "%s%d.xml" % (part_kind, 100 + len(parts))
        ET.fromstring(entries[source])
        part_xml = entries[source]
        if ast is not None:
            # Header and footer: no privacy symbols (only the body is restored), so a field whose
            # value names a person is left to fill in.
            part_xml = fill_fields(part_xml.decode("utf-8"), values, used, allow_alias=False).encode("utf-8")
            ET.fromstring(part_xml)
        if part_kind == "footer" and ref_type == "default":
            part_xml = with_page_number(part_xml)
        part_rels = None
        rels_source = "word/_rels/" + source.split("/", 1)[1] + ".rels"
        if rels_source in entries:
            rels_root = ET.fromstring(entries[rels_source])
            image_rels = []
            for prel in rels_root.iter("{%s}Relationship" % PKG_REL_NS):
                if prel.attrib.get("TargetMode") == "External":
                    raise ValueError("DOCUMENT_PACKAGE_EXTERNAL_RELATIONSHIP")
                if prel.attrib.get("Type") != REL_TYPE_BASE + "image":
                    raise ValueError("TEMPLATE_LETTERHEAD_RELATIONSHIP_UNSUPPORTED")
                target = "word/" + prel.attrib.get("Target", "").lstrip("/").replace("word/", "", 1)
                ext = target.rsplit(".", 1)[-1].lower().replace("jpg", "jpeg")
                if target not in entries or ext not in MEDIA_CONTENT_TYPES:
                    raise ValueError("TEMPLATE_LETTERHEAD_MEDIA_INVALID")
                if len(media) >= MAX_LETTERHEAD_MEDIA:
                    raise ValueError("TEMPLATE_LETTERHEAD_TOO_MANY_MEDIA")
                media_name = "media/lex_t%d.%s" % (len(media) + 1, ext)
                media.append(("word/" + media_name, entries[target], ext))
                image_rels.append((prel.attrib.get("Id", ""), media_name))
            # Written anew in the default namespace: OPC readers (LibreOffice) refuse the
            # "ns0:" prefixes ElementTree would give a re-serialized part.
            part_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                         '<Relationships xmlns="%s">%s</Relationships>' % (PKG_REL_NS, "".join(
                             '<Relationship Id="%s" Type="%simage" Target="%s"/>' % (escape(rid, {'"': "&quot;"}), REL_TYPE_BASE, target)
                             for rid, target in image_rels))).encode("utf-8")
        rid = "rIdT%d" % (len(parts) + 1)
        parts.append((part_kind, name, part_xml, part_rels, rid))
        references.append('<w:%s w:type="%s" r:id="%s"/>' % (kind, escape(ref_type, {'"': "&quot;"}), rid))
    def first(tag):
        node = sect.find("{%s}%s" % (W_NS, tag))
        return node.attrib if node is not None else None
    def number(attrs, key, default):
        value = (attrs or {}).get("{%s}%s" % (W_NS, key))
        return int(value) if value is not None and re.fullmatch(r"\d{1,6}", value) else default
    size, margins = first("pgSz"), first("pgMar")
    page = (number(size, "w", 11906), number(size, "h", 16838))
    pg_mar = tuple(number(margins, key, default) for key, default in
                   (("top", 1417), ("right", 1417), ("bottom", 1417), ("left", 1417), ("header", 720), ("footer", 567)))
    body_parts = template_body(entries, styles) if ast is not None else None
    before, after = body_parts if body_parts else ([], [])
    if body_parts:
        before = [fill_fields(p, values, used) for p in before]
        after = [fill_fields(p, values, used) for p in after]
    return {"parts": parts, "media": media, "references": references, "page": page, "margins": pg_mar,
            "titlePg": sect.find("{%s}titlePg" % W_NS) is not None,
            "before": before, "after": after, "body": body_parts is not None, "fields": sorted(used)}

# "Strona 2 z 5": fields (Word and LibreOffice compute them), so the number of pages of a
# pleading is visible on every page, as in the chat's documents.
PAGE_NUMBER_PARAGRAPH = ('<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">Strona </w:t></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve"> z </w:t></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r>'
                         '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>'
                         '</w:p>')
DOCX_FOOTER = DOCX_FOOTER_SHELL % PAGE_NUMBER_PARAGRAPH


def with_page_number(footer_xml):
    """The firm's footer keeps its content; a page number is added when it has none (user,
    2026-11-20: a letter on the letterhead carries page numbers)."""
    text = footer_xml.decode("utf-8") if isinstance(footer_xml, bytes) else footer_xml
    if re.search(r"\bPAGE\b", text) or "</w:ftr>" not in text:
        return footer_xml
    out = text.replace("</w:ftr>", PAGE_NUMBER_PARAGRAPH + "</w:ftr>", 1)
    ET.fromstring(out.encode("utf-8"))
    return out.encode("utf-8") if isinstance(footer_xml, bytes) else out


def xml_text(value):
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def image_size(data, ext):
    """Width and height in pixels of a PNG or JPEG, or None."""
    try:
        if ext == "png" and data[:8] == b"\x89PNG\r\n\x1a\n":
            return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
        if ext == "jpeg" and data[:2] == b"\xff\xd8":
            index = 2
            while index + 9 < len(data):
                if data[index] != 0xFF:
                    index += 1
                    continue
                marker = data[index + 1]
                length = int.from_bytes(data[index + 2:index + 4], "big")
                if marker in (0xC0, 0xC1, 0xC2):
                    return int.from_bytes(data[index + 7:index + 9], "big"), int.from_bytes(data[index + 5:index + 7], "big")
                index += 2 + length
    except (IndexError, ValueError):
        return None
    return None


LOGO_MEDIA = "media/lex_t999.%s"
LOGO_HEIGHT_EMU = 576000  # 1.6 cm

# A graphic signature or stamp from Settings, above the signature line of a letter (not of a
# pleading or a contract: those are signed by hand or with a qualified electronic signature).
# main sets it from the request: {"data", "ext"}.
SIGNATURE_IMAGE = [None]
SIGNATURE_MEDIA = "media/lex_t998.%s"
SIGNATURE_MAX_EMU = (2160000, 648000)  # 6 cm wide, 1.8 cm high at most
SIGNATURE_TYPES = ("letter",)

def signature_extent(image):
    """(cx, cy) in EMU of the signature image, its proportions kept, or None."""
    size = image_size(image["data"], image["ext"]) if image else None
    if not size or not size[0] or not size[1]:
        return None
    scale = min(SIGNATURE_MAX_EMU[0] / size[0], SIGNATURE_MAX_EMU[1] / size[1])
    return max(1, int(size[0] * scale)), max(1, int(size[1] * scale))

def docx_signature_picture():
    extent = signature_extent(SIGNATURE_IMAGE[0])
    if not extent:
        return ""
    cx, cy = extent
    return ('<w:p><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="0"/><w:jc w:val="right"/></w:pPr><w:r><w:drawing>'
            '<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="%d" cy="%d"/><wp:docPr id="901" name="Podpis"/>'
            '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
            '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="901" name="podpis"/><pic:cNvPicPr/></pic:nvPicPr>'
            '<pic:blipFill><a:blip r:embed="rIdSignature"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="%d" cy="%d"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>'
            '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>') % (cx, cy, cx, cy)


def sender_header(ast, extra):
    """The sender's letterhead when the firm has no template of its own (user, 2026-11-20): the
    logo, the participant's name (a person or a firm) and address from Settings, and the case's
    signature when the letter does not state it. (header xml, its rels or None, its media or None),
    or None without a sender."""
    sender = (extra or {}).get("sender") or {}
    name = (sender.get("name") or "").strip()
    if not name:
        return None
    lines = []
    rels, media = None, None
    logo = (extra or {}).get("logo") or {}
    if logo.get("data") and logo.get("ext") in ("png", "jpeg"):
        size = image_size(logo["data"], logo["ext"])
        if size and size[0] > 0 and size[1] > 0:
            height = LOGO_HEIGHT_EMU
            width = min(int(height * size[0] / size[1]), 5400000)
            target = LOGO_MEDIA % logo["ext"]
            media = ("word/" + target, logo["data"], logo["ext"])
            rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="%s">'
                    '<Relationship Id="rIdLogo" Type="%simage" Target="%s"/></Relationships>') % (PKG_REL_NS, REL_TYPE_BASE, target)
            lines.append(
                '<w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
                '<wp:extent cx="%d" cy="%d"/><wp:docPr id="900" name="Logo"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
                '<pic:pic><pic:nvPicPr><pic:cNvPr id="900" name="logo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
                '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="%d" cy="%d"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>'
                '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>' % (width, height, width, height))
    lines.append('<w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">%s</w:t></w:r></w:p>' % xml_text(name[:160]))
    for line in [item.strip() for item in (sender.get("address") or "").splitlines() if item.strip()][:3] + [item.strip() for item in (sender.get("contact") or "").splitlines() if item.strip()][:2]:
        lines.append('<w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">%s</w:t></w:r></w:p>' % xml_text(line[:200]))
    signature = ((extra or {}).get("caseSignature") or "").strip()
    whole = "\n".join(safe_inline_text(block.get("content")) for block in (ast.get("blocks") or []) if block.get("content"))
    if signature and not SIGNATURE_RE.search(whole):
        lines.append('<w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">Sygn. akt %s</w:t></w:r></w:p>' % xml_text(signature[:60]))
    # A rule under the letterhead.
    lines[-1] = lines[-1].replace("<w:pPr>", '<w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="808080"/></w:pBdr>', 1)
    xml = ('<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
           'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
           'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
           'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
           'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">%s</w:hdr>' % "".join(lines))
    ET.fromstring(xml.encode("utf-8"))
    return xml, rels, media


# --- Layout written by the model (Settings: "Plik Word składa: model") ----------------------
# The docx skill's way of using a template: unpack it, write word/document.xml in its styles, pack.
# The model writes the paragraphs' XML; where a paragraph's text goes it puts the paragraph's number
# ({{P7}}, or {{P7-12}} for neighbours formatted alike). The application puts the text in, so no
# word, amount or name of the document can change on the way, and the model sees neither: it gets
# each paragraph's role and shape, letters as "x" (masked_text).
LAYOUT_UNIT_RE = re.compile(r"\{\{P(\d{1,4})(?:-P?(\d{1,4}))?\}\}")
MAX_LAYOUT_CHARS = 400_000
SHAPE_WORDS = set("""pozew pozwu pozwie wezwanie wniosek wnoszę wnosimy zażalenie apelacja sprzeciw odpowiedź odwołanie skarga umowa umowy aneks
porozumienie regulamin opinia pełnomocnictwo pismo procesowe sąd sądu okręgowy rejonowy apelacyjny administracyjny najwyższy wydział cywilny gospodarczy pracy karny
powód powoda powódka pozwany pozwanego pozwana wnioskodawca uczestnik strona strony strony: pełnomocnik adwokat radca prawny adres uzasadnienie żądanie żądania
petitum dowód dowody załącznik załączniki podpis data miejscowość dotyczy sygnatura sygn. akt sygn. wartość przedmiotu sporu wps opłata zapłatę zapłata zapłaty o
do na od w z i oraz art. ust. pkt § paragraf rozdział część wstęp wnioski podstawa prawna stan faktyczny zawarta pomiędzy zwany zwaną dalej zamawiający wykonawca
niniejszym imieniem mocodawcy szanowni państwo poważaniem""".split())

def masked_text(text, limit=70):
    """The shape of a text without its content: letters x/X, digits 0; generic words of a legal
    document stay, so its role can be read."""
    out = []
    for token in re.split(r"(\s+)", text.replace("\n", " / ")[:limit]):
        if token.lower().strip(",.:;()[]") in SHAPE_WORDS or token.lower() in SHAPE_WORDS:
            out.append(token)
        else:
            out.append("".join("0" if c.isdigit() else ("X" if c.isupper() else "x") if c.isalpha() else c for c in token))
    return "".join(out)

def w_attr(node, tag, attr="val"):
    child = node.find("{%s}%s" % (W_NS, tag)) if node is not None else None
    return child.attrib.get("{%s}%s" % (W_NS, attr)) if child is not None else None

class TemplateStyles:
    """The template's paragraph styles, its numbering and theme, as they go into the file."""
    def __init__(self, entries):
        if "word/styles.xml" not in entries:
            raise ValueError("TEMPLATE_STYLES_MISSING")
        self.styles_xml = entries["word/styles.xml"].decode("utf-8-sig")
        root = ET.fromstring(self.styles_xml.encode("utf-8"))
        # Appending to the part needs its usual prefix; a relationship in it would point nowhere.
        if not re.search(r"<w:styles[\s>]", self.styles_xml) or "</w:styles>" not in self.styles_xml or re.search(r"\sr:(?:id|embed|link)=", self.styles_xml):
            raise ValueError("TEMPLATE_STYLES_UNSUPPORTED")
        self.all_ids, self.styles, self.default = set(), {}, None
        for style in root.iter("{%s}style" % W_NS):
            sid = style.attrib.get("{%s}styleId" % W_NS, "")
            self.all_ids.add(sid)
            if style.attrib.get("{%s}type" % W_NS) != "paragraph" or not re.fullmatch(r"[\w.\-]{1,80}", sid, re.UNICODE):
                continue
            self.styles[sid] = style
            if style.attrib.get("{%s}default" % W_NS) in ("1", "true"):
                self.default = sid
        numbering = entries.get("word/numbering.xml")
        self.numbering_xml = numbering.decode("utf-8-sig") if numbering else ""
        if self.numbering_xml and (not re.search(r"<w:numbering[\s>]", self.numbering_xml) or "numPicBullet" in self.numbering_xml or re.search(r"\sr:(?:id|embed|link)=", self.numbering_xml)):
            raise ValueError("TEMPLATE_NUMBERING_UNSUPPORTED")
        theme = "word/theme/theme1.xml"
        self.theme = entries[theme] if theme in entries and "word/theme/_rels/theme1.xml.rels" not in entries else None
        if self.theme is not None:
            ET.fromstring(self.theme)

    def effective(self, sid, read):
        seen = set()
        while sid in self.styles and sid not in seen:
            seen.add(sid)
            value = read(self.styles[sid])
            if value is not None:
                return value
            sid = w_attr(self.styles[sid], "basedOn")
        return None

    def numbered(self, sid):
        def read(style):
            ppr = style.find("{%s}pPr" % W_NS)
            numpr = ppr.find("{%s}numPr" % W_NS) if ppr is not None else None
            return None if numpr is None else (w_attr(numpr, "numId") or "0") != "0"
        return bool(self.effective(sid or self.default, read))

    def align(self, sid):
        return self.effective(sid or self.default, lambda style: w_attr(style.find("{%s}pPr" % W_NS), "jc"))

    def describe(self, sid):
        style = self.styles[sid]
        ppr, rpr = style.find("{%s}pPr" % W_NS), style.find("{%s}rPr" % W_NS)
        out = {"id": sid, "name": w_attr(style, "name") or sid, "basedOn": w_attr(style, "basedOn"),
               "pPr": safe_props(ppr, PPR_KEEP), "rPr": safe_props(rpr, RPR_KEEP)}
        if self.numbered(sid):
            out["numbered"] = True
        return {key: value for key, value in out.items() if value}

    def missing(self, fragment):
        """The styles of a fragment of Lex the template does not define (footnotes, comments, TOC)."""
        return "".join(m.group(0) for m in re.finditer(r'<w:style [^>]*w:styleId="([^"]+)".*?</w:style>', fragment, re.S) if m.group(1) not in self.all_ids)

def layout_units(ast, skip=()):
    """The document's parts in order: (block, its index); the title first."""
    units = [({"type": "title", "content": ast["title"]}, None)] if ast.get("title") else []
    return units + [(block, index) for index, block in enumerate(ast.get("blocks") or []) if index not in skip]

def layout_outline(ast, template, letterhead):
    """What the model gets to write the layout: the template's styles and sample paragraphs and the
    document's parts, with no word of either beyond the generic ones."""
    ast = split_cover(ast)[1]
    styles = TemplateStyles(template)
    body = ET.fromstring(template["word/document.xml"]).find("{%s}body" % W_NS)
    sample, used = [], []
    for child in list(body):
        kind = child.tag.split("}")[-1]
        if kind == "tbl":
            sample.append({"table": True})
        if kind != "p":
            continue
        ppr = child.find("{%s}pPr" % W_NS)
        sid = w_attr(ppr, "pStyle") or styles.default or ""
        if sid in styles.styles and sid not in used:
            used.append(sid)
        run = next((r for r in child.iter("{%s}r" % W_NS) if "".join(t.text or "" for t in r.iter("{%s}t" % W_NS)).strip()), None)
        item = {"style": sid, "pPr": safe_props(ppr, PPR_KEEP), "rPr": safe_props(run.find("{%s}rPr" % W_NS), RPR_KEEP) if run is not None else "",
                "text": masked_text("".join(t.text or "" for t in child.iter("{%s}t" % W_NS)))}
        sample.append({key: value for key, value in item.items() if value} if item["text"].strip() else {"empty": True, "style": sid})
    ids = used + [sid for sid in styles.styles if sid not in used]
    layout = block_layout(ast)
    units = []
    for number, (block, index) in enumerate(layout_units(ast, letterhead_skip(ast, letterhead)), start=1):
        unit = {"n": number, "type": block.get("type")}
        if block.get("type") == "heading":
            unit["level"] = int(block.get("level", 1))
        role = block.get("role") or (layout.get(index) if index is not None else None)
        if role:
            unit["role"] = role
        if block.get("type") == "list":
            unit["items"] = len(block.get("items") or [])
            unit["ordered"] = bool(block.get("ordered"))
        elif block.get("content"):
            text = safe_inline_text(block.get("content"))
            unit["text"], unit["chars"] = masked_text(text), len(text)
        units.append(unit)
    return {"documentType": ast.get("documentType"), "styles": [styles.describe(sid) for sid in ids[:60]], "sample": sample[:120], "units": units}

LAYOUT_PPR = ("pStyle", "keepNext", "keepLines", "pageBreakBefore", "spacing", "ind", "jc")
LAYOUT_RPR = ("rFonts", "b", "i", "caps", "smallCaps", "color", "sz", "szCs", "u")
LAYOUT_ATTRS = {"pStyle": ("val",), "spacing": PPR_KEEP["spacing"], "ind": PPR_KEEP["ind"], "jc": ("val",), "rFonts": ("ascii", "hAnsi", "cs", "eastAsia"),
                "color": ("val",), "sz": ("val",), "szCs": ("val",), "u": ("val",)}
LAYOUT_VALUES = {"jc": re.compile(r"left|right|center|both|start|end"), "color": re.compile(r"auto|[0-9A-Fa-f]{6}"), "u": re.compile(r"single|double|none"),
                 "sz": re.compile(r"\d{1,3}"), "szCs": re.compile(r"\d{1,3}"), "spacing": re.compile(r"-?\d{1,5}|auto|exact|atLeast"), "ind": re.compile(r"-?\d{1,5}"),
                 "rFonts": re.compile(r"[\w .\-]{1,60}", re.UNICODE)}

def layout_props(node, order, styles):
    """The properties the model wrote, rebuilt from the allowed ones in the schema's order."""
    found = {}
    for child in list(node) if node is not None else []:
        name = child.tag.split("}")[-1]
        if child.tag != "{%s}%s" % (W_NS, name) or name not in order:
            raise ValueError("LAYOUT_PROPERTY_FORBIDDEN:%s" % name[:30])
        attrs = []
        for attr, value in child.attrib.items():
            key = attr.split("}")[-1]
            if name not in LAYOUT_ATTRS:
                if key == "val" and value in ("0", "false"):
                    break
                continue
            if key not in LAYOUT_ATTRS[name]:
                raise ValueError("LAYOUT_ATTRIBUTE_FORBIDDEN:%s %s" % (name, key[:30]))
            if name == "pStyle":
                if value not in styles.styles:
                    raise ValueError("LAYOUT_STYLE_UNKNOWN:%s" % value[:60])
            elif not LAYOUT_VALUES[name].fullmatch(value):
                raise ValueError("LAYOUT_VALUE_INVALID:%s" % name)
            attrs.append(' w:%s="%s"' % (key, escape(value, {'"': "&quot;"})))
        else:
            found[name] = "<w:%s%s/>" % (name, "".join(attrs))
            if name == "pStyle":
                found["style"] = child.attrib.get("{%s}val" % W_NS)
            if name == "jc":
                found["align"] = child.attrib.get("{%s}val" % W_NS)
    return found

def parse_layout(xml, count, styles):
    """The model's document.xml: (number or None for an empty line or a page break, pPr, rPr) in order; every part of the document once."""
    if len(xml) > MAX_LAYOUT_CHARS or "<!" in xml:
        raise ValueError("LAYOUT_XML_INVALID")
    inner = re.search(r"<w:body[^>]*>(.*)</w:body>", xml, re.S)
    inner = re.sub(r"<w:sectPr\b.*?</w:sectPr>|<w:sectPr\b[^>]*/>", "", inner.group(1) if inner else xml, flags=re.S)
    try:
        root = ET.fromstring(('<body xmlns:w="%s">%s</body>' % (W_NS, inner)).encode("utf-8"))
    except ET.ParseError as exc:
        raise ValueError("LAYOUT_XML_INVALID:%s" % exc)
    out, expected = [], 1
    for p in list(root):
        if p.tag != "{%s}p" % W_NS:
            raise ValueError("LAYOUT_ELEMENT_FORBIDDEN:%s" % p.tag.split("}")[-1][:30])
        ppr_node, rpr_node, page_break = None, None, False
        for node in p.iter():
            name = node.tag.split("}")[-1]
            if node is p or name == "t":
                continue
            if name == "pPr":
                ppr_node = node
            elif name == "rPr" and rpr_node is None:
                rpr_node = node
            elif name == "br":
                page_break = page_break or node.attrib.get("{%s}type" % W_NS) == "page"
            elif name != "r" and name not in LAYOUT_PPR and name not in LAYOUT_RPR:
                raise ValueError("LAYOUT_ELEMENT_FORBIDDEN:%s" % name[:30])
        ppr = layout_props(ppr_node, LAYOUT_PPR, styles)
        rpr = layout_props(rpr_node, LAYOUT_RPR, styles)
        text = "".join(p.itertext()).strip()
        marker = LAYOUT_UNIT_RE.fullmatch(text)
        if not marker:
            if text:
                raise ValueError("LAYOUT_TEXT_FORBIDDEN")
            out.append((None, ppr, "PAGE" if page_break else rpr))
            continue
        first, last = int(marker.group(1)), int(marker.group(2) or marker.group(1))
        if first != expected or last < first or last > count:
            raise ValueError("LAYOUT_ORDER:expected P%d of %d, got %s" % (expected, count, text[:24]))
        out.extend((number, ppr, rpr) for number in range(first, last + 1))
        expected = last + 1
    if expected != count + 1:
        raise ValueError("LAYOUT_INCOMPLETE:missing P%d-P%d" % (expected, count))
    return out

def layout_body(xml, units, styles, profile, lists, width):
    body, breaks = [], 0
    for number, ppr, rpr in parse_layout(xml, len(units), styles):
        if number is None:
            # An empty line of the template's layout; a few, never pages of them.
            breaks += 1
            if breaks <= len(units) + 20:
                body.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>' if rpr == "PAGE" else "<w:p>%s</w:p>" % ("<w:pPr>%s</w:pPr>" % "".join(ppr.get(key, "") for key in LAYOUT_PPR) if ppr else ""))
            continue
        block = units[number - 1][0]
        kind = block.get("type")
        if kind in ("table", "toc", "page_break"):
            body.append(docx_block(block, None, profile, lists, width))
            continue
        runs = "".join(rpr.get(key, "") for key in LAYOUT_RPR)
        runs = "<w:rPr>%s</w:rPr>" % runs if runs else ""
        head = "".join(ppr.get(key, "") for key in LAYOUT_PPR[:4])
        if kind == "list":
            # The points stay a Word list with the document's own numbers; the indents are the list's.
            lists.append(("number" if block.get("ordered") and block.get("subStyle") == "number" else bool(block.get("ordered")),
                          block.get("start") if isinstance(block.get("start"), int) and block.get("start") >= 1 else 1))
            levels = block.get("levels") if isinstance(block.get("levels"), list) else []
            for index, item in enumerate(block.get("items") or []):
                level = levels[index] if index < len(levels) and levels[index] in (0, 1, 2) else 0
                body.append(docx_paragraph(item, None, '%s<w:numPr><w:ilvl w:val="%d"/><w:numId w:val="%d"/></w:numPr>%s%s' % (
                    head, level, LEX_NUM_OFFSET + len(lists), ppr.get("spacing", ""), ppr.get("jc", "")), runs))
            continue
        align = ppr.get("jc", "")
        # A justified line that ends with a manual break is stretched across the page.
        if has_line_break(block.get("content")) and (ppr.get("align") or styles.align(ppr.get("style"))) == "both":
            align = '<w:jc w:val="left"/>'
        # The document names its own numbers; a style that numbers by itself would double them.
        off = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>' if styles.numbered(ppr.get("style")) else ""
        if kind == "signature" and DOCX_SIGNATURE_USED[0] is not None:
            picture = docx_signature_picture()
            if picture:
                DOCX_SIGNATURE_USED[0] = True
                body.append(picture)
        body.append(docx_paragraph(block.get("content"), None, head + off + ppr.get("spacing", "") + ppr.get("ind", "") + align, runs))
    return body

# Lex's lists in a file that keeps the template's numbering: their own ids, above the template's.
LEX_NUM_OFFSET = 9000

def merged_numbering(own, lists, profile):
    lex = docx_numbering(lists, profile)
    if not lists:
        return own or lex
    lex = re.sub(r'(w:abstractNumId(?: w:val)?=")(\d+)"', lambda m: '%s%d"' % (m.group(1), LEX_NUM_OFFSET + int(m.group(2))), lex)
    lex = re.sub(r'(<w:num w:numId=")(\d+)"', lambda m: '%s%d"' % (m.group(1), LEX_NUM_OFFSET + int(m.group(2))), lex)
    if not own:
        return lex
    abstracts = "".join(re.findall(r"<w:abstractNum .*?</w:abstractNum>", lex, re.S))
    nums = "".join(re.findall(r"<w:num .*?</w:num>", lex, re.S))
    if re.search(r"<w:numbering[^>]*/>\s*$", own):
        return lex
    # Schema order: the abstract lists, the lists, then w:numIdMacAtCleanup.
    first = re.search(r"<w:num[\s>]|<w:numIdMacAtCleanup|</w:numbering>", own).start()
    own = own[:first] + abstracts + own[first:]
    last = re.search(r"<w:numIdMacAtCleanup|</w:numbering>", own).start()
    return own[:last] + nums + own[last:]

def letterhead_skip(ast, letterhead):
    """Blocks the template's own place, date and addressee replace (a block with a privacy symbol
    stays: the file must keep every symbol of the document)."""
    skip = set()
    if not (letterhead and letterhead.get("body")):
        return skip
    layout = block_layout(ast)
    fields = set(letterhead.get("fields") or [])
    for index, block in enumerate(ast.get("blocks") or []):
        where = layout.get(index)
        text = safe_inline_text(block.get("content"))
        if not text or ALIAS_RE.search(text) or "[LMPII:" in text:
            continue
        if (where in ("half", "addressee") and "adresat" in fields) or (where in ("right", "place_date") and ("data" in fields or "miejscowosc" in fields)):
            skip.add(index)
    return skip

DRAFT_NOTICE = "PROJEKT – NIE SKŁADAĆ"

def split_cover(ast):
    """The draft's notice page (draftCover in the runtime) and the letter without it: the letter keeps its own first
    page, with its letterhead and page number 1, and is laid out as if the notice were not there."""
    blocks = ast.get("blocks") or [] if isinstance(ast, dict) else []
    end = next((index for index, block in enumerate(blocks[:4]) if isinstance(block, dict) and block.get("type") == "page_break"), None)
    if end is None or not safe_inline_text(blocks[0].get("content")).startswith(DRAFT_NOTICE):
        return [], ast
    return blocks[:end], {**ast, "blocks": blocks[end + 1:]}

def docx_cover(blocks, sect):
    """A section of its own, without headers and footers; the letter's section counts its pages from 1."""
    if not blocks:
        return "", sect
    page = re.sub(r"<w:(?:header|footer)Reference\b[^>]*/>|<w:titlePg/>", "", sect)
    parts = [docx_paragraph(block.get("content")) for block in blocks]
    return "".join(parts) + "<w:p><w:pPr>%s</w:pPr></w:p>" % page, re.sub(r"(<w:pgMar\b[^>]*/>)", r'\1<w:pgNumType w:start="1"/>', sect, count=1)

def render_docx(ast, letterhead=None, sender_extra=None):
    global DOCX_FOOTNOTES, DOCX_TOC, DOCX_COMMENTS
    DOCX_FOOTNOTES = []
    DOCX_COMMENTS = []
    DOCX_REVISIONS[0] = 0
    CONTRACT_POINTS[0] = ast.get("documentType") == "contract"
    DOCX_SIGNATURE_USED[0] = False if SIGNATURE_IMAGE[0] and ast.get("documentType") in SIGNATURE_TYPES else None
    DOCX_TOC = toc_entries(ast)
    try:
        return render_docx_parts(ast, letterhead, sender_extra)
    finally:
        DOCX_SIGNATURE_USED[0] = None
        DOCX_FOOTNOTES = None
        DOCX_COMMENTS = None
        DOCX_TOC = None

def render_docx_parts(ast, letterhead=None, sender_extra=None):
    cover, ast = split_cover(ast)
    body = []
    if ast.get("title"):
        body.append(docx_paragraph(ast.get("title"), "Title"))
    layout = block_layout(ast)
    skip = letterhead_skip(ast, letterhead)
    styles = letterhead.get("styles") if letterhead else None
    if styles:
        body = []
    if letterhead and letterhead.get("body"):
        body.extend(letterhead["before"])
    lists = []
    # Tables and the addressee's half of the page by this document's text width (the office
    # profile's margins, the firm template's page), not by a fixed A4 with 2.5 cm margins.
    if letterhead:
        _t, margin_right, _b, margin_left, _h, _f = letterhead["margins"]
        text_width = max(2000, letterhead["page"][0] - margin_left - margin_right)
    else:
        _t, margin_right, _b, margin_left = PAGE_MARGINS.get(ast.get("styleProfile"), (1417, 1417, 1417, 1417))
        text_width = 11906 - margin_left - margin_right
    if styles:
        body.extend(layout_body(letterhead["layout"], layout_units(ast, skip), styles, ast.get("styleProfile"), lists, text_width))
    else:
        blocks = ast.get("blocks") or []
        closing = closes_point(blocks)
        pieces = {index: docx_block(block, layout.get(index) or ("point" if index in closing else None), ast.get("styleProfile"), lists, text_width) for index, block in enumerate(blocks) if index not in skip}
        # The signatures alone on a last page (a corrected contract, 2027-01-01): they follow the end of the text they sign
        # and stay together. The headings between already keep their next paragraph.
        for index in range(len(blocks) - 1):
            following = index + 1
            while not signs(blocks[index]) and following < len(blocks) - 1 and blocks[following].get("type") == "heading" and not signs(blocks[following]):
                following += 1
            if signs(blocks[following]) and index in pieces and blocks[index].get("type") in ("paragraph", "heading", "list", "quote", "signature"):
                pieces[index] = keep_with_next(pieces[index])
        body.extend(pieces[index] for index in sorted(pieces))
    if letterhead and letterhead.get("body"):
        body.extend(letterhead["after"])
    top, right, bottom, left = PAGE_MARGINS.get(ast.get("styleProfile"), (1417, 1417, 1417, 1417))
    sect = ('<w:sectPr><w:footerReference w:type="default" r:id="rId5"/><w:pgSz w:w="11906" w:h="16838"/>'
            '<w:pgMar w:top="%d" w:right="%d" w:bottom="%d" w:left="%d" w:header="720" w:footer="567" w:gutter="0"/></w:sectPr>') % (top, right, bottom, left)
    content_types, doc_rels = DOCX_CT, DOCX_DOC_RELS
    extra = []
    own_footer = True
    # The sender's own letterhead where the firm's template brings no header of its own.
    own_header = sender_header(ast, sender_extra) if not (letterhead and any(kind == "header" for (kind, _, _, _, _) in letterhead["parts"])) else None
    # The sender's letterhead on the first page only, as on the office's paper; the next pages
    # carry the case's signature alone (a page that comes loose stays attributable) and every
    # page its number (a first-page footer is its own reference under w:titlePg).
    first_page_only = bool(own_header) and not letterhead
    if own_header and first_page_only:
        sect = sect.replace("<w:sectPr>", '<w:sectPr><w:headerReference w:type="first" r:id="rId6"/><w:headerReference w:type="default" r:id="rId7"/>'
                            '<w:footerReference w:type="first" r:id="rId5"/>', 1).replace("</w:sectPr>", "<w:titlePg/></w:sectPr>", 1)
    elif own_header:
        sect = sect.replace("<w:sectPr>", '<w:sectPr><w:headerReference w:type="default" r:id="rId6"/>', 1)
    if letterhead:
        # The firm's letterhead: its headers and footers and its page setup; Lex keeps its
        # page-number footer only where the template has no default footer.
        own_footer = not any(kind == "footer" and 'w:type="default"' in ref
                             for (kind, _, _, _, _), ref in zip(letterhead["parts"], letterhead["references"]))
        refs = "".join(letterhead["references"]) + ('<w:footerReference w:type="default" r:id="rId5"/>' if own_footer else "") + ('<w:headerReference w:type="default" r:id="rId6"/>' if own_header else "")
        t, r, b, l, h, f = letterhead["margins"]
        sect = ('<w:sectPr>%s<w:pgSz w:w="%d" w:h="%d"/><w:pgMar w:top="%d" w:right="%d" w:bottom="%d" w:left="%d" '
                'w:header="%d" w:footer="%d" w:gutter="0"/>%s</w:sectPr>') % (
                    refs, letterhead["page"][0], letterhead["page"][1], t, r, b, l, h, f, "<w:titlePg/>" if letterhead["titlePg"] else "")
        overrides, relationships = [], []
        for kind, name, data, rels, rid in letterhead["parts"]:
            overrides.append('<Override PartName="/word/%s" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.%s+xml"/>' % (name, kind))
            relationships.append('<Relationship Id="%s" Type="%s%s" Target="%s"/>' % (rid, REL_TYPE_BASE, kind, name))
            extra.append(("word/" + name, data))
            if rels is not None:
                extra.append(("word/_rels/" + name + ".rels", rels))
        defaults = "".join('<Default Extension="%s" ContentType="%s"/>' % (ext, MEDIA_CONTENT_TYPES[ext]) for ext in sorted({ext for _, _, ext in letterhead["media"]}))
        extra.extend((name, data) for name, data, _ in letterhead["media"])
        content_types = DOCX_CT.replace('<Default Extension="xml" ContentType="application/xml"/>', '<Default Extension="xml" ContentType="application/xml"/>' + defaults, 1).replace("</Types>", "".join(overrides) + "</Types>")
        doc_rels = DOCX_DOC_RELS.replace("</Relationships>", "".join(relationships) + "</Relationships>")
        if not own_footer:
            content_types = content_types.replace('<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>', "")
            doc_rels = doc_rels.replace('<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>', "")
    if own_header:
        header_xml, header_rels, header_media = own_header
        content_types = content_types.replace("</Types>", '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>', 1)
        doc_rels = doc_rels.replace("</Relationships>", '<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>', 1)
        extra_parts = [("word/header1.xml", header_xml)]
        if first_page_only:
            signature = ((sender_extra or {}).get("caseSignature") or "").strip()
            next_header = ('<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="right"/></w:pPr>%s</w:p></w:hdr>'
                           % ('<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">Sygn. akt %s</w:t></w:r>' % xml_text(signature[:60]) if signature else ""))
            extra_parts.append(("word/header2.xml", next_header))
            content_types = content_types.replace("</Types>", '<Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>', 1)
            doc_rels = doc_rels.replace("</Relationships>", '<Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header2.xml"/></Relationships>', 1)
        if header_rels and header_media:
            extra_parts.append(("word/_rels/header1.xml.rels", header_rels))
            extra_parts.append((header_media[0], header_media[1]))
            if 'Extension="%s"' % header_media[2] not in content_types:
                content_types = content_types.replace("<Default ", '<Default Extension="%s" ContentType="%s"/><Default ' % (header_media[2], MEDIA_CONTENT_TYPES[header_media[2]]), 1)
    else:
        extra_parts = []
    front, sect = docx_cover(cover, sect)
    document = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"%s><w:body>%s%s</w:body></w:document>') % (
            ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' if DOCX_SIGNATURE_USED[0] else "", front + "".join(body), sect)
    settings = DOCX_SETTINGS
    if DOCX_FOOTNOTES:
        # Footnotes: their part, its relationship and content type, the separators in settings.
        extra_parts.append(("word/footnotes.xml", docx_footnotes_xml(list(DOCX_FOOTNOTES))))
        content_types = content_types.replace("</Types>", '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>', 1)
        doc_rels = doc_rels.replace("</Relationships>", '<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>', 1)
        settings = settings.replace("<w:compat>", '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr><w:compat>', 1)
    if DOCX_SIGNATURE_USED[0]:
        image = SIGNATURE_IMAGE[0]
        target = SIGNATURE_MEDIA % image["ext"]
        extra_parts.append(("word/" + target, image["data"]))
        doc_rels = doc_rels.replace("</Relationships>", '<Relationship Id="rIdSignature" Type="%simage" Target="%s"/></Relationships>' % (REL_TYPE_BASE, target), 1)
        if 'Extension="%s"' % image["ext"] not in content_types:
            content_types = content_types.replace("<Default ", '<Default Extension="%s" ContentType="%s"/><Default ' % (image["ext"], MEDIA_CONTENT_TYPES[image["ext"]]), 1)
    if DOCX_COMMENTS:
        # Margin comments; their notes may carry footnote-free text and references only.
        extra_parts.append(("word/comments.xml", docx_comments_xml(list(DOCX_COMMENTS))))
        content_types = content_types.replace("</Types>", '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>', 1)
        doc_rels = doc_rels.replace("</Relationships>", '<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>', 1)
    lex_styles = FOOTNOTE_STYLES + TOC_STYLES + COMMENT_STYLES
    if styles:
        styles_part = styles.styles_xml.replace("</w:styles>", styles.missing(lex_styles) + "</w:styles>")
        numbering_part = merged_numbering(styles.numbering_xml, lists, ast.get("styleProfile"))
        if styles.theme is not None:
            extra_parts.append(("word/theme/theme1.xml", styles.theme))
            content_types = content_types.replace("</Types>", '<Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>', 1)
            doc_rels = doc_rels.replace("</Relationships>", '<Relationship Id="rIdTheme" Type="%stheme" Target="theme/theme1.xml"/></Relationships>' % REL_TYPE_BASE, 1)
    else:
        styles_part = docx_styles_for(ast.get("styleProfile")).replace("</w:styles>", lex_styles + "</w:styles>", 1)
        numbering_part = docx_numbering(lists, ast.get("styleProfile"))
    entries = [
        ("[Content_Types].xml", content_types),
        ("_rels/.rels", DOCX_ROOT_RELS),
        ("docProps/core.xml", DOCX_CORE),
        ("docProps/app.xml", DOCX_APP),
        ("word/document.xml", document),
        ("word/styles.xml", styles_part),
        ("word/settings.xml", settings),
        ("word/fontTable.xml", DOCX_FONT),
        ("word/numbering.xml", numbering_part),
        *([("word/footer1.xml", DOCX_FOOTER)] if own_footer else []),
        ("word/_rels/document.xml.rels", doc_rels),
        *extra_parts,
        *extra,
    ]
    return zip_bytes([(n, d.encode("utf-8") if isinstance(d, str) else d) for n, d in entries])

ODT_EMPHASIS = {(True, False): "T_bold", (False, True): "T_italic", (True, True): "T_bold_italic"}

# The footnotes of the ODT being rendered (render_odt counts them; numbers from 1).
ODT_NOTES = [0]
# Whether the letter's signature shows the signature image (as DOCX_SIGNATURE_USED).
ODT_SIGNATURE_USED = [None]
# Its tracked changes (regions of text:tracked-changes) and comments (annotation names).
ODT_CHANGES = []
ODT_ANNOTATIONS = [0]

def odt_change_info():
    return "<office:change-info><dc:creator>%s</dc:creator><dc:date>%s</dc:date></office:change-info>" % (REVISION_AUTHOR, revision_date()[:-1])

def odt_revision(node):
    ODT_CHANGES.append(None)
    cid = "ct%d" % len(ODT_CHANGES)
    inner = odt_inline(node.get("content") or [])
    if node.get("kind") == "insert":
        # In a span: deanonymization replaces aliases in span text, not in a tail after the mark.
        inner = "<text:span>%s</text:span>" % inner
        ODT_CHANGES[-1] = '<text:changed-region xml:id="%s" text:id="%s"><text:insertion>%s</text:insertion></text:changed-region>' % (cid, cid, odt_change_info())
        return '<text:change-start text:change-id="%s"/>%s<text:change-end text:change-id="%s"/>' % (cid, inner, cid)
    ODT_CHANGES[-1] = '<text:changed-region xml:id="%s" text:id="%s"><text:deletion>%s<text:p>%s</text:p></text:deletion></text:changed-region>' % (cid, cid, odt_change_info(), inner)
    return '<text:change text:change-id="%s"/>' % cid

def odt_comment(node):
    ODT_ANNOTATIONS[0] += 1
    name = "an%d" % ODT_ANNOTATIONS[0]
    anchored = odt_inline(node.get("content") or [])
    anchored = "<text:span>%s</text:span>" % anchored if anchored else ""
    info = "<dc:creator>%s</dc:creator><dc:date>%s</dc:date><text:p>%s</text:p>" % (REVISION_AUTHOR, revision_date()[:-1], odt_inline(node.get("note") or []))
    if not anchored:
        return "<office:annotation>%s</office:annotation>" % info
    return '<office:annotation office:name="%s">%s</office:annotation>%s<office:annotation-end office:name="%s"/>' % (name, info, anchored, name)

def odt_note(node):
    ODT_NOTES[0] += 1
    number = ODT_NOTES[0]
    return ('<text:note text:id="ftn%d" text:note-class="footnote"><text:note-citation>%d</text:note-citation>'
            '<text:note-body><text:p text:style-name="Footnote">%s</text:p></text:note-body></text:note>') % (number, number, odt_inline(node.get("content") or []))

def odt_inline(nodes):
    # Lines of a text node with a line break each go into a span: deanonymization replaces
    # aliases in p/h/span text, and a tail after <text:line-break/> would be left as is.
    # Emphasis (bold, italic) on text and on a person's reference, as in the DOCX; a footnote
    # at its place.
    if any((node.get("type") in ("text", "pii_ref") and (node.get("bold") is True or node.get("italic") is True)) or node.get("type") in ("footnote", "revision", "comment") for node in nodes or []):
        parts = []
        for node in nodes or []:
            if node.get("type") == "footnote":
                parts.append(odt_note(node))
                continue
            if node.get("type") == "revision":
                parts.append(odt_revision(node))
                continue
            if node.get("type") == "comment":
                parts.append(odt_comment(node))
                continue
            name = ODT_EMPHASIS.get((node.get("bold") is True, node.get("italic") is True)) if node.get("type") in ("text", "pii_ref") else None
            style = ' text:style-name="%s"' % name if name else ""
            lines = inline_text([node]).split("\n")
            parts.append("<text:line-break/>".join("<text:span%s>%s</text:span>" % (style, odt_text(line)) for line in lines))
        return "".join(parts)
    lines = inline_text(nodes).split("\n")
    if len(lines) == 1:
        return odt_text(lines[0])
    return "<text:line-break/>".join("<text:span>%s</text:span>" % odt_text(line) for line in lines)

def odt_text(text):
    """Escaped text with its tabs as text:tab (a literal tab is a space in ODF)."""
    def plain(text):
        return "<text:tab/>".join(escape(typographic(piece)) for piece in text.split("\t"))
    if "[" in text and FILL_RE.search(text):
        return "".join('<text:span text:style-name="T_fill">%s</text:span>' % plain(piece) if field else plain(piece) for piece, field in fill_pieces(text))
    return plain(text)

ODT_ALIGN = {"point": "P_point", "right": "P_right", "half": "P_half", "center": "P_center", "left": "P_left", "justify": None,
             "place_date": "P_right", "party": "P_left", "addressee": "P_addressee"}

def odt_block(block, align=None):
    t = block.get("type")
    if t == "heading":
        level = int(block.get("level", 1))
        style = "H%d_center" % level if align == "center" else "Heading_20_%d" % level
        return '<text:h text:style-name="%s" text:outline-level="%d">%s</text:h>' % (style, level, odt_inline(block.get("content")))
    if t == "paragraph":
        style = ODT_ALIGN.get(align) or ("P_left" if has_line_break(block.get("content")) else None)
        return ('<text:p text:style-name="%s">%s</text:p>' % (style, odt_inline(block.get("content")))) if style else "<text:p>%s</text:p>" % odt_inline(block.get("content"))
    if t == "quote":
        return '<text:p text:style-name="Quote">%s</text:p>' % odt_inline(block.get("content"))
    if t == "signature":
        picture = ""
        if ODT_SIGNATURE_USED[0] is not None:
            extent = signature_extent(SIGNATURE_IMAGE[0])
            if extent:
                ODT_SIGNATURE_USED[0] = True
                picture = ('<text:p text:style-name="P_right"><draw:frame draw:name="Podpis" text:anchor-type="as-char" svg:width="%.2fcm" svg:height="%.2fcm">'
                           '<draw:image xlink:href="Pictures/lex_signature.%s" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p>'
                           % (extent[0] / 360000, extent[1] / 360000, SIGNATURE_IMAGE[0]["ext"]))
        return picture + '<text:p text:style-name="Signature">%s</text:p>' % odt_inline(block.get("content"))
    if t == "page_break":
        return '<text:p text:style-name="PageBreak"/>'
    if t == "toc":
        entries = "".join('<text:p text:style-name="Contents_20_%d">%s</text:p>' % (level, escape(typographic(text))) for level, text in toc_entries(ODT_AST[0]))
        return ('<text:table-of-content text:name="Spis treści"><text:table-of-content-source text:outline-level="3">'
                '<text:index-title-template>Spis treści</text:index-title-template></text:table-of-content-source>'
                '<text:index-body><text:index-title text:name="Spis treści_Head"><text:p text:style-name="Contents_20_Heading">Spis treści</text:p></text:index-title>%s</text:index-body></text:table-of-content>') % entries
    if t == "list":
        start = block.get("start") if block.get("ordered") and isinstance(block.get("start"), int) and block.get("start") > 1 else None
        source = block.get("items") or []
        levels = block.get("levels") if isinstance(block.get("levels"), list) and len(block.get("levels")) == len(source) else [0] * len(source)
        # Sub-points as lists nested in their point's item (the list style's levels 2 and 3).
        out, depth = [], 0
        for index, item in enumerate(source):
            level = levels[index] if levels[index] in (0, 1, 2) else 0
            if index:
                if level > depth:
                    out.append("<text:list>")
                else:
                    out.append("</text:list-item>")
                    for _ in range(depth - level):
                        out.append("</text:list></text:list-item>")
            depth = level
            out.append("<text:list-item%s><text:p>%s</text:p>" % (' text:start-value="%d"' % start if start and index == 0 else "", odt_inline(item)))
        if source:
            out.append("</text:list-item>")
            for _ in range(depth):
                out.append("</text:list></text:list-item>")
        name = ("NumberedSub" if block.get("subStyle") == "number" else "Numbered") if block.get("ordered") else "Bulleted"
        return '<text:list text:style-name="%s">%s</text:list>' % (name, "".join(out))
    if t == "table":
        source_rows = block.get("rows") or []
        columns = max([len(row) for row in source_rows] or [1]) or 1
        header_rows = block.get("headerRows") if isinstance(block.get("headerRows"), int) and 0 < block.get("headerRows") < len(source_rows) else 0
        rows = []
        for row in source_rows:
            cells = []
            for index in range(columns):
                cell = row[index] if index < len(row) else {"blocks": []}
                body = "".join(odt_block(child) for child in cell.get("blocks") or []) or "<text:p/>"
                cells.append('<table:table-cell table:style-name="Cell" office:value-type="string">%s</table:table-cell>' % body)
            rows.append("<table:table-row>%s</table:table-row>" % "".join(cells))
        # Header rows repeat on each page.
        head = "<table:table-header-rows>%s</table:table-header-rows>" % "".join(rows[:header_rows]) if header_rows else ""
        return '<table:table table:name="Tabela" table:style-name="Table"><table:table-column table:number-columns-repeated="%d"/>%s%s</table:table>' % (columns, head, "".join(rows[header_rows:]))
    raise ValueError("AST_BLOCK_TYPE_UNSUPPORTED")

def render_odt(ast):
    ODT_NOTES[0] = 0
    ODT_ANNOTATIONS[0] = 0
    del ODT_CHANGES[:]
    ODT_SIGNATURE_USED[0] = False if SIGNATURE_IMAGE[0] and ast.get("documentType") in SIGNATURE_TYPES else None
    cover, ast = split_cover(ast)
    ODT_AST[0] = ast
    body = [odt_block(block) for block in cover] + ([odt_block({"type": "page_break"})] if cover else [])
    if ast.get("title"):
        body.append('<text:p text:style-name="Title">%s</text:p>' % odt_inline(ast.get("title")))
    layout = block_layout(ast)
    closing = closes_point(ast.get("blocks") or [])
    body.extend(odt_block(block, layout.get(index) or ("point" if index in closing else None)) for index, block in enumerate(ast.get("blocks") or []))
    content = """<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3"><office:automatic-styles><style:style style:name="Table" style:family="table"><style:table-properties style:width="16cm" table:align="margins"/></style:style><style:style style:name="Cell" style:family="table-cell"><style:table-cell-properties fo:padding="0.1cm" fo:border="0.5pt solid #000000"/></style:style><style:style style:name="P_right" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="end"/></style:style><style:style style:name="P_half" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="8cm" fo:text-align="start"/></style:style><style:style style:name="P_point" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="1.27cm"/></style:style><style:style style:name="P_left" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="start"/></style:style><style:style style:name="P_center" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/></style:style><style:style style:name="H1_center" style:family="paragraph" style:parent-style-name="Heading_20_1"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:text-transform="uppercase"/></style:style><style:style style:name="H2_center" style:family="paragraph" style:parent-style-name="Heading_20_2"><style:paragraph-properties fo:text-align="center"/></style:style><style:style style:name="H3_center" style:family="paragraph" style:parent-style-name="Heading_20_3"><style:paragraph-properties fo:text-align="center"/></style:style><style:style style:name="P_addressee" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="9cm" fo:text-align="start" fo:margin-bottom="0.42cm"/></style:style><style:style style:name="T_bold" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style><style:style style:name="T_italic" style:family="text"><style:text-properties fo:font-style="italic"/></style:style><style:style style:name="T_bold_italic" style:family="text"><style:text-properties fo:font-weight="bold" fo:font-style="italic"/></style:style><style:style style:name="T_fill" style:family="text"><style:text-properties fo:background-color="#ffff00"/></style:style></office:automatic-styles><office:body><office:text>%s</office:text></office:body></office:document-content>""" % (
        ('<text:tracked-changes text:track-changes="false">%s</text:tracked-changes>' % "".join(ODT_CHANGES) if ODT_CHANGES else "") + "".join(body))
    entries = [
        ("mimetype", ODT_MIMETYPE),
        ("content.xml", content.encode("utf-8")),
        ("styles.xml", odt_styles_for(ast.get("styleProfile")).encode("utf-8")),
        ("meta.xml", ODT_META.encode("utf-8")),
        ("settings.xml", ODT_SETTINGS.encode("utf-8")),
        ("META-INF/manifest.xml", ODT_MANIFEST.encode("utf-8")),
    ]
    if ODT_SIGNATURE_USED[0]:
        image = SIGNATURE_IMAGE[0]
        name = "Pictures/lex_signature.%s" % image["ext"]
        entries[-1] = ("META-INF/manifest.xml", ODT_MANIFEST.replace("</manifest:manifest>", '<manifest:file-entry manifest:full-path="%s" manifest:media-type="%s"/>\n</manifest:manifest>' % (name, MEDIA_CONTENT_TYPES[image["ext"]])).encode("utf-8"))
        entries.append((name, image["data"]))
    ODT_SIGNATURE_USED[0] = None
    return zip_bytes(entries, stored_first="mimetype")

def read_zip(data, allowed, required):
    if len(data) > MAX_PACKAGE_BYTES:
        raise ValueError("DOCUMENT_PACKAGE_TOO_LARGE")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data), "r")
    except zipfile.BadZipFile:
        raise ValueError("DOCUMENT_PACKAGE_INVALID")
    with zf:
        names = zf.namelist()
        if len(names) != len(set(names)):
            raise ValueError("DOCUMENT_PACKAGE_DUPLICATE_ENTRY")
        if any(not (allowed(name) if callable(allowed) else name in allowed) for name in names):
            raise ValueError("DOCUMENT_PACKAGE_FORBIDDEN_PART")
        if not required.issubset(set(names)):
            raise ValueError("DOCUMENT_PACKAGE_REQUIRED_PART_MISSING")
        total = 0
        entries = {}
        for info in zf.infolist():
            total += info.file_size
            if total > MAX_PACKAGE_BYTES * 4:
                raise ValueError("DOCUMENT_PACKAGE_EXPANSION_LIMIT")
            entries[info.filename] = zf.read(info.filename)
        return names, entries

def assert_no_external_relationships(entries):
    rel_ns = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"
    for name, data in entries.items():
        if not name.endswith(".rels"):
            continue
        root = ET.fromstring(data)
        for rel in root.iter(rel_ns):
            if rel.attrib.get("TargetMode") == "External":
                raise ValueError("DOCUMENT_PACKAGE_EXTERNAL_RELATIONSHIP")

def list_labels(entries):
    """A function giving a paragraph's list label ("1)", "a)", "•") from word/numbering.xml, so the
    text of a Word list keeps its numbers (the checks compare and read them)."""
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    levels, nums = {}, {}
    if "word/numbering.xml" in entries:
        root = ET.fromstring(entries["word/numbering.xml"])
        for abstract in root.iter(w + "abstractNum"):
            for lvl in abstract.findall(w + "lvl"):
                get = lambda tag: (lvl.find(w + tag).attrib.get(w + "val") if lvl.find(w + tag) is not None else None)
                levels[(abstract.attrib.get(w + "abstractNumId"), lvl.attrib.get(w + "ilvl"))] = (get("numFmt") or "decimal", get("lvlText") or "", int(get("start") or 1))
        for num in root.iter(w + "num"):
            ref = num.find(w + "abstractNumId")
            starts = {}
            for override in num.findall(w + "lvlOverride"):
                start = override.find(w + "startOverride")
                if start is not None and re.fullmatch(r"\d{1,5}", start.attrib.get(w + "val", "")):
                    starts[override.attrib.get(w + "ilvl")] = int(start.attrib[w + "val"])
            nums[num.attrib.get(w + "numId")] = (ref.attrib.get(w + "val") if ref is not None else None, starts)
    counters = {}
    def label(p):
        ppr = p.find(w + "pPr")
        numpr = ppr.find(w + "numPr") if ppr is not None else None
        if numpr is None:
            return None
        nid, ilvl = numpr.find(w + "numId"), numpr.find(w + "ilvl")
        num_id = nid.attrib.get(w + "val") if nid is not None else None
        level = ilvl.attrib.get(w + "val", "0") if ilvl is not None else "0"
        if num_id not in nums:
            return None
        abstract, starts = nums[num_id]
        fmt, text, start = levels.get((abstract, level), ("decimal", "%1.", 1))
        start = starts.get(level, start)
        key = (num_id, level)
        counters[key] = counters.get(key, start - 1) + 1
        for other in [k for k in counters if k[0] == num_id and int(k[1]) > int(level)]:
            del counters[other]
        if fmt in ("bullet", "none"):
            return {"\uf0b7": "\u2022"}.get(text, text) if fmt == "bullet" else None
        def value(lvl_index):
            n = counters.get((num_id, str(lvl_index)), 1)
            f = levels.get((abstract, str(lvl_index)), ("decimal",))[0]
            if f == "lowerLetter":
                return chr(ord("a") + (n - 1) % 26)
            if f == "upperLetter":
                return chr(ord("A") + (n - 1) % 26)
            return str(n)
        return re.sub(r"%(\d)", lambda m: value(int(m.group(1)) - 1), text)
    return label

def extract_docx_text(entries):
    root = ET.fromstring(entries["word/document.xml"])
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    label = list_labels(entries)
    out = []
    deleted = []
    for node in root.iter():
        if node.tag == w + "p":
            mark = label(node)
            if mark:
                out.append(mark + " ")
        elif node.tag == w + "t":
            out.append(node.text or "")
        elif node.tag == w + "footnoteReference":
            out.append(node.attrib.get(w + "id", ""))
        elif node.tag == w + "del":
            deleted.append("".join(t.text or "" for t in node.iter(w + "delText")))
    # The footnotes after the body, each with its number (as legalDocumentPlainText).
    if "word/footnotes.xml" in entries:
        notes = ET.fromstring(entries["word/footnotes.xml"])
        for note in notes.findall(w + "footnote"):
            number = note.attrib.get(w + "id", "")
            if not number.isdigit() or number == "0":
                continue
            out.append(number + " " + "".join(t.text or "" for t in note.iter(w + "t")).strip())
    # Then the words tracked changes delete and the comments (as legalDocumentPlainText).
    out.extend("Usunięto: " + words for words in deleted)
    if "word/comments.xml" in entries:
        for comment in ET.fromstring(entries["word/comments.xml"]).findall(w + "comment"):
            out.append("Komentarz: " + "".join(t.text or "" for t in comment.iter(w + "t")))
    return "\n".join(out).replace(NBSP, " ")

def extract_odt_text(entries):
    root = ET.fromstring(entries["content.xml"])
    text_ns = "urn:oasis:names:tc:opendocument:xmlns:text:1.0"
    tags = {"{%s}p" % text_ns, "{%s}h" % text_ns}
    breaks = {"{%s}line-break" % text_ns, "{%s}tab" % text_ns, "{%s}s" % text_ns}
    note_tag = "{%s}note" % text_ns
    citation_tag = "{%s}note-citation" % text_ns
    office_ns = "urn:oasis:names:tc:opendocument:xmlns:office:1.0"
    annotation_tag = "{%s}annotation" % office_ns
    changes_tag = "{%s}tracked-changes" % text_ns
    # Paragraphs of footnotes, comments and deleted text are not the body's.
    in_notes = {id(p) for outer in (note_tag, annotation_tag, changes_tag) for note in root.iter(outer) for p in note.iter() if p.tag in tags}
    def text_of(node):
        parts = [node.text or ""]
        for child in node:
            if child.tag == note_tag:
                # A footnote: its number in the text, its content after the document.
                citation = child.find(citation_tag)
                parts.append(citation.text if citation is not None and citation.text else "")
            elif child.tag == annotation_tag:
                pass
            else:
                parts.append(" " if child.tag in breaks else text_of(child))
            parts.append(child.tail or "")
        return "".join(parts)
    out = [text_of(node) for node in root.iter() if node.tag in tags and id(node) not in in_notes]
    for note in root.iter(note_tag):
        citation = note.find(citation_tag)
        body = " ".join(text_of(p) for p in note.iter() if p.tag in tags)
        out.append(((citation.text or "") if citation is not None else "") + " " + body.strip())
    for deletion in root.iter("{%s}deletion" % text_ns):
        out.append("Usunięto: " + " ".join(text_of(p) for p in deletion.iter() if p.tag in tags))
    for annotation in root.iter(annotation_tag):
        out.append("Komentarz: " + " ".join(text_of(p) for p in annotation.iter() if p.tag in tags))
    return "\n".join(out).replace(NBSP, " ")

def validate_docx(data):
    names, entries = read_zip(data, docx_part_allowed, DOCX_REQUIRED)
    assert_no_external_relationships(entries)
    for name, raw in entries.items():
        if name.endswith(".xml") or name.endswith(".rels"):
            ET.fromstring(raw)
    text = extract_docx_text(entries)
    return names, entries, text

def validate_odt(data):
    names, entries = read_zip(data, lambda name: name in ODT_ALLOWED or ODT_PICTURE_RE.match(name) is not None, ODT_ALLOWED)
    if names[0] != "mimetype" or entries["mimetype"] != ODT_MIMETYPE:
        raise ValueError("ODT_MIMETYPE_INVALID")
    for name, raw in entries.items():
        if name.endswith(".xml"):
            ET.fromstring(raw)
    text = extract_odt_text(entries)
    return names, entries, text

# Verification markers belong to the chat, not to a filed document
# (STRIP-VER-GATE); drafts rendered before the runtime stripped them still
# carry them. Same set as lex-runtime src/verification-markers.ts.
VERIFICATION_MARKER_RE = re.compile(
    r"[ \t]*(?:✅|🟢|🟡|🟠|🔴|🔗|🟨|📚|⚠️|⚠)?\uFE0F?\s*"
    r"\[(?:VER(?:-FRAGMENT|-TREŚĆ)?|KALIBRACJA|BLOKADA|KOTWICA-TEKSTOWA|KOTWICA-URZĘDOWA|TREŚĆ|"
    r"NIEWERYFIKOWANE|CASE-QUOTE|CASE-SUPPORT)(?::[^\]\r\n]*)?\]"
)

def strip_verification_markers(text):
    stripped = VERIFICATION_MARKER_RE.sub("", text)
    return re.sub(r"[ \t]+([.,;:)\]])", r"\1", stripped) if stripped != text else text

def replace_text_nodes(root, tags, replacements):
    replaced = 0
    for node in root.iter():
        if node.tag in tags and node.tail and VERIFICATION_MARKER_RE.search(node.tail):
            node.tail = strip_verification_markers(node.tail)
        if node.tag not in tags or not node.text:
            continue
        original = strip_verification_markers(node.text)
        def repl(match):
            nonlocal replaced
            alias = match.group(0)
            # A grammatical case on an alias without inflected forms (a firm, a court, a
            # number): the base value, not a failed export.
            if alias not in replacements and "|" in alias:
                base = alias.split("|", 1)[0] + "]"
                if base in replacements:
                    replaced += 1
                    return replacements[base]
            if alias not in replacements:
                raise ValueError("DOCUMENT_ALIAS_UNKNOWN")
            replaced += 1
            return replacements[alias]
        node.text = ALIAS_RE.sub(repl, original)
    return replaced

def read_template_part(data, name):
    """One part of a firm's own template. A Word or LibreOffice template carries theme,
    header, media and other parts the generated package does not, so the strict package
    check (validate_docx) refused every real template and the firm's default template
    failed every generation. Only the styles part is read; size limits stay."""
    if len(data) > MAX_PACKAGE_BYTES:
        raise ValueError("DOCUMENT_PACKAGE_TOO_LARGE")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data), "r")
    except zipfile.BadZipFile:
        raise ValueError("DOCUMENT_PACKAGE_INVALID")
    with zf:
        try:
            info = zf.getinfo(name)
        except KeyError:
            return ""
        if info.file_size > MAX_PACKAGE_BYTES:
            raise ValueError("DOCUMENT_PACKAGE_EXPANSION_LIMIT")
        return zf.read(name).decode("utf-8", errors="ignore")

def extract_style_profile(fmt, data):
    if fmt == "docx":
        styles = read_template_part(data, "word/styles.xml").lower()
    elif fmt == "odt":
        styles = read_template_part(data, "styles.xml").lower()
    else:
        raise ValueError("DOCUMENT_FORMAT_UNSUPPORTED")

    if "times new roman" in styles:
        profile = "lex-classic-tnr-v1"
    elif "arial" in styles:
        profile = "lex-classic-clean-v1"
    else:
        profile = "lex-classic-clean-v1"

    return {
        "styleProfile": profile,
        "sourceFormat": fmt,
        "safe": True
    }

DOCX_TEXT_PART_RE = re.compile(r"^word/(?:document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml$")

def deanonymize_docx(data, replacements):
    """Aliases replaced in the w:t text of the document, its headers and footers. The XML is
    edited in place (an ElementTree round trip renamed the namespaces to ns0 and could leave a
    replaced value with edge spaces without xml:space)."""
    names, entries, _ = validate_docx(data)
    replaced = 0
    for name in names:
        if not DOCX_TEXT_PART_RE.match(name):
            continue
        xml = entries[name].decode("utf-8")
        def run_text(match):
            nonlocal replaced
            start, text, end = match.group(1), unescape_xml(match.group(2)), match.group(3)
            original = strip_verification_markers(text)
            def repl(alias_match):
                nonlocal replaced
                alias = alias_match.group(0)
                if alias not in replacements and "|" in alias:
                    base = alias.split("|", 1)[0] + "]"
                    if base in replacements:
                        replaced += 1
                        return replacements[base]
                if alias not in replacements:
                    raise ValueError("DOCUMENT_ALIAS_UNKNOWN")
                replaced += 1
                return replacements[alias]
            value = ALIAS_RE.sub(repl, original)
            if value == text:
                return match.group(0)
            if (value[:1].isspace() or value[-1:].isspace()) and "xml:space" not in start:
                start = start[:-1] + ' xml:space="preserve">'
            return start + escape(value) + end
        entries[name] = T_RE.sub(run_text, xml).encode("utf-8")
    result = zip_bytes([(name, entries[name]) for name in names])
    _, _, text = validate_docx(result)
    if ALIAS_RE.search(text):
        raise ValueError("DOCUMENT_ALIAS_REMAINS")
    return result, text, replaced

def deanonymize_odt(data, replacements):
    names, entries, _ = validate_odt(data)
    root = ET.fromstring(entries["content.xml"])
    text_ns = "urn:oasis:names:tc:opendocument:xmlns:text:1.0"
    tags = {"{%s}p" % text_ns, "{%s}h" % text_ns, "{%s}span" % text_ns}
    replaced = replace_text_nodes(root, tags, replacements)
    entries["content.xml"] = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    result = zip_bytes([(name, entries[name]) for name in names], stored_first="mimetype")
    _, _, text = validate_odt(result)
    if ALIAS_RE.search(text):
        raise ValueError("DOCUMENT_ALIAS_REMAINS")
    return result, text, replaced

def main():
    raw = sys.stdin.buffer.read(MAX_PACKAGE_BYTES * 2)
    request = json.loads(raw.decode("utf-8"))
    operation = request.get("operation")
    if operation == "render":
        fmt = request.get("format")
        ast = request.get("ast")
        template = request.get("templateBase64")
        letterhead, template_report = None, None
        extra = {"sender": request.get("sender") or {}, "caseSignature": request.get("caseSignature") or ""}
        if request.get("logoBase64") and request.get("logoType") in ("png", "jpeg"):
            logo = base64.b64decode(request["logoBase64"], validate=True)
            if len(logo) <= 1024 * 1024:
                extra["logo"] = {"data": logo, "ext": request["logoType"]}
        SIGNATURE_IMAGE[0] = None
        if request.get("signatureBase64") and request.get("signatureType") in ("png", "jpeg"):
            image = base64.b64decode(request["signatureBase64"], validate=True)
            if len(image) <= 1024 * 1024 and image_size(image, request["signatureType"]):
                SIGNATURE_IMAGE[0] = {"data": image, "ext": request["signatureType"]}
        if template:
            # The firm's template: its letterhead goes into the file; a template whose parts
            # cannot be copied safely is reported, and the document keeps Lex's own layout.
            if fmt != "docx":
                template_report = {"applied": False, "reason": "TEMPLATE_FORMAT_UNSUPPORTED"}
            else:
                try:
                    today = datetime.date.fromisoformat(request["date"]) if request.get("date") else None
                    letterhead = template_letterhead(base64.b64decode(template, validate=True), ast, today, extra)
                    template_report = {"applied": True,
                                       "body": letterhead["body"],
                                       "fields": letterhead["fields"],
                                       "headers": sum(1 for part in letterhead["parts"] if part[0] == "header"),
                                       "footers": sum(1 for part in letterhead["parts"] if part[0] == "footer"),
                                       "images": len(letterhead["media"])}
                except (ValueError, ET.ParseError) as exc:
                    template_report = {"applied": False, "reason": str(exc) or exc.__class__.__name__}
        if fmt == "docx":
            package = None
            if letterhead and request.get("layoutXml"):
                # The model's layout; one that does not hold is named and the application's is used.
                try:
                    styles = TemplateStyles(read_template_entries(base64.b64decode(template)))
                    framed = template_letterhead(base64.b64decode(template), ast, today, extra, styles)
                    framed.update(styles=styles, layout=request["layoutXml"])
                    package = render_docx(ast, framed, extra)
                    validate_docx(package)
                    template_report["layout"] = "model"
                except (ValueError, ET.ParseError) as exc:
                    package = None
                    template_report["layoutError"] = (str(exc) or exc.__class__.__name__)[:160]
            package = package or render_docx(ast, letterhead, extra)
            _, _, text = validate_docx(package)
        elif fmt == "odt":
            package = render_odt(ast)
            _, _, text = validate_odt(package)
        else:
            raise ValueError("DOCUMENT_FORMAT_UNSUPPORTED")
        response = {"packageBase64": base64.b64encode(package).decode("ascii"), "text": text, "bytes": len(package)}
        if template_report is not None:
            response["template"] = template_report
    elif operation == "layout-outline":
        data = base64.b64decode(request.get("templateBase64", ""), validate=True)
        extra = {"sender": request.get("sender") or {}, "caseSignature": request.get("caseSignature") or ""}
        response = layout_outline(request.get("ast"), read_template_entries(data), template_letterhead(data, request.get("ast"), None, extra))
    elif operation == "deanonymize":
        fmt = request.get("format")
        package = base64.b64decode(request.get("packageBase64", ""), validate=True)
        replacements = request.get("replacements") or {}
        if not isinstance(replacements, dict) or len(replacements) > 20000:
            raise ValueError("DOCUMENT_REPLACEMENTS_INVALID")
        for alias, value in replacements.items():
            if not ALIAS_RE.fullmatch(alias) or not isinstance(value, str) or len(value) > 100000:
                raise ValueError("DOCUMENT_REPLACEMENTS_INVALID")
        if fmt == "docx":
            result, text, replaced = deanonymize_docx(package, replacements)
        elif fmt == "odt":
            result, text, replaced = deanonymize_odt(package, replacements)
        else:
            raise ValueError("DOCUMENT_FORMAT_UNSUPPORTED")
        response = {"packageBase64": base64.b64encode(result).decode("ascii"), "text": text, "bytes": len(result), "replaced": replaced}
    elif operation == "validate":
        fmt = request.get("format")
        package = base64.b64decode(request.get("packageBase64", ""), validate=True)
        if fmt == "docx":
            _, _, text = validate_docx(package)
        elif fmt == "odt":
            _, _, text = validate_odt(package)
        else:
            raise ValueError("DOCUMENT_FORMAT_UNSUPPORTED")
        response = {"text": text, "bytes": len(package), "aliases": len(ALIAS_RE.findall(text))}
    elif operation == "profile":
        fmt = request.get("format")
        package = base64.b64decode(request.get("packageBase64", ""), validate=True)
        response = extract_style_profile(fmt, package)
    else:
        raise ValueError("DOCUMENT_RENDER_OPERATION_INVALID")
    sys.stdout.write(json.dumps(response, ensure_ascii=False))

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.stderr.write((str(exc) or exc.__class__.__name__) + "\n")
        raise SystemExit(2)
