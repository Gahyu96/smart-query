// Known JSON with an explicit address. Reuse the adapter's JSONPath parser and outline.
export default String.raw`
agy_meta(){ printf '%s\n' "$1"; }
J(){
local p=$1 a=$2 fp=$3 z rc o= d= note= H= h s t i n=0 sum=0
agy_loc "$p" 1; rc=$?
if ((rc)); then
case $rc in 3|4) printf 'not a regular file: %s\n' "$p";; esac
return
fi
[ "$kind" = json ] || { printf 'format=%s 适配器未加载；请重新定位。\n' "$kind"; return; }
z=$(stat -c '%Y:%s' -- "$p" 2>/dev/null || stat -f '%m:%z' -- "$p" 2>/dev/null) || z=-
if [ -n "$fp" ] && [ "$fp" != "$z" ]; then printf '文件已变更：期望 %s，实际 %s；请重新定位。\n' "$fp" "$z"; return; fi
local end='若已足以回答，不必读剩余块' B=$((BYTE_LIMIT-\${#header}-150)) C=$((CHAR_LIMIT-\${#header}-150))
visit "$a" 1 0 ''
printf '%s' "$o"
if [ -n "$d" ]; then printf '\n未读目录:\n%s%s\n' "$d" "$end"; fi
}
F(){
local n=\${#1}
((n<=B)) && { ((n<=C)) || ((n-$(printf %s "$1"|awk '{n+=gsub(/[\200-\277]/,"")-gsub(/[\360-\364]/,"")}END{print n+0}')<=C)); }
}
visit(){
local a=$1 l=$2 b=$3 t=$4 x k n=0 v=0 j=0 r i
local -a aa bb tt
x=$(agy_json_read "$p" "$a" 2>&1 | head -c $((BYTE_LIMIT+1)))
r="[1] $p @ $a | \${b/#0/\${#x}} B | fp=$z | \${t:-范围 $a} | hits=0"$'\n'
if F "$o$x$d$r$end"; then o="$o\${x:-(no output)}"$'\n'; return; fi
if ((l<3)); then
while IFS=$'\t' read -r k b t; do
if ((n<12)); then aa[n]=$k bb[n]=$b tt[n]=$t; fi
((n++,v+=b))
done < <(agy_json_outline "$p" "$a")
fi
if ((n>12)); then r="\${r%$'\n'}；拆出 $n 块共 $(((v+1023)/1024)) KB，建议先 search 缩小。"$'\n'; j=1; fi
if ((n<=1 || j)); then
if F "$o$d$r$end"; then d="$d$r"; fi
((j)) || return 0; n=1
fi
for ((i=0;i<n;i++)); do visit "\${aa[i]}" "$((l+1))" "\${bb[i]}" "\${tt[i]}"; done
}
`.trim().replaceAll('\\${', '${')
