// Zero-based structural addresses. A search hit also carries its row within the group.
export default {
  id: "parquet",
  shell: String.raw`
agy_parquet_backend() {
  if command -v duckdb >/dev/null 2>&1; then printf 'duckdb\n'
  elif python3 -IB -c 'import pyarrow.parquet' >/dev/null 2>&1; then printf 'python3\n'
  else printf 'duckdb\n'; fi
}
agy_parquet_detect() {
  [ "$2" = parquet ] || return 1
  printf 'parquet\tcol\t%s\n' "$(agy_parquet_backend)"
}
agy_parquet_py() {
  python3 -IB - "$@" <<'PY'
import datetime, itertools, json, sys
import pyarrow.parquet as pq
path, op, *args = sys.argv[1:]
p = pq.ParquetFile(path)
m = p.metadata

def dump(v):
    def convert(x):
        if isinstance(x, bytes): return '<binary: %d bytes>' % len(x)
        return str(x)
    return json.dumps(v, ensure_ascii=False, default=convert, separators=(',', ':'))

def put(s):
    sys.stdout.buffer.write((s + '\n').encode('utf-8'))

try:
    if op == 'outline':
        put('rowgroup:all\t%d\trows=%d rowgroups=%d' % (__import__('os').path.getsize(path), m.num_rows, m.num_row_groups))
        for i, f in enumerate(p.schema_arrow):
            title = dump(f.name) + ' ' + dump(str(f.type))
            put('col:%d\t%d\t%s' % (i, len(title.encode()), title))
    if op in ('outline', 'groups'):
        for i in range(m.num_row_groups):
            g = m.row_group(i)
            if op == 'groups': put(str(g.num_rows))
            else: put('rowgroup:%d\t%d\trows=%d' % (i, g.total_byte_size, g.num_rows))
    else:
        group, col, offset = args
        groups = None if group == '-' else [int(group)]
        if groups and groups[0] >= m.num_row_groups: sys.exit(1)
        if groups and int(offset) >= m.row_group(groups[0]).num_rows and int(offset): sys.exit(1)
        if col != '-' and int(col) >= len(p.schema_arrow): sys.exit(1)
        names = None if col == '-' else [p.schema_arrow[int(col)].name]
        batches = p.iter_batches(batch_size=128, row_groups=groups, columns=names)
        def records():
            for b in batches:
                for row in b.to_pylist():
                    yield row if names is None else {'value': row[names[0]]}
        rows = records()
        if op == 'read': rows = itertools.islice(rows, int(offset), int(offset)+10)
        for row in rows: put(dump(row))
except BrokenPipeError:
    __import__('os')._exit(0)
PY
}
agy_parquet_duck() {
  local p="$1" op="$2" group="$3" col="$4" off="$5" sql src meta pick='*' lim='' init=/dev/null
  [ -f "$p" ] || return 1
  case "$p" in /*) ;; *) p="$PWD/$p";; esac
  if command -v cygpath >/dev/null 2>&1; then p=$(cygpath -am "$p") || return 1; init=NUL; fi
  # DuckDB interprets glob characters even inside SQL strings. Never widen the requested path.
  case "$p" in *'*'*|*'?'*|*'['*) return 1;; esac
  p=\${p//\'/\'\'}
  src="read_parquet('$p',hive_partitioning=false)"
  meta="(SELECT row_group_id AS id,max(row_group_num_rows) AS n,max(row_group_bytes) AS b FROM parquet_metadata('$p') GROUP BY row_group_id ORDER BY row_group_id)"
  case "$op" in
    outline)
      sql="SELECT 'rowgroup:all'||chr(9)||file_size_bytes||chr(9)||'rows='||num_rows||' rowgroups='||num_row_groups FROM parquet_file_metadata('$p');
           SELECT 'col:'||(row_number() OVER ()-1)||chr(9)||octet_length(encode(t))||chr(9)||t FROM (SELECT to_json(column_name)::VARCHAR||' '||to_json(column_type)::VARCHAR AS t FROM (DESCRIBE SELECT * FROM $src));
           SELECT 'rowgroup:'||id||chr(9)||b||chr(9)||'rows='||n FROM $meta ORDER BY id";;
    groups) sql="SELECT n FROM $meta ORDER BY id";;
    *)
      [ "$col" = - ] || pick="#$((col+1)) AS value"
      if [ "$op" = read ]; then
        lim='LIMIT 10'
        if [ "$group" != - ]; then
          lim="LIMIT (SELECT CASE WHEN count(*)=0 OR (max(n)<=$off AND $off>0) THEN error('invalid rowgroup address') ELSE least(10,greatest(0,max(n)-$off)) END FROM $meta WHERE id=$group) OFFSET (SELECT coalesce(sum(n),0)+$off FROM $meta WHERE id<$group)"
        fi
      fi
      sql="SELECT to_json(q)::VARCHAR FROM (SELECT $pick FROM $src $lim) q";;
  esac
  duckdb -init "$init" -batch -noheader -list :memory: -c "SET threads=1; SET preserve_insertion_order=true; $sql"
}
agy_parquet_run() {
  if [ "$1" = duckdb ]; then shift; agy_parquet_duck "$@"; else shift; agy_parquet_py "$@"; fi
}
agy_parquet_outline() {
  [ -z "$2" ] || return 0
  agy_parquet_run "$(agy_parquet_backend)" "$1" outline - - 0
}
agy_parquet_read() {
  local g=- c=- off=0 addr="$2" num='(0|[1-9][0-9]{0,17})'
  if [ -z "$addr" ] || [ "$addr" = rowgroup:all ]; then :
  elif [[ "$addr" =~ ^col:$num$ ]]; then c="\${BASH_REMATCH[1]}"
  elif [[ "$addr" =~ ^rowgroup:$num(:row:$num)?$ ]]; then g="\${BASH_REMATCH[1]}"; off="\${BASH_REMATCH[3]:-0}"
  else return 1; fi
  agy_parquet_run "$(agy_parquet_backend)" "$1" read "$g" "$c" "$off"
}
agy_parquet_search() (
  set -o pipefail
  local be p="$1" pat="$2" ctx="$5" max="$6"
  local -a opts=(-n) st
  [ "$3" = 1 ] && opts+=(-E) || opts+=(-F)
  [ "$4" != 1 ] || opts+=(-i)
  [ "$ctx" = 0 ] || opts+=(-C "$ctx")
  [ "$max" != 0 ] || return 0
  be=$(agy_parquet_backend)
  {
    agy_parquet_run "$be" "$p" groups - - 0 || exit 1
    printf ':\n'
    agy_parquet_run "$be" "$p" rows - - 0 | grep "\${opts[@]}" -m "$max" -e "$pat"
    st=("\${PIPESTATUS[@]}")
    [ "\${st[1]}" -le 1 ] && { [ "\${st[0]}" = 0 ] || [ "\${st[0]}" = 141 ]; }
  } | LC_ALL=C awk '
    !data && $0==":" {data=1; next}
    !data {end[n++]=total+=$1; next}
    /^[0-9]+[:-]/ {match($0,/[:-]/); row=substr($0,1,RSTART-1)-1; s=substr($0,RSTART+1);
      while(g+0<n && row>=end[g+0])g++; if(g+0>=n)exit 1;
      printf "rowgroup:%d:row:%d\t%d\t%s\n",g,row-(g?end[g-1]:0),length(s),s}
  '
)
`.trim().replaceAll('\\${', '${'),
}
