# Backup measurements

The scripts behind the measured results in `docs/actions/backup/`. Nothing imports them and the npm
package does not hold them. None changes a database file or the content of its log. A read by
`row-delta.mjs` or `check-backup.py` still leaves a mark beside a database in WAL mode: SQLite creates a `-wal` and a `-shm`
file when they are missing, and rewrites part of a `-shm` that is there. Run them on a snapshot or a
scratch copy of an index. The row-by-row copy probe behind "Why a row copy" in the
plan is not kept, because the backup itself replaced it.

| Script | What it measures | Reads | Writes |
|---|---|---|---|
| `block-delta.mjs` | How many bytes a block-wise backup would write again between two snapshots of one SQLite file, for blocks of 64 KB to 16 MB | Both snapshots | Nothing |
| `row-delta.mjs` | How much of `docs`, `chunks` and the vectors would be written again between two snapshots when the rows are cut into runs of 1,000, 10,000 and 100,000 ids. Mode `sizes` says what the tables and indexes of one file weigh | Both snapshots, or one file | Nothing |
| `probe-deleted.mjs` | Whether a deleted row leaves its vector, its metadata text or its word behind in the storage tables | Nothing, it works in memory | Nothing |
| `check-backup.py` | Whether a finished backup holds the same rows as the SQLite file it was made from, per table | The backup's machine folder and the file | Nothing |

## How to run them

```
node scripts/bench/backup/block-delta.mjs <older snapshot> <newer snapshot>
node scripts/bench/backup/row-delta.mjs rows <older snapshot> <newer snapshot>
node scripts/bench/backup/row-delta.mjs sizes <index file>
node scripts/bench/backup/probe-deleted.mjs
python scripts/bench/backup/check-backup.py <machine folder of the backup> <list file name> <sqlite file>
```

`row-delta.mjs` and `probe-deleted.mjs` load better-sqlite3 and sqlite-vec from the checkout they are in,
so run `npm ci` there first. They take no path to the packages. `block-delta.mjs` needs only Node.
`check-backup.py` needs only Python 3.10 or later and shares no code with memhole.

Every file argument goes through one rule, in `input.mjs`, and `check-backup.py` holds the same rule. An argument that is empty, that begins or ends
with a space, or that names no regular file is refused. A link is followed, so the file is opened at its real
place and SQLite finds the log of a database beside it. With a refused argument, or one argument too many
or too few, a script prints its usage, exits 2 and opens no file.

## What each prints

- `block-delta.mjs` prints JSON. For each block size: the changed blocks, their share, and the megabytes
  written again. What the newer file grew by counts as written again.
- `row-delta.mjs rows` prints one JSON object for each of the three tables. For each run size: the runs
  that are the same, changed, fresh and gone. `writeAgainPct` is a share of the newer file's values in
  that table, counted in bytes: those in runs that changed or are fresh. Runs are cut at multiples of the
  run size, so ids 999 and 1000 are in two runs. A run counts whole, however little of it changed.
- `row-delta.mjs sizes` prints megabytes for the 45 heaviest tables and indexes that SQLite's `dbstat`
  lists, then row counts. A virtual table has no pages of its own and shows as its storage tables.
- `probe-deleted.mjs` prints JSON. `before` and `after` name the tables that hold the deleted row's vector,
  text and word. After the delete, `vector` and `text` are empty, and `word` still names `fts_data`.
- `check-backup.py` prints one line that begins `NOT EQUAL` for each table or part that is not equal, then
  five summary lines, then a last line that begins `EQUAL` or `NOT EQUAL`. The second summary line counts
  the tables of the file that a backup takes: `equal` and `not equal` add up to `tables`, and anything else
  that differs (the schema rows, a setting, the highest message id, a blob, a list entry for no table) is another part.
  `rows` counts the rows of the tables it read to the end. The blob line says `all read` only when every
  blob the list names was read. It exits 0 when all is equal, 1 when something is not or when the list, a
  run or a blob is damaged, and 3 with `cannot check:` when it cannot tell, which is also what a list of a
  newer format and any failure of the script itself give. It judges a list, a run and a gzip file as
  memhole does, and compares all in one read transaction. It picks no list: name one of the files in
  `lists/`, in small letters as memhole reads it, without its folder. What it prints is UTF-8.

## Limits

- `row-delta.mjs` is an estimate. It hashes only the columns both snapshots share, reads vectors through
  the vector table, and needs the tables `docs`, `chunks` and `vec` in both files.
- A snapshot is read without a change that is only in its log when it is reached by a hard link under
  another name, or was copied without its `-wal`. SQLite looks for the log beside the name it is given, and
  the scripts do not look for the log of a hard link, since that cannot be done on every system. Give a
  checkpointed file, or the file beside its own `-wal`.
- `check-backup.py` reads every blob the list names, the config file's too, so a real index takes minutes.
- `check-backup.py` cannot check a table of more than 1,998 columns (1,999 without row numbers), or one
  with row numbers whose columns took the names `rowid`, `_rowid_` and `oid`, unless its key is one column
  that is the row number itself (an `INTEGER PRIMARY KEY`). memhole backs up the same tables and no more.
  Nor a schema row that is no valid UTF-8, and its Python needs an SQLite with fts5. A list with
  a number that has a fraction or an exponent, or is above 9,007,199,254,740,991 or below
  -9,007,199,254,740,991, gives exit 3 wherever the number stands, as Python and JavaScript spell those
  differently. So does a list nested deeper than Python reads, about 1,000 levels. memhole writes neither.
- It compares nothing of a list's writer, of the paths it names, or of what the config file holds: none
  of these is in the SQLite file. The config file's blob is read and checked against its hash.
- `check-backup.py` does not check the order of the rows in a run of a table without row numbers, or that
  a row is in the run its key belongs to, or the order of the runs in the list for any table. A wrong or
  missing row still shows, as rows are compared.
