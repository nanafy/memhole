# Read-only on the backup and on the SQLite file: says whether the backup holds the file's rows. No code of memhole.
import hashlib, json, os, pathlib, re, sqlite3, struct, sys, time, zlib

USAGE = "usage: python check-backup.py <machine folder of the backup> <list file name> <sqlite file>\nThe lists are the files in lists/ of that folder. Name one as it is written there, without its folder."
# A text or blob longer than this many bytes is a blob of its own in a backup, named in its run by its hash.
LARGE = 256 * 1024
# A list is a bare file name in lists/: its number, the first 8 letters of its hash, .json.
LIST = re.compile(r"([0-9]+)-([0-9a-f]{8})\.json")
# The highest whole number JavaScript counts exactly. The store takes no number above it.
SAFE = 2 ** 53 - 1
# What this script reads of a list's content, each part with the types a backup writes there.
TEXT, WHOLE = {str}, {int}
INDEX = {"userVersion": WHOLE, "applicationId": WHOLE, "encoding": TEXT, "pageSize": WHOLE, "schema": [{"type": TEXT, "name": TEXT, "tbl_name": TEXT, "sql": {str, type(None)}}], "tables": [{"name": TEXT, "columns": [TEXT], "rowids": {bool}, "rows": WHOLE, "runs": [(TEXT, TEXT, WHOLE)]}]}
CONTENT = {"config": {str, type(None)}, "index": INDEX}
# Output is UTF-8 on every console, and what UTF-8 cannot hold is written as an escape.
for out in (sys.stdout, sys.stderr):
    out.reconfigure(encoding="utf-8", errors="backslashreplace")


# A line that cannot be written, as to a closed pipe, never changes the exit code.
def say(line, out=sys.stdout):
    try:
        print(line, file=out, flush=True)
    except (OSError, ValueError):
        # What is left unwritten goes nowhere, so the flush at the end cannot fail either.
        os.dup2(os.open(os.devnull, os.O_WRONLY), out.fileno())


# The backup does not hold what the file holds, or is damaged. Exit 1.
class Unequal(Exception):
    pass


# This script cannot tell. Exit 3, which says neither equal nor unequal.
class Cannot(Exception):
    pass


# A refusal prints the usage and exits 2 before any file is opened.
def refuse(why=None):
    say((("refused: %s\n" % why) if why else "") + USAGE, sys.stderr)
    sys.exit(2)


# The same rule as input.mjs: no empty or padded name, a link is followed, and the kind must fit.
def given(arg, is_kind, kind):
    try:
        real = os.path.realpath(arg, strict=True)
    except OSError as e:
        refuse("%s: %s" % (arg, e.strerror))
    if not is_kind(real):
        refuse("%s is no %s" % (arg, kind))
    return real


if len(sys.argv) != 4:
    refuse()
if any(not a or a != a.strip() for a in sys.argv[1:]):
    refuse("an argument is empty, or begins or ends with a space")
root, name, source = given(sys.argv[1], os.path.isdir, "folder"), sys.argv[2], given(sys.argv[3], os.path.isfile, "file")
# The store reads a list by its name in small letters, so a name is taken only in that form. Nothing is picked here.
if not LIST.fullmatch(name) or not os.path.isfile(os.path.join(root, "lists", name)):
    refuse("%s is no list in lists/ of that folder" % name)
sizes, seen, read_bytes = {}, set(), 0


# A gzip file as Node unpacks it. Each header is judged here, as Python's reader passes over flag bits and the header's checksum.
def gunzip(rest):
    out = []
    while True:
        if len(rest) < 10 or rest[:3] != b"\x1f\x8b\x08" or rest[3] & 0xE0:
            raise ValueError("header")
        at = 10 + (2 + struct.unpack("<H", rest[10:12])[0] if rest[3] & 4 else 0)
        # A file name, then a comment, each ended by a zero byte.
        for bit in (8, 16):
            at = rest.index(b"\0", at) + 1 if rest[3] & bit else at
        if rest[3] & 2 and struct.unpack("<H", rest[at:at + 2])[0] != zlib.crc32(rest[:at]) & 0xFFFF:
            raise ValueError("header checksum")
        unpack = zlib.decompressobj(-15)
        out.append(unpack.decompress(rest[at + (2 if rest[3] & 2 else 0):]))
        rest = unpack.unused_data
        if not unpack.eof or struct.unpack("<II", rest[:8]) != (zlib.crc32(out[-1]), len(out[-1]) & 0xFFFFFFFF):
            raise ValueError("checksum")
        rest = rest[8:]
        # Node takes what follows as one more gzip member, unless nothing follows or a zero byte does.
        if not rest or rest[0] == 0:
            return b"".join(out)


# Reads one blob and checks it three ways: the list names it, its file has the listed size, its bytes are its name.
def blob(h):
    global read_bytes
    if h not in sizes:
        raise Unequal("a blob the list does not name: %s" % h)
    try:
        packed = open(os.path.join(root, "blobs", h[:2], h + ".gz"), "rb").read()
        data = gunzip(packed)
    except (OSError, ValueError, struct.error, zlib.error) as e:
        raise Unequal("the blob %s is missing or is no whole gzip file (%s)" % (h, type(e).__name__))
    if len(packed) != sizes[h] or hashlib.sha256(data).hexdigest() != h:
        raise Unequal("the blob %s has another size than listed, or bytes that are not its name" % h)
    seen.add(h)
    read_bytes += len(data)
    return data


# One row as a number: its row number, then each value with its type and, for text and bytes, its length.
def digest(rowid, vals, count):
    h = hashlib.sha256()
    if rowid is not None:
        h.update(b"#" + struct.pack(">q", rowid))
    for kind, v in vals:
        if kind == "n":
            h.update(b"n")
        elif kind == "i":
            h.update(b"i" + struct.pack(">q", v))
        elif kind == "r":
            h.update(b"r" + struct.pack(">d", v))
        else:
            if kind == "t" and count is not None:
                try:
                    v.decode("utf-8")
                except UnicodeDecodeError:
                    count[0] += 1
            h.update(kind.encode() + struct.pack(">Q", len(v)) + v)
    return int.from_bytes(h.digest(), "big")


# A whole number from zero up, as the store asks of a format, an id and a size. True is no number.
def count(n):
    return type(n) is int and 0 <= n <= SAFE


# Whether a value is of the kind given: one of a set of types, a list of one kind, a list of fixed kinds, or parts by name.
def typed(v, kind):
    if type(kind) is dict:
        return type(v) is dict and all(k in v and typed(v[k], kind[k]) for k in kind)
    if type(kind) is list:
        return type(v) is list and all(typed(x, kind[0]) for x in v)
    if type(kind) is tuple:
        return type(v) is list and len(v) == len(kind) and all(map(typed, v, kind))
    return type(v) in kind


# A short word with nothing in it that breaks a line. JavaScript counts a length in UTF-16 units.
def plain(s):
    return type(s) is str and 0 < len(s.encode("utf-16-le", "surrogatepass")) // 2 <= 200 and not re.search("[\x00-\x1f\x7f-\x9f\u2028\u2029]", s)


# JavaScript keeps the parts of an object that are array indexes first, in rising order. Such a name has 10 digits at most.
def js_object(pairs):
    d = dict(pairs)
    first = sorted((k for k in d if len(k) <= 10 and k.isascii() and k.isdigit() and str(int(k)) == k and int(k) < 2 ** 32 - 1), key=int)
    return {k: d[k] for k in first + [k for k in d if k not in set(first)]}


# The store's own judgment of a list file, rule for rule: its name, its hash, its parts, and the one way to spell them.
def as_list(raw, name):
    number, odd = LIST.fullmatch(name).group(1), []
    if len(number) > 16 or str(int(number)) != number or int(number) > SAFE:
        raise Unequal("its name has a number that no backup writes")
    head, body = raw[:64], raw[65:]
    if raw[64:65] != b"\n" or hashlib.sha256(body).hexdigest().encode() != head:
        raise Unequal("it does not begin with the hash of its body")
    # A number with a fraction, an exponent or more digits than JavaScript counts is spelled another way there. No longer text is made a number.
    real, whole = odd.append, lambda word: int(word) if len(word) <= 17 and abs(int(word)) <= SAFE else odd.append(word)
    try:
        # Read as the store reads it, a wrong byte as a mark. JavaScript reads no NaN and no Infinity, and int refuses those words.
        l = json.loads(body.decode("utf-8", "replace"), object_pairs_hook=js_object, parse_float=real, parse_int=whole, parse_constant=int)
    except ValueError:
        raise Unequal("its body is no JSON")
    # The store looks at the format before every stricter rule.
    if type(l) is dict and count(l.get("format")) and l["format"] > 1:
        raise Cannot("the list %s was written by a newer memhole, in a format this script does not know" % name)
    # One answer for such a number wherever it stands, before any part is judged.
    if odd:
        raise Cannot("the list %s holds the number %s, and this script does not know how memhole spells it" % (name, odd[0][:40]))
    if type(l) is not dict or not count(l.get("format")) or l["format"] < 1:
        raise Unequal("it names no format")
    if LIST.fullmatch(name).group(2) != head[:8].decode():
        raise Unequal("it has another name than its hash gives it")
    writer, blobs = l.get("writer"), l.get("blobs")
    if type(writer) is not dict or not plain(writer.get("id")) or not plain(writer.get("host")) or not count(l.get("highestId")) or type(blobs) is not list:
        raise Unequal("it lacks a writer, a highest id or its blobs")
    for i, b in enumerate(blobs):
        if type(b) is not dict or type(b.get("hash")) is not str or not re.fullmatch("[0-9a-f]{64}", b["hash"]) or not count(b.get("size")) or (i and blobs[i - 1]["hash"] >= b["hash"]):
            raise Unequal("its blobs are not each a hash and a size, once, in the order of the hashes")
    own = {"format": l["format"], "number": int(number), "writer": {"id": writer["id"], "host": writer["host"]}, "highestId": l["highestId"], "blobs": [{"hash": b["hash"], "size": b["size"]} for b in blobs]}
    own.update({"content": l["content"]} if "content" in l else {})
    # A lone half of a character pair is the one thing JavaScript escapes and Python does not.
    spelled = re.sub("[\ud800-\udfff]", lambda m: "\\u%04x" % ord(m.group()), json.dumps(own, separators=(",", ":"), ensure_ascii=False))
    if spelled.encode("utf-8") != body:
        raise Unequal("its body is not spelled as a backup writes it, in UTF-8, or its number is not the one in its name")
    return own


# Decodes one run of a table. Every length must fit, and the run must end exactly where its last row ends.
def rows_of_run(data, rowids, columns):
    at, last = 6, None
    if len(data) < at or data[0] != 1 or data[1] != (1 if rowids else 0) or not columns:
        raise Unequal("of another format, of the other kind of table, or without columns")
    if struct.unpack(">I", data[2:6])[0] != columns:
        raise Unequal("with another column count than its table")

    def take(n):
        nonlocal at
        if at + n > len(data):
            raise Unequal("that ends inside a value")
        at += n
        return data[at - n:at]

    while at < len(data):
        rowid, vals = (struct.unpack(">q", take(8))[0] if rowids else None), []
        # The copy writes a run's rows by rising number, all from one range of 1,000.
        if last is not None and (rowid <= last or rowid // 1000 != last // 1000):
            raise Unequal("whose row numbers are not rising within one range")
        last = rowid
        for _ in range(columns):
            tag = take(1)[0]
            if tag == 0:
                vals.append(("n", None))
            elif tag == 1:
                vals.append(("i", struct.unpack(">q", take(8))[0]))
            elif tag == 2:
                vals.append(("r", struct.unpack(">d", take(8))[0]))
                # SQLite keeps no NaN, so the copy never wrote one.
                if vals[-1][1] != vals[-1][1]:
                    raise Unequal("with a real that SQLite does not keep")
            elif tag in (3, 4):
                n = struct.unpack(">I", take(4))[0]
                if n > LARGE:
                    raise Unequal("that holds a large value in itself")
                vals.append(("t" if tag == 3 else "b", take(n)))
            elif tag in (5, 6):
                h, n = take(32).hex(), struct.unpack(">I", take(4))[0]
                big = blob(h)
                if len(big) != n or n <= LARGE:
                    raise Unequal("that names a large value of another length, or a small one")
                vals.append(("t" if tag == 5 else "b", big))
            else:
                raise Unequal("with a value of the unknown type %d" % tag)
        yield rowid, vals


def quote(n):
    return '"' + n.replace('"', '""') + '"'


# SQLite folds only the 26 letters of ASCII in a name.
def fold(n):
    return re.sub("[A-Z]", lambda m: m.group().lower(), n)


# All parts as one string, built as a tree, because SQLite limits how deep an expression nests.
def joined(parts):
    half = len(parts) // 2
    return parts[0] if len(parts) == 1 else "(%s || %s)" % (joined(parts[:half]), joined(parts[half:]))


def check():
    try:
        listed = as_list(open(os.path.join(root, "lists", name), "rb").read(), name)
        if not typed(listed.get("content"), CONTENT):
            raise Unequal("a part of its content is missing or of another type than a backup writes")
    except Unequal as e:
        raise Unequal("the list %s is damaged: %s" % (name, e))
    except RecursionError:
        raise Cannot("the list %s is nested deeper than this script can read" % name)
    index, config = listed["content"]["index"], listed["content"]["config"]
    sizes.update((b["hash"], b["size"]) for b in listed["blobs"])
    tables = [(t["name"], t["columns"], t["rowids"], t["rows"], t["runs"]) for t in index["tables"]]
    t0, unequal, parts, total, bad_text = time.time(), [], [], 0, ([0], [0])

    # A table of the file is counted once in `unequal`. Anything else that differs is a part.
    def note(what, detail, table=True):
        (unequal if table else parts).extend([what] * (what not in unequal or not table))
        say("NOT EQUAL %s: %s" % (what, detail))

    db = sqlite3.connect(pathlib.Path(source).as_uri() + "?mode=ro", uri=True, isolation_level=None)
    # One read transaction, so every table is compared in one state of the file.
    db.execute("BEGIN")
    schema = [list(r) for r in db.execute("SELECT type, name, tbl_name, sql FROM main.sqlite_master ORDER BY rowid")]
    if schema != [[s["type"], s["name"], s["tbl_name"], s["sql"]] for s in index["schema"]]:
        note("(schema rows)", "the list holds other rows of sqlite_master than the file", False)
    for pragma, part in (("user_version", "userVersion"), ("application_id", "applicationId"), ("page_size", "pageSize"), ("encoding", "encoding")):
        if db.execute("PRAGMA main." + pragma).fetchone()[0] != index[part]:
            note("(%s)" % pragma, "the list says %r" % (index[part],), False)
    # The highest message id the index ever gave: the greater of the highest in docs and the one kept in meta.
    try:
        ids = db.execute("SELECT max(id) FROM main.docs UNION ALL SELECT * FROM (SELECT CAST(value AS INTEGER) FROM main.meta WHERE key = 'last_doc_id' LIMIT 1)")
        highest = max([0] + [r[0] for r in ids if type(r[0]) is int])
    except sqlite3.Error as e:
        highest = "no answer (%s)" % e
    if highest != listed["highestId"]:
        note("(highest id)", "the list says %d and the file gives %s" % (listed["highestId"], highest), False)
    # A text is compared as the bytes the file keeps, and only UTF-8 can hold bytes that are no valid text.
    utf8 = db.execute("PRAGMA main.encoding").fetchone()[0] == "UTF-8"

    # A backup takes every table but a virtual one and its word storage: a shadow table <name>_data or <name>_idx beside a virtual <name>.
    kinds = {r[1]: r for r in db.execute("PRAGMA table_list") if r[0] == "main"}
    virtual = [n for n, r in kinds.items() if r[2] == "virtual"]
    if virtual and not db.execute("SELECT sqlite_compileoption_used('ENABLE_FTS5')").fetchone()[0]:
        raise Cannot("this Python's SQLite has no fts5, so it cannot say which tables are word storage")
    words = {fold(v + part) for v in virtual for part in ("_data", "_idx")} & {fold(n) for n, r in kinds.items() if r[2] == "shadow"}
    names = [r[1] for r in schema if r[0] == "table"]
    if any(n not in kinds for n in names):
        raise Cannot("SQLite does not list a table that is in the schema")
    expected = [n for n in names if kinds[n][2] != "virtual" and fold(n) not in words]
    for n in expected:
        if n not in [t[0] for t in tables]:
            note(n, "the file has this table and the list does not")

    for table, cols, rowids, rows, runs in tables:
        if table not in expected:
            note("(list entry %s)" % table, "the file has no such table that a backup takes", False)
            continue
        try:
            info = db.execute("PRAGMA main.table_xinfo(%s)" % quote(table)).fetchall()
            # A backup takes the stored columns that are not generated, in their order.
            own, numbered = [c[1] for c in info if c[6] == 0], kinds[table][4] != 1
            if cols != own or rowids is not numbered:
                raise Unequal("the list says columns %r and row numbers %r; the file has %r and %r" % (cols, rowids, own, numbered))
            # A run is named by a range number, or by two hex letters in a table without row numbers, whatever it holds.
            named = all(re.fullmatch("0|-?[1-9][0-9]*" if rowids else "[0-9a-f]{2}", r[0]) for r in runs)
            if [t[0] for t in tables].count(table) > 1 or len({r[0] for r in runs}) != len(runs) or not named:
                raise Unequal("the list has this table twice, one of its runs twice, or a run under a name no backup gives")
            got_n, got_sum = 0, 0
            for run, h, n in runs:
                try:
                    k = 0
                    for rowid, vals in rows_of_run(blob(h), rowids, len(cols)):
                        got_sum = (got_sum + digest(rowid, vals, bad_text[0] if utf8 else None)) % (1 << 256)
                        # A run of a numbered table is named by the range of 1,000 that its rows are from.
                        if rowids and str(rowid // 1000) != run:
                            raise Unequal("that holds the row %d of another range" % rowid)
                        k += 1
                    if k != n:
                        raise Unequal("with %d rows where the list says %d" % (k, n))
                except Unequal as e:
                    raise Unequal("the run %s (%s) is one %s" % (run, h, e))
                got_n += k
            # SQLite's inner row number, under the first of its three names that no column of the table took.
            inner = next((n for n in ("rowid", "_rowid_", "oid") if n not in {fold(c[1]) for c in info}), None)
            # With all three taken, a key of one column is the row number when SQLite keeps no index of its own for it.
            key = [quote(c[1]) for c in info if c[5] > 0]
            if inner is None and len(key) == 1 and all(i[3] != "pk" for i in db.execute("PRAGMA main.index_list(%s)" % quote(table))):
                inner = key[0]
            if numbered and inner is None:
                raise Cannot("the table %s has columns named rowid, _rowid_ and oid, so its row numbers cannot be read" % table)
            # One string with a letter for each value's type, then each value, a text as its bytes.
            read = [joined(["substr(typeof(%s), 1, 1)" % quote(c) for c in cols])] + ["CASE typeof(%s) WHEN 'text' THEN CAST(%s AS BLOB) ELSE %s END" % (quote(c), quote(c), quote(c)) for c in cols]
            want_n, want_sum = 0, 0
            for row in db.execute("SELECT %s%s FROM main.%s" % ((inner + ", ") if numbered else "", ", ".join(read), quote(table))):
                rowid, kinds_of, rest = (row[0], row[1], row[2:]) if numbered else (None, row[0], row[1:])
                want_sum = (want_sum + digest(rowid, zip(kinds_of, rest), bad_text[1] if utf8 else None)) % (1 << 256)
                want_n += 1
            total += want_n
            if not (got_n == want_n == rows and got_sum == want_sum):
                raise Unequal("backup %d rows, file %d rows, list says %d%s" % (got_n, want_n, rows, "" if got_n != want_n else ", and the rows differ"))
        except Unequal as e:
            note(table, str(e))

    # Every blob the list names is read, also the config file's and one that no run names.
    for h in sorted(set(sizes) - seen | ({config} if config is not None else set())):
        try:
            blob(h)
        except Unequal as e:
            note("(blob)", str(e), False)
    say("list %s, highest id %s" % (name, listed["highestId"]))
    say("tables %d, rows %d, equal %d, not equal %d; other parts not equal %d" % (len(expected), total, len(expected) - len(unequal), len(unequal), len(parts)))
    say("tables of the file that a backup leaves out: %s" % ", ".join(n for n in names if n not in expected))
    say("text values that are no valid UTF-8: backup %d, file %d" % (bad_text[0][0], bad_text[1][0]))
    read = "all read" if seen == set(sizes) else "%d read" % len(seen)
    say("blobs in the list %d, %s, %.0f MB as files; %.0f MB before gzip; %.0f s" % (len(sizes), read, sum(sizes.values()) / 1e6, read_bytes / 1e6, time.time() - t0))
    say("NOT EQUAL: " + ", ".join(unequal + parts) if unequal + parts else "EQUAL: every table, the schema rows, the four settings and the highest id")
    return 1 if unequal + parts else 0


# Exit 0 says equal, 1 not equal, 3 that this script cannot tell, which is also what any failure of its own says.
try:
    code = check()
except Unequal as e:
    say("NOT EQUAL: %s" % e)
    code = 1
except BaseException as e:
    say("cannot check: %s" % (e if isinstance(e, Cannot) else "%s: %s" % (type(e).__name__, e)))
    code = 3
sys.exit(code)
