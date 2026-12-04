// A single search needs neither query scheduling nor per-query reservation.
export default String.raw`
agy_meta(){ M+="$1"$'\n'; }
agy_add(){ local i=\${#v[@]};v[i]=$3 l[i]=$2 s[i]=$1; }
fits(){
local n=\${#1}
((n<=BYTE_LIMIT)) && { ((n<=CHAR_LIMIT)) || ((n-$(printf %s "$1"|awk '{n+=gsub(/[\200-\277]/,"")-gsub(/[\360-\364]/,"")}END{print n+0}')<=CHAR_LIMIT)); }
}
agy_emit(){
local i z f=0 h=0 o= d= n=0 e='若已足以回答，不必读剩余块'
local r=$'\n未读目录:\n'"$e"$'\n其余 99 文件 99 处片段因预算未显示\n'
local -a k
for i in "\${l[@]}"; do d+="$i"$'\n'; done
fits "$H$M$r$d" || d='另有 999 块未列出；请缩小查询。'$'\n'
while read -r z i; do
if fits "$H$M$r$d$o\${v[i]}"$'\n'; then k[i]=1; o="$o\${v[i]}"$'\n'; fi
done < <(for i in "\${!v[@]}"; do printf '%s %s\n' "\${s[i]}" "$i"; done | sort -k1,1nr -k2,2n)
printf '%s' "$H$M"
local u=
for i in "\${!v[@]}"; do
if [ -n "\${k[i]}" ]; then printf '%s\n' "\${v[i]}"; else
((n++)); u="$u\${l[i]}"$'\n'
if [ -n "\${shits[i]}" ]; then ((f++,h+=shits[i])); fi
fi
done
((!f)) || printf '其余 %d 文件 %d 处片段因预算未显示\n' "$f" "$h"
if ((n)); then
printf '\n未读目录:\n'
if fits "$H$M$r$o$u"; then printf '%s' "$u"; else printf '另有 %d 块未列出；请缩小查询。\n' "$n"; fi
printf '%s\n' "$e"
fi
}
`.trim().replaceAll('\\${', '${')
