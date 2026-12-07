"""Tiny PDF writer so report export does not need a third-party library."""

from __future__ import annotations


def _escape(text: str) -> str:
    text = str(text).replace("\u20b9", "Rs.").replace("\u00b7", "-")
    cleaned = "".join(ch if 32 <= ord(ch) < 127 else "?" for ch in text)
    return cleaned.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_pdf(title: str, subtitle: str, summary: list[tuple[str, str]], headers: list[str], rows: list[list[str]]) -> bytes:
    pages: list[list[str]] = []
    current: list[str] = []
    y = 800

    def ensure(height: int):
        nonlocal y, current
        if y - height < 48:
            pages.append(current)
            current = []
            y = 800
            write(title, 16, bold=True, color="0.106 0.145 0.349")
            y -= 4

    def write(text: str, size: int = 10, bold: bool = False, color: str = "0 0 0"):
        nonlocal y
        font = "F2" if bold else "F1"
        current.append(f"{color} rg")
        current.append(f"BT /{font} {size} Tf 40 {y} Td ({_escape(text)}) Tj ET")
        y -= size + 5

    write(title, 18, bold=True, color="0.106 0.145 0.349")
    write(subtitle, 10, color="0.40 0.44 0.52")
    y -= 4
    for label, value in summary:
        write(f"{label}: {value}", 11, bold=True)
    y -= 8
    write("   ".join(headers)[:140], 9, bold=True, color="0.106 0.145 0.349")
    for row in rows:
        ensure(14)
        write("   ".join(str(cell) for cell in row)[:150], 9, color="0.15 0.18 0.28")
    pages.append(current)
    return _render(pages)


def _render(pages: list[list[str]]) -> bytes:
    contents = ["\n".join(commands).encode("latin-1", "replace") for commands in pages]
    objects: list[bytes] = [b""]
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(b"")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    kids = []
    for stream in contents:
        page_id = len(objects)
        content_id = page_id + 1
        objects.append(
            (
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> "
                f"/Contents {content_id} 0 R >>"
            ).encode()
        )
        objects.append(b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream")
        kids.append(page_id)
    kids_ref = " ".join(f"{kid} 0 R" for kid in kids)
    objects[2] = f"<< /Type /Pages /Count {len(kids)} /Kids [{kids_ref}] >>".encode()

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, obj in enumerate(objects[1:], start=1):
        offsets.append(len(out))
        out.extend(f"{index} 0 obj\n".encode())
        out.extend(obj)
        out.extend(b"\nendobj\n")
    xref = len(out)
    out.extend(f"xref\n0 {len(objects)}\n".encode())
    out.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        out.extend(f"{offset:010d} 00000 n \n".encode())
    out.extend(f"trailer << /Size {len(objects)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode())
    return bytes(out)
