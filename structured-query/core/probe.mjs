// Shared byte-level probe. No file content is printed by this layer.
export default String.raw`
agy_probe() {
  hint=text mime= bytes=- lines=- max_line=- utf8=na
  if [ -d "$1" ]; then hint=directory; return; fi
  if [ ! -f "$1" ]; then hint=missing; return; fi
  if [ ! -r "$1" ]; then hint=unreadable; return; fi
  case "$1" in
    *.[mM][dD]|*.markdown|*.mdx) hint=markdown;;
    *.jsonl|*.ndjson) hint=jsonl;;
    *.ipynb) hint=ipynb;;
    *.[jJ][sS][oO][nN]) hint=json;;
    *.xml) hint=xml;; *.html|*.htm) hint=html;;
    *.csv) hint=csv;; *.tsv) hint=tsv;; *.log) hint=log;;
    *.sh|*.py|*.js|*.mjs|*.ts|*.go|*.rs|*.c|*.h|*.cpp|*.java|*.rb|*.php) hint=source;;
  esac
  bytes=$(wc -c < "$1") || { hint=unreadable; bytes=-; return; }
  bytes=$((bytes+0))
  if command -v file >/dev/null 2>&1; then
    mime=$(file -b --mime - < "$1" 2>/dev/null) || mime=
    case "$mime" in
      *'charset=binary') mime_binary=1;; *) mime_binary=0;;
    esac
    mime=$(printf '%s\n' "$mime" | cut -d ';' -f 1)
  else
    mime_binary=0
  fi
  # Verify signatures even with file: stdin cannot resolve every MIME type, and
  # some binaries masquerade as text by name. od reads a bounded prefix only.
  if command -v od >/dev/null 2>&1; then
    magic=$(od -An -v -tx1 -N 512 < "$1" 2>/dev/null | tr -d '[:space:]')
  elif [ -z "$mime" ]; then
    printf '%s\n' 'error: format detection requires file or od on the client machine' >&2
    hint=unreadable; return
  else
    magic=
  fi
  case "$magic" in
    1f8b*) hint=gzip;; 504b0304*|504b0506*|504b0708*) hint=zip;;
    425a68*) hint=bzip2;; fd377a585a00*) hint=xz;; 28b52ffd*) hint=zstd;;
    53514c69746520666f726d6174203300*) hint=sqlite;;
    255044462d*) hint=pdf;; 7f454c46*) hint=elf;; 50415231*) hint=parquet;;
    *) if [ "\${magic:514:10}" = 7573746172 ]; then hint=tar; fi;;
  esac
  case "$hint" in gzip|zip|bzip2|xz|zstd|tar|sqlite|pdf|elf|parquet) return;; esac
  case "$mime" in
    application/gzip|application/x-gzip) hint=gzip; return;;
    application/zip) hint=zip; return;; application/x-tar) hint=tar; return;;
    application/x-bzip2) hint=bzip2; return;; application/x-xz) hint=xz; return;;
    application/zstd) hint=zstd; return;; application/vnd.sqlite3|application/x-sqlite3) hint=sqlite; return;;
    application/pdf) hint=pdf; return;;
    application/json) case "$hint" in text|source|markdown) hint=json;; esac;;
    application/x-ndjson|application/jsonl) hint=jsonl;;
  esac
  if [ "$mime_binary" = 1 ] && [ "$bytes" -ne 0 ]; then hint=binary; return; fi
  # LC_ALL=C is set by the outer script. Validate UTF-8 and count byte lengths
  # in one pass, including a final line without LF. CR in CRLF counts as a byte.
  stats=$(awk '
    BEGIN {
      c="[\200-\277]"
      u="^([\001-\177]|[\302-\337]" c "|\340[\240-\277]" c "|[\341-\354\356-\357]" c c "|\355[\200-\237]" c "|\360[\220-\277]" c c "|[\361-\363]" c c c "|\364[\200-\217]" c c ")*$"
    }
    {
      if (length($0)>max) max=length($0)
      if ($0 ~ /[\001-\010\013\016-\032\034-\037\177]/) controls=1
      if (!invalid && $0 !~ u) invalid=1
    }
    END { printf "%d %d %s %d %d\n", NR, max, (invalid ? "no" : "yes"), binary, controls }
  ' < "$1") || { hint=unreadable; return; }
  IFS=' ' read -r lines max_line utf8 binary controls <<< "$stats"
  case "$mime" in text/*|application/json|application/x-ndjson|application/jsonl|application/xml) controls=0;; esac
  if (( $(LC_ALL=C tr -dc '\000' < "$1" | head -c1 | wc -c) )) || [ "$controls" = 1 ]; then
    hint=binary lines=- max_line=- utf8=na
  fi
}
`.trim().replaceAll('\\${', '${')
