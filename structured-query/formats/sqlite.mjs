// Addresses name ordinary tables in a static SQLite snapshot; ranges are 1-based and inclusive.
export default {
  id: "sqlite",
  shell: String.raw`
agy_sqlite_detect() {
  case "$2:$3" in sqlite:*|*:application/vnd.sqlite3|*:application/x-sqlite3) printf 'sqlite\tmember\tsqlite3\n';; *) return 1;; esac
}
agy_sqlite_cli() {
  local p="$1"; shift
  [ -f "$p" ] || return 1
  # immutable prevents even WAL/shm side effects, but must not hide pending transactions.
  if [ -s "$p-wal" ] || [ -s "$p-journal" ]; then
    printf 'sqlite: use a clean, standalone snapshot\n' >&2; return 1
  fi
  case "$p" in /*) ;; *) p="$PWD/$p";; esac
  case "$OSTYPE" in msys*|cygwin*) p=$(cygpath -am "$p") || return 1;; esac
  p=\${p//%/%25}; p=\${p//\?/%3F}; p=\${p//#/%23}
  sqlite3 -batch -bail -init /dev/null -readonly -noheader -cmd 'PRAGMA trusted_schema=OFF' "$@" "file:$p?immutable=1" "$agy_sql"
}
# Only ordinary tables: views and virtual tables may execute schema-defined queries.
# Reserve colons for ranges; TSV addresses cannot contain tabs or line breaks.
agy_sqlite_tables="SELECT p.name AS tbl, s.sql AS ddl FROM pragma_table_list() p
 JOIN main.sqlite_schema s ON s.type='table' AND s.name=p.name
 WHERE p.schema='main' AND p.type='table' AND p.name NOT GLOB 'sqlite_*'
 AND instr(p.name,':')=0 AND instr(p.name,char(9))=0 AND instr(p.name,char(10))=0 AND instr(p.name,char(13))=0 AND p.name<>''"
agy_sqlite_outline() {
  [ -z "\${2-}" ] || return 0
  local agy_sql="SELECT tbl,replace(replace(replace(ddl,char(10),' '),char(13),' '),char(9),' ') FROM ($agy_sqlite_tables) ORDER BY tbl" list line name ddl rows ident title
  local LC_ALL=C
  list=$(agy_sqlite_cli "$1" -tabs) || return 1
  [ -n "$list" ] || return 0
  while IFS= read -r line; do
    name=\${line%%$'\t'*}; ddl=\${line#*$'\t'}; ident=\${name//\"/\"\"}
    agy_sql="SELECT count(*) FROM main.\"$ident\""; rows=$(agy_sqlite_cli "$1") || return 1
    title="$rows rows: $ddl"; printf '%s\t%d\t%s\n' "$name" "\${#title}" "$title"
  done <<< "$list"
}
agy_sqlite_search() {
  local agy_sql="WITH tables AS ($agy_sqlite_tables)
 SELECT tbl, field FROM (SELECT tbl,tbl AS field,-1 AS pos FROM tables UNION ALL
 SELECT tbl,replace(replace(replace(x.name,char(10),' '),char(13),' '),char(9),' '),x.cid FROM tables JOIN pragma_table_xinfo(tbl,'main') x) ORDER BY tbl,pos"
  local list line name field count=0 rc; local -a opts=(-F)
  [ "$3" != 1 ] || opts=(-E); [ "$4" != 1 ] || opts+=(-i)
  [ "$6" -gt 0 ] || return 0
  list=$(agy_sqlite_cli "$1" -tabs) || return 1
  [ -n "$list" ] || return 0
  while IFS= read -r line; do
    name=\${line%%$'\t'*}; field=\${line#*$'\t'}
    if grep -q "\${opts[@]}" -e "$2" <<< "$field"; then
      (LC_ALL=C; printf '%s\t%d\t%s\n' "$name" "\${#field}" "$field")
      count=$((count+1)); [ "$count" -lt "$6" ] || break
    else rc=$?; [ "$rc" = 1 ] || return "$rc"; fi
  done <<< "$list"
  return 0
}
agy_sqlite_read() {
  local addr="$2" name first last ident literal found agy_sql slice=''
  case "$addr" in *:*)
    [[ "$addr" =~ ^([^:]+):([1-9][0-9]*):([1-9][0-9]*)$ ]] || return 1
    name=\${BASH_REMATCH[1]}; first=\${BASH_REMATCH[2]}; last=\${BASH_REMATCH[3]}
    [ "$first" -le "$last" ] && [ "$last" -le 9223372036854775807 ] || return 1
    slice=" LIMIT $((last-first+1)) OFFSET $((first-1))";;
    *) name="$addr";; esac
  literal=\${name//\'/\'\'}; ident=\${name//\"/\"\"}
  agy_sql="SELECT 1 FROM ($agy_sqlite_tables) WHERE tbl='$literal'"
  found=$(agy_sqlite_cli "$1") || return 1; [ "$found" = 1 ] || return 1
  # SQLite quote mode renders BLOB values as hex literals, not raw bytes.
  agy_sql="SELECT * FROM main.\"$ident\" NOT INDEXED$slice"; agy_sqlite_cli "$1" -quote
}
`.trim().replaceAll('\\${', '${'),
}
