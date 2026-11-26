"""Bounded webpage extraction with Markdown structure preservation and HTML stripping."""

import asyncio
import ipaddress
import re
import socket
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urlsplit

import httpx


class InvalidUrlError(ValueError):
    pass


class ExtractionError(RuntimeError):
    pass


NOISE = {
    "script", "style", "noscript", "svg", "iframe", "nav", "footer", "header",
    "aside", "form", "button", "dialog", "template",
}
BLOCKS = {
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "section", "article", "main",
    "li", "blockquote", "pre", "br", "hr", "ul", "ol",
}
VOID = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
    "param", "source", "track", "wbr",
}
HEADINGS = {"h1": "# ", "h2": "## ", "h3": "### ", "h4": "#### ", "h5": "#### ", "h6": "#### "}


def _clean(text: str) -> str:
    result: list[str] = []
    in_code = False
    for raw_line in text.splitlines():
        stripped = raw_line.strip()
        if stripped.startswith("```"):
            in_code = not in_code
            result.append("```")
            continue
        if in_code:
            result.append(raw_line.rstrip())
        else:
            result.append(re.sub(r"[^\S\n]+", " ", raw_line).strip())
    return re.sub(r"\n{3,}", "\n\n", "\n".join(result)).strip()


def strip_html_text(text: str) -> str:
    """Strip HTML tags and decode entities into clean single-line text for rule summaries."""
    if not text:
        return ""
    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    return " ".join(unescape(cleaned).split())


class _Reader(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack: list[tuple[str, bool, bool]] = []
        self.all_text: list[str] = []
        self.main_text: list[str] = []

    def _in_tag(self, tag: str) -> bool:
        return any(name == tag for name, _, _ in self.stack)

    def emit(self, text: str) -> None:
        if any(noise for _, noise, _ in self.stack):
            return
        self.all_text.append(text)
        if any(main for _, _, main in self.stack):
            self.main_text.append(text)

    def handle_starttag(self, tag: str, attrs) -> None:
        attrs_map = {name: value or "" for name, value in attrs}
        main = tag in {"article", "main"} or attrs_map.get("role", "").lower() == "main"
        main |= bool(re.search(
            r"article|post-content|entry-content|markdown-body|prose",
            attrs_map.get("class", "") + " " + attrs_map.get("id", ""), re.IGNORECASE,
        ))
        in_pre = self._in_tag("pre")
        if tag not in VOID:
            self.stack.append((tag, tag in NOISE, main))
        if tag == "pre":
            self.emit("\n\n```\n")
        elif tag == "code" and not in_pre:
            self.emit("`")
        elif tag in {"strong", "b"} and not in_pre:
            self.emit("**")
        elif tag == "hr":
            self.emit("\n\n---\n\n")
        elif tag == "br":
            self.emit("\n")
        elif tag in HEADINGS:
            self.emit("\n\n" + HEADINGS[tag])
        elif tag == "li":
            self.emit("\n• ")
        elif tag == "blockquote":
            self.emit("\n\n> ")
        elif tag in BLOCKS:
            self.emit("\n\n")

    def handle_startendtag(self, tag: str, attrs) -> None:
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        in_pre = self._in_tag("pre")
        if tag == "pre":
            self.emit("\n```\n\n")
        elif tag == "code" and not in_pre:
            self.emit("`")
        elif tag in {"strong", "b"} and not in_pre:
            self.emit("**")
        elif tag == "li":
            self.emit("\n")
        elif tag in BLOCKS:
            self.emit("\n\n")
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                del self.stack[index:]
                break

    def handle_data(self, data: str) -> None:
        self.emit(data)


def extract_readable_text(html: str, *, max_chars: int = 20000) -> str:
    parser = _Reader()
    parser.feed(html)
    parser.close()
    main = _clean("".join(parser.main_text))
    text = main if len(main) >= 200 else _clean("".join(parser.all_text))
    return text[:max(0, max_chars)].strip()


async def _validate_url(url: str) -> None:
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").lower().rstrip(".")
        port = parsed.port
        if (parsed.scheme not in {"http", "https"} or not host or parsed.username
                or parsed.password or host == "localhost" or host.endswith((".localhost", ".local"))):
            raise ValueError
        try:
            addresses = [ipaddress.ip_address(host)]
        except ValueError:
            records = await asyncio.to_thread(
                socket.getaddrinfo, host, port or (443 if parsed.scheme == "https" else 80),
                type=socket.SOCK_STREAM,
            )
            addresses = [ipaddress.ip_address(record[4][0]) for record in records]
        if not addresses or any(not address.is_global for address in addresses):
            raise ValueError
    except (ValueError, TypeError) as error:
        raise InvalidUrlError("网址无效或指向本机、私网等不安全地址") from error
    except OSError as error:
        raise ExtractionError("无法解析目标网站地址") from error


async def extract_article_content(
    url: str, *, max_bytes: int = 2_000_000, max_chars: int = 20000,
) -> str:
    await _validate_url(url)

    async def validate_request(request):
        # HTTPX invokes this before every request, including each redirect hop.
        await _validate_url(str(request.url))

    try:
        async with httpx.AsyncClient(
            timeout=15.0, follow_redirects=True, max_redirects=5,
            event_hooks={"request": [validate_request]}, trust_env=False,
        ) as client, client.stream("GET", url) as response:
            response.raise_for_status()
            media = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
            if media not in {"text/html", "application/xhtml+xml", "text/plain"}:
                raise ExtractionError("目标页面不是支持的文本类型")
            body = bytearray()
            async for chunk in response.aiter_bytes(chunk_size=65536):
                if len(body) + len(chunk) > max_bytes:
                    raise ExtractionError("目标页面正文超过大小限制")
                body.extend(chunk)
            encoding = response.encoding or "utf-8"
            try:
                decoded = body.decode(encoding, errors="replace")
            except LookupError:
                decoded = body.decode("utf-8", errors="replace")
            text = (_clean(decoded)[:max(0, max_chars)] if media == "text/plain"
                    else extract_readable_text(decoded, max_chars=max_chars))
            if len(text.strip()) < 20:
                raise ExtractionError("未能从目标页面提取出有效正文")
            return text.strip()
    except httpx.HTTPError as error:
        raise ExtractionError("目标网站抓取失败，请稍后重试") from error
