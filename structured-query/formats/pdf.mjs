// A PDF member is a 1-based page. page:first:last selects an inclusive page range.
export default {
  id: "pdf",
  shell: String.raw`
agy_pdf_detect() {
  case "$2:$3" in pdf:*|*:application/pdf) printf 'pdf\tmember\tpdftotext,pdfinfo\n';; *) return 1;; esac
}
agy_pdf_outline() (
  [ -z "\${2-}" ] || return 0
  set -o pipefail
  local p="$1" pages
  case "$p" in -*) p="./$p";; esac
  pages=$(LC_ALL=C pdfinfo "$p" | awk '/^Pages:/ {print $2}') || return
  # Poppler terminates each page, including an empty one, with a form feed.
  pdftotext -enc UTF-8 -eol unix "$p" - | LC_ALL=C awk -v pages="$pages" '
    BEGIN {RS="\f"} {printf "%d\t%d\n", NR, length($0)} END {if (NR != pages) exit 1}'
)
agy_pdf_search() (
  set -o pipefail
  local p="$1"
  case "$p" in -*) p="./$p";; esac
  pdftotext -enc UTF-8 -eol unix "$p" - | LC_ALL=C AGY_PDF_PATTERN="$2" awk -v regex="$3" -v ic="$4" -v ctx="$5" -v cap="$6" '
    BEGIN {RS="\f"; pat=ENVIRON["AGY_PDF_PATTERN"]; if (ic) pat=tolower(pat)}
    hits < cap {
      n=split($0, line, "\n"); if (n && line[n]=="") n--
      for (i=1; i<=n && hits<cap; i++) {
        s=ic ? tolower(line[i]) : line[i]
        if (!(regex ? s ~ pat : index(s, pat) || pat=="")) continue
        lo=i-ctx; hi=i+ctx; if (lo<1) lo=1; if (hi>n) hi=n
        s=line[lo]; for (j=lo+1; j<=hi; j++) s=s " " line[j]
        gsub(/\t|\r/, " ", s); printf "%d\t%d\t%s\n", NR, length(s), s; hits++
      }
    }'
)
agy_pdf_read() (
  set -o pipefail
  local p="$1" first last
  case "$p" in -*) p="./$p";; esac
  if [[ "$2" =~ ^[1-9][0-9]*$ ]]; then first="$2"; last="$2"
  elif [[ "$2" =~ ^page:([1-9][0-9]*):([1-9][0-9]*)$ ]]; then
    first="\${BASH_REMATCH[1]}"; last="\${BASH_REMATCH[2]}"
  else return 1; fi
  [ "$first" -le "$last" ] || return 1
  pdftotext -f "$first" -l "$last" -enc UTF-8 -eol unix "$p" - | tr -d '\014'
)
`.trim().replaceAll('\\${', '${'),
}
