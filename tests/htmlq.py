"""Tiny HTML query helper for tests (html.parser based)."""
from __future__ import annotations

from dataclasses import dataclass, field
from html.parser import HTMLParser

_VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


@dataclass
class Node:
    tag: str
    attrs: dict
    parts: list = field(default_factory=list)

    @property
    def text(self) -> str:
        return "".join(self.parts)


class _Parser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.nodes: list[Node] = []
        self.stack: list[Node] = []

    def handle_starttag(self, tag, attrs):
        node = Node(tag, {k: (v if v is not None else "") for k, v in attrs})
        self.nodes.append(node)
        if tag not in _VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        for n in self.stack:
            n.parts.append(data)


def find_all(html: str, tag: str, cls: str | None = None, **attrs) -> list[Node]:
    """Nodes named `tag`, optionally having class `cls` and matching attribute values (exact)."""
    p = _Parser()
    p.feed(html)
    p.close()
    out = []
    for n in p.nodes:
        if n.tag != tag:
            continue
        if cls is not None and cls not in n.attrs.get("class", "").split():
            continue
        if any(n.attrs.get(k.rstrip("_").replace("_", "-")) != v for k, v in attrs.items()):
            continue
        out.append(n)
    return out
