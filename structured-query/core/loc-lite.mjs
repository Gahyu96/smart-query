// One bounded signature check and one byte-oriented scan; no adapter traversal.
const locate = String.raw`
agy_loc(){
local p=$1 i=$2 f=text a=line b=- n=- m=- u=na t sig rc=0
case "$p" in
*.py|*.js|*.ts|*.sh|*.go|*.mjs|*.rs|*.c|*.cpp|*.h|*.java|*.rb|*.php) f=source;;
*.md|*.markdown|*.mdx) f=markdown;;
*.[jJ][sS][oO][nN]) f=json;;
*.jsonl|*.ipynb|*.html|*.xml|*.log|*.csv|*.tsv) f=\${p##*.};; *.ndjson) f=jsonl;; *.htm) f=html;;
esac
kind= selected=
if [ -d "$p" ]; then f=directory a=none rc=3
elif [ ! -f "$p" ] || [ ! -r "$p" ]; then f=missing a=none rc=4
else
if ((!i)); then [[ -s $p ]] || return 0; b=1; t=$(head -c 4096 < "$p" | file -b --mime - 2>/dev/null) || t=
case "$t" in application/pdf*|*charset=binary) return 1;; esac
else b=$(wc -c < "$p"); b=$((b)); t=$(file -b --mime - < "$p" 2>/dev/null) || t=; fi
sig=$(od -An -v -tx1 -N 264 < "$p" 2>/dev/null | tr -d '[:space:]')
case "$sig" in
255044462d*) f=pdf;; 7f454c46*) f=elf;; 1f8b*) f=gzip;; 504b0304*|504b0506*|504b0708*) f=zip;;
53514c69746520666f726d6174203300*) f=sqlite;; 50415231*) f=parquet;;
425a68*) f=bzip2;; fd377a585a00*) f=xz;; 28b52ffd*) f=zstd;;
*) if [ "\${sig:514:10}" = 7573746172 ]; then f=tar; else
case "$t" in application/pdf*) f=pdf;; application/json*) case "$f" in ''|text|source|markdown) f=json;; esac;; *charset=binary) if ((b)); then f=binary; fi;; esac
fi;;
esac
case "$f" in
pdf|elf|sqlite|parquet|binary) rc=1 a=offset;; gzip|zip|tar|bzip2|xz|zstd) rc=1 a=member;;
esac
if ((!i)); then [[ $rc = 0 && $sig$t ]]; return; fi
if ((!rc)); then
read -r n m u < <(awk '
BEGIN{c="[\200-\277]";v="^([\001-\177]|[\302-\337]" c "|\340[\240-\277]" c "|[\341-\354\356-\357]" c c "|\355[\200-\237]" c "|\360[\220-\277]" c c "|[\361-\363]" c c c "|\364[\200-\217]" c c ")*$"}
{l=length($0);if(l>m)m=l;if(!u&&$0!~v)u=1}
END{printf "%d %d %s\n",NR,m,u?"no":"yes"}' < "$p") || return 4
if (( $(tr -dc '\000' < "$p" | head -c1 | wc -c) )); then f=binary n=- m=- u=na a=offset rc=1
else
case "$f" in
json|jsonl|ipynb) a=jsonpath; command -v jq >/dev/null || rc=2;;
csv|tsv) a=col;; xml) if command -v xmllint >/dev/null; then a=member; fi;;
*) if ((n==1 && m>CHAR_LIMIT)); then f=minified-text a=col; fi;; esac
fi
fi
fi
kind="\${f:-text}"; selected=text
agy_meta "loc[$i] format=$kind bytes=$b lines=$n max=$m utf8=$u addr=$a"
if [ "$rc:$f:$3" = 2:json:1 ]; then agy_meta "jq unavailable; reading text lines"; return 0; fi
if ((rc==2)); then agy_meta 'error: jq is missing on the client machine; install: apt install jq / brew install jq / Windows: winget install jqlang.jq'; return 2; fi
return "$rc"
}
`.trim().replaceAll('\\${', '${')

export default locate
export function jsonLocator() {
  return locate.replace(/case "\$p" in[\s\S]*?esac/, 'f=json')
}

export function searchLocator(path = ".") {
  // The extension only sets the label of the explicit target. Candidate probes
  // return a verdict from MIME/signature, never from the extension label.
  const code = /[.\\]/.test(path.replace(/\/+$/, "").split("/").pop()) ? locate : locate.replace(/case "\$p" in[\s\S]*?esac/, "").replace(/csv\|tsv\) a=col;;.*\n/, "")
  return code.replace("kind= selected=\n", "").replace('kind="${f:-text}"; selected=text\n', "").replace("format=$kind", "format=$f").split("\n").filter(line => !line.startsWith('if [ "$rc:$f:$3"')).join("\n")
}
