#!/usr/bin/env python3
"""
Build the book catalog (books.json) for the AsakawaLib website from a git tree listing.

Input: the output of the GitHub API tree endpoint, one entry per line formatted as:
    <path> blob <size>
(or the saved libtree.txt produced from it).

This script derives:
  - topCats : ordered list of top-level category names (with Chinese + English labels)
  - books   : list of book records {title, authors, category, subdir, path, url, size}
  - tags    : derived keywords for search
  - generated_at timestamp

It does NOT need the actual PDFs; filenames carry title/author.
"""
import json, re, os, sys, datetime

def parse_tree(text):
    """Return list of (path, size_in_bytes)."""
    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.endswith(" tree"):
            continue
        m = re.match(r'^(.*?) blob (\d+)$', line)
        if not m:
            # handle tree entries that are directories, skip
            continue
        path, size = m.group(1), int(m.group(2))
        if any(seg.lower().startswith("readme") for seg in path.split("/") if "." in seg):
            continue
        out.append((path, size))
    return out

# Longest-common-prefix grouping into top categories with bilingual labels.
# Order matters for display.
CATEGORY_LABELS = [
    ("GTM",                 ("GTM 系列", "Graduate Texts in Mathematics")),
    ("分析",                 ("分析", "Analysis")),
    ("代数",                 ("代数", "Algebra")),
    ("代数几何",             ("代数几何", "Algebraic Geometry")),
    ("几何",                 ("几何", "Geometry")),
    ("数论",                 ("数论", "Number Theory")),
    ("概率论与数理统计",     ("概率论与数理统计", "Probability & Statistics")),
    ("表示论",               ("表示论", "Representation Theory")),
    ("优化",                 ("优化", "Optimization")),
    ("数学文学",             ("数学文学", "Math & Literature")),
]

def classify(path, labels):
    top = path.split("/")[0]
    # exact top folder match
    for key, _ in labels:
        if top == key:
            return key
    # fallback: partial matching
    for key, _ in labels:
        if key in top:
            return key
    return top

def get_subdir(path, top):
    parts = path.split("/")
    if len(parts) <= 2:
        return top
    # nested dirs like 代数几何/EGAV/EGAV
    return "/".join(parts[:-1])

def is_isbn(s):
    s2 = re.sub(r'[^0-9X]', '', s)
    return s2.isdigit() and (len(s2) in (10, 13))

def is_series_token(s):
    p = s.strip()
    if re.fullmatch(r'\d{1,4}', p):
        return True
    if re.fullmatch(r'\d+(\.\d+)*', p):
        return True
    if re.fullmatch(r'GTM\s*\d{1,4}', p, re.I):
        return True
    if re.fullmatch(r'[\d.]+', p):
        return True
    if is_isbn(p):
        return True
    return False

def clean_title_author(filename):
    """
    Best-effort parse of (title, authors) from the pdf filename.

    Handles the GTM pattern:
        GTM 001 - ISBN978-1-4613-8168-6 - Author(s) - Title
    and generic:
        Author - Title     (preferred when there is a plausible author prefix)
    Everything else is returned as a single title with empty author.
    """
    f = re.sub(r'\.pdf$', '', filename).strip()
    raw = f

    # Detect an ISBN-10/13 token early (it may contain dashes that our
    # later split would otherwise break up). Pattern: optional 'ISBN' prefix
    # then 10 or 13 digits with optional dashes.
    isbn = None
    m = re.search(r'(?:ISBN\s*)?(\d[\d\- ]{8,17}\dX?)', f, re.I)
    if m:
        full = m.group(0)
        cand = re.sub(r'[^0-9X]', '', m.group(1))
        if len(cand) in (10, 13):
            isbn = cand
    if isbn:
        # Write the ISBN in a protected form so it never splits on dashes.
        f = f.replace(full, "§ISBN§", 1)

    pieces = [p.strip() for p in re.split(r'\s*[-–—]\s*', f) if p.strip()]

    # GTM series: piece[0] is 'GTM 001', later an ISBN piece anchors author.
    is_gtm = bool(re.match(r'^GTM\s*\d', pieces[0], re.I)) if pieces else False
    if is_gtm:
        isbn_idx = next((i for i, p in enumerate(pieces) if p == "§ISBN§"), None)
        if isbn_idx is not None and isbn_idx + 1 < len(pieces):
            author = pieces[isbn_idx + 1].replace("§ISBN§", "ISBN " + isbn).strip()
            title = " – ".join(pieces[isbn_idx + 2:]).replace("§ISBN§", "").strip(" –")
            if not title:
                title = raw
            return title, author
        # fallback: drop leading 'GTM NNN' and ISBN
        body = [p for p in pieces if not is_isbn(p) and not re.match(r'^GTM\s*\d', p, re.I)]
        if body:
            return " – ".join(body[1:]) if len(body) > 1 else body[0], ""
        return raw, ""

    # Generic author - title heuristic: an English author prefix.
    # Look for the pattern where first 1-3 tokens are ALL-CAPS-ish names and are
    # followed by a longer title; only apply if we are confident.
    # Conservative: if the FIRST dash-separated piece looks like an author
    # (2-4 words, capitalized, no Chinese) and isn't an obvious title keyword,
    # treat it as author.
    if len(pieces) >= 2:
        first = pieces[0]
        # Heuristic confidence. Don't split when the first piece is a single
        # letter (e.g. "D-Modules", "H. 嘉当", "И.ㄇ." handled elsewhere).
        first_words = first.split()
        single_letter = (len(first) == 1) or (len(first) == 2 and first.endswith(".") and first[0].isalpha())
        looks_author = (
            len(first_words) in (1, 2, 3)
            and not any(ord(c) > 0x2E80 for c in first)
            and not re.search(r'[（(]', first)
            and not single_letter
            and not re.match(r'^(an?|the|a|introduction|real|linear|algebra|analysis|theory|element|complex|partial|functions|lectures|measure|dm|d)\b', first, re.I)
        )
        # Also avoid treating series titles as author
        if looks_author and not is_series_token(first):
            return " – ".join(pieces[1:]), first

    return raw, ""


def human_size(b):
    gb = b / (1024**3)
    mb = b / (1024**2)
    if gb >= 1:
        return f"{gb:.2f} GB"
    if mb >= 1:
        return f"{mb:.1f} MB"
    return f"{b/1024:.0f} KB"

def main():
    if len(sys.argv) > 1:
        src = sys.argv[1]
    else:
        src = os.path.join(os.path.dirname(__file__), "..", "..", "libtree.txt")
    text = open(src, encoding="utf-8").read()
    files = parse_tree(text)

    labels = dict((k, v) for k, v in CATEGORY_LABELS)

    books = []
    for path, size in files:
        filename = path.rsplit("/", 1)[-1]
        base = filename[:-4]  # without .pdf
        top = classify(path, CATEGORY_LABELS)
        subdir = get_subdir(path, top)
        # Category display label
        zh, en = labels.get(top, (top, top))
        title, author = clean_title_author(base)
        # Build a cleaner title: strip trailing file-suffix fluff like "_compressed"
        clean_title = re.sub(r'(_compressed|_comp|_copy|\(1\)|（1）)$', '', title).strip()
        clean_title = re.sub(r'_+$', '', clean_title).strip()

        books.append({
            "title": clean_title or title,
            "titleRaw": base,
            "author": author,
            "category": zh,
            "categoryId": top,
            "categoryEn": en,
            "subdir": subdir,
            "path": path,
            "url": path,            # relative to site root; matches repo layout
            "size": size,
            "sizeHuman": human_size(size),
            "ext": "pdf",
        })

    # derive tags for search from raw title
    for b in books:
        raw = b["titleRaw"]
        toks = set()
        for t in re.split(r'[\s\-–—_,.()（）【】]+', raw):
            t = t.strip()
            if len(t) >= 2:
                toks.add(t.lower())
        # also include english words and chinese chars
        b["tags"] = sorted(toks)

    categories = []
    for key, (zh, en) in CATEGORY_LABELS:
        cat_books = [b for b in books if b["categoryId"] == key]
        if cat_books:
            categories.append({
                "id": key, "name": zh, "nameEn": en,
                "count": len(cat_books),
            })
    # any uncategorized folders -> add
    for key in sorted(set(b["categoryId"] for b in books)):
        if key not in [c["id"] for c in categories]:
            zh, en = labels.get(key, (key, key))
            categories.append({"id": key, "name": zh, "nameEn": en,
                               "count": sum(1 for b in books if b["categoryId"] == key)})

    payload = {
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "total": len(books),
        "categories": categories,
        "books": books,
    }
    out_path = os.path.join(os.path.dirname(__file__), "..", "docs", "data", "books.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    print(f"Wrote {len(books)} books -> {out_path}")

if __name__ == "__main__":
    main()
