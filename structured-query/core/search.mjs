import { matches } from "./matches.mjs"
const shell = String.raw`
agy_search_text() {
  local mime magic
  if command -v od >/dev/null 2>&1; then
    magic=$(od -An -v -tx1 -N 512 < "$1" 2>/dev/null | tr -d '[:space:]')
    case "$magic" in 255044462d*|7f454c46*|1f8b*|504b0304*|504b0506*|425a68*|fd377a585a00*|28b52ffd*|53514c69746520666f726d6174203300*|50415231*) return 1;; esac
    [ "\${magic:514:10}" != 7573746172 ] || return 1
  fi
  if command -v file >/dev/null 2>&1; then
    mime=$(head -c 4096 < "$1" | file -b --mime - 2>/dev/null) || mime=
    case "$mime" in *'charset=binary'|application/pdf*) return 1;; esac
  elif [ -z "$magic" ]; then return 1; fi
  return 0
}
agy_search_file() {
  ${matches(String.raw`a=(ic ? tolower(s) : s); 
      at=(k==":" ? (rx ? match(a,p) : index(a,p)) : 1); if(!at) at=1
      if (length(s)>400) {
        lo=at; for(i=0;lo>1 && i<75;i++) { lo--; while(lo>1 && cont(s,lo)) lo-- }
        hi=lo; for(i=0;hi<=length(s) && i<240;i++) { hi++; while(cont(s,hi)) hi++ }
        if (k==":") n="L" n ":C" col(s,lo) "-C" col(s,hi-1)
        s=(lo>1 ? "…" : "") substr(s,lo,hi-lo) (hi<=length(s) ? "…" : "")
      }
      printf "%s: %s\n",n,s`, String.raw`function cont(s,i) { return substr(s,i,1) ~ /[\200-\277]/ }
    function col(s,last, i,n) { for(i=1;i<=last;i++) if(!cont(s,i)) n++; return n }`)}
}
countgrep(){
  case $OSTYPE in msys*|cygwin*) local LC_ALL=C.UTF-8;; esac
  grep "$@"
}
count1(){ local n; n=$(countgrep "\${gopts[@]}" -e "$pattern" < "$1") && printf '%s\0%s\n' "$1" "$n"; }
agy_search() {
  local pattern="$1" regex="$2" nocase="$3" context="$4" perfile="$5" glob="$6"; shift 6
  local p i=0 rc failed=0 n dir display rel short out shown=0 omitted_files=0 omitted_hits=0 skipped=0
  local -a targets=() ropts=(-c0H --no-heading --color=never) gopts=(-Ic)
  for p in "$@"; do
    i=$((i+1)); agy_loc "$p" "$i"; rc=$?
    case $rc in 0|3|4) targets+=("$p");; 2) failed=1;; 1) skipped=$((skipped+1));; esac
  done
  [ "$failed" = 0 ] && [ "\${#targets[@]}" -gt 0 ] || return 0
  if [ "$regex" = 0 ]; then ropts+=(-F); gopts+=(-F); else gopts+=(-E); fi
  if [ "$nocase" = 1 ]; then ropts+=(-i); gopts+=(-i); fi
  [[ ! $glob ]] || ropts+=(-g "$glob")
  while IFS= read -r -d '' p && IFS= read -r n; do
    n=\${n%$'\r'}
    if [[ $OSTYPE = msys* || $OSTYPE = cygwin* ]]; then
      p=\${p//\\//}; [[ $p != ?:/* ]] || p=$(cygpath -au "$p") || continue
      
    fi
    [[ "$n" =~ ^[1-9][0-9]*$ ]] || continue
    if ! agy_search_text "$p"; then skipped=$((skipped+1)); continue; fi
    display="\${p#./}"
    for dir in "\${targets[@]}"; do
      dir="\${dir%/}"
      [[ $dir != ?:/* ]] || dir=$(cygpath -au "$dir")
      [[ $dir = /* ]] || dir="$PWD/\${dir#./}"
      if [[ "$p" != /* ]]; then dir=\${dir#"$PWD/"}; fi
      if [ -d "$dir" ] && [[ "$p" = "$dir/"* ]]; then display="\${p#"$dir/"}"; break; fi
      if [ "$p" = "$dir" ]; then display="\${p##*/}"; break; fi
    done
    [[ "$display" != *$'\n'* && "$display" != *$'\r'* ]] || { skipped=$((skipped+1)); continue; }
    if [ "$shown" -ge 60 ]; then
      omitted_files=$((omitted_files+1)); omitted_hits=$((omitted_hits+n))
      if [ "$omitted_files" -le 20 ]; then agy_add 0 "[$qid] $display ($n 处)" "$display ($n 处；仅目录)"; fi
      continue
    fi
    short=$perfile; [ "$short" -le "$((60-shown))" ] || short=$((60-shown)); [ "$short" -le "$n" ] || short=$n
    out=$(agy_search_file "$p" "$pattern" "$regex" "$nocase" "$context" "$short")
    [ -n "$out" ] || continue
    shown=$((shown+short))
    if [ "$n" -gt "$short" ]; then omitted_hits=$((omitted_hits+n-short)); omitted_files=$((omitted_files+1)); fi
    agy_add "$((100000*short/(\${#out}+1)))" "[$qid] $display ($n 处)" "$display ($n 处)"$'\n'"$out"
    searchhits[$((\${#blocks[@]}-1))]=$short
  done < <(for dir in "\${targets[@]}"; do
    if [ -f "$dir" ]; then
      count1 "$dir"
    elif command -v rg >/dev/null; then rg "\${ropts[@]}" -e "$pattern" -- "$dir"
    elif read -rd '' p < <(countgrep --null -Hc ^ /dev/null 2>/dev/null); then
      countgrep -rH --null --exclude-dir=.git --exclude-dir=node_modules --include="\${glob:-*}" "\${gopts[@]}" -e "$pattern" -- "$dir"
    else
      find "$dir" \( -name .git -o -name node_modules \) -prune -o -type f -name "\${glob:-*}" -print0 | while IFS= read -r -d '' p; do
        count1 "$p"
      done
    fi
  done)
  if [ "$omitted_files" -gt 0 ]; then agy_meta "其余 $omitted_files 文件 $omitted_hits 处未显示"; fi
  if [ "$skipped" -gt 0 ]; then agy_meta "已跳过 $skipped 个非文本或不安全文件名"; fi
  if [ "$shown" = 0 ]; then agy_meta '(no matches)'; fi
}
`.trim().replaceAll('\\${', '${')

export default shell
export function singleTargetSearch() {
  return shell.slice(shell.indexOf("agy_search_file()")).replace("if ! agy_search_text \"$p\"; then", "if ! (agy_loc \"$p\" 0); then").replace(/    display="\$\{p#\.\/\}"\n    for dir[\s\S]*?\n    done/, `    dir="\${1%/}"
    [[ $dir != ?:/* ]] || dir=$(cygpath -au "$dir")
    [[ "$p" != /* || "$dir" = /* ]] || dir="$PWD/\${dir#./}"
    display="\${p#"$dir/"}"; [[ $p != "$dir" ]] || display="\${p##*/}"; display="\${display#./}"`)
    .replace('local p i=0 rc failed=0 n dir display rel short out', 'local p rc n dir display short out')
    .replaceAll(/\b(?:omitted_files|omitted_hits|perfile|display|short)\b/g, (s) => ({ omitted_files: "nf", omitted_hits: "nh", perfile: "pl", display: "dp", short: "mx" })[s])
    .replace('if [ "$shown" = 0 ]; then agy_meta \'(no matches)\'; fi', '[ "$shown" != 0 ] || agy_meta \'(no matches)\'')
    .replace(/  for p in "\$@"; do[\s\S]*?\[ "\$failed" = 0 \].*return 0/, `  p=$1; agy_loc "$p" 1; rc=$?
  case $rc in 0|3|4) :;; 1) agy_meta '(no matches)'; return;; *) return;; esac`)
    .replaceAll('"${targets[@]}"', '"$1"').replace('targets=() ', '')
    .replaceAll('blocks','v').replaceAll('searchhits','shits')
    .replace('for dir in "$1"; do','dir=$1;').replace('fi\n  done)','fi)')
    .replaceAll(/\b(?:countgrep|pattern|context|nocase|ropts|gopts|skipped|shown|regex|limit|glob|opts|mark|cont)\b/g, (s) => ({countgrep:'cg',pattern:'pat',context:'cx',nocase:'ic',ropts:'ro',gopts:'go',skipped:'sk',shown:'sh',regex:'rx',limit:'lm',glob:'gl',opts:'op',mark:'k',cont:'ct'})[s])
}
